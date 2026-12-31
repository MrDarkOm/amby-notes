use super::*;
use std::sync::atomic::{AtomicBool, Ordering};

fn v(value: &str) -> Version {
    Version::parse(value).unwrap()
}

const SHA_OF_ABCDEF: &str = "bef57ec7f53a6d40beb640a780a639c83bc29ac8a9816f1fc6c5c6dcd93c4721";

fn json(version: &str) -> serde_json::Value {
    serde_json::json!({
        "version": version,
        "release_tag": format!("v{version}"),
        "version_code": version_code(&v(version)).unwrap(),
        "url": format!("https://github.com/MrDarkOm/amby-notes/releases/download/v{version}/Amby_{version}_android_arm64.apk"),
        "sha256": SHA_OF_ABCDEF,
        "size": 6,
        "min_sdk": 24,
        "notes": "Notes",
    })
}

fn github() -> Source {
    Source::of(None)
}

fn parse(value: &serde_json::Value) -> Option<Feed> {
    parse_feed(value.to_string().as_bytes(), &github())
}

// The same table is checked in scripts/android-version.test.mjs: keep them equal.
#[test]
fn version_codes_match_the_release_script() {
    for (version, code) in [
        ("0.1.11-beta.1", 1_011_001),
        ("0.1.11-beta.399", 1_011_399),
        ("0.1.11-dev.1", 1_011_401),
        ("0.1.11-dev.598", 1_011_998),
        ("0.1.11", 1_011_999),
        ("0.1.12-beta.1", 1_012_001),
        ("0.2.0", 2_000_999),
        ("1.0.0", 1_000_000_999),
        ("2.99.999", 2_099_999_999),
    ] {
        assert_eq!(version_code(&v(version)), Some(code), "{version}");
    }
    for version in [
        "0.1.11-beta.400",
        "0.1.11-dev.599",
        "0.1000.0",
        "0.0.1000",
        "2.100.0",
        "3.0.0",
        "0.1.11-rc.1",
        "0.1.11+build",
    ] {
        assert_eq!(version_code(&v(version)), None, "{version}");
    }
}

const GITHUB_FEEDS: &str = "https://raw.githubusercontent.com/MrDarkOm/amby-notes/update-feed/";

fn names(source: &Source, base: &str, channel: UpdateChannel) -> Vec<String> {
    source
        .endpoints(channel)
        .iter()
        .map(|url| url.strip_prefix(base).expect("under the base").to_string())
        .collect()
}

#[test]
fn every_channel_reads_only_its_fixed_feeds_in_the_desktop_order() {
    let names = |channel| names(&github(), GITHUB_FEEDS, channel);
    assert_eq!(names(UpdateChannel::Stable), ["android-stable.json"]);
    assert_eq!(
        names(UpdateChannel::Beta),
        ["android-beta.json", "android-stable.json"]
    );
    assert_eq!(
        names(UpdateChannel::Dev),
        [
            "android-dev.json",
            "android-beta.json",
            "android-stable.json"
        ]
    );
}

#[test]
fn a_normal_build_has_the_github_addresses() {
    let source = Source::current();
    assert!(!source.is_test());
    assert!(source.https_only);
    assert_eq!(
        source.downloads,
        "https://github.com/MrDarkOm/amby-notes/releases/download/"
    );
    assert_eq!(
        names(&source, GITHUB_FEEDS, UpdateChannel::Stable),
        ["android-stable.json"]
    );
}

#[test]
fn a_test_build_may_point_at_https_or_loopback_http_only() {
    for base in [
        "https://test.example/amby",
        "http://127.0.0.1:8000",
        "http://localhost:8000/",
        "http://[::1]:8000",
    ] {
        let source = Source::of(Some(base));
        assert!(source.is_test(), "{base}");
        assert_eq!(source.https_only, base.starts_with("https:"), "{base}");
        let root = format!("{}/", base.trim_end_matches('/'));
        assert_eq!(source.downloads, root);
        assert_eq!(
            names(&source, &root, UpdateChannel::Stable),
            ["android-stable.json"]
        );
        let mut feed = json("0.1.11");
        feed["url"] = format!("{root}v0.1.11/a.apk").into();
        assert!(parse_feed(feed.to_string().as_bytes(), &source).is_some());
        assert!(parse(&feed).is_none());
    }
    for base in [
        "",
        "http://192.168.1.2:8000",
        "http://test.example",
        "http://127.0.0.1.example",
        "ftp://127.0.0.1",
        "https://u@test.example",
        "https://test.example/?a=1",
        "https://test.example/#a",
        "not a url",
    ] {
        assert!(!Source::of(Some(base)).is_test(), "{base}");
    }
}

#[test]
fn a_well_formed_feed_is_read() {
    let feed = parse(&json("0.1.11-beta.1")).unwrap();
    assert_eq!(feed.version, "0.1.11-beta.1");
    assert_eq!(feed.size, 6);
}

