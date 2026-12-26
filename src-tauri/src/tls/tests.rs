use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::time::Duration;

use super::{builder_for, record_setup};

/// Answers one plain HTTP request and returns the address of the listener.
fn plain_server() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap().to_string();
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut request = [0u8; 4096];
        let _ = stream.read(&mut request);
        let _ = stream.write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n");
    });
    address
}

#[tokio::test]
async fn a_failed_setup_answers_https_with_an_error_and_keeps_http() {
    let client = builder_for(false)
        .no_proxy()
        .timeout(Duration::from_secs(10))
        .build()
        .expect("a client without a verifier must still build");

    let plain = client
        .get(format!("http://{}", plain_server()))
        .send()
        .await;
    assert_eq!(plain.unwrap().status(), 204);

    let secure = client
        .get(format!("https://{}", plain_server()))
        .send()
        .await;
    assert!(secure.is_err());
}

#[test]
fn only_a_successful_setup_opens_https() {
    assert!(record_setup(Ok(())));
    assert!(!record_setup(Err("component")));
}

fn root() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
}

fn text(relative: &str) -> String {
    std::fs::read_to_string(root().join(relative))
        .unwrap_or_else(|error| panic!("{relative}: {error}"))
}

#[test]
fn android_keeps_every_part_of_the_certificate_verifier() {
    let gradle = text("gen/android/app/build.gradle.kts");
    assert!(gradle.contains("\"rustls-platform-verifier-android\""));
    assert!(gradle.contains("implementation(\"rustls:rustls-platform-verifier:"));
    assert!(text("gen/android/app/proguard-rules.pro")
        .contains("-keep, includedescriptorclasses class org.rustls.platformverifier.** { *; }"));
    assert!(text("Cargo.toml").contains("\nrustls-platform-verifier = \"0.6\""));

    let run = text("src/lib.rs");
    let init = run
        .find("\n    tls::init();")
        .expect("run() must call tls::init()");
    let builder = run.find("tauri::Builder::default()").unwrap();
    assert!(
        init < builder,
        "the verifier is set up before anything can send"
    );
}

/// A second version of the verifier would have its own, uninitialised global.
#[test]
fn one_version_of_the_verifier_is_linked() {
    let lock = text("../Cargo.lock");
    assert_eq!(
        lock.matches("\nname = \"rustls-platform-verifier\"\n")
            .count(),
        1
    );
}

fn rust_sources(directory: &Path, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(directory).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            rust_sources(&path, found);
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            found.push(path);
        }
    }
}

#[test]
fn every_http_client_of_the_app_is_built_here() {
    let mut sources = Vec::new();
    rust_sources(&root().join("src"), &mut sources);
    let mut direct = Vec::new();
    for path in sources {
        let name = path.strip_prefix(root()).unwrap().to_string_lossy();
        if name.contains("test") || name.ends_with("src/tls.rs") {
            continue;
        }
        let source = std::fs::read_to_string(&path).unwrap();
        for call in [
            "Client::builder(",
            "Client::new(",
            "ClientBuilder::new(",
            "reqwest::get(",
        ] {
            if source.contains(call) {
                direct.push(format!("{name}: {call})"));
            }
        }
    }
    assert!(
        direct.is_empty(),
        "use crate::tls::client_builder(): {direct:#?}"
    );
}
