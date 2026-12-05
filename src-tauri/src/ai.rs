//! AI inference, provider-abstracted and routed through Rust so the webview CSP
//! stays locked (`connect-src 'self'`). The backend is stateless: the frontend
//! passes the resolved provider config on each call.
//!
//! Providers are reduced to four wire "families" (`config.provider`):
//!   - "ollama"    — Ollama native chat (default http://localhost:11434)
//!   - "openai"    — OpenAI-compatible /v1/chat/completions (OpenAI, LM Studio,
//!     MLX, llama.cpp, OpenRouter, Groq, Mistral, …)
//!   - "anthropic" — Anthropic Messages API
//!   - "azure"     — Azure OpenAI (deployment in URL, `api-key` header)
//!
//! When `stream_id` is set, token deltas are emitted as `ai:token` events
//! (`{ streamId, delta }`) and the command still returns the full text at the end.
//! Context scope is the caller's responsibility — this module never reads the vault.

use futures_util::StreamExt;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::Emitter;

pub mod catalog;
pub mod chats;
pub mod claude_code;
pub mod codex;
pub mod connections;
pub(crate) mod consent;
use amby_core::index::snapshot as index_snapshot;
pub mod local_apps;
pub mod proposals;
mod provider_stream;
pub(crate) use amby_core::ai_tools as tools;
pub mod turn;

pub const MAX_MESSAGES_COUNT: usize = 100;
pub const MAX_TOTAL_PROMPT_BYTES: usize = 512 * 1024; // 512 KB
pub const MAX_SYSTEM_PROMPT_BYTES: usize = 128 * 1024; // 128 KB
pub const MAX_TOKENS_LIMIT: u32 = 8192;
pub const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024; // 4 MB
pub const MAX_ERROR_PREVIEW_CHARS: usize = 500;

/// What goes between two parts of an answer that a tool call or a new message separated, so
/// the reader sees paragraphs rather than "first part.Second part": nothing before the first
/// part, and only what is missing of a blank line after text that already ends a line.
pub fn part_gap(text: &str) -> Option<&'static str> {
    if text.trim().is_empty() || text.ends_with("\n\n") {
        None
    } else if text.ends_with('\n') {
        Some("\n")
    } else {
        Some("\n\n")
    }
}

#[derive(Clone, Default)]
pub struct AiStreamState(pub Arc<Mutex<HashMap<String, tokio::sync::watch::Sender<bool>>>>);

impl AiStreamState {
    fn register(&self, id: &str) -> Result<tokio::sync::watch::Receiver<bool>, &'static str> {
        if id.is_empty() || id.len() > 128 {
            return Err("invalidConfiguration");
        }
        let mut map = self.0.lock().map_err(|_| "requestFailed")?;
        if let Some(existing) = map.get(id) {
            if *existing.borrow() {
                map.remove(id);
                return Err("cancelled");
            }
            return Err("invalidConfiguration");
        }
        if map.len() >= 1024 {
            return Err("requestFailed");
        }
        let (sender, receiver) = tokio::sync::watch::channel(false);
        map.insert(id.to_owned(), sender);
        Ok(receiver)
    }

    pub(crate) fn has_active(&self) -> bool {
        self.0
            .lock()
            .map(|map| map.values().any(|sender| !sender.is_closed()))
            .unwrap_or(false)
    }

    fn cancel(&self, id: &str) -> Result<bool, String> {
        if id.is_empty() || id.len() > 128 {
            return Ok(false);
        }
        let mut map = self.0.lock().map_err(|error| error.to_string())?;
        if let Some(sender) = map.get(id) {
            // Repeated cancellation must not remove a pending tombstone.
            if sender.is_closed() {
                return Ok(false);
            }
            let sender = map.remove(id).expect("sender is present");
            let _ = sender.send(true);
            return Ok(true);
        }
        if map.len() >= 1024 {
            map.retain(|_, sender| !sender.is_closed());
        }
        if map.len() < 1024 {
            let (sender, receiver) = tokio::sync::watch::channel(true);
            drop(receiver);
            map.insert(id.to_owned(), sender);
        }
        Ok(false)
    }
}

struct StreamGuard {
    stream_id: String,
    state: Arc<Mutex<HashMap<String, tokio::sync::watch::Sender<bool>>>>,
}

