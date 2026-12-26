//! Updates of the Android app (docs/update-system.md, "Android"): the feed, what may be offered and
//! the checked download. Everything here runs on any host; Android itself is behind `device.rs`.
//! JavaScript chooses a channel and nothing else: addresses, versions and files stay native.
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures_util::{Stream, StreamExt};
use semver::Version;
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::release_identity::release_kind;
use crate::updater::{allowed_update_for_bundle, UpdateChannel};

pub(crate) mod commands;
mod device;

const MAX_FEED_BYTES: usize = 64 * 1024;
const MAX_NOTES_BYTES: usize = 16 * 1024;
const MAX_APK_BYTES: u64 = 300 * 1024 * 1024;
const MAX_VERSION_CODE: u64 = 2_100_000_000;
const GITHUB_FEEDS: &str = "https://raw.githubusercontent.com/MrDarkOm/amby-notes/update-feed/";
const GITHUB_DOWNLOADS: &str = "https://github.com/MrDarkOm/amby-notes/releases/download/";
/// For tests on a device only, and only when set while the app is built: a base that serves both
/// `android-<channel>.json` and `<tag>/<file>.apk`. The variable alone does nothing: the build also
/// needs the `android-test-feed` feature.
const TEST_FEED: Option<&str> = if cfg!(feature = "android-test-feed") {
    option_env!("AMBY_ANDROID_TEST_FEED")
} else {
    None
};

/// Where the feeds are read and where an APK may come from.
pub(crate) struct Source {
    feeds: String,
    downloads: String,
    https_only: bool,
}

impl Source {
    fn current() -> Self {
        Self::of(TEST_FEED)
    }

    /// A test base is honoured over HTTPS, or over HTTP on the loopback interface; anything else
    /// leaves the GitHub addresses.
    fn of(test: Option<&str>) -> Self {
        if let Some((base, https_only)) = test.and_then(test_base) {
            return Self {
                feeds: base.clone(),
                downloads: base,
                https_only,
            };
        }
        Self {
            feeds: GITHUB_FEEDS.into(),
            downloads: GITHUB_DOWNLOADS.into(),
            https_only: true,
        }
    }

    fn is_test(&self) -> bool {
        self.feeds != GITHUB_FEEDS
    }

    fn endpoints(&self, channel: UpdateChannel) -> Vec<String> {
        let channels: &[&str] = match channel {
            UpdateChannel::Dev => &["dev", "beta", "stable"],
            UpdateChannel::Beta => &["beta", "stable"],
            UpdateChannel::Stable => &["stable"],
        };
        channels
            .iter()
            .map(|name| format!("{}android-{name}.json", self.feeds))
            .collect()
    }
}

/// The base with one trailing slash, and whether it is HTTPS.
fn test_base(value: &str) -> Option<(String, bool)> {
    let url = url::Url::parse(value).ok()?;
    let loopback = match url.host()? {
        url::Host::Domain(name) => name == "localhost",
        url::Host::Ipv4(address) => address.is_loopback(),
        url::Host::Ipv6(address) => address.is_loopback(),
    };
    let https = url.scheme() == "https";
    let plain = url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none();
    (plain && (https || (url.scheme() == "http" && loopback)))
        .then(|| (format!("{}/", url.as_str().trim_end_matches('/')), https))
}

/// Say in the log that this build does not look for updates where a released one does.
pub(crate) fn warn_if_test_build() {
    if TEST_FEED.is_some() {
        let honoured = Source::current().is_test();
        tracing::warn!(event = "android_update_test_feed", honoured);
    }
}

/// The fields of `android-<channel>.json` this app knows. A later release may add more: they are
/// ignored, so that installed apps keep updating.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Feed {
    version: String,
    release_tag: String,
    version_code: u64,
    url: String,
    sha256: String,
    size: u64,
    min_sdk: u32,
    notes: String,
}

/// `(major*1000000 + minor*1000 + patch)*1000 + n`; the twin of scripts/android-version.mjs.
fn version_code(version: &Version) -> Option<u64> {
    if version.minor > 999 || version.patch > 999 || !version.build.is_empty() {
        return None;
    }
    let sequence = || version.pre.as_str().split_once('.')?.1.parse::<u64>().ok();
    let n = match release_kind(version)? {
        "" => 999,
        "beta" => sequence().filter(|k| *k <= 399)?,
        "dev" => sequence().filter(|k| *k <= 598)? + 400,
        _ => return None,
    };
    let code = version
        .major
        .checked_mul(1_000_000)?
        .checked_add(version.minor * 1000 + version.patch)?
        .checked_mul(1000)?
        .checked_add(n)?;
    (code <= MAX_VERSION_CODE).then_some(code)
}

/// An APK of exactly this release of this repository: one plain file name under its tag.
fn is_release_apk(url: &str, tag: &str, downloads: &str) -> bool {
    url.strip_prefix(downloads)
        .and_then(|rest| rest.strip_prefix(tag))
        .and_then(|rest| rest.strip_prefix('/'))
        .is_some_and(|name| {
            name.ends_with(".apk")
                && name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        })
}

