use super::*;
use crate::path_grants::PathGrants;

fn picked(root: &Path) -> Pick {
    stage(
        &b"\x89PNG\r\n\x1a\nbody"[..],
        root,
        &"content://provider/document/image%3A123".parse().unwrap(),
        true,
        12,
    )
    .unwrap()
}

#[test]
fn token_is_one_use_bound_to_generation_and_cleared_on_switch() {
    let cache = tempfile::tempdir().unwrap();
    let grants = PathGrants::default();
    let key = grants.mobile.insert(picked(cache.path()), 4);
    assert!(key.starts_with(PREFIX));
    assert!(!key.contains("provider"));
    assert!(grants.mobile.take(&key, 5).is_err());
    assert!(grants
        .mobile
        .take("content://provider/document/image%3A123", 4)
        .is_err());
    assert!(grants.mobile.take(&key, 4).is_ok());
    assert!(grants.mobile.take(&key, 4).is_err());
    let key = grants.mobile.insert(picked(cache.path()), 4);
    grants.forget_all();
    assert!(grants.mobile.take(&key, 4).is_err());
}

#[test]
fn abandoned_picks_are_bounded_and_expire() {
    let cache = tempfile::tempdir().unwrap();
    let picks = Picks::default();
    let key = picks.insert(picked(cache.path()), 1);
    for _ in 0..MAX_PENDING {
        picks.insert(picked(cache.path()), 1);
    }
    assert!(picks.take(&key, 1).is_err());
    let key = picks.insert(picked(cache.path()), 1);
    picks.0.lock_or_recover().last_mut().unwrap().created = Instant::now() - TTL;
    assert!(picks.take(&key, 1).is_err());
    // Windows keeps delete-on-close files visible while the remaining picks are live.
    assert_eq!(picks.0.lock_or_recover().len(), MAX_PENDING - 1);
    picks.clear();
    assert_eq!(std::fs::read_dir(cache.path()).unwrap().count(), 0);
}

#[test]
fn opaque_image_uses_sniffed_extension_and_publishes_exact_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let note = root.join("note.md");
    std::fs::write(&note, b"untouched").unwrap();
    let watcher = WatcherState::new();
    let asset = publish(picked(&root), &root, &note, &watcher).unwrap();
    assert_eq!(asset.file_name, "asset.png");
    assert_eq!(asset.kind, "image");
    assert!(asset.rel_path.starts_with("assets/img_"));
    assert!(asset.rel_path.ends_with(".png"));
    assert_eq!(
        std::fs::read(asset.abs_path).unwrap(),
        b"\x89PNG\r\n\x1a\nbody"
    );
    assert_eq!(std::fs::read(note).unwrap(), b"untouched");
}

#[test]
fn provider_label_is_never_a_destination_and_size_is_enforced_without_metadata() {
    let dir = tempfile::tempdir().unwrap();
    let uri = "content://provider/document/primary%3A..%2Ffolder%2FMy%20note.txt"
        .parse()
        .unwrap();
    let source = &b"abc"[..];
    let file = stage(source, dir.path(), &uri, false, 3).unwrap();
    assert_eq!(file.display, "My note.txt");
    assert_eq!(file.extension, "txt");
    drop(file);
    assert!(stage(source, dir.path(), &uri, true, 3).is_err());
    assert!(stage(source, dir.path(), &uri, false, 2).is_err());
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn text_import_preserves_utf8_bom_and_crlf_and_rejects_bad_or_large_input() {
    let text = "\u{feff}{}\r\n";
    assert_eq!(read_text(text.as_bytes(), MAX_TEXT).unwrap(), text);
    assert!(read_text(&[0xff][..], MAX_TEXT).is_err());
    assert!(read_text(text.as_bytes(), 2).is_err());
}

#[test]
fn opaque_provider_ids_fall_back_to_a_safe_generic_name_and_extension() {
    let dir = tempfile::tempdir().unwrap();
    for (uri, display, extension) in [
        ("content://media/external/file/1234", "asset.bin", "bin"),
        (
            "content://com.android.providers.downloads/document/msf%3A42",
            "asset.bin",
            "bin",
        ),
        (
            "content://provider/document/primary%3ADownload%2Freport.PDF",
            "report.PDF",
            "pdf",
        ),
        (
            "content://provider/document/primary%3Anotes%2F..",
            "asset.bin",
            "bin",
        ),
        (
            "content://provider/document/x.%24%28id%29",
            "x.$(id)",
            "bin",
        ),
        (
            "content://provider/document/archive.tar.gz",
            "archive.tar.gz",
            "gz",
        ),
    ] {
        let file = stage(&b"abc"[..], dir.path(), &uri.parse().unwrap(), false, 3).unwrap();
        assert_eq!(
            (file.display.as_str(), file.extension.as_str()),
            (display, extension),
            "{uri}"
        );
    }
}

#[test]
fn a_documents_real_name_never_decides_where_it_is_written() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let note = root.join("note.md");
    std::fs::write(&note, b"n").unwrap();
    let uri = "content://provider/document/primary%3A..%2F..%2Fevil.txt"
        .parse()
        .unwrap();
    let file = stage(&b"abc"[..], &root, &uri, false, 3).unwrap();
    let asset = publish(file, &root, &note, &WatcherState::new()).unwrap();
    assert_eq!(asset.file_name, "evil.txt");
    assert!(Path::new(&asset.abs_path).starts_with(root.join("assets")));
    assert!(asset.rel_path.starts_with("assets/file_") && asset.rel_path.ends_with(".txt"));
}