impl Drop for StreamGuard {
    fn drop(&mut self) {
        if let Ok(mut map) = self.state.lock() {
            map.remove(&self.stream_id);
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AiMessage {
    /// "user" | "assistant"
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AiConfig {
    /// Wire family: "ollama" | "openai" | "anthropic" | "azure" | "codex" | "claude-code".
    pub provider: String,
    /// Stable ID of the model in `ai-connections.json`; the native check matches it.
    pub internal_model_id: Option<String>,
    pub model: String,
    /// Empty string falls back to the family's default endpoint.
    pub base_url: String,
    pub credential_id: Option<String>,
    pub api_key: Option<String>,
    pub max_tokens: Option<u32>,
    /// Azure only: API version query param.
    pub api_version: Option<String>,
}

/// Safe error shape exposed to the renderer. Provider responses and request
/// details may contain endpoints or credentials, so they never cross IPC.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum AiErrorCode {
    Cancelled,
    MissingCredential,
    InvalidConfiguration,
    ProviderRejected,
    ToolsUnsupported,
    PrivacyConsentRequired,
    InvalidResponse,
    /// The Codex agent attempted something outside Amby's boundary.
    AgentBoundary,
    Network,
    RequestFailed,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AiChatError {
    pub code: AiErrorCode,
    pub provider: String,
}

/// Providers that are a signed-in command-line tool rather than an endpoint with a key.
pub(crate) fn is_cli_provider(provider: &str) -> bool {
    matches!(provider, "codex" | "claude-code")
}

fn ai_chat_error(provider: &str, detail: &str) -> AiChatError {
    let detail = detail.to_lowercase();
    let code = if let Some(status) = detail.strip_prefix("http status ") {
        match status.parse::<u16>() {
            Ok(401 | 403 | 429) => AiErrorCode::ProviderRejected,
            _ => AiErrorCode::RequestFailed,
        }
    } else if detail.contains("cancelled") || detail.contains("interrupted") {
        AiErrorCode::Cancelled
    } else if detail.contains("api-ключ") || detail.contains("api key") {
        AiErrorCode::MissingCredential
    } else if detail.contains("unsupported scheme")
        || detail.contains("base url")
        || detail.contains("url is missing")
        || detail.contains("forbidden")
        || detail.contains("must use https")
    {
        AiErrorCode::InvalidConfiguration
    } else if detail.contains("not valid")
        || detail.contains("unexpected")
        || detail.contains("stream exceeded")
    {
        AiErrorCode::InvalidResponse
    } else if detail.contains("request failed")
        || detail.contains("запрос не удался")
        || detail.contains("недоступен")
        || detail.contains("connection")
        || detail.contains("timed out")
    {
        AiErrorCode::Network
    } else {
        AiErrorCode::RequestFailed
    };
    AiChatError {
        code,
        provider: provider.to_string(),
    }
}

// One trusted representation for all wire families. Do not read or interpolate
// an unsuccessful response body: it can echo credentials and must not determine
// error classification (nor leak through diagnostics).
fn provider_http_error(status: reqwest::StatusCode) -> String {
    format!("HTTP status {}", status.as_u16())
}

#[cfg(test)]
mod error_tests {
    use super::*;

    #[test]
    fn ipc_error_is_typed_and_does_not_expose_request_details() {
        let error = ai_chat_error("openai", "Request failed");

        assert_eq!(error.code, AiErrorCode::Network);
        assert_eq!(error.provider, "openai");
        assert_eq!(
            serde_json::to_string(&error).unwrap(),
            r#"{"code":"network","provider":"openai"}"#,
        );
    }

    #[test]
    fn provider_http_status_is_classified_consistently_for_every_family() {
        for provider in ["ollama", "openai", "anthropic", "azure"] {
            for status in [401, 403, 429, 500] {
                let detail = provider_http_error(reqwest::StatusCode::from_u16(status).unwrap());
                assert_eq!(detail, format!("HTTP status {status}"));
                let error = ai_chat_error(provider, &detail);
                assert_eq!(
                    error.code,
                    if status == 500 {
                        AiErrorCode::RequestFailed
                    } else {
                        AiErrorCode::ProviderRejected
                    }
                );
            }
        }
    }
}

// ── Reusable HTTP Client & URL Policy ────────────────────────────────────────

/// Where an endpoint lives, from the point of view of the AI privacy rules. This is the one
/// definition: plain HTTP is allowed only for `Loopback`; consent and tool defaults treat
/// `Loopback` and `Private` (the user's own machine and network) as local.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum HostClass {
    /// `localhost`, `*.localhost`, `127.0.0.0/8`, `::1`.
    Loopback,
    /// Private IPv4 (10/8, 172.16/12, 192.168/16) and IPv6 unique-local (`fc00::/7`).
    Private,
    /// Everything else, including names (they may resolve anywhere) and a missing host.
    Public,
}

impl HostClass {
    pub(crate) fn is_local(self) -> bool {
        self != HostClass::Public
    }
}

pub(crate) fn host_class(url: &Url) -> HostClass {
    match url.host() {
        Some(url::Host::Domain(name)) => {
            let name = name.to_ascii_lowercase();
            if name == "localhost" || name.ends_with(".localhost") {
                HostClass::Loopback
            } else {
                HostClass::Public
            }
        }
        Some(url::Host::Ipv4(ip)) if ip.is_loopback() => HostClass::Loopback,
        Some(url::Host::Ipv4(ip)) if ip.is_private() => HostClass::Private,
        Some(url::Host::Ipv6(ip)) if ip.is_loopback() => HostClass::Loopback,
        Some(url::Host::Ipv6(ip)) if ip.is_unique_local() => HostClass::Private,
        _ => HostClass::Public,
    }
}

pub fn validate_ai_url(url: &Url, allow_http: bool) -> Result<(), String> {
    let scheme = url.scheme();
    if scheme != "http" && scheme != "https" {
        return Err(format!("Unsupported scheme: {scheme}"));
    }

    let host = url
        .host_str()
        .ok_or_else(|| "URL is missing a valid host".to_string())?;

    if host.eq_ignore_ascii_case("metadata.google.internal")
        || host.eq_ignore_ascii_case("instance-data")
    {
        return Err("Forbidden cloud metadata endpoint".to_string());
    }

    // `url.host_str()` keeps the brackets of an IPv6 literal, so the address comes from the parsed host.
    let ip = match url.host() {
        Some(url::Host::Ipv4(ip)) => Some(IpAddr::V4(ip)),
        Some(url::Host::Ipv6(ip)) => Some(IpAddr::V6(ip)),
        _ => None,
    };
    if let Some(ip) = ip {
        match ip {
            IpAddr::V4(ipv4) => {
                if ipv4.is_link_local() {
                    return Err(
                        "Forbidden link-local/metadata address (169.254.0.0/16)".to_string()
                    );
                }
                if ipv4.is_broadcast() || ipv4.is_unspecified() {
                    return Err("Forbidden address (broadcast/unspecified)".to_string());
                }
            }
            IpAddr::V6(ipv6) => {
                if ipv6.is_unicast_link_local() {
                    return Err("Forbidden link-local address (fe80::/10)".to_string());
                }
                if ipv6.is_unspecified() {
                    return Err("Forbidden address (unspecified ::)".to_string());
                }
            }
        }
    }

    let loopback = host_class(url) == HostClass::Loopback;
    if scheme == "http" && !allow_http && !loopback {
        return Err(
            "Remote keyed provider must use HTTPS (plain HTTP is only allowed for local loopback services)".to_string()
        );
    }

    Ok(())
}

static AI_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

pub fn get_ai_client() -> &'static reqwest::Client {
    AI_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(120))
            .user_agent("AmbyNotes/0.1.0")
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                if attempt.previous().len() >= 5 {
                    return attempt.error("Too many redirects");
                }
                if let Err(e) = validate_ai_url(attempt.url(), false) {
                    return attempt.error(e);
                }
                attempt.follow()
            }))
            .build()
            .expect("failed to build AI reqwest client")
    })
}

