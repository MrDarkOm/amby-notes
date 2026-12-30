//! Brute-force throttling on `PUT /v1/keys` and `PUT /v1/account/username`: repeated wrong
//! proofs must persist their `login_failures` rows and end in `429`.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;

use axum::http::StatusCode;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use amby_sync_server::admin;
use amby_sync_server::{build_app, AppState, Config, ManualClock};

const NAME_ENVELOPE_HEX: &str =
    "010000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000";
const WRAPPED_KEY_HEX: &str =
    "01000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000";

fn hex32(byte: u8) -> String {
    format!("{byte:02x}").repeat(32)
}

fn hex16(byte: u8) -> String {
    format!("{byte:02x}").repeat(16)
}

async fn send(
    addr: std::net::SocketAddr,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: &Value,
) -> (StatusCode, Value) {
    let payload = body.to_string();
    let mut stream = TcpStream::connect(addr).await.unwrap();
    let auth = token
        .map(|t| format!("Authorization: Bearer {t}\r\n"))
        .unwrap_or_default();
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n{auth}Content-Length: {}\r\nConnection: close\r\n\r\n{payload}",
        payload.len()
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut raw = String::new();
    stream.read_to_string(&mut raw).await.unwrap();

    let (head, body_text) = raw.split_once("\r\n\r\n").unwrap();
    let status_line = head.lines().next().unwrap();
    let code: u16 = status_line
        .split_whitespace()
        .nth(1)
        .unwrap()
        .parse()
        .unwrap();
    let status = StatusCode::from_u16(code).unwrap();
    let json = if body_text.trim().is_empty() {
        Value::Null
    } else {
        serde_json::from_str(body_text).unwrap()
    };
    (status, json)
}

async fn spawn_enrolled() -> (tempfile::TempDir, std::net::SocketAddr, String, u32) {
    let dir = tempfile::tempdir().unwrap();
    let config = Config {
        data_dir: dir.path().to_path_buf(),
        open_registration: true,
        login_max_failures: 3,
        ..Config::default()
    };
    let max_failures = config.login_max_failures;
    let clock = Arc::new(ManualClock::new(1_700_000_000_000));
    let state = AppState::open(config, clock);
    let code = admin::user_add(&state, "alice").unwrap().enroll_code;

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let app = build_app(state).into_make_service_with_connect_info::<std::net::SocketAddr>();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let enroll_body = json!({
        "username": "alice",
        "enroll_code": code,
        "salt": hex16(0x01),
        "params": { "memory_kib": 65_536, "iterations": 3, "parallelism": 4 },
        "auth_key": hex32(0x11),
        "wrapped_ak": WRAPPED_KEY_HEX,
        "recovery_auth_key": hex32(0x22),
        "wrapped_ak_recovery": WRAPPED_KEY_HEX,
        "device": { "name_enc": NAME_ENVELOPE_HEX },
    });
    let (status, answer) = send(addr, "POST", "/v1/auth/enroll", None, &enroll_body).await;
    assert_eq!(status, StatusCode::CREATED, "enroll failed: {answer}");
    let token = answer["token"].as_str().unwrap().to_string();
    (dir, addr, token, max_failures)
}

#[tokio::test]
async fn keys_put_wrong_password_proof_ends_in_429() {
    let (_dir, addr, token, max_failures) = spawn_enrolled().await;
    let body = json!({
        "base_keys_version": 1,
        "proof": { "kind": "password", "auth_key": hex32(0x99) },
        "salt": hex16(0x02),
        "params": { "memory_kib": 65_536, "iterations": 3, "parallelism": 4 },
        "auth_key": hex32(0x33),
        "wrapped_ak": WRAPPED_KEY_HEX,
    });
    for attempt in 0..max_failures {
        let (status, answer) = send(addr, "PUT", "/v1/keys", Some(&token), &body).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "attempt {attempt}: {answer}");
    }
    let (status, answer) = send(addr, "PUT", "/v1/keys", Some(&token), &body).await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "expected 429 after {max_failures} wrong proofs, got {status}: {answer}"
    );
}

#[tokio::test]
async fn keys_put_wrong_recovery_proof_ends_in_429() {
    let (_dir, addr, token, max_failures) = spawn_enrolled().await;
    let body = json!({
        "base_keys_version": 1,
        "proof": { "kind": "recovery", "auth_key": hex32(0x88) },
        "salt": hex16(0x02),
        "params": { "memory_kib": 65_536, "iterations": 3, "parallelism": 4 },
        "auth_key": hex32(0x33),
        "wrapped_ak": WRAPPED_KEY_HEX,
    });
    for attempt in 0..max_failures {
        let (status, answer) = send(addr, "PUT", "/v1/keys", Some(&token), &body).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "attempt {attempt}: {answer}");
    }
    let (status, answer) = send(addr, "PUT", "/v1/keys", Some(&token), &body).await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "expected 429 after {max_failures} wrong recovery proofs, got {status}: {answer}"
    );
}

#[tokio::test]
async fn username_rename_wrong_proof_ends_in_429() {
    let (_dir, addr, token, max_failures) = spawn_enrolled().await;
    let body = json!({
        "username": "alice_renamed",
        "base_username": "alice",
        "auth_key": hex32(0x99),
    });
    for attempt in 0..max_failures {
        let (status, answer) = send(addr, "PUT", "/v1/account/username", Some(&token), &body).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "attempt {attempt}: {answer}");
    }
    let (status, answer) = send(addr, "PUT", "/v1/account/username", Some(&token), &body).await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "expected 429 after {max_failures} wrong proofs, got {status}: {answer}"
    );
}