fn named(uri: &str, name: Option<&str>, mime: Option<&str>) -> (String, String) {
    let dir = tempfile::tempdir().unwrap();
    let info = DocInfo {
        name: name.map(str::to_owned),
        mime: mime.map(str::to_owned),
    };
    let file = stage_named(
        &b"abc"[..],
        dir.path(),
        &uri.parse().unwrap(),
        false,
        3,
        &info,
    )
    .unwrap();
    (file.display, file.extension)
}

#[test]
fn display_name_beats_uri_segment_which_beats_the_opaque_fallback() {
    let opaque = "content://com.android.providers.downloads/document/msf%3A42";
    let both = "content://provider/document/primary%3ADownload%2Ffrom-uri.txt";
    let pair = |d: &str, e: &str| (d.to_owned(), e.to_owned());
    assert_eq!(
        named(opaque, Some("Quarterly report.pdf"), None),
        pair("Quarterly report.pdf", "pdf")
    );
    assert_eq!(
        named(both, Some("Real name.md"), None),
        pair("Real name.md", "md")
    );
    assert_eq!(named(both, None, None), pair("from-uri.txt", "txt"));
    assert_eq!(named(opaque, None, None), pair("asset.bin", "bin"));
    assert_eq!(
        named(opaque, Some("   "), Some("")),
        pair("asset.bin", "bin")
    );
}

#[test]
fn mime_type_only_supplies_a_missing_extension() {
    let opaque = "content://provider/document/msf%3A42";
    let pair = |d: &str, e: &str| (d.to_owned(), e.to_owned());
    assert_eq!(
        named(opaque, Some("Contract"), Some("application/pdf")),
        pair("Contract.pdf", "pdf")
    );
    assert_eq!(
        named(opaque, None, Some("text/plain")),
        pair("asset.txt", "txt")
    );
    assert_eq!(
        named(opaque, Some("a.docx"), Some("application/pdf")),
        pair("a.docx", "docx")
    );
    assert_eq!(
        named(opaque, Some("Contract"), Some("application/x-unknown")),
        pair("Contract", "bin")
    );
    assert_eq!(
        named(opaque, Some("x"), Some("text/plain; charset=utf-8")),
        pair("x.txt", "txt")
    );
}

#[test]
fn hostile_display_names_stay_inside_assets() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let note = root.join("note.md");
    std::fs::write(&note, b"n").unwrap();
    let long = format!("{}.txt", "a".repeat(400));
    for name in [
        "../x",
        "/abs/path/secret.txt",
        "..\\..\\evil.txt",
        "",
        "..",
        "a\u{0}b.txt",
        "line\nbreak.txt",
        long.as_str(),
    ] {
        let info = DocInfo {
            name: Some(name.to_owned()),
            mime: Some("text/plain".to_owned()),
        };
        let uri = "content://provider/document/msf%3A42".parse().unwrap();
        let file = stage_named(&b"abc"[..], &root, &uri, false, 3, &info).unwrap();
        assert!(!file.display.contains(['/', '\\']), "{name:?}");
        assert!(!file.display.chars().any(char::is_control), "{name:?}");
        assert!(file.display.len() <= 255, "{name:?}");
        let asset = publish(file, &root, &note, &WatcherState::new()).unwrap();
        assert!(Path::new(&asset.abs_path).starts_with(root.join("assets")));
        assert!(asset.rel_path.starts_with("assets/file_") && asset.rel_path.ends_with(".txt"));
    }
}