fn truncate_error(err: &str) -> String {
    let trimmed = err.trim();
    if trimmed.chars().count() <= MAX_ERROR_PREVIEW_CHARS {
        trimmed.to_string()
    } else {
        let truncated: String = trimmed.chars().take(MAX_ERROR_PREVIEW_CHARS).collect();
        format!("{truncated}…")
    }
}

async fn read_bounded_text(resp: reqwest::Response, max_bytes: usize) -> Result<String, String> {
    let mut stream = resp.bytes_stream();
    let mut buf = Vec::new();
    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| truncate_error(&e.to_string()))?;
        if buf.len() + chunk.len() > max_bytes {
            return Err(format!(
                "Response body exceeded maximum allowed limit ({max_bytes} bytes)"
            ));
        }
        buf.extend_from_slice(&chunk);
    }
    String::from_utf8(buf).map_err(|e| format!("Response is not valid UTF-8: {e}"))
}

fn provider_base_url(config: &AiConfig, default: &str) -> Result<Url, String> {
    let raw = config.base_url.trim().trim_end_matches('/');
    let target = if raw.is_empty() { default } else { raw };
    let url = Url::parse(target).map_err(|e| format!("Invalid base URL '{target}': {e}"))?;
    let allow_http = config.provider == "ollama";
    validate_ai_url(&url, allow_http)?;
    Ok(url)
}

fn credential_key(config: &AiConfig) -> Option<String> {
    if let Some(cred_id) = &config.credential_id {
        if let Ok(secret) = crate::credentials::get_credential(cred_id) {
            let trimmed = secret.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    config
        .api_key
        .as_deref()
        .map(str::trim)
        .filter(|k| !k.is_empty())
        .map(str::to_string)
}

fn clean_key(config: &AiConfig) -> Option<String> {
    match config.api_key.as_deref() {
        Some(key) => Some(key.trim())
            .filter(|key| !key.is_empty())
            .map(str::to_owned),
        None => credential_key(config),
    }
}

fn role_messages(messages: &[AiMessage], system: Option<&str>) -> Vec<Value> {
    let mut msgs: Vec<Value> = Vec::new();
    if let Some(sys) = system {
        if !sys.trim().is_empty() {
            msgs.push(json!({ "role": "system", "content": sys }));
        }
    }
    for m in messages {
        msgs.push(json!({ "role": m.role, "content": m.content }));
    }
    msgs
}

fn emit_token(app: &tauri::AppHandle, stream_id: &str, delta: &str) {
    let _ = app.emit("ai:token", json!({ "streamId": stream_id, "delta": delta }));
}

// ── Ollama (native) ───────────────────────────────────────────────────────────

async fn chat_ollama(
    config: &AiConfig,
    messages: &[AiMessage],
    system: Option<&str>,
    mut rx: tokio::sync::watch::Receiver<bool>,
) -> Result<String, String> {
    let mut base = provider_base_url(config, "http://localhost:11434")?;
    base.set_path("/api/chat");
    let body = json!({ "model": config.model, "messages": role_messages(messages, system), "stream": false });

    let client = get_ai_client();
    let req = client.post(base.as_str()).json(&body);

    let resp = tokio::select! {
        _ = rx.changed() => {
            if *rx.borrow() {
                return Err("Request cancelled".to_string());
            }
            return Err("Request interrupted".to_string());
        }
        res = req.send() => {
            res.map_err(|e| format!("Локальный сервер недоступен ({base}): {}", truncate_error(&e.to_string())))?
        }
    };

    let status = resp.status();
    if !status.is_success() {
        return Err(provider_http_error(status));
    }
    let text = read_bounded_text(resp, MAX_RESPONSE_BYTES).await?;
    let v: Value = serde_json::from_str(&text).map_err(|e| truncate_error(&e.to_string()))?;
    v.get("message")
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| format!("Unexpected Ollama response: {}", truncate_error(&text)))
}

async fn stream_ollama(
    app: &tauri::AppHandle,
    config: &AiConfig,
    messages: &[AiMessage],
    system: Option<&str>,
    stream_id: &str,
    mut rx: tokio::sync::watch::Receiver<bool>,
) -> Result<String, String> {
    let mut base = provider_base_url(config, "http://localhost:11434")?;
    base.set_path("/api/chat");
    let body = json!({ "model": config.model, "messages": role_messages(messages, system), "stream": true });

    let client = get_ai_client();
    let req = client.post(base.as_str()).json(&body);

    let resp = tokio::select! {
        _ = rx.changed() => {
            if *rx.borrow() {
                return Err("Request cancelled".to_string());
            }
            return Err("Request interrupted".to_string());
        }
        res = req.send() => {
            res.map_err(|e| format!("Локальный сервер недоступен ({base}): {}", truncate_error(&e.to_string())))?
        }
    };

    if !resp.status().is_success() {
        let status = resp.status();
        return Err(provider_http_error(status));
    }

    let mut stream = resp.bytes_stream();
    let mut buf = String::new();
    let mut acc = String::new();

    loop {
        let chunk_opt = tokio::select! {
            _ = rx.changed() => {
                if *rx.borrow() {
                    return Err("Request cancelled".to_string());
                }
                return Err("Request interrupted".to_string());
            }
            c = stream.next() => c,
        };

        let Some(chunk_res) = chunk_opt else { break };
        let chunk = chunk_res.map_err(|e| truncate_error(&e.to_string()))?;
        buf.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(nl) = buf.find('\n') {
            let line: String = buf.drain(..=nl).collect();
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                if let Some(delta) = v
                    .get("message")
                    .and_then(|m| m.get("content"))
                    .and_then(|c| c.as_str())
                {
                    if !delta.is_empty() {
                        if acc.len() + delta.len() > MAX_RESPONSE_BYTES {
                            return Err(format!(
                                "Response stream exceeded maximum allowed size ({MAX_RESPONSE_BYTES} bytes)"
                            ));
                        }
                        acc.push_str(delta);
                        emit_token(app, stream_id, delta);
                    }
                }
            }
        }
    }
    Ok(acc)
}