#[test]
fn a_feed_that_is_not_exactly_right_is_refused() {
    let tag = "https://github.com/MrDarkOm/amby-notes/releases/download/v0.1.11/";
    let cases: Vec<(&str, serde_json::Value)> = vec![
        ("version", "0.1.011".into()),
        ("version", "0.1.11+x".into()),
        ("release_tag", "v0.1.10".into()),
        ("version_code", 1.into()),
        (
            "url",
            format!("http://github.com{}", "/MrDarkOm/amby-notes/a.apk").into(),
        ),
        (
            "url",
            "https://evil.example/MrDarkOm/amby-notes/releases/download/v0.1.11/a.apk".into(),
        ),
        (
            "url",
            "https://github.com/Other/amby-notes/releases/download/v0.1.11/a.apk".into(),
        ),
        (
            "url",
            "https://github.com/MrDarkOm/amby-notes/releases/download/v0.1.10/a.apk".into(),
        ),
        ("url", format!("{tag}../v0.1.10/a.apk").into()),
        ("url", format!("{tag}a/b.apk").into()),
        ("url", format!("{tag}a.apk?x=1").into()),
        ("url", format!("{tag}a.apk#x").into()),
        ("url", format!("{tag}a.zip").into()),
        (
            "url",
            "https://u@github.com/MrDarkOm/amby-notes/releases/download/v0.1.11/a.apk".into(),
        ),
        ("sha256", "AB".repeat(32).into()),
        ("sha256", "ab".into()),
        ("size", 0.into()),
        ("size", (MAX_APK_BYTES + 1).into()),
        ("size", "6".into()),
        ("min_sdk", 0.into()),
        ("notes", "x".repeat(MAX_NOTES_BYTES + 1).into()),
    ];
    for (field, value) in cases {
        let mut feed = json("0.1.11");
        feed[field] = value.clone();
        assert!(parse(&feed).is_none(), "{field}={value}");
    }
    let mut missing = json("0.1.11");
    missing.as_object_mut().unwrap().remove("sha256");
    assert!(parse(&missing).is_none());
    let mut padded = json("0.1.11").to_string();
    padded.push_str(&" ".repeat(MAX_FEED_BYTES));
    assert!(parse_feed(padded.as_bytes(), &github()).is_none());
}

#[test]
fn a_field_of_a_newer_release_does_not_stop_old_apps() {
    let mut feed = json("0.1.11");
    feed["rollout"] = serde_json::json!({ "percent": 10 });
    assert_eq!(parse(&feed).unwrap().version, "0.1.11");
}

#[test]
fn only_a_newer_release_of_the_channel_for_this_device_is_offered() {
    let offered = |remote: &str, current: &str, channel| {
        offers(&parse(&json(remote)).unwrap(), &v(current), channel, 30)
    };
    assert!(offered("0.1.11", "0.1.11-beta.1", UpdateChannel::Stable));
    assert!(offered("0.1.11-dev.1", "0.1.11-beta.9", UpdateChannel::Dev));
    assert!(!offered(
        "0.1.11-dev.1",
        "0.1.11-beta.9",
        UpdateChannel::Beta
    ));
    assert!(!offered("0.1.12-beta.1", "0.1.11", UpdateChannel::Stable));
    assert!(!offered("0.1.11", "0.1.11", UpdateChannel::Dev));
    assert!(!offered("0.1.10", "0.1.11", UpdateChannel::Dev));
    let newer = parse(&json("0.1.12")).unwrap();
    assert!(!offers(&newer, &v("0.1.11"), UpdateChannel::Stable, 23));
}

#[tokio::test]
async fn a_failed_or_broken_feed_falls_back_and_a_valid_one_ends_the_check() {
    let run = |bodies: Vec<Option<String>>| async move {
        let mut bodies = bodies.into_iter();
        let mut asked = 0;
        let source = github();
        let found = first_offer(&source, UpdateChannel::Dev, &v("0.1.11"), 30, |_| {
            asked += 1;
            let body = bodies.next().flatten();
            async move { body.map(String::into_bytes) }
        })
        .await;
        (found.map(|feed| feed.map(|feed| feed.version)), asked)
    };
    let newer = json("0.1.12").to_string();
    assert_eq!(
        run(vec![None, Some("{}".into()), Some(newer.clone())]).await,
        (Ok(Some("0.1.12".into())), 3)
    );
    assert_eq!(
        run(vec![Some(json("0.1.10").to_string()), Some(newer)]).await,
        (Ok(None), 1)
    );
    assert_eq!(run(vec![None, None, None]).await, (Err(()), 3));
}

