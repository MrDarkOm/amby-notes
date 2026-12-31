use std::path::{Path, PathBuf};

use tauri::http::{header, Request, Response, StatusCode};

use super::answer;
use crate::vault_context::VaultContext;

const PNG: &[u8] = b"\x89PNG\r\n\x1a\nimage";

fn folder() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    (dir, root)
}

fn put(root: &Path, relative: &str, bytes: &[u8]) -> PathBuf {
    let path = relative
        .split('/')
        .fold(root.to_owned(), |path, part| path.join(part));
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, bytes).unwrap();
    path
}

fn open(context: &VaultContext, root: &Path) {
    context
        .activate(root.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();
}

fn request(path: &str) -> tauri::http::request::Builder {
    let encoded = percent_encoding::utf8_percent_encode(path, percent_encoding::NON_ALPHANUMERIC);
    Request::builder().uri(format!("asset://localhost/{encoded}"))
}

fn ask(context: &VaultContext, path: &str) -> Response<Vec<u8>> {
    let request = request(path).body(Vec::new()).unwrap();
    answer("main", &request, context, None, &[])
}

fn status(context: &VaultContext, path: &Path) -> StatusCode {
    ask(context, path.to_str().unwrap()).status()
}

#[test]
fn serves_a_file_of_the_open_vault() {
    let (_dir, root) = folder();
    let image = put(&root, "assets/photo one.png", PNG);
    let context = VaultContext::new();
    open(&context, &root);

    let response = ask(&context, image.to_str().unwrap());

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
    assert_eq!(response.body(), PNG);
}

/// The renderer turns every `\\` of the verbatim vault path into `/` before it joins an address.
#[test]
fn serves_a_path_joined_with_forward_slashes() {
    let (_dir, root) = folder();
    put(&root, "note/assets/photo.png", PNG);
    let context = VaultContext::new();
    open(&context, &root);

    let joined = format!("{}/note/./assets/photo.png", root.to_str().unwrap()).replace('\\', "/");

    assert_eq!(ask(&context, &joined).status(), StatusCode::OK);
}

#[test]
fn drops_access_to_a_vault_that_is_no_longer_open() {
    let (_first, first) = folder();
    let (_second, second) = folder();
    let old = put(&first, "assets/old.png", PNG);
    let new = put(&second, "assets/new.png", PNG);
    let context = VaultContext::new();
    assert_eq!(status(&context, &old), StatusCode::FORBIDDEN);

    open(&context, &first);
    assert_eq!(status(&context, &old), StatusCode::OK);

    open(&context, &second);
    assert_eq!(status(&context, &old), StatusCode::FORBIDDEN);
    assert_eq!(status(&context, &new), StatusCode::OK);

    let gate = context.mutation_gate.lock().unwrap();
    context.close_under_gate(&gate);
    assert_eq!(status(&context, &new), StatusCode::FORBIDDEN);
}

#[test]
fn does_not_serve_amby_data() {
    let (_dir, root) = folder();
    let context = VaultContext::new();
    open(&context, &root);

    for relative in [
        ".amby/history/note.png",
        ".amby/recovery/draft.md",
        ".amby/icon-images/icon.png",
        ".amby/archive/notes/secret.md",
        ".amby/loose.png",
        ".amby/archive/notes/.amby/inner.png",
        "nested/.amby/archive/inner.png",
        ".AMBY/trash/upper.png",
    ] {
        let path = put(&root, relative, PNG);
        assert_eq!(status(&context, &path), StatusCode::FORBIDDEN, "{relative}");
    }
}

#[test]
fn serves_the_images_of_an_archived_item() {
    let (_dir, root) = folder();
    let context = VaultContext::new();
    open(&context, &root);

    for relative in [
        ".amby/archive/photo.png",
        ".amby/archive/assets/photo.png",
        ".amby/archive/folder/note/assets/photo.JPG",
    ] {
        let path = put(&root, relative, PNG);
        assert_eq!(status(&context, &path), StatusCode::OK, "{relative}");
    }
}

/// Unix never served dot names; Windows users may keep their pictures in such folders.
#[test]
fn keeps_the_platform_rule_for_other_dot_folders() {
    let (_dir, root) = folder();
    let image = put(&root, ".attachments/photo.png", PNG);
    let context = VaultContext::new();
    open(&context, &root);

    let expected = if cfg!(windows) {
        StatusCode::OK
    } else {
        StatusCode::FORBIDDEN
    };
    assert_eq!(status(&context, &image), expected);
}

#[test]
fn refuses_paths_that_leave_the_vault() {
    let (_dir, root) = folder();
    let (_other, other) = folder();
    let outside = put(&other, "secret.png", PNG);
    put(&root, "assets/photo.png", PNG);
    let context = VaultContext::new();
    open(&context, &root);

    assert_eq!(status(&context, &outside), StatusCode::FORBIDDEN);
    let through_parent = format!("{}/assets/../assets/photo.png", root.to_str().unwrap());
    assert_eq!(
        ask(&context, &through_parent).status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        ask(&context, "assets/photo.png").status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(status(&context, &root), StatusCode::NOT_FOUND);
    assert_eq!(
        status(&context, &root.join("assets").join("missing.png")),
        StatusCode::NOT_FOUND
    );
}

/// The canonical target decides, so a link cannot open what its own path would not.
#[cfg(unix)]
#[test]
fn judges_a_link_by_its_target() {
    let (_dir, root) = folder();
    let (_other, other) = folder();
    let outside = put(&other, "secret.png", PNG);
    let internal = put(&root, ".amby/history/kept.png", PNG);
    std::os::unix::fs::symlink(&outside, root.join("out.png")).unwrap();
    std::os::unix::fs::symlink(&internal, root.join("in.png")).unwrap();
    let context = VaultContext::new();
    open(&context, &root);

    std::os::unix::fs::symlink(other.join("absent.png"), root.join("dangling.png")).unwrap();

    // Nothing tells whether the target exists, or what it is.
    for link in ["out.png", "in.png", "dangling.png"] {
        assert_eq!(
            status(&context, &root.join(link)),
            StatusCode::NOT_FOUND,
            "{link}"
        );
    }
}

#[test]
fn serves_installed_module_files_without_an_open_vault() {
    let (_dir, modules) = folder();
    let file = put(&modules, "example/icon.png", PNG);
    let context = VaultContext::new();
    let request = request(file.to_str().unwrap()).body(Vec::new()).unwrap();

    let response = answer("main", &request, &context, Some(&modules), &[]);

    assert_eq!(response.status(), StatusCode::OK);
}

#[test]
fn answers_only_the_windows_of_the_application() {
    let (_dir, root) = folder();
    let image = put(&root, "photo.png", PNG);
    let context = VaultContext::new();
    open(&context, &root);
    let request = request(image.to_str().unwrap()).body(Vec::new()).unwrap();

    for (label, expected) in [
        ("main", StatusCode::OK),
        ("note-01", StatusCode::OK),
        ("web-tab-01", StatusCode::FORBIDDEN),
    ] {
        let response = answer(label, &request, &context, None, &[]);
        assert_eq!(response.status(), expected, "{label}");
    }
}

#[test]
fn allows_cross_origin_reads_only_to_the_application() {
    let (_dir, root) = folder();
    let image = put(&root, "photo.png", PNG);
    let context = VaultContext::new();
    open(&context, &root);
    let own = ["tauri://localhost".to_owned()];

    for (origin, allowed) in [("tauri://localhost", true), ("https://example.test", false)] {
        let request = request(image.to_str().unwrap())
            .header(header::ORIGIN, origin)
            .body(Vec::new())
            .unwrap();
        let response = answer("main", &request, &context, None, &own);
        assert_eq!(
            response
                .headers()
                .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN),
            allowed,
            "{origin}"
        );
    }
}

/// Audio and video players read in pieces.
#[test]
fn serves_byte_ranges() {
    let (_dir, root) = folder();
    let file = put(&root, "sound.bin", b"0123456789");
    let context = VaultContext::new();
    open(&context, &root);
    let ranged = |range: &str| {
        let request = request(file.to_str().unwrap())
            .header(header::RANGE, range)
            .body(Vec::new())
            .unwrap();
        answer("main", &request, &context, None, &[])
    };

    for (range, body, content_range) in [
        ("bytes=2-5", "2345", "bytes 2-5/10"),
        ("bytes=7-", "789", "bytes 7-9/10"),
        ("bytes=-3", "789", "bytes 7-9/10"),
        ("bytes=8-100", "89", "bytes 8-9/10"),
    ] {
        let response = ranged(range);
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT, "{range}");
        assert_eq!(response.body(), body.as_bytes(), "{range}");
        assert_eq!(response.headers()[header::CONTENT_RANGE], content_range);
        assert_eq!(response.headers()[header::ACCEPT_RANGES], "bytes");
    }
    assert_eq!(
        ranged("bytes=20-").status(),
        StatusCode::RANGE_NOT_SATISFIABLE
    );
    // Several ranges may be answered with the whole file.
    assert_eq!(ranged("bytes=0-1,4-5").status(), StatusCode::OK);
}

