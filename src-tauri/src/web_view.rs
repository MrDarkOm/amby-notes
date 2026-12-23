//! Prototype of a web page tab (card 36): a remote page in its own native view over the main window.
//!
//! The view is made directly with `wry`, not with Tauri's child webview. Tauri does not know about
//! it, so the page gets no IPC bridge, no `asset:` or `tauri:` protocol and no Tauri scripts, and the
//! main window stays a webview window (quit and save paths are unchanged).
//!
//! Everything a remote page may ask for is decided here and refused by default.

// Elsewhere the commands only refuse, so much of what they describe is never used.
#![cfg_attr(not(any(target_os = "macos", target_os = "windows")), allow(dead_code))]

use std::time::{Duration, Instant};

use tauri::Url;

use crate::commands::external::{parse_web_address, ERR_ADDRESS_NOT_ALLOWED};
use crate::page_info::{is_local_name, is_public_ip};

/// The prototype exists in development builds on macOS and Windows only.
pub const ENABLED: bool = cfg!(all(
    debug_assertions,
    any(target_os = "macos", target_os = "windows")
));

#[cfg(any(target_os = "macos", target_os = "windows"))]
pub mod host;

/// A loopback origin the native harness serves its test page from. Not present in any other build.
#[cfg(all(feature = "native-contract", debug_assertions))]
pub static TEST_ORIGIN: std::sync::OnceLock<String> = std::sync::OnceLock::new();

#[cfg(all(feature = "native-contract", debug_assertions))]
fn test_allowance(url: &Url) -> bool {
    TEST_ORIGIN
        .get()
        .is_some_and(|origin| url.origin().ascii_serialization() == *origin)
}

#[cfg(not(all(feature = "native-contract", debug_assertions)))]
fn test_allowance(_url: &Url) -> bool {
    false
}

/// An address a page tab may show: `http` or `https`, without credentials, on a public host.
///
/// A name that only resolves to a private address is not caught here (the engine resolves names on
/// its own); such a page still has no bridge into the application.
pub fn allowed_address(address: &str) -> Result<String, &'static str> {
    let normalized = parse_web_address(address)?;
    let url = Url::parse(&normalized).map_err(|_| ERR_ADDRESS_NOT_ALLOWED)?;
    if test_allowance(&url) {
        return Ok(normalized);
    }
    let host = url.host_str().ok_or(ERR_ADDRESS_NOT_ALLOWED)?;
    let literal = host.trim_start_matches('[').trim_end_matches(']');
    let public = match literal.parse() {
        Ok(ip) => is_public_ip(ip),
        // Covers `localhost`, `*.localhost` (Tauri's own origins on Windows) and LAN names.
        Err(_) => !is_local_name(host),
    };
    if public {
        Ok(normalized)
    } else {
        Err(ERR_ADDRESS_NOT_ALLOWED)
    }
}

/// Every navigation of the page, its frames and each redirect passes here.
pub fn allowed_navigation(address: &str) -> bool {
    matches!(address, "about:blank" | "about:srcdoc") || allowed_address(address).is_ok()
}

/// Popups a page asks for go to the system browser, at most one per `POPUP_GAP`: a page can call
/// `window.open` without a click.
const POPUP_GAP: Duration = Duration::from_secs(1);

#[derive(Default)]
pub struct PopupGate(Option<Instant>);

impl PopupGate {
    /// The address to hand to the system browser, or `None` when the request is dropped. No popup
    /// ever opens inside the application.
    pub fn external_address(&mut self, address: &str, now: Instant) -> Option<String> {
        let address = allowed_address(address).ok()?;
        if self
            .0
            .is_some_and(|last| now.duration_since(last) < POPUP_GAP)
        {
            return None;
        }
        self.0 = Some(now);
        Some(address)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_web_pages_are_allowed() {
        for address in [
            "https://example.com/",
            "http://example.com/a?b=c#d",
            "https://93.184.216.34/",
            "https://[2606:2800:220:1:248:1893:25c8:1946]/",
        ] {
            assert!(allowed_navigation(address), "{address}");
        }
        assert!(allowed_navigation("about:blank"));
    }

    #[test]
    fn other_schemes_local_hosts_and_credentials_are_refused() {
        let long = format!("https://example.com/{}", "a".repeat(3000));
        for address in [
            "file:///etc/passwd",
            "data:text/html,hello",
            "javascript:alert(1)",
            "tauri://localhost/index.html",
            "asset://localhost/%2Fetc%2Fpasswd",
            "ipc://localhost/write_note",
            "mailto:a@example.com",
            "ftp://example.com/",
            "about:config",
            "http://localhost/",
            "http://localhost:1420/",
            "http://LOCALHOST./",
            "http://tauri.localhost/",
            "http://asset.localhost/x",
            "http://ipc.localhost/x",
            "http://127.0.0.1:8080/",
            "http://0x7f.1/",
            "http://2130706433/",
            "http://0.0.0.0/",
            "http://10.0.0.1/",
            "http://192.168.1.1/",
            "http://172.16.0.1/",
            "http://169.254.169.254/",
            "http://[::1]/",
            "http://[fe80::1]/",
            "http://[fd00::1]/",
            "http://[::ffff:127.0.0.1]/",
            "http://router/",
            "http://printer.local/",
            "https://user@example.com/",
            "https://user:secret@example.com/",
            "https://exa mple.com/",
            "",
            long.as_str(),
        ] {
            assert!(!allowed_navigation(address), "{address}");
        }
    }

    #[test]
    fn the_configured_dev_url_is_refused() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let dev_url = config["build"]["devUrl"].as_str().unwrap();
        assert!(!allowed_navigation(dev_url));
    }

    #[test]
    fn popups_only_reach_the_browser_for_allowed_addresses_and_not_in_bursts() {
        let mut gate = PopupGate::default();
        let start = Instant::now();
        assert_eq!(gate.external_address("file:///etc/passwd", start), None);
        assert_eq!(gate.external_address("http://localhost:1420/", start), None);
        assert!(gate
            .external_address("https://example.com/", start)
            .is_some());
        assert_eq!(gate.external_address("https://example.com/", start), None);
        assert!(gate
            .external_address("https://example.com/", start + POPUP_GAP)
            .is_some());
    }
}