fn chunks(parts: &[&'static str]) -> impl futures_util::Stream<Item = Result<Vec<u8>, ()>> + Unpin {
    futures_util::stream::iter(
        parts
            .iter()
            .map(|part| Ok(part.as_bytes().to_vec()))
            .collect::<Vec<_>>(),
    )
}

async fn download(
    parts: &[&'static str],
    size: u64,
    cancel: &AtomicBool,
    allow_mobile_data: bool,
    metered_after: usize,
) -> (Result<(), DownloadError>, Vec<u64>) {
    let mut out = Vec::new();
    let mut seen = Vec::new();
    let mut asked = 0;
    let result = receive(
        chunks(parts),
        &mut out,
        size,
        SHA_OF_ABCDEF,
        cancel,
        || {
            asked += 1;
            may_download(allow_mobile_data, asked > metered_after)
        },
        |received| seen.push(received),
    )
    .await;
    (result, seen)
}

#[test]
fn mobile_data_is_used_only_with_the_switch_on() {
    assert!(may_download(false, false));
    assert!(!may_download(false, true));
    assert!(may_download(true, true));
    assert!(may_download(true, false));
}

#[tokio::test]
async fn a_complete_download_with_the_right_hash_is_accepted() {
    let cancel = AtomicBool::new(false);
    let (result, seen) = download(&["abc", "def"], 6, &cancel, false, 99).await;
    assert_eq!(result, Ok(()));
    assert_eq!(seen, [3, 6]);
}

#[tokio::test]
async fn a_wrong_size_hash_or_a_cancel_stops_the_download() {
    let cancel = AtomicBool::new(false);
    let mismatch = Err(DownloadError::Mismatch);
    assert_eq!(download(&["abc"], 6, &cancel, false, 99).await.0, mismatch);
    assert_eq!(
        download(&["abc", "defg"], 6, &cancel, false, 99).await.0,
        mismatch
    );
    assert_eq!(
        download(&["abc", "deX"], 6, &cancel, false, 99).await.0,
        mismatch
    );
    cancel.store(true, Ordering::SeqCst);
    assert_eq!(
        download(&["abc", "def"], 6, &cancel, false, 99).await.0,
        Err(DownloadError::Cancelled)
    );
}

#[tokio::test]
async fn a_network_that_becomes_metered_stops_the_download_unless_allowed() {
    let cancel = AtomicBool::new(false);
    let (result, seen) = download(&["abc", "def"], 6, &cancel, false, 1).await;
    assert_eq!(result, Err(DownloadError::Metered));
    assert_eq!(seen, [3]);
    assert_eq!(
        download(&["abc", "def"], 6, &cancel, true, 1).await.0,
        Ok(())
    );
}

#[tokio::test]
async fn a_broken_connection_is_a_failed_download() {
    let cancel = AtomicBool::new(false);
    let parts: Vec<Result<Vec<u8>, ()>> = vec![Ok(b"abc".to_vec()), Err(())];
    let result = receive(
        futures_util::stream::iter(parts),
        &mut Vec::new(),
        6,
        SHA_OF_ABCDEF,
        &cancel,
        || true,
        |_| {},
    )
    .await;
    assert_eq!(result, Err(DownloadError::Failed));
}

#[test]
fn a_finished_file_is_reused_only_when_it_is_whole_and_old_ones_are_removed() {
    let dir = tempfile::tempdir().unwrap();
    let keep = dir.path().join("Amby_0.1.12.apk");
    std::fs::write(&keep, "abcdef").unwrap();
    std::fs::write(dir.path().join("Amby_0.1.11.apk"), "old").unwrap();
    std::fs::write(dir.path().join("Amby_0.1.12.apk.part"), "half").unwrap();
    assert!(is_complete(&keep, 6, SHA_OF_ABCDEF));
    assert!(!is_complete(&keep, 5, SHA_OF_ABCDEF));
    assert!(!is_complete(&dir.path().join("missing"), 6, SHA_OF_ABCDEF));
    remove_downloads(dir.path(), Some("Amby_0.1.12.apk"));
    let left: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect();
    assert_eq!(left, ["Amby_0.1.12.apk"]);
    remove_downloads(dir.path(), None);
    assert!(!keep.exists());
}

#[tokio::test]
async fn the_network_is_asked_away_from_the_async_worker() {
    let metered = std::sync::Arc::new(AtomicBool::new(false));
    let worker = std::thread::current().id();
    let elsewhere = std::sync::Arc::new(AtomicBool::new(false));
    let seen = elsewhere.clone();
    let watch = watch_network(metered.clone(), Duration::from_millis(5), move || {
        seen.store(std::thread::current().id() != worker, Ordering::SeqCst);
        true
    });
    let noticed = async {
        while !metered.load(Ordering::SeqCst) {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    };
    tokio::select! {
        () = watch => unreachable!("the watch never ends by itself"),
        result = tokio::time::timeout(Duration::from_secs(5), noticed) => result.unwrap(),
    }
    assert!(elsewhere.load(Ordering::SeqCst));
}

/// Set at build time or not, the variable changes nothing without the feature.
#[cfg(not(feature = "android-test-feed"))]
#[test]
fn an_ordinary_build_reads_github_only() {
    let source = Source::current();
    assert!(!source.is_test() && source.https_only);
    assert_eq!(source.feeds, GITHUB_FEEDS);
    assert_eq!(source.downloads, GITHUB_DOWNLOADS);
}