#[test]
fn a_head_request_has_no_body() {
    let (_dir, root) = folder();
    let file = put(&root, "photo.png", PNG);
    let context = VaultContext::new();
    open(&context, &root);
    let request = request(file.to_str().unwrap())
        .method("HEAD")
        .body(Vec::new())
        .unwrap();

    let response = answer("main", &request, &context, None, &[]);

    assert!(response.body().is_empty());
    assert_eq!(
        response.headers()[header::CONTENT_LENGTH],
        PNG.len().to_string().as_str()
    );
}

/// No filesystem call is made for them: existing and missing ones answer alike, and a network
/// or device path is never opened.
#[test]
fn refuses_outside_paths_without_looking_at_them() {
    let (_dir, root) = folder();
    let (_other, other) = folder();
    let present = put(&other, "present.png", PNG);
    let context = VaultContext::new();
    open(&context, &root);

    for path in [
        present.clone(),
        other.join("absent.png"),
        present.join("below.png"),
        PathBuf::from("//attacker.invalid/share/a.png"),
        PathBuf::from("//./pipe/amby"),
        PathBuf::from("//?/GLOBALROOT/Device/a.png"),
    ] {
        assert_eq!(status(&context, &path), StatusCode::FORBIDDEN, "{path:?}");
    }
}