/// Newer OpenAI reasoning models reject the deprecated max_tokens field.
fn set_openai_token_limit(body: &mut Value, config: &AiConfig) {
    let limit = config.max_tokens.unwrap_or(1024).min(MAX_TOKENS_LIMIT);
    let model = config.model.to_ascii_lowercase();
    let reasoning = config.provider == "openai"
        && ["gpt-5", "o1", "o3", "o4"]
            .iter()
            .any(|prefix| model.starts_with(prefix));
    body[if reasoning {
        "max_completion_tokens"
    } else {
        "max_tokens"
    }] = json!(limit);
}

// ── OpenAI-compatible (OpenAI, Azure, LM Studio, etc.) ─────────────────────────

fn openai_candidate_urls(config: &AiConfig) -> Result<Vec<Url>, String> {
    let mut base = provider_base_url(config, "https://api.openai.com")?;
    let path = base.path().trim_end_matches('/');
    let primary_path = if path.ends_with("/v1") {
        format!("{path}/chat/completions")
    } else if path.ends_with("/chat/completions") {
        path.to_string()
    } else {
        format!("{path}/v1/chat/completions")
    };

    base.set_path(&primary_path);
    validate_ai_url(&base, false)?;
    let primary = base.clone();

    if primary_path.contains("/v1/chat/completions") {
        let alt_path = primary_path.replace("/v1/chat/completions", "/chat/completions");
        let mut alt = base;
        alt.set_path(&alt_path);
        if let Ok(()) = validate_ai_url(&alt, false) {
            return Ok(vec![primary, alt]);
        }
    }
    Ok(vec![primary])
}

