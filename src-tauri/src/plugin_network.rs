//! Web requests of plugins (`api.network.fetch`). A plugin can also call `fetch` in the window, where
//! CORS applies. A request made here has no CORS refusals, no cookies kept between requests, limits on
//! size and time. Any address may be asked for: plugins are trusted (docs/road/plugin-api.md §2).

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use tokio::sync::{oneshot, Semaphore};

const MAX_BODY_BYTES: usize = 25 * 1024 * 1024;
const MAX_HEADERS: usize = 100;
const MAX_REDIRECTS: usize = 10;
const DEFAULT_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_TIMEOUT: Duration = Duration::from_secs(300);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// Requests of all plugins at once; the others wait. Bounds the memory of the answers.
const MAX_PARALLEL: usize = 8;

/// Headers that describe the connection itself; the client sets them.
const CONNECTION_HEADERS: [&str; 7] = [
    "host",
    "content-length",
    "transfer-encoding",
    "connection",
    "upgrade",
    "te",
    "trailer",
];

#[derive(Debug, Clone, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginHttpRequest {
    /// Chosen by the caller; names the request for `cancel_plugin_http_request`.
    pub id: String,
    pub url: String,
    pub method: String,
    pub headers: Vec<(String, String)>,
    pub body_base64: Option<String>,
    pub timeout_ms: Option<u32>,
}

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginHttpResponse {
    pub status: u16,
    /// The address that answered, after redirects.
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body_base64: String,
}

/// Why there is no answer. An HTTP status such as 404 is an answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PluginHttpError {
    InvalidRequest,
    TooLarge,
    Timeout,
    Cancelled,
    Network,
}

type Running = Mutex<HashMap<String, oneshot::Sender<()>>>;

fn running() -> &'static Running {
    static RUNNING: OnceLock<Running> = OnceLock::new();
    RUNNING.get_or_init(Running::default)
}

/// Forgets the request when it ends in any way, also when the call itself is dropped.
struct Registered(String);

impl Registered {
    fn new(id: &str) -> Result<(Self, oneshot::Receiver<()>), PluginHttpError> {
        let mut requests = running().lock().unwrap_or_else(PoisonError::into_inner);
        if id.is_empty() || id.len() > 64 || requests.contains_key(id) {
            return Err(PluginHttpError::InvalidRequest);
        }
        let (cancel, cancelled) = oneshot::channel();
        requests.insert(id.to_string(), cancel);
        Ok((Self(id.to_string()), cancelled))
    }
}

impl Drop for Registered {
    fn drop(&mut self) {
        running()
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&self.0);
    }
}

fn client() -> Result<&'static reqwest::Client, PluginHttpError> {
    static CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            crate::tls::client_builder()
                .connect_timeout(CONNECT_TIMEOUT)
                .user_agent("Amby-Notes-Plugin")
                .redirect(reqwest::redirect::Policy::custom(|attempt| {
                    let from_https = attempt
                        .previous()
                        .last()
                        .is_some_and(|url| url.scheme() == "https");
                    if attempt.previous().len() > MAX_REDIRECTS {
                        attempt.error("too many redirects")
                    } else if from_https && attempt.url().scheme() != "https" {
                        attempt.error("redirect to an unprotected address")
                    } else {
                        attempt.follow()
                    }
                }))
                .build()
                .ok()
        })
        .as_ref()
        .ok_or(PluginHttpError::Network)
}

fn header_map(headers: &[(String, String)]) -> Result<HeaderMap, PluginHttpError> {
    if headers.len() > MAX_HEADERS {
        return Err(PluginHttpError::InvalidRequest);
    }
    let mut map = HeaderMap::new();
    for (name, value) in headers {
        let name =
            HeaderName::from_bytes(name.as_bytes()).map_err(|_| PluginHttpError::InvalidRequest)?;
        if CONNECTION_HEADERS.contains(&name.as_str()) || name.as_str().starts_with("proxy-") {
            return Err(PluginHttpError::InvalidRequest);
        }
        let value = HeaderValue::from_str(value).map_err(|_| PluginHttpError::InvalidRequest)?;
        map.append(name, value);
    }
    Ok(map)
}

fn failure(error: reqwest::Error) -> PluginHttpError {
    if error.is_timeout() {
        PluginHttpError::Timeout
    } else if error.is_builder() {
        PluginHttpError::InvalidRequest
    } else {
        PluginHttpError::Network
    }
}

async fn send(request: PluginHttpRequest) -> Result<PluginHttpResponse, PluginHttpError> {
    let url = crate::commands::external::parse_web_address(&request.url)
        .map_err(|_| PluginHttpError::InvalidRequest)?;
    let method = reqwest::Method::from_bytes(request.method.as_bytes())
        .map_err(|_| PluginHttpError::InvalidRequest)?;
    if matches!(method, reqwest::Method::CONNECT | reqwest::Method::TRACE) {
        return Err(PluginHttpError::InvalidRequest);
    }
    let headers = header_map(&request.headers)?;
    let timeout = request
        .timeout_ms
        .map_or(DEFAULT_TIMEOUT, |ms| Duration::from_millis(ms.into()))
        .min(MAX_TIMEOUT);
    let mut builder = client()?
        .request(method, url)
        .headers(headers)
        .timeout(timeout);
    if let Some(body) = request.body_base64 {
        if body.len() / 4 * 3 > MAX_BODY_BYTES + 2 {
            return Err(PluginHttpError::TooLarge);
        }
        let body = BASE64
            .decode(body)
            .map_err(|_| PluginHttpError::InvalidRequest)?;
        builder = builder.body(body);
    }

    static SLOTS: Semaphore = Semaphore::const_new(MAX_PARALLEL);
    let _slot = SLOTS
        .acquire()
        .await
        .map_err(|_| PluginHttpError::Network)?;
    let mut response = builder.send().await.map_err(failure)?;
    if response
        .content_length()
        .is_some_and(|length| length > MAX_BODY_BYTES as u64)
    {
        return Err(PluginHttpError::TooLarge);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(failure)? {
        if body.len() + chunk.len() > MAX_BODY_BYTES {
            return Err(PluginHttpError::TooLarge);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(PluginHttpResponse {
        status: response.status().as_u16(),
        url: response.url().to_string(),
        headers: response
            .headers()
            .iter()
            .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.to_string())))
            .collect(),
        body_base64: BASE64.encode(body),
    })
}

pub async fn request(request: PluginHttpRequest) -> Result<PluginHttpResponse, PluginHttpError> {
    let (_registered, cancelled) = Registered::new(&request.id)?;
    tokio::select! {
        result = send(request) => result,
        _ = cancelled => Err(PluginHttpError::Cancelled),
    }
}

/// Stops a request; one that has already ended is not an error.
pub fn cancel(id: &str) {
    let cancel = running()
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .remove(id);
    if let Some(cancel) = cancel {
        let _ = cancel.send(());
    }
}

#[cfg(test)]
#[path = "plugin_network_tests.rs"]
mod tests;
