use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::mpsc;

use super::*;

/// Answers one request per given response and hands back what it received.
fn serve(responses: Vec<String>) -> (String, mpsc::Receiver<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let (sender, received) = mpsc::channel();
    std::thread::spawn(move || {
        for response in responses {
            let (mut stream, _) = listener.accept().unwrap();
            let mut text = Vec::new();
            let mut buffer = [0; 4096];
            loop {
                let count = stream.read(&mut buffer).unwrap_or(0);
                text.extend_from_slice(&buffer[..count]);
                let seen = String::from_utf8_lossy(&text).to_string();
                let length = seen
                    .to_lowercase()
                    .split("content-length: ")
                    .nth(1)
                    .and_then(|rest| rest.split("\r\n").next()?.parse::<usize>().ok())
                    .unwrap_or(0);
                let complete = seen
                    .split_once("\r\n\r\n")
                    .is_some_and(|(_, body)| body.len() >= length);
                if complete || count == 0 {
                    sender.send(seen).unwrap();
                    break;
                }
            }
            let _ = stream.write_all(response.as_bytes());
        }
    });
    (address, received)
}

fn get(id: &str, url: &str) -> PluginHttpRequest {
    PluginHttpRequest {
        id: id.into(),
        url: url.into(),
        method: "GET".into(),
        headers: vec![],
        body_base64: None,
        timeout_ms: Some(5_000),
    }
}

#[tokio::test]
async fn sends_method_headers_and_body_and_returns_any_status() {
    let (address, received) = serve(vec![
        "HTTP/1.1 404 Not Found\r\nX-Kind: test\r\nContent-Length: 4\r\nConnection: close\r\n\r\nnope"
            .into(),
    ]);
    let response = request(PluginHttpRequest {
        method: "POST".into(),
        headers: vec![("Authorization".into(), "Bearer key".into())],
        body_base64: Some(BASE64.encode("hello")),
        ..get("post", &format!("{address}/notes"))
    })
    .await
    .unwrap();
    let sent = received.recv().unwrap();
    assert!(sent.starts_with("POST /notes HTTP/1.1"));
    assert!(sent.contains("authorization: Bearer key"));
    assert!(sent.ends_with("hello"));
    assert_eq!(response.status, 404);
    assert_eq!(BASE64.decode(response.body_base64).unwrap(), b"nope");
    assert!(response
        .headers
        .contains(&("x-kind".to_string(), "test".to_string())));
}

#[tokio::test]
async fn follows_a_redirect_and_names_the_address_that_answered() {
    let (address, _received) = serve(vec![
        "HTTP/1.1 302 Found\r\nLocation: /next\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            .into(),
        "HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into(),
    ]);
    let response = request(get("redirect", &address)).await.unwrap();
    assert_eq!(response.url, format!("{address}/next"));
}

#[tokio::test]
async fn refuses_addresses_methods_and_headers_it_does_not_send() {
    for url in [
        "file:///etc/passwd",
        "ftp://example.com",
        "",
        "https://user:pass@example.com",
    ] {
        assert_eq!(
            request(get("bad-url", url)).await.unwrap_err(),
            PluginHttpError::InvalidRequest
        );
    }
    let bad_method = PluginHttpRequest {
        method: "CONNECT".into(),
        ..get("bad-method", "https://example.com")
    };
    let bad_header = |name: &str, value: &str| PluginHttpRequest {
        headers: vec![(name.into(), value.into())],
        ..get("bad-header", "https://example.com")
    };
    for bad in [
        bad_method,
        bad_header("Host", "other.example"),
        bad_header("Content-Length", "1"),
        bad_header("X-Test", "a\r\nX-Other: b"),
    ] {
        assert_eq!(
            request(bad).await.unwrap_err(),
            PluginHttpError::InvalidRequest
        );
    }
}

#[tokio::test]
async fn refuses_an_answer_over_the_limit() {
    let (address, _received) = serve(vec![format!(
        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n",
        MAX_BODY_BYTES + 1
    )]);
    assert_eq!(
        request(get("large", &address)).await.unwrap_err(),
        PluginHttpError::TooLarge
    );
}

#[tokio::test]
async fn ends_on_timeout_and_on_cancel() {
    // Accepts the connection and never answers.
    let silent = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", silent.local_addr().unwrap());
    let quick = PluginHttpRequest {
        timeout_ms: Some(50),
        ..get("slow", &address)
    };
    assert_eq!(request(quick).await.unwrap_err(), PluginHttpError::Timeout);

    let (result, ()) = tokio::join!(request(get("stopped", &address)), async {
        tokio::time::sleep(Duration::from_millis(50)).await;
        cancel("stopped");
    });
    assert_eq!(result.unwrap_err(), PluginHttpError::Cancelled);
    cancel("stopped");
    assert!(!running().lock().unwrap().contains_key("stopped"));
}