fn parse_feed(bytes: &[u8], source: &Source) -> Option<Feed> {
    if bytes.len() > MAX_FEED_BYTES {
        return None;
    }
    let feed: Feed = serde_json::from_slice(bytes).ok()?;
    let version = Version::parse(&feed.version).ok()?;
    let valid = version.to_string() == feed.version
        && feed.release_tag == format!("v{}", feed.version)
        && version_code(&version) == Some(feed.version_code)
        && is_release_apk(&feed.url, &feed.release_tag, &source.downloads)
        && feed.sha256.len() == 64
        && feed
            .sha256
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        && (1..=MAX_APK_BYTES).contains(&feed.size)
        && (1..=1000).contains(&feed.min_sdk)
        && feed.notes.len() <= MAX_NOTES_BYTES;
    valid.then_some(feed)
}

/// The channel rules of the desktop updater, and a device that can run the release.
fn offers(feed: &Feed, current: &Version, channel: UpdateChannel, sdk: u32) -> bool {
    feed.min_sdk <= sdk
        && Version::parse(&feed.version)
            .is_ok_and(|remote| allowed_update_for_bundle(current, &remote, channel, None))
}

/// The first feed that can be read decides; an unreachable or broken one gives way to the next.
async fn first_offer<F, Fut>(
    source: &Source,
    channel: UpdateChannel,
    current: &Version,
    sdk: u32,
    mut fetch: F,
) -> Result<Option<Feed>, ()>
where
    F: FnMut(String) -> Fut,
    Fut: std::future::Future<Output = Option<Vec<u8>>>,
{
    for url in source.endpoints(channel) {
        let body = fetch(url).await;
        if let Some(feed) = body.and_then(|body| parse_feed(&body, source)) {
            return Ok(Some(feed).filter(|feed| offers(feed, current, channel, sdk)));
        }
    }
    Err(())
}

/// Mobile data is used only when the person has switched it on.
fn may_download(allow_mobile_data: bool, metered: bool) -> bool {
    allow_mobile_data || !metered
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DownloadError {
    Metered,
    Cancelled,
    /// The connection broke.
    Failed,
    /// The bytes are not the ones the feed names.
    Mismatch,
    /// The file could not be written.
    Storage,
}

impl DownloadError {
    fn code(self) -> &'static str {
        match self {
            Self::Metered => "metered_network",
            Self::Cancelled => "cancelled",
            Self::Failed => "download_failed",
            Self::Mismatch => "download_mismatch",
            Self::Storage => "storage",
        }
    }
}

/// Ask about the network every `every` on a blocking thread, because the answer comes from Android,
/// and raise `metered` when it says so. Never returns: it is dropped with the download.
async fn watch_network(
    metered: Arc<AtomicBool>,
    every: Duration,
    query: impl Fn() -> bool + Send + Sync + 'static,
) {
    let query = Arc::new(query);
    loop {
        tokio::time::sleep(every).await;
        let asked = query.clone();
        // A question that could not be asked counts as metered.
        if tokio::task::spawn_blocking(move || asked())
            .await
            .unwrap_or(true)
        {
            metered.store(true, Ordering::SeqCst);
        }
    }
}

fn hex_digest(hasher: Sha256) -> String {
    hex::encode(hasher.finalize())
}

/// Write the stream into `out`, never more than `size` bytes, and check the hash at the end.
/// `allowed` is asked before every piece; `cancel` is also noticed while nothing arrives.
async fn receive<S, B, E>(
    mut stream: S,
    out: &mut impl Write,
    size: u64,
    sha256: &str,
    cancel: &AtomicBool,
    mut allowed: impl FnMut() -> bool,
    mut progress: impl FnMut(u64),
) -> Result<(), DownloadError>
where
    S: Stream<Item = Result<B, E>> + Unpin,
    B: AsRef<[u8]>,
{
    let mut hasher = Sha256::new();
    let mut received = 0u64;
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err(DownloadError::Cancelled);
        }
        if !allowed() {
            return Err(DownloadError::Metered);
        }
        let Ok(next) = tokio::time::timeout(Duration::from_millis(250), stream.next()).await else {
            continue;
        };
        let Some(chunk) = next else { break };
        let chunk = chunk.map_err(|_| DownloadError::Failed)?;
        let bytes = chunk.as_ref();
        received += bytes.len() as u64;
        if received > size {
            return Err(DownloadError::Mismatch);
        }
        out.write_all(bytes).map_err(|_| DownloadError::Storage)?;
        hasher.update(bytes);
        progress(received);
    }
    if received != size || hex_digest(hasher) != sha256 {
        return Err(DownloadError::Mismatch);
    }
    Ok(())
}

fn is_complete(path: &Path, size: u64, sha256: &str) -> bool {
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    if file.metadata().map_or(true, |meta| meta.len() != size) {
        return false;
    }
    let mut hasher = Sha256::new();
    std::io::copy(&mut file, &mut hasher).is_ok() && hex_digest(hasher) == sha256
}

/// Remove every downloaded file but `keep`. The folder is a private cache: a failure only wastes space.
fn remove_downloads(dir: &Path, keep: Option<&str>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if keep.is_none_or(|keep| entry.file_name() != keep) {
            if let Err(error) = std::fs::remove_file(entry.path()) {
                tracing::warn!(event = "android_update_cleanup_failed", error = %error.kind());
            }
        }
    }
}

#[cfg(test)]
mod tests;