#[test]
fn hidden_data_answers_alike_whether_it_exists() {
    let (_dir, root) = folder();
    put(&root, ".amby/sync/state.db", PNG);
    let context = VaultContext::new();
    open(&context, &root);

    for name in ["state.db", "absent.db"] {
        let path = root.join(".amby").join("sync").join(name);
        assert_eq!(status(&context, &path), StatusCode::FORBIDDEN, "{name}");
    }
}

#[test]
fn an_archived_picture_is_typed_by_its_name() {
    let (_dir, root) = folder();
    let page = put(
        &root,
        ".amby/archive/page.png",
        b"<!DOCTYPE html><html></html>",
    );
    let drawing = put(
        &root,
        ".amby/archive/drawing.svg",
        b"<?xml version='1.0'?><svg/>",
    );
    let context = VaultContext::new();
    open(&context, &root);

    for (file, expected) in [(page, "image/png"), (drawing, "image/svg+xml")] {
        let response = ask(&context, file.to_str().unwrap());
        assert_eq!(response.headers()[header::CONTENT_TYPE], expected);
        assert_eq!(
            response.headers()[header::X_CONTENT_TYPE_OPTIONS],
            "nosniff"
        );
    }
}

#[test]
fn keeps_the_module_bookkeeping_to_itself() {
    let (_dir, modules) = folder();
    let context = VaultContext::new();

    for relative in ["versions.json", ".staging/01/main.js", "example/.hidden"] {
        let file = put(&modules, relative, PNG);
        let request = request(file.to_str().unwrap()).body(Vec::new()).unwrap();
        let response = answer("main", &request, &context, Some(&modules), &[]);
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{relative}");
    }
}

/// The application data folder may be reached through a link, and Rust hands out that spelling.
#[cfg(unix)]
#[test]
fn accepts_the_modules_root_as_it_is_spelled() {
    let (_dir, root) = folder();
    put(&root, "real/example/icon.png", PNG);
    std::os::unix::fs::symlink(root.join("real"), root.join("linked")).unwrap();
    let context = VaultContext::new();
    let spelled = root.join("linked");

    for file in [
        spelled.join("example/icon.png"),
        root.join("real/example/icon.png"),
    ] {
        let request = request(file.to_str().unwrap()).body(Vec::new()).unwrap();
        let response = answer("main", &request, &context, Some(&spelled), &[]);
        assert_eq!(response.status(), StatusCode::OK, "{file:?}");
    }
}

