use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::time::Duration;

use sha2::Digest;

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
        // Windows may check the files out with CRLF.
        .replace("\r\n", "\n")
}

#[test]
fn android_keeps_every_part_of_the_certificate_verifier() {
    for file in [
        "BuildConfig.kt",
        "CertificateVerifier.kt",
        "Revocation.kt",
        "RevocationLookups.kt",
    ] {
        assert!(text(&format!("{KOTLIN}/{file}")).contains("package org.rustls.platformverifier"));
    }
    // The component is our copy: nothing of it comes through Gradle.
    assert!(!text("gen/android/app/build.gradle.kts").contains("rustls"));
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

const KOTLIN: &str = "gen/android/app/src/main/java/org/rustls/platformverifier";

/// The Kotlin copy is reviewed against these; see gen/android/app/rustls-platform-verifier/README.md.
const REVIEWED_CRATES: [(&str, &str); 2] = [
    ("rustls-platform-verifier", "0.6.2"),
    ("rustls-platform-verifier-android", "0.1.1"),
];
const UPSTREAM_SHA256: &str = "251031aec27214398328c4755744cd3274c54e9d51e10952712bcd5ba64bc4ed";

#[test]
fn the_kotlin_copy_is_reviewed_against_the_locked_verifier() {
    let lock = text("../Cargo.lock");
    for (name, version) in REVIEWED_CRATES {
        assert!(
            lock.contains(&format!("\nname = \"{name}\"\nversion = \"{version}\"\n")),
            "{name} moved from {version}: review the Kotlin copy as its README describes"
        );
    }
}

/// Undoes a unified diff: the file it was made from.
fn unpatched(patched: &str, patch: &str) -> String {
    let patched: Vec<&str> = patched.lines().collect();
    let mut original = Vec::new();
    let mut next = 0;
    for line in patch.lines().skip(2) {
        if let Some(header) = line.strip_prefix("@@ ") {
            let new = header.split(' ').nth(1).unwrap().trim_start_matches('+');
            let start: usize = new.split(',').next().unwrap().parse().unwrap();
            original.extend_from_slice(&patched[next..start - 1]);
            next = start - 1;
            continue;
        }
        let (mark, content) = line.split_at(1);
        if mark != "-" {
            assert_eq!(
                patched[next], content,
                "upstream.patch does not match the copy"
            );
            next += 1;
        }
        if mark != "+" {
            original.push(content);
        }
    }
    original.extend_from_slice(&patched[next..]);
    original.join("\n") + "\n"
}

#[test]
fn the_kotlin_copy_differs_from_upstream_only_by_the_recorded_patch() {
    let upstream = unpatched(
        &text(&format!("{KOTLIN}/CertificateVerifier.kt")),
        &text("gen/android/app/rustls-platform-verifier/upstream.patch"),
    );
    assert_eq!(sha256(&upstream), UPSTREAM_SHA256);
}

fn sha256(content: &str) -> String {
    hex::encode(sha2::Sha256::digest(content.as_bytes()))
}

/// The hosts of certificate revocation lists, one per line, as copied from upstream.
const CRL_HOSTS_SHA256: &str = "7c0a8fc0bcfa441e2e922e1d5b61831c1439ba27c3423475b42e352cc30297b2";

#[test]
fn a_release_allows_cleartext_to_crl_hosts_only() {
    let config = text("gen/android/app/src/main/res/xml/amby_network_security_config.xml");
    assert!(config.contains("<base-config cleartextTrafficPermitted=\"false\" />"));
    assert_eq!(
        config.matches("cleartextTrafficPermitted=\"true\"").count(),
        1
    );
    assert_eq!(config.matches("<domain-config").count(), 1);
    assert!(!config.contains("trust-anchors") && !config.contains("debug-overrides"));

    let hosts: String = config
        .lines()
        .filter_map(|line| {
            line.trim()
                .strip_prefix("<domain includeSubdomains=\"true\">")
        })
        .map(|rest| format!("{}\n", rest.strip_suffix("</domain>").unwrap()))
        .collect();
    assert_eq!(hosts.lines().count(), config.matches("<domain ").count());
    assert_eq!(
        sha256(&hosts),
        CRL_HOSTS_SHA256,
        "the CRL host list changed"
    );

    assert!(text("gen/android/app/src/main/AndroidManifest.xml")
        .contains("android:networkSecurityConfig=\"@xml/amby_network_security_config\""));
    assert!(
        !root().join("gen/android/app/src/release/res").exists(),
        "a release resource would replace the config checked here"
    );
}

#[test]
fn a_debug_build_keeps_its_cleartext_dev_server() {
    let config = text("gen/android/app/src/debug/res/xml/amby_network_security_config.xml");
    assert!(config.contains("<base-config cleartextTrafficPermitted=\"true\" />"));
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
        let name = path
            .strip_prefix(root())
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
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
