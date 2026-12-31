//! The `asset://` protocol of the application, in place of the one Tauri ships.
//!
//! Tauri's asset scope only accumulates: every vault opened in a run stays readable, and on
//! Windows its patterns also match `.amby/`. This handler keeps the URLs and decides on every
//! request instead: the file must lie in the vault that is open now, outside its `.amby/` data
//! (images in the archive excepted, for its preview), or in the folder of an installed module.
//! A path outside those folders is refused by its spelling, before any filesystem call, so a
//! network or device path is never opened. Registering the `asset` scheme replaces Tauri's
//! handler, so the scope that the dialog plugin still fills is never read.

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};

use tauri::http::{header, response, Method, Request, Response, StatusCode};
use tauri::utils::mime_type::MimeType;
use tauri::Manager;

use crate::vault_context::VaultContext;

/// The largest piece of a file sent for one range request, as in Tauri's handler.
const MAX_RANGE: u64 = 1000 * 1024;
/// A response is held in memory, so larger files are sent in ranges only.
const MAX_WHOLE: u64 = 128 * 1024 * 1024;
const SNIFFED: u64 = 8192;
/// What the archive preview may show, with the type each name stands for.
const ARCHIVE_IMAGES: [(&str, &str); 8] = [
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("svg", "image/svg+xml"),
    ("bmp", "image/bmp"),
    ("avif", "image/avif"),
];

/// Serve `asset://` for the windows of the application.
pub(crate) fn register(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder.register_asynchronous_uri_scheme_protocol("asset", |context, request, responder| {
        let app = context.app_handle().clone();
        let label = context.webview_label().to_owned();
        tauri::async_runtime::spawn_blocking(move || {
            let mut origins = vec![
                "tauri://localhost".to_owned(),
                "http://tauri.localhost".to_owned(),
                "https://tauri.localhost".to_owned(),
            ];
            if tauri::is_dev() {
                let dev = app.config().build.dev_url.as_ref();
                origins.extend(dev.map(|url| url.origin().ascii_serialization()));
            }
            let modules = crate::package_manager::modules_root(&app).ok();
            let response = match app.try_state::<VaultContext>() {
                Some(vault) => answer(&label, &request, &vault, modules.as_deref(), &origins),
                None => empty(StatusCode::FORBIDDEN),
            };
            responder.respond(response);
        });
    })
}

pub(crate) fn answer(
    label: &str,
    request: &Request<Vec<u8>>,
    context: &VaultContext,
    modules: Option<&Path>,
    app_origins: &[String],
) -> Response<Vec<u8>> {
    // Note windows are `note-<id>`; any other webview may show a remote page.
    if label != crate::state::MAIN_WINDOW_LABEL && !label.starts_with("note-") {
        return empty(StatusCode::FORBIDDEN);
    }
    let method = request.method();
    let mut response = if method == Method::GET || method == Method::HEAD {
        read(request, context, modules).unwrap_or_else(empty)
    } else if method == Method::OPTIONS {
        empty(StatusCode::NO_CONTENT)
    } else {
        empty(StatusCode::METHOD_NOT_ALLOWED)
    };
    let origin = request.headers().get(header::ORIGIN);
    if let Some(origin) = origin.filter(|origin| app_origins.iter().any(|own| *origin == own)) {
        let headers = response.headers_mut();
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin.clone());
        headers.insert(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            header::HeaderValue::from_static("content-range"),
        );
        if method == Method::OPTIONS {
            headers.insert(
                header::ACCESS_CONTROL_ALLOW_METHODS,
                header::HeaderValue::from_static("GET, HEAD"),
            );
            headers.insert(
                header::ACCESS_CONTROL_ALLOW_HEADERS,
                header::HeaderValue::from_static("range"),
            );
        }
    }
    response
}

fn read(
    request: &Request<Vec<u8>>,
    context: &VaultContext,
    modules: Option<&Path>,
) -> Result<Response<Vec<u8>>, StatusCode> {
    let path = request.uri().path();
    let path = path.strip_prefix('/').unwrap_or(path);
    let requested = percent_encoding::percent_decode_str(path)
        .decode_utf8()
        .map_err(|_| StatusCode::FORBIDDEN)?;
    // The lease names the open vault and, unlike the connection, is never held during long work.
    let vault = context.active_desktop_lease().map(|(root, _)| root);
    let file = resolve(&requested, vault.as_deref(), modules)?;
    serve(&file, request).map_err(|error| status_of(&error))
}

struct Readable {
    path: PathBuf,
    /// Set for archived images, which are typed by their name and not by their content.
    mime: Option<&'static str>,
}