async fn chat_openai_like(
    urls: Vec<Url>,
    auth: Option<(&'static str, String)>,
    config: &AiConfig,
    messages: &[AiMessage],
    system: Option<&str>,
    mut rx: tokio::sync::watch::Receiver<bool>,
) -> Result<String, String> {
    let mut body = json!({
        "model": config.model,
        "messages": role_messages(messages, system),
        "stream": false,
    });
    set_openai_token_limit(&mut body, config);
    let client = get_ai_client();
    let last = urls.len().saturating_sub(1);
    let mut last_err = String::from("Нет адреса для запроса");

    for (i, url) in urls.iter().enumerate() {
        let mut req = client.post(url.as_str()).json(&body);
        if let Some((name, value)) = &auth {
            req = req.header(*name, value.clone());
        }

        let resp = tokio::select! {
            _ = rx.changed() => {
                if *rx.borrow() {
                    return Err("Request cancelled".to_string());
                }
                return Err("Request interrupted".to_string());
            }
            res = req.send() => {
                res.map_err(|e| format!("Запрос не удался ({url}): {}", truncate_error(&e.to_string())))?
            }
        };

        let status = resp.status();
        if status.is_success() {
            let text = read_bounded_text(resp, MAX_RESPONSE_BYTES).await?;
            let v: Value =
                serde_json::from_str(&text).map_err(|e| truncate_error(&e.to_string()))?;
            return v
                .get("choices")
                .and_then(|c| c.get(0))
                .and_then(|c| c.get("message"))
                .and_then(|m| m.get("content"))
                .and_then(|c| c.as_str())
                .map(|s| s.to_string())
                .ok_or_else(|| format!("Unexpected response: {}", truncate_error(&text)));
        }
        last_err = provider_http_error(status);
        if status.as_u16() != 404 || i == last {
            return Err(last_err);
        }
    }
    Err(last_err)
}

#[allow(clippy::too_many_arguments)]
async fn stream_openai_like(
    app: &tauri::AppHandle,
    urls: Vec<Url>,
    auth: Option<(&'static str, String)>,
    config: &AiConfig,
    messages: &[AiMessage],
    system: Option<&str>,
    stream_id: &str,
    mut rx: tokio::sync::watch::Receiver<bool>,
) -> Result<String, String> {
    let mut body = json!({
        "model": config.model,
        "messages": role_messages(messages, system),
        "stream": true,
    });
    set_openai_token_limit(&mut body, config);
    let client = get_ai_client();
    let last = urls.len().saturating_sub(1);
    let mut last_err = String::from("Нет адреса для запроса");
    let mut chosen: Option<reqwest::Response> = None;

    for (i, url) in urls.iter().enumerate() {
        let mut req = client.post(url.as_str()).json(&body);
        if let Some((name, value)) = &auth {
            req = req.header(*name, value.clone());
        }

        let resp = tokio::select! {
            _ = rx.changed() => {
                if *rx.borrow() {
                    return Err("Request cancelled".to_string());
                }
                return Err("Request interrupted".to_string());
            }
            res = req.send() => {
                res.map_err(|e| format!("Запрос не удался ({url}): {}", truncate_error(&e.to_string())))?
            }
        };

        if resp.status().is_success() {
            chosen = Some(resp);
            break;
        }
        let status = resp.status();
        last_err = provider_http_error(status);
        if status.as_u16() != 404 || i == last {
            return Err(last_err);
        }
    }

    let resp = match chosen {
        Some(r) => r,
        None => return Err(last_err),
    };

    let mut stream = resp.bytes_stream();
    let mut buf = String::new();
    let mut acc = String::new();

    loop {
        let chunk_opt = tokio::select! {
            _ = rx.changed() => {
                if *rx.borrow() {
                    return Err("Request cancelled".to_string());
                }
                return Err("Request interrupted".to_string());
            }
            c = stream.next() => c,
        };

        let Some(chunk_res) = chunk_opt else { break };
        let chunk = chunk_res.map_err(|e| truncate_error(&e.to_string()))?;
        buf.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(nl) = buf.find('\n') {
            let line: String = buf.drain(..=nl).collect();
            let line = line.trim_end();
            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data.is_empty() || data == "[DONE]" {
                continue;
            }
            if let Ok(v) = serde_json::from_str::<Value>(data) {
                if let Some(delta) = v
                    .get("choices")
                    .and_then(|c| c.get(0))
                    .and_then(|c| c.get("delta"))
                    .and_then(|d| d.get("content"))
                    .and_then(|c| c.as_str())
                {
                    if !delta.is_empty() {
                        if acc.len() + delta.len() > MAX_RESPONSE_BYTES {
                            return Err(format!(
                                "Response stream exceeded maximum allowed size ({MAX_RESPONSE_BYTES} bytes)"
                            ));
                        }
                        acc.push_str(delta);
                        emit_token(app, stream_id, delta);
                    }
                }
            }
        }
    }
    Ok(acc)
}

fn openai_auth(config: &AiConfig) -> Option<(&'static str, String)> {
    clean_key(config).map(|k| ("authorization", format!("Bearer {k}")))
}

fn azure_url(config: &AiConfig) -> Result<Url, String> {
    let mut base = provider_base_url(config, "")?;
    let version = config
        .api_version
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("2024-06-01");
    let path = format!("/openai/deployments/{}/chat/completions", config.model);
    base.set_path(&path);
    base.set_query(Some(&format!("api-version={version}")));
    validate_ai_url(&base, false)?;
    Ok(base)
}

fn azure_auth(config: &AiConfig) -> Result<(&'static str, String), String> {
    clean_key(config)
        .map(|k| ("api-key", k))
        .ok_or_else(|| "Не задан API-ключ Azure".to_string())
}

// ── Anthropic ─────────────────────────────────────────────────────────────────

fn anthropic_body(
    config: &AiConfig,
    messages: &[AiMessage],
    system: Option<&str>,
    stream: bool,
) -> Value {
    let msgs: Vec<Value> = messages
        .iter()
        .map(|m| json!({ "role": m.role, "content": m.content }))
        .collect();
    let max_tokens = config.max_tokens.unwrap_or(1024).min(MAX_TOKENS_LIMIT);
    let mut body = json!({
        "model": config.model,
        "max_tokens": max_tokens,
        "messages": msgs,
        "stream": stream,
    });
    if let Some(sys) = system {
        if !sys.trim().is_empty() {
            body["system"] = json!(sys);
        }
    }
    body
}

async fn chat_anthropic(
    config: &AiConfig,
    messages: &[AiMessage],
    system: Option<&str>,
    mut rx: tokio::sync::watch::Receiver<bool>,
) -> Result<String, String> {
    let mut base = provider_base_url(config, "https://api.anthropic.com")?;
    base.set_path("/v1/messages");
    let key = clean_key(config).ok_or("Не задан API-ключ Anthropic")?;
    let client = get_ai_client();
    let req = client
        .post(base.as_str())
        .header("x-api-key", key)
        .header("anthropic-version", "2023-06-01")
        .header("content-type", "application/json")
        .json(&anthropic_body(config, messages, system, false));

    let resp = tokio::select! {
        _ = rx.changed() => {
            if *rx.borrow() {
                return Err("Request cancelled".to_string());
            }
            return Err("Request interrupted".to_string());
        }
        res = req.send() => {
            res.map_err(|e| format!("Anthropic request failed: {}", truncate_error(&e.to_string())))?
        }
    };

    let status = resp.status();
    if !status.is_success() {
        return Err(provider_http_error(status));
    }
    let text = read_bounded_text(resp, MAX_RESPONSE_BYTES).await?;
    let v: Value = serde_json::from_str(&text).map_err(|e| truncate_error(&e.to_string()))?;
    let out: String = v
        .get("content")
        .and_then(|c| c.as_array())
        .map(|blocks| {
            blocks
                .iter()
                .filter_map(|b| b.get("text").and_then(|t| t.as_str()))
                .collect::<Vec<_>>()
                .join("")
        })
        .unwrap_or_default();
    if out.is_empty() {
        return Err(format!(
            "Unexpected Anthropic response: {}",
            truncate_error(&text)
        ));
    }
    Ok(out)
}

async fn stream_anthropic(
    app: &tauri::AppHandle,
    config: &AiConfig,
    messages: &[AiMessage],
    system: Option<&str>,
    stream_id: &str,
    mut rx: tokio::sync::watch::Receiver<bool>,
) -> Result<String, String> {
    let mut base = provider_base_url(config, "https://api.anthropic.com")?;
    base.set_path("/v1/messages");
    let key = clean_key(config).ok_or("Не задан API-ключ Anthropic")?;
    let client = get_ai_client();
    let req = client
        .post(base.as_str())
        .header("x-api-key", key)
        .header("anthropic-version", "2023-06-01")
        .header("content-type", "application/json")
        .json(&anthropic_body(config, messages, system, true));

    let resp = tokio::select! {
        _ = rx.changed() => {
            if *rx.borrow() {
                return Err("Request cancelled".to_string());
            }
            return Err("Request interrupted".to_string());
        }
        res = req.send() => {
            res.map_err(|e| format!("Anthropic request failed: {}", truncate_error(&e.to_string())))?
        }
    };

    if !resp.status().is_success() {
        let status = resp.status();
        return Err(provider_http_error(status));
    }

    let mut stream = resp.bytes_stream();
    let mut buf = String::new();
    let mut acc = String::new();

    loop {
        let chunk_opt = tokio::select! {
            _ = rx.changed() => {
                if *rx.borrow() {
                    return Err("Request cancelled".to_string());
                }
                return Err("Request interrupted".to_string());
            }
            c = stream.next() => c,
        };

        let Some(chunk_res) = chunk_opt else { break };
        let chunk = chunk_res.map_err(|e| truncate_error(&e.to_string()))?;
        buf.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(nl) = buf.find('\n') {
            let line: String = buf.drain(..=nl).collect();
            let line = line.trim_end();
            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data.is_empty() || data == "[DONE]" {
                continue;
            }
            if let Ok(v) = serde_json::from_str::<Value>(data) {
                if v.get("type").and_then(|t| t.as_str()) == Some("content_block_delta") {
                    if let Some(delta) = v
                        .get("delta")
                        .and_then(|d| d.get("text"))
                        .and_then(|t| t.as_str())
                    {
                        if !delta.is_empty() {
                            if acc.len() + delta.len() > MAX_RESPONSE_BYTES {
                                return Err(format!(
                                    "Response stream exceeded maximum allowed size ({MAX_RESPONSE_BYTES} bytes)"
                                ));
                            }
                            acc.push_str(delta);
                            emit_token(app, stream_id, delta);
                        }
                    }
                }
            }
        }
    }
    Ok(acc)
}

// ── Commands ───────────────────────────────────────────────────────────────────

#[tauri::command]
#[specta::specta]
pub fn cancel_ai_request(
    state: tauri::State<AiStreamState>,
    stream_id: String,
) -> Result<bool, String> {
    state.cancel(&stream_id)
}

/// List models through an explicitly supported transport. Errors contain no
/// provider response body, endpoint or secret.
#[tauri::command]
#[specta::specta]
pub async fn ai_model_catalog(
    app: tauri::AppHandle,
    state: tauri::State<'_, AiStreamState>,
    config: AiConfig,
    stream_id: String,
) -> Result<Vec<catalog::CatalogModel>, AiChatError> {
    let mut rx = state.register(&stream_id).map_err(|_| AiChatError {
        code: AiErrorCode::InvalidConfiguration,
        provider: config.provider.clone(),
    })?;
    let _guard = StreamGuard {
        stream_id,
        state: state.0.clone(),
    };
    let error = |code| AiChatError {
        code,
        provider: config.provider.clone(),
    };
    if config.provider == "codex" {
        let _home_guard = tokio::select! {
            guard = codex::CODEX_HOME_LOCK.lock() => guard,
            _ = rx.changed() => return Err(error(AiErrorCode::Cancelled)),
        };
        if *rx.borrow() {
            return Err(error(AiErrorCode::Cancelled));
        }
        let root =
            crate::app_data::app_root(&app).map_err(|_| error(AiErrorCode::RequestFailed))?;
        let home = codex::home::prepare_home(&root).map_err(|e| error(codex::error_code(&e)))?;
        let binary =
            codex::launch::find_binary().ok_or_else(|| error(AiErrorCode::InvalidConfiguration))?;
        return codex::launch::codex_model_catalog(&binary, &home, rx)
            .await
            .map(|models| {
                models
                    .into_iter()
                    .map(|(model, label)| catalog::CatalogModel {
                        model,
                        label,
                        supports_tools: Some(true),
                    })
                    .collect()
            })
            .map_err(|e| error(codex::error_code(&e)));
    }
    if config.provider == "claude-code" {
        let _home_guard = tokio::select! {
            guard = claude_code::CLAUDE_HOME_LOCK.lock() => guard,
            _ = rx.changed() => return Err(error(AiErrorCode::Cancelled)),
        };
        if *rx.borrow() {
            return Err(error(AiErrorCode::Cancelled));
        }
        let root =
            crate::app_data::app_root(&app).map_err(|_| error(AiErrorCode::RequestFailed))?;
        let home = claude_code::home::prepare_home(&root)
            .map_err(|e| error(claude_code::error_code(&e)))?;
        let binary = claude_code::launch::find_binary()
            .ok_or_else(|| error(AiErrorCode::InvalidConfiguration))?;
        return claude_code::launch::claude_model_catalog(&binary, &home, rx)
            .await
            .map(|models| {
                models
                    .into_iter()
                    .map(|(model, label)| catalog::CatalogModel {
                        model,
                        label,
                        supports_tools: Some(true),
                    })
                    .collect()
            })
            .map_err(|e| error(claude_code::error_code(&e)));
    }
    tokio::select! {
        result = catalog::fetch_catalog(&config) => result.map_err(error),
        _ = rx.changed() => Err(error(AiErrorCode::Cancelled)),
    }
}

#[tauri::command]
#[specta::specta]
pub async fn ai_chat(
    app: tauri::AppHandle,
    state: tauri::State<'_, AiStreamState>,
    mut config: AiConfig,
    messages: Vec<AiMessage>,
    system: Option<String>,
    stream_id: Option<String>,
) -> Result<String, AiChatError> {
    let root = crate::app_data::app_root(&app)
        .map_err(|_| ai_chat_error(&config.provider, "request failed"))?;
    let captured_key =
        connections::capture_selected_credential(&root, &config, false).map_err(|_| {
            AiChatError {
                code: AiErrorCode::InvalidConfiguration,
                provider: config.provider.clone(),
            }
        })?;
    config.api_key = if !is_cli_provider(&config.provider) && config.credential_id.is_some() {
        Some(captured_key.unwrap_or_default())
    } else {
        captured_key
    };
    // 1. Validate payload limits
    if messages.len() > MAX_MESSAGES_COUNT {
        return Err(ai_chat_error(
            &config.provider,
            "messages count exceeds maximum limit",
        ));
    }
    let total_prompt_bytes: usize = messages.iter().map(|m| m.content.len()).sum();
    if total_prompt_bytes > MAX_TOTAL_PROMPT_BYTES {
        return Err(ai_chat_error(
            &config.provider,
            "total prompt exceeds maximum limit",
        ));
    }
    if let Some(sys) = &system {
        if sys.len() > MAX_SYSTEM_PROMPT_BYTES {
            return Err(ai_chat_error(
                &config.provider,
                "system prompt exceeds maximum limit",
            ));
        }
    }

    // 2. Setup cancellation watch
    let active_id = stream_id
        .clone()
        .unwrap_or_else(|| ulid::Ulid::generate().to_string());
    let rx = state
        .register(&active_id)
        .map_err(|code| ai_chat_error(&config.provider, code))?;
    let _guard = StreamGuard {
        stream_id: active_id.clone(),
        state: state.0.clone(),
    };

    let sys = system.as_deref();
    let streaming = stream_id.as_deref();
    let result = match (config.provider.as_str(), streaming) {
        ("anthropic", Some(id)) => stream_anthropic(&app, &config, &messages, sys, id, rx).await,
        ("anthropic", None) => chat_anthropic(&config, &messages, sys, rx).await,
        ("azure", Some(id)) => match (azure_url(&config), azure_auth(&config)) {
            (Ok(url), Ok(auth)) => {
                stream_openai_like(&app, vec![url], Some(auth), &config, &messages, sys, id, rx)
                    .await
            }
            (Err(e), _) | (_, Err(e)) => Err(e),
        },
        ("azure", None) => match (azure_url(&config), azure_auth(&config)) {
            (Ok(url), Ok(auth)) => {
                chat_openai_like(vec![url], Some(auth), &config, &messages, sys, rx).await
            }
            (Err(e), _) | (_, Err(e)) => Err(e),
        },
        ("openai", Some(id)) => match openai_candidate_urls(&config) {
            Ok(urls) => {
                stream_openai_like(
                    &app,
                    urls,
                    openai_auth(&config),
                    &config,
                    &messages,
                    sys,
                    id,
                    rx,
                )
                .await
            }
            Err(e) => Err(e),
        },
        ("openai", None) => match openai_candidate_urls(&config) {
            Ok(urls) => {
                chat_openai_like(urls, openai_auth(&config), &config, &messages, sys, rx).await
            }
            Err(e) => Err(e),
        },
        (_, Some(id)) => stream_ollama(&app, &config, &messages, sys, id, rx).await,
        (_, None) => chat_ollama(&config, &messages, sys, rx).await,
    };

    let result = result.map_err(|detail| ai_chat_error(&config.provider, &detail));

    if let Some(id) = streaming {
        match &result {
            Ok(_) => {
                let _ = app.emit("ai:done", json!({ "streamId": id }));
            }
            Err(error) => {
                let _ = app.emit("ai:error", json!({ "streamId": id, "error": error }));
            }
        }
    }
    result
}

#[cfg(test)]
mod tests {
    #[test]
    fn parts_of_an_answer_are_kept_apart_by_one_blank_line() {
        assert_eq!(super::part_gap(""), None);
        assert_eq!(super::part_gap("  \n"), None);
        assert_eq!(super::part_gap("First."), Some("\n\n"));
        assert_eq!(super::part_gap("First.\n"), Some("\n"));
        assert_eq!(super::part_gap("First.\n\n"), None);
    }

    #[test]
    fn openai_reasoning_models_use_the_supported_token_limit_field() {
        let mut config = super::AiConfig {
            provider: "openai".into(),
            internal_model_id: None,
            model: "gpt-5-mini".into(),
            base_url: String::new(),
            credential_id: None,
            api_key: None,
            max_tokens: Some(42),
            api_version: None,
        };
        let mut body = serde_json::json!({});
        super::set_openai_token_limit(&mut body, &config);
        assert_eq!(body["max_completion_tokens"], 42);
        assert!(body.get("max_tokens").is_none());
        config.model = "gpt-4o".into();
        let mut body = serde_json::json!({});
        super::set_openai_token_limit(&mut body, &config);
        assert_eq!(body["max_tokens"], 42);
    }
    #[test]
    fn captured_key_is_used_without_rereading_keychain() {
        let mut config = super::AiConfig {
            provider: "openai".into(),
            internal_model_id: None,
            model: "m".into(),
            base_url: String::new(),
            credential_id: Some("does-not-exist".into()),
            api_key: Some("captured".into()),
            max_tokens: None,
            api_version: None,
        };
        assert_eq!(super::clean_key(&config).as_deref(), Some("captured"));
        config.api_key = Some(String::new());
        assert_eq!(super::clean_key(&config), None);
    }

    use super::*;

    #[test]
    fn ai1_u8_cancellation_before_registration_survives_repeated_stop() {
        let state = AiStreamState::default();
        assert!(!state.cancel("stream").unwrap());
        assert!(!state.cancel("stream").unwrap());
        assert!(matches!(state.register("stream"), Err("cancelled")));
        let receiver = state.register("another").unwrap();
        assert!(state.cancel("another").unwrap());
        assert!(*receiver.borrow());
    }

    #[test]
    fn test_url_policy_allowed() {
        let u1 = Url::parse("http://localhost:11434").unwrap();
        assert!(validate_ai_url(&u1, true).is_ok());

        let u2 = Url::parse("http://127.0.0.1:1234").unwrap();
        assert!(validate_ai_url(&u2, true).is_ok());

        let u3 = Url::parse("http://[::1]:8080").unwrap();
        assert!(validate_ai_url(&u3, true).is_ok());

        let u4 = Url::parse("https://api.openai.com/v1").unwrap();
        assert!(validate_ai_url(&u4, false).is_ok());

        let u5 = Url::parse("https://api.anthropic.com").unwrap();
        assert!(validate_ai_url(&u5, false).is_ok());
    }

    #[test]
    fn plain_http_is_allowed_for_every_loopback_spelling_and_only_for_them() {
        for allowed in [
            "http://localhost:1",
            "http://app.localhost:1",
            "http://127.0.0.1:1",
            "http://127.1.2.3:1",
            "http://[::1]:1",
        ] {
            let url = Url::parse(allowed).unwrap();
            assert!(validate_ai_url(&url, false).is_ok(), "{allowed}");
        }
        for refused in [
            "http://192.168.1.5:1",
            "http://[fd00::1]:1",
            "http://example.com",
        ] {
            let url = Url::parse(refused).unwrap();
            assert!(validate_ai_url(&url, false).is_err(), "{refused}");
        }
    }

    #[test]
    fn ipv6_link_local_and_unspecified_hosts_are_forbidden_even_when_http_is_allowed() {
        for forbidden in ["http://[fe80::1]:1", "http://[::]:1", "http://[::1%25x]:1"] {
            if let Ok(url) = Url::parse(forbidden) {
                assert!(validate_ai_url(&url, true).is_err(), "{forbidden}");
            }
        }
    }

    #[test]
    fn host_class_has_one_definition_for_loopback_private_and_public() {
        let class = |text: &str| host_class(&Url::parse(text).unwrap());
        for text in [
            "http://localhost",
            "http://LOCALHOST:1",
            "http://a.b.localhost",
            "http://127.0.0.1",
            "http://127.255.255.254",
            "http://[::1]",
        ] {
            assert_eq!(class(text), HostClass::Loopback, "{text}");
        }
        for text in [
            "http://10.0.0.1",
            "http://172.16.0.1",
            "http://172.31.255.255",
            "http://192.168.0.1",
            "http://[fc00::1]",
            "http://[fd12::1]",
        ] {
            assert_eq!(class(text), HostClass::Private, "{text}");
        }
        for text in [
            "https://example.com",
            "https://localhost.example.com",
            "https://notlocalhost",
            "http://172.32.0.1",
            "http://8.8.8.8",
            "http://169.254.169.254",
            "http://[2001:db8::1]",
            "http://[::ffff:8.8.8.8]",
        ] {
            assert_eq!(class(text), HostClass::Public, "{text}");
            assert!(!class(text).is_local(), "{text}");
        }
        assert!(class("http://127.0.0.1").is_local() && class("http://10.0.0.1").is_local());
    }

    #[test]
    fn test_url_policy_rejected_schemes_and_metadata() {
        // Plain HTTP for remote keyed provider
        let u1 = Url::parse("http://api.openai.com/v1").unwrap();
        assert!(validate_ai_url(&u1, false).is_err());

        // Forbidden link-local
        let u2 = Url::parse("http://169.254.169.254/latest/meta-data").unwrap();
        assert!(validate_ai_url(&u2, true).is_err());

        // Cloud metadata domain
        let u3 = Url::parse("http://metadata.google.internal/computeMetadata/v1").unwrap();
        assert!(validate_ai_url(&u3, true).is_err());

        // Unsupported scheme
        let u4 = Url::parse("file:///etc/passwd").unwrap();
        assert!(validate_ai_url(&u4, true).is_err());
    }

    #[test]
    fn test_truncate_error() {
        let short = "Simple error";
        assert_eq!(truncate_error(short), "Simple error");

        let long = "a".repeat(1000);
        let trunc = truncate_error(&long);
        assert!(trunc.len() < 600);
        assert!(trunc.ends_with('…'));
    }
}
