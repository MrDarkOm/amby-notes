//! Built-in browser module (card 36): a remote web page in its own native view over the main
//! window.
//!
//! The view is made directly with `wry`, not with Tauri's child webview. Tauri does not know about
//! it, so the page gets no IPC bridge, no `asset:` or `tauri:` protocol and no Tauri scripts, and the
//! main window stays a webview window (quit and save paths are unchanged).
//!
//! Everything a remote page may ask for is decided here and refused by default.

// Elsewhere the commands only refuse, so much of what they describe is never used.
#![cfg_attr(not(any(target_os = "macos", target_os = "windows")), allow(dead_code))]

use std::net::IpAddr;
use std::time::{Duration, Instant};

use tauri::Url;
use url::Host;

use crate::page_info::{is_local_name, is_public_ip};

pub const ERR_ADDRESS_NOT_ALLOWED: &str = "AddressNotAllowed";

/// Real web pages (OAuth/SSO redirects, search queries) routinely exceed 2048 bytes, so web-tab
/// navigation uses a wider ceiling than bookmark/external-open links while still bounding memory.
const MAX_ADDRESS_LEN: usize = 65_536;

/// Built-in browser views exist on macOS and Windows desktop builds only.
pub const ENABLED: bool = cfg!(any(target_os = "macos", target_os = "windows"));

pub mod history;
#[cfg(any(target_os = "macos", target_os = "windows"))]
pub mod host;

/// What of the web tabs' own store is cleared. The application's store is never touched.
#[derive(Debug, Clone, Copy, PartialEq, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum WebData {
    /// Cookies and everything a site keeps.
    SiteData,
    Cache,
    All,
}

impl WebData {
    /// Whether a macOS website data type (by its name) belongs to this.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub fn includes_type(self, name: &str) -> bool {
        match self {
            Self::All => true,
            // WebKit ends the name of every kind of cache with "Cache".
            Self::Cache => name.ends_with("Cache"),
            Self::SiteData => !name.ends_with("Cache"),
        }
    }
}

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
    let address = address.trim();
    if address.is_empty()
        || address.len() > MAX_ADDRESS_LEN
        || address.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err(ERR_ADDRESS_NOT_ALLOWED);
    }
    let url = Url::parse(address).map_err(|_| ERR_ADDRESS_NOT_ALLOWED)?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(ERR_ADDRESS_NOT_ALLOWED);
    }
    let normalized: String = url.clone().into();
    if test_allowance(&url) {
        return Ok(normalized);
    }
    let public = match url.host() {
        Some(Host::Ipv4(ip)) => is_public_ip(IpAddr::V4(ip)),
        Some(Host::Ipv6(ip)) => is_public_ip(IpAddr::V6(ip)),
        // Covers `localhost`, `*.localhost` (Tauri's own origins on Windows) and LAN names.
        Some(Host::Domain(host)) if !host.is_empty() => !is_local_name(host),
        _ => false,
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

/// Popups a page asks for go to the system browser only while the page is visible and the user
/// triggered the request, at most once per `POPUP_GAP` so one click cannot open a flood of tabs.
const POPUP_GAP: Duration = Duration::from_secs(1);

#[derive(Default)]
pub struct PopupGate(Option<Instant>);

impl PopupGate {
    /// The address to hand to the system browser, or `None` when the request is dropped. No popup
    /// ever opens inside the application.
    pub fn external_address(
        &mut self,
        address: &str,
        visible: bool,
        user_initiated: bool,
        now: Instant,
    ) -> Option<String> {
        if !visible || !user_initiated {
            return None;
        }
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
    fn cache_is_told_apart_from_cookies_and_site_data() {
        for kind in [
            "WKWebsiteDataTypeDiskCache",
            "WKWebsiteDataTypeMemoryCache",
            "WKWebsiteDataTypeFetchCache",
            "WKWebsiteDataTypeOfflineWebApplicationCache",
        ] {
            assert!(WebData::Cache.includes_type(kind), "{kind}");
            assert!(!WebData::SiteData.includes_type(kind), "{kind}");
            assert!(WebData::All.includes_type(kind), "{kind}");
        }
        for kind in [
            "WKWebsiteDataTypeCookies",
            "WKWebsiteDataTypeLocalStorage",
            "WKWebsiteDataTypeIndexedDBDatabases",
            "WKWebsiteDataTypeServiceWorkerRegistrations",
        ] {
            assert!(!WebData::Cache.includes_type(kind), "{kind}");
            assert!(WebData::SiteData.includes_type(kind), "{kind}");
            assert!(WebData::All.includes_type(kind), "{kind}");
        }
    }

    #[test]
    fn public_web_pages_and_long_urls_are_allowed() {
        let long_query = format!("https://example.com/auth?state={}", "a".repeat(3000));
        for address in [
            "https://example.com/",
            "http://example.com/a?b=c#d",
            "https://93.184.216.34/",
            "https://[2606:2800:220:1:248:1893:25c8:1946]/",
            long_query.as_str(),
        ] {
            assert!(allowed_navigation(address), "{address}");
        }
        assert!(allowed_navigation("about:blank"));
    }

    #[test]
    fn other_schemes_local_hosts_and_credentials_are_refused() {
        let huge = format!("https://example.com/{}", "a".repeat(70_000));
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
            "http://[0:0:0:0:0:0:0:1]/",
            "http://[::127.0.0.1]/",
            "http://[fe80::1]/",
            "http://[fd00::1]/",
            "http://[::ffff:127.0.0.1]/",
            "http://[::ffff:7f00:1]/",
            "http://[::ffff:0:127.0.0.1]/",
            "http://[64:ff9b::127.0.0.1]/",
            "http://[64:ff9b:1::127.0.0.1]/",
            "http://[2002:7f00:1::]/",
            "http://[100::1]/",
            "http://[3fff::1]/",
            "http://router/",
            "http://printer.local/",
            "https://user@example.com/",
            "https://user:secret@example.com/",
            "https://exa mple.com/",
            "",
            huge.as_str(),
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
    fn popups_require_a_visible_page_a_user_gesture_and_stay_rate_limited() {
        let mut gate = PopupGate::default();
        let start = Instant::now();
        // Hidden pages and unprompted scripts can never open tabs in the system browser.
        assert_eq!(
            gate.external_address("https://example.com/", false, true, start),
            None
        );
        assert_eq!(
            gate.external_address("https://example.com/", true, false, start),
            None
        );
        assert_eq!(
            gate.external_address("https://example.com/", false, false, start + POPUP_GAP),
            None
        );
        // Rejected popups do not consume the rate limit for a real click right after.
        assert_eq!(
            gate.external_address("file:///etc/passwd", true, true, start),
            None
        );
        assert_eq!(
            gate.external_address("http://localhost:1420/", true, true, start),
            None
        );
        assert!(gate
            .external_address("https://example.com/", true, true, start)
            .is_some());
        assert_eq!(
            gate.external_address("https://example.com/", true, true, start),
            None
        );
        assert!(gate
            .external_address("https://example.com/", true, true, start + POPUP_GAP)
            .is_some());
    }
}