/// The canonical file behind a requested path, if the webview may read it.
fn resolve(
    requested: &str,
    vault: Option<&Path>,
    modules: Option<&Path>,
) -> Result<Readable, StatusCode> {
    // A verbatim Windows path (`\\?\C:\…`) takes `/` literally.
    #[cfg(windows)]
    let requested = &requested.replace('/', "\\");
    // Judged before collecting, which folds `..` into a verbatim path.
    let segments = Path::new(requested).components();
    if segments.clone().any(|c| c == Component::ParentDir) {
        return Err(StatusCode::FORBIDDEN);
    }
    // Collecting drops `.` segments, which a verbatim path would take literally.
    let requested: PathBuf = segments.collect();
    if let Some(root) = vault {
        if let Some(relative) = relative_to(&requested, root) {
            let path = find(root, relative, allowed_in_vault)?;
            let archived = relative.iter().any(is_amby);
            let mime = archived.then(|| image_type(&path)).flatten();
            return Ok(Readable { path, mime });
        }
    }
    if let Some(spelled) = modules {
        let root = spelled.canonicalize().map_err(|_| StatusCode::NOT_FOUND)?;
        let relative = relative_to(&requested, spelled).or_else(|| relative_to(&requested, &root));
        if let Some(relative) = relative {
            let path = find(&root, relative, allowed_in_modules)?;
            return Ok(Readable { path, mime: None });
        }
    }
    Err(StatusCode::FORBIDDEN)
}

/// Look for `relative` under a canonical root. The rule is applied to the spelling first and to
/// the canonical file after; whatever fails once the disk was asked is "not found", so a link
/// cannot tell what lies behind it.
fn find(root: &Path, relative: &Path, allowed: fn(&Path) -> bool) -> Result<PathBuf, StatusCode> {
    if !allowed(relative) {
        return Err(StatusCode::FORBIDDEN);
    }
    let file = root
        .join(relative)
        .canonicalize()
        .map_err(|_| StatusCode::NOT_FOUND)?;
    let inside = file.strip_prefix(root).is_ok_and(allowed);
    (inside && file.is_file())
        .then_some(file)
        .ok_or(StatusCode::NOT_FOUND)
}

/// What is left of `path` below `root`, judged by the spelling alone.
fn relative_to<'a>(path: &'a Path, root: &Path) -> Option<&'a Path> {
    let mut parts = path.components();
    for expected in root.components() {
        if !same_part(parts.next()?, expected) {
            return None;
        }
    }
    Some(parts.as_path())
}

#[cfg(not(windows))]
fn same_part(a: Component, b: Component) -> bool {
    a == b
}

/// Windows names ignore case, and `\\?\C:` is the same drive as `C:`.
#[cfg(windows)]
fn same_part(a: Component, b: Component) -> bool {
    use std::path::Prefix::{Disk, VerbatimDisk, VerbatimUNC, UNC};
    let same = |a: &std::ffi::OsStr, b: &std::ffi::OsStr| {
        a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
    };
    match (a, b) {
        (Component::Prefix(a), Component::Prefix(b)) => match (a.kind(), b.kind()) {
            (Disk(a) | VerbatimDisk(a), Disk(b) | VerbatimDisk(b)) => a.eq_ignore_ascii_case(&b),
            (
                UNC(server, share) | VerbatimUNC(server, share),
                UNC(other, its) | VerbatimUNC(other, its),
            ) => same(server, other) && same(share, its),
            _ => false,
        },
        _ => same(a.as_os_str(), b.as_os_str()),
    }
}

fn is_amby(name: &std::ffi::OsStr) -> bool {
    name.eq_ignore_ascii_case(".amby")
}

fn image_type(path: &Path) -> Option<&'static str> {
    let extension = path.extension()?;
    ARCHIVE_IMAGES
        .iter()
        .find(|(known, _)| extension.eq_ignore_ascii_case(known))
        .map(|(_, mime)| *mime)
}

fn allowed_in_vault(relative: &Path) -> bool {
    let names: Vec<_> = relative.iter().collect();
    if !names.iter().any(|name| is_amby(name)) {
        return allowed_name(relative);
    }
    // The archive repeats the paths of the vault under `.amby/archive/`.
    let [amby, archive, rest @ ..] = names.as_slice() else {
        return false;
    };
    is_amby(amby)
        && archive.eq_ignore_ascii_case("archive")
        && !rest.iter().any(|name| is_amby(name))
        && allowed_name(&rest.iter().collect::<PathBuf>())
        && image_type(relative).is_some()
}

/// A file of a module folder; the files beside the folders and dot names are bookkeeping.
fn allowed_in_modules(relative: &Path) -> bool {
    relative.iter().count() > 1 && !has_dot_name(relative)
}

fn has_dot_name(relative: &Path) -> bool {
    relative
        .iter()
        .any(|name| name.as_encoded_bytes().starts_with(b"."))
}