fn send(
    context: &VaultContext,
    method: &str,
    path: &Path,
    range: Option<&str>,
) -> Response<Vec<u8>> {
    let mut request = request(path.to_str().unwrap())
        .method(method)
        .header(header::ORIGIN, "tauri://localhost");
    if let Some(range) = range {
        request = request.header(header::RANGE, range);
    }
    let request = request.body(Vec::new()).unwrap();
    let own = ["tauri://localhost".to_owned()];
    answer("main", &request, context, None, &own)
}

#[test]
fn never_reads_a_large_file_whole() {
    let (_dir, root) = folder();
    let film = root.join("film.mp4");
    let length = super::MAX_WHOLE + 1;
    std::fs::File::create(&film)
        .unwrap()
        .set_len(length)
        .unwrap();
    let context = VaultContext::new();
    open(&context, &root);

    for range in [None, Some("bytes=0-1,4-5")] {
        let response = send(&context, "GET", &film, range);
        assert_eq!(
            response.status(),
            StatusCode::PAYLOAD_TOO_LARGE,
            "{range:?}"
        );
        assert!(response.body().is_empty());
        assert_eq!(response.headers()[header::ACCEPT_RANGES], "bytes");
    }
    let head = send(&context, "HEAD", &film, None);
    assert_eq!(head.status(), StatusCode::OK);
    assert_eq!(
        head.headers()[header::CONTENT_LENGTH],
        length.to_string().as_str()
    );
    let piece = send(&context, "GET", &film, Some("bytes=0-"));
    assert_eq!(piece.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(piece.body().len() as u64, super::MAX_RANGE);
}

#[test]
fn says_that_it_serves_ranges() {
    let (_dir, root) = folder();
    let file = put(&root, "sound.bin", b"0123456789");
    let context = VaultContext::new();
    open(&context, &root);

    for method in ["GET", "HEAD"] {
        let response = send(&context, method, &file, None);
        assert_eq!(
            response.headers()[header::ACCEPT_RANGES],
            "bytes",
            "{method}"
        );
    }
}

#[test]
fn a_head_request_ignores_the_range() {
    let (_dir, root) = folder();
    let file = put(&root, "sound.bin", b"0123456789");
    let context = VaultContext::new();
    open(&context, &root);

    let response = send(&context, "HEAD", &file, Some("bytes=0-3"));

    assert_eq!(response.status(), StatusCode::OK);
    assert!(response.body().is_empty());
    assert_eq!(response.headers()[header::CONTENT_LENGTH], "10");
}

#[test]
fn refuses_other_methods_and_answers_a_preflight() {
    let (_dir, root) = folder();
    let file = put(&root, "sound.bin", b"0123456789");
    let context = VaultContext::new();
    open(&context, &root);

    for method in ["POST", "PUT", "DELETE"] {
        let response = send(&context, method, &file, None);
        assert_eq!(
            response.status(),
            StatusCode::METHOD_NOT_ALLOWED,
            "{method}"
        );
        assert!(response.body().is_empty());
    }
    let preflight = send(&context, "OPTIONS", &file, None);
    assert_eq!(preflight.status(), StatusCode::NO_CONTENT);
    assert!(preflight.body().is_empty());
    let headers = preflight.headers();
    assert_eq!(headers[header::ACCESS_CONTROL_ALLOW_METHODS], "GET, HEAD");
    assert_eq!(headers[header::ACCESS_CONTROL_ALLOW_HEADERS], "range");
}

/// The file may get shorter after its length was read.
#[test]
fn a_range_names_the_bytes_that_were_sent() {
    let mut shortened = std::io::Cursor::new(vec![7_u8; 600]);
    let reply = tauri::http::Response::builder;

    let response = super::partial(reply(), &mut shortened, 500, 999).unwrap();

    assert_eq!(response.body().len(), 100);
    assert_eq!(
        response.headers()[header::CONTENT_RANGE],
        "bytes 500-599/600"
    );
    assert_eq!(response.headers()[header::CONTENT_LENGTH], "100");
    let gone = super::partial(reply(), &mut shortened, 700, 999).unwrap();
    assert_eq!(gone.status(), StatusCode::RANGE_NOT_SATISFIABLE);
}