/// Tauri hides dot names on Unix and not on Windows; vault folders keep that rule.
fn allowed_name(relative: &Path) -> bool {
    cfg!(windows) || !has_dot_name(relative)
}

fn serve(file: &Readable, request: &Request<Vec<u8>>) -> io::Result<Response<Vec<u8>>> {
    let mut reader = File::open(&file.path)?;
    let length = reader.metadata()?.len();
    let mime = match file.mime {
        Some(mime) => mime.to_owned(),
        None => {
            let mut head = Vec::new();
            (&mut reader).take(SNIFFED).read_to_end(&mut head)?;
            MimeType::parse(&head, &file.path.to_string_lossy())
        }
    };
    let reply = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::ACCEPT_RANGES, "bytes");
    // A range means nothing to HEAD.
    if request.method() == Method::HEAD {
        let reply = reply.header(header::CONTENT_LENGTH, length);
        return Ok(finish(reply, Vec::new()));
    }
    let range = request
        .headers()
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| parse_range(value, length));
    match range {
        Some(Some((start, end))) => partial(reply, &mut reader, start, end),
        Some(None) => Ok(unsatisfiable(reply, length)),
        None => whole(reply, &mut reader, length),
    }
}

fn whole(
    reply: response::Builder,
    reader: &mut (impl Read + Seek),
    length: u64,
) -> io::Result<Response<Vec<u8>>> {
    let mut body = Vec::new();
    if length <= MAX_WHOLE {
        reader.rewind()?;
        body.reserve_exact(length as usize);
        // One byte more shows a file that grew past the limit meanwhile.
        reader.take(MAX_WHOLE + 1).read_to_end(&mut body)?;
    }
    if length > MAX_WHOLE || body.len() as u64 > MAX_WHOLE {
        let reply = reply.status(StatusCode::PAYLOAD_TOO_LARGE);
        return Ok(finish(reply, Vec::new()));
    }
    let reply = reply.header(header::CONTENT_LENGTH, body.len());
    Ok(finish(reply, body))
}

/// The bytes `start..=end`, or as many of them as the file still has.
fn partial(
    reply: response::Builder,
    reader: &mut (impl Read + Seek),
    start: u64,
    end: u64,
) -> io::Result<Response<Vec<u8>>> {
    reader.seek(SeekFrom::Start(start))?;
    let mut body = Vec::new();
    (&mut *reader)
        .take(end - start + 1)
        .read_to_end(&mut body)?;
    let length = reader.seek(SeekFrom::End(0))?;
    if body.is_empty() {
        return Ok(unsatisfiable(reply, length));
    }
    let last = start + body.len() as u64 - 1;
    let length = length.max(last + 1);
    let reply = reply
        .status(StatusCode::PARTIAL_CONTENT)
        .header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{last}/{length}"),
        )
        .header(header::CONTENT_LENGTH, body.len());
    Ok(finish(reply, body))
}

fn unsatisfiable(reply: response::Builder, length: u64) -> Response<Vec<u8>> {
    let reply = reply
        .status(StatusCode::RANGE_NOT_SATISFIABLE)
        .header(header::CONTENT_RANGE, format!("bytes */{length}"));
    finish(reply, Vec::new())
}

/// `None`: answer with the whole file (no single byte range). `Some(None)`: nothing to send.
fn parse_range(value: &str, length: u64) -> Option<Option<(u64, u64)>> {
    let (first, last) = value.strip_prefix("bytes=")?.trim().split_once('-')?;
    let end_of_file = length.saturating_sub(1);
    let (start, end) = if first.is_empty() {
        let suffix: u64 = last.parse().ok()?;
        if suffix == 0 {
            return Some(None);
        }
        (length.saturating_sub(suffix), end_of_file)
    } else {
        let start: u64 = first.parse().ok()?;
        let end = if last.is_empty() {
            end_of_file
        } else {
            last.parse::<u64>().ok()?.min(end_of_file)
        };
        (start, end)
    };
    if start >= length || end < start {
        return Some(None);
    }
    Some(Some((start, end.min(start.saturating_add(MAX_RANGE - 1)))))
}

fn status_of(error: &io::Error) -> StatusCode {
    match error.kind() {
        io::ErrorKind::NotFound => StatusCode::NOT_FOUND,
        io::ErrorKind::PermissionDenied => StatusCode::FORBIDDEN,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

fn finish(reply: response::Builder, body: Vec<u8>) -> Response<Vec<u8>> {
    reply
        .body(body)
        .unwrap_or_else(|_| empty(StatusCode::INTERNAL_SERVER_ERROR))
}

fn empty(status: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = status;
    response
}

#[cfg(test)]
#[path = "asset_protocol_tests.rs"]
mod tests;
