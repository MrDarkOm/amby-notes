//! Opening something with the system's own program: an attachment of a note, or a web
//! address in the browser. Both are the user's explicit click, and both are narrow:
//!
//! * a file is opened only when it lies in an `assets` folder inside the vault and its
//!   type is on the list below. Opening a program or a script means running it, and a
//!   note with an attachment can come from outside, so there is a list of what may be
//!   opened and not a list of what may not;
//! * an address is opened only when it is an `http` or `https` one.
//!
//! The webview passes the note and the address of the attachment as the note wrote it;
//! everything else is decided here.

use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::external_error::{ExternalError, ExternalErrorCode};
use crate::paths;
use crate::system_open::{self, plain_path};
use crate::vault_context::VaultContext;

/// What may be handed to the system program. Documents and media, no archives, no
/// scripts, no programs, no macro-enabled Office files, no SVG (it can carry scripts).
const OPENABLE_EXTENSIONS: &[&str] = &[
    // documents
    "pdf", "txt", "csv", "docx", "xlsx", "pptx", "odt", "ods", "odp", // audio
    "mp3", "m4a", "wav", "ogg", "oga", "opus", "flac", "aac", // video
    "mp4", "m4v", "mov", "webm", "ogv", // images
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "avif",
];

const MAX_ADDRESS_LEN: usize = 2048;

/// The file in the app-data folder that lists the vaults the person has opened (`recent`).
const WORKSPACES_FILE: &str = "workspaces.json";

fn extension_allowed(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            OPENABLE_EXTENSIONS
                .iter()
                .any(|allowed| allowed.eq_ignore_ascii_case(ext))
        })
        .unwrap_or(false)
}

/// Where an attachment written as `attachment` in `note` can be: next to the note, in the
/// vault for `assets/...` (notes outside bundles keep them there), and, for the bare name
/// of an Obsidian embed, in the `assets` folders.
fn candidates(vault: &Path, note: &Path, attachment: &str) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let note_dir = note.parent().unwrap_or(vault);
    let normalized = attachment.replace('\\', "/");
    found.push(note_dir.join(&normalized));
    if normalized.starts_with("assets/") {
        found.push(vault.join(&normalized));
    }
    if !normalized.contains('/') {
        found.push(note_dir.join("assets").join(&normalized));
        found.push(vault.join("assets").join(&normalized));
    }
    found
}

/// The real path of the attachment, if and only if it may be opened.
pub(crate) fn resolve_openable_attachment(
    vault: &Path,
    note: &Path,
    attachment: &str,
) -> Result<PathBuf, ExternalErrorCode> {
    if attachment.is_empty() || attachment.len() > 1024 || attachment.contains('\0') {
        return Err(ExternalErrorCode::AttachmentNotFound);
    }
    let relative = Path::new(attachment);
    if relative.has_root()
        || relative
            .components()
            .any(|part| matches!(part, Component::Prefix(_) | Component::ParentDir))
    {
        return Err(ExternalErrorCode::AttachmentOutsideAssets);
    }
    let vault_real = vault
        .canonicalize()
        .map_err(|_| ExternalErrorCode::AttachmentNotFound)?;
    let mut refusal = ExternalErrorCode::AttachmentNotFound;
    for candidate in candidates(vault, note, attachment) {
        // `confine` follows symbolic links: a link to something outside the vault fails
        // here, and a link inside it is judged by the file it leads to below.
        let real = match paths::confine(vault, &candidate) {
            Ok(real) => real,
            Err(_) if candidate.exists() => {
                refusal = ExternalErrorCode::AttachmentOutsideAssets;
                continue;
            }
            Err(_) => continue,
        };
        if !real.is_file() {
            continue;
        }
        let Ok(inside) = real.strip_prefix(&vault_real) else {
            refusal = ExternalErrorCode::AttachmentOutsideAssets;
            continue;
        };
        let parts: Vec<_> = inside.components().collect();
        let normal_only = parts.iter().all(|part| match part {
            Component::Normal(name) => !name.to_string_lossy().starts_with('.'),
            _ => false,
        });
        let in_assets = parts[..parts.len().saturating_sub(1)].iter().any(|part| {
            matches!(part, Component::Normal(name) if name.to_string_lossy().eq_ignore_ascii_case("assets"))
        });
        if !normal_only || !in_assets {
            return Err(ExternalErrorCode::AttachmentOutsideAssets);
        }
        if !extension_allowed(&real) {
            return Err(ExternalErrorCode::AttachmentTypeNotAllowed);
        }
        return Ok(real);
    }
    Err(refusal)
}

/// An `http` or `https` address, written the way it is handed to the system.
pub(crate) fn parse_web_address(address: &str) -> Result<String, ExternalErrorCode> {
    let address = address.trim();
    if address.is_empty()
        || address.len() > MAX_ADDRESS_LEN
        || address.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err(ExternalErrorCode::AddressNotAllowed);
    }
    let url = reqwest::Url::parse(address).map_err(|_| ExternalErrorCode::AddressNotAllowed)?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none_or(str::is_empty)
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(ExternalErrorCode::AddressNotAllowed);
    }
    Ok(url.into())
}

/// Opens an attachment of a note with the system's program for its type.
#[tauri::command]
#[specta::specta]
pub fn open_attachment(
    context: tauri::State<'_, VaultContext>,
    note_path: String,
    attachment_path: String,
) -> Result<(), ExternalError> {
    let note = paths::guard(&context, &note_path)?;
    let vault = context.root()?;
    let file = resolve_openable_attachment(&vault, &note, &attachment_path)?;
    Ok(system_open::open_path(&file)?)
}

/// The folder of a known vault, by the id the list of vaults gives it. The list is the app's own
/// `workspaces.json`; a path from the webview is never taken, so an id is all that can be asked for.
/// The folder must exist, be a folder, and is returned in its real (canonical) form.
pub(crate) fn vault_folder_from_registry(
    registry: &str,
    id: &str,
) -> Result<PathBuf, ExternalErrorCode> {
    let registry: serde_json::Value =
        serde_json::from_str(registry).map_err(|_| ExternalErrorCode::VaultNotKnown)?;
    let path = registry
        .get("recent")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .find(|vault| vault.get("id").and_then(serde_json::Value::as_str) == Some(id))
        .and_then(|vault| vault.get("path"))
        .and_then(serde_json::Value::as_str)
        .filter(|path| !path.is_empty())
        .ok_or(ExternalErrorCode::VaultNotKnown)?;
    let real = fs::canonicalize(path).map_err(|_| ExternalErrorCode::VaultFolderMissing)?;
    if !real.is_dir() {
        return Err(ExternalErrorCode::VaultFolderMissing);
    }
    Ok(plain_path(&real))
}

/// Shows the folder of a known vault in the system's file manager. Works on the start screen and for a
/// vault that is not the open one: the folder is found in the list of known vaults, not in the open vault.
#[tauri::command]
#[specta::specta]
pub fn reveal_vault_folder(app: tauri::AppHandle, id: String) -> Result<(), ExternalError> {
    let registry = match fs::read_to_string(crate::app_data::app_root(&app)?.join(WORKSPACES_FILE))
    {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(ExternalError::failed(error)),
    };
    let folder = vault_folder_from_registry(&registry, &id)?;
    Ok(system_open::open_path(&folder)?)
}

/// Shows the app's own data folder (settings, the list of vaults) in the system's file manager.
#[tauri::command]
#[specta::specta]
pub fn reveal_app_data_folder(app: tauri::AppHandle) -> Result<(), ExternalError> {
    let root = crate::app_data::app_root(&app)?;
    Ok(system_open::open_path(&root)?)
}

/// Saves a copy of an attachment of a note where the person chooses: the file's own bytes, not
/// a re-encoded picture. The attachment is judged by the same rules as for opening it.
#[tauri::command]
#[specta::specta]
pub async fn save_attachment_copy(
    app: tauri::AppHandle,
    context: tauri::State<'_, VaultContext>,
    note_path: String,
    attachment_path: String,
) -> Result<Option<String>, ExternalError> {
    use tauri_plugin_dialog::DialogExt;
    use tokio::sync::oneshot;

    let note = paths::guard(&context, &note_path)?;
    let vault = context.root()?;
    let file = resolve_openable_attachment(&vault, &note, &attachment_path)?;
    let default_name = file
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "attachment".to_string());

    let (tx, rx) = oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(&default_name)
        .save_file(move |path| {
            let _ = tx.send(path);
        });
    let Some(chosen) = rx.await.map_err(ExternalError::failed)? else {
        return Ok(None);
    };
    let destination = chosen.to_string();
    copy_attachment(&file, Path::new(&destination))?;
    Ok(Some(destination))
}

fn copy_attachment(file: &Path, destination: &Path) -> Result<(), ExternalError> {
    // The original chosen as the destination (by any name of it) is its own copy already.
    if is_same_file(file, destination) {
        return Ok(());
    }
    // A link chosen as the destination stays a link: the file it names takes the copy.
    let target = fs::canonicalize(destination).unwrap_or_else(|_| destination.to_path_buf());
    amby_core::atomic_fs::atomic_copy_file(file, &target).map_err(|error| ExternalError {
        code: ExternalErrorCode::SaveFailed,
        detail: error.to_string(),
    })
}

#[cfg(unix)]
fn is_same_file(first: &Path, second: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (fs::metadata(first), fs::metadata(second)) {
        (Ok(first), Ok(second)) => first.dev() == second.dev() && first.ino() == second.ino(),
        _ => false,
    }
}

/// A second hard link is not told apart here: copying over it leaves the same bytes under both.
#[cfg(not(unix))]
fn is_same_file(first: &Path, second: &Path) -> bool {
    matches!(
        (fs::canonicalize(first), fs::canonicalize(second)),
        (Ok(first), Ok(second)) if first == second
    )
}

/// Opens a web address in the system's browser.
#[tauri::command]
#[specta::specta]
pub fn open_web_address(address: String) -> Result<(), ExternalError> {
    let address = parse_web_address(&address)?;
    Ok(system_open::open_address(&address)?)
}

/// The title and the description of the page at a web address, fetched once because the
/// person asked for it. The rules (public addresses only, size, time, plain text) are in
/// [`crate::page_info`].
#[tauri::command]
#[specta::specta]
pub async fn fetch_page_info(address: String) -> Result<crate::page_info::PageInfo, ExternalError> {
    Ok(
        crate::page_info::fetch_page_info(&address, &crate::page_info::Limits::production())
            .await?,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_dir(name: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("amby-open-{name}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir.canonicalize().unwrap()
    }

    fn vault_with(files: &[&str]) -> (PathBuf, PathBuf) {
        let vault = temp_dir("vault");
        for file in files {
            let path = vault.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, "x").unwrap();
        }
        let note = vault.join("Note.md");
        fs::write(&note, "x").unwrap();
        (vault, note)
    }

    #[test]
    fn opens_an_allowed_file_in_the_vault_assets_folder() {
        let (vault, note) = vault_with(&["assets/report.pdf", "assets/Song.MP3"]);
        let found = resolve_openable_attachment(&vault, &note, "assets/report.pdf").unwrap();
        assert_eq!(
            found,
            vault.join("assets/report.pdf").canonicalize().unwrap()
        );
        // The extension is judged in any letter case.
        assert!(resolve_openable_attachment(&vault, &note, "assets/Song.MP3").is_ok());
    }

    #[test]
    fn opens_the_assets_folder_of_a_bundle_note_and_a_bare_embed_name() {
        let (vault, _) = vault_with(&["Project/assets/plan.pdf", "assets/clip.mp4"]);
        let bundle_note = vault.join("Project/index.md");
        fs::write(&bundle_note, "x").unwrap();
        assert!(resolve_openable_attachment(&vault, &bundle_note, "assets/plan.pdf").is_ok());
        let note = vault.join("Note.md");
        assert!(resolve_openable_attachment(&vault, &note, "clip.mp4").is_ok());
    }

    #[test]
    fn a_copy_that_was_not_written_is_told_from_a_file_that_did_not_open() {
        let (vault, _) = vault_with(&["assets/report.pdf"]);
        let file = vault.join("assets/report.pdf");
        copy_attachment(&file, &vault.join("copy.pdf")).unwrap();
        assert_eq!(fs::read(vault.join("copy.pdf")).unwrap(), b"x");
        let refused = copy_attachment(&file, &vault.join("missing/copy.pdf")).unwrap_err();
        assert_eq!(refused.code, ExternalErrorCode::SaveFailed);
    }

    #[test]
    fn refuses_a_file_that_is_not_in_an_assets_folder() {
        let (vault, note) = vault_with(&["docs/report.pdf", "report.pdf"]);
        for path in ["docs/report.pdf", "report.pdf"] {
            assert_eq!(
                resolve_openable_attachment(&vault, &note, path),
                Err(ExternalErrorCode::AttachmentOutsideAssets),
                "{path}"
            );
        }
    }

    #[test]
    fn refuses_a_file_in_a_hidden_folder_even_under_assets() {
        let (vault, note) = vault_with(&[".amby/assets/data.pdf", "assets/.hidden/x.pdf"]);
        for path in [".amby/assets/data.pdf", "assets/.hidden/x.pdf"] {
            assert_eq!(
                resolve_openable_attachment(&vault, &note, path),
                Err(ExternalErrorCode::AttachmentOutsideAssets),
                "{path}"
            );
        }
    }

    #[test]
    fn refuses_traversal_absolute_paths_and_empty_names() {
        let (vault, note) = vault_with(&["assets/report.pdf"]);
        let outside = temp_dir("outside");
        fs::create_dir_all(outside.join("assets")).unwrap();
        fs::write(outside.join("assets/secret.pdf"), "x").unwrap();
        let absolute = outside.join("assets/secret.pdf");
        for path in [
            "../assets/report.pdf",
            "assets/../../secret.pdf",
            "assets/../report.pdf",
            absolute.to_str().unwrap(),
            "/etc/passwd",
        ] {
            assert_eq!(
                resolve_openable_attachment(&vault, &note, path),
                Err(ExternalErrorCode::AttachmentOutsideAssets),
                "{path}"
            );
        }
        assert_eq!(
            resolve_openable_attachment(&vault, &note, ""),
            Err(ExternalErrorCode::AttachmentNotFound)
        );
        assert_eq!(
            resolve_openable_attachment(&vault, &note, "assets/missing.pdf"),
            Err(ExternalErrorCode::AttachmentNotFound)
        );
    }

    #[test]
    fn refuses_types_that_would_run_something() {
        let names = [
            "tool.command",
            "tool.sh",
            "tool.bat",
            "tool.exe",
            "tool.scpt",
            "tool.jar",
            "tool.app",
            "tool.TXT.command",
            "tool.COMMAND",
            "macro.docm",
            "image.svg",
            "bundle.zip",
            "noextension",
            "report.pdf.command",
            "report.pdf.",
        ];
        let files: Vec<String> = names.iter().map(|name| format!("assets/{name}")).collect();
        let refs: Vec<&str> = files.iter().map(String::as_str).collect();
        let (vault, note) = vault_with(&refs);
        for file in &files {
            let result = resolve_openable_attachment(&vault, &note, file);
            assert!(
                matches!(
                    result,
                    Err(ExternalErrorCode::AttachmentTypeNotAllowed)
                        | Err(ExternalErrorCode::AttachmentOutsideAssets)
                        | Err(ExternalErrorCode::AttachmentNotFound)
                ),
                "{file}: {result:?}"
            );
        }
    }

    #[test]
    fn refuses_a_double_extension_only_when_the_last_one_is_not_allowed() {
        let (vault, note) = vault_with(&["assets/a.pdf.command", "assets/b.command.pdf"]);
        assert_eq!(
            resolve_openable_attachment(&vault, &note, "assets/a.pdf.command"),
            Err(ExternalErrorCode::AttachmentTypeNotAllowed)
        );
        // A name that merely contains a program's extension is a PDF to the system.
        assert!(resolve_openable_attachment(&vault, &note, "assets/b.command.pdf").is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_symbolic_link_that_leads_outside_the_vault() {
        use std::os::unix::fs::symlink;
        let (vault, note) = vault_with(&["assets/report.pdf"]);
        let outside = temp_dir("link-outside");
        fs::write(outside.join("secret.pdf"), "x").unwrap();
        fs::write(outside.join("run.command"), "x").unwrap();
        symlink(outside.join("secret.pdf"), vault.join("assets/link.pdf")).unwrap();
        symlink(&outside, vault.join("assets/dir")).unwrap();
        symlink(
            outside.join("run.command"),
            vault.join("assets/looks-fine.pdf"),
        )
        .unwrap();
        for path in [
            "assets/link.pdf",
            "assets/dir/secret.pdf",
            "assets/looks-fine.pdf",
        ] {
            assert_eq!(
                resolve_openable_attachment(&vault, &note, path),
                Err(ExternalErrorCode::AttachmentOutsideAssets),
                "{path}"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn judges_a_link_inside_the_vault_by_the_file_it_leads_to() {
        use std::os::unix::fs::symlink;
        let (vault, note) = vault_with(&["docs/report.pdf", "assets/script.command"]);
        symlink(
            vault.join("docs/report.pdf"),
            vault.join("assets/shortcut.pdf"),
        )
        .unwrap();
        symlink(
            vault.join("assets/script.command"),
            vault.join("assets/nice.pdf"),
        )
        .unwrap();
        // Leads out of `assets` inside the vault: refused.
        assert_eq!(
            resolve_openable_attachment(&vault, &note, "assets/shortcut.pdf"),
            Err(ExternalErrorCode::AttachmentOutsideAssets)
        );
        // Looks like a PDF but is a script: the real file's type decides.
        assert_eq!(
            resolve_openable_attachment(&vault, &note, "assets/nice.pdf"),
            Err(ExternalErrorCode::AttachmentTypeNotAllowed)
        );
    }

    #[test]
    fn accepts_only_http_and_https_addresses() {
        assert_eq!(
            parse_web_address("https://example.com/a?b=1#c").as_deref(),
            Ok("https://example.com/a?b=1#c")
        );
        assert_eq!(
            parse_web_address(" http://example.com ").as_deref(),
            Ok("http://example.com/")
        );
        for address in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,<b>x</b>",
            "ftp://example.com/f",
            "mailto:a@b.c",
            "ssh://host",
            "vscode://open",
            "x-apple.systempreferences:",
            "https://user:pass@example.com/",
            "example.com",
            "https://exa mple.com",
            "https://example.com/\nsecond",
            "",
            "   ",
            "-a",
        ] {
            assert_eq!(
                parse_web_address(address),
                Err(ExternalErrorCode::AddressNotAllowed),
                "{address:?}"
            );
        }
        let long = format!("https://example.com/{}", "a".repeat(MAX_ADDRESS_LEN));
        assert_eq!(
            parse_web_address(&long),
            Err(ExternalErrorCode::AddressNotAllowed)
        );
    }

    #[test]
    fn the_list_of_types_holds_nothing_that_runs() {
        for ext in [
            "app", "command", "sh", "bat", "cmd", "exe", "msi", "scpt", "jar", "py", "js", "svg",
            "html", "zip", "dmg", "docm", "xlsm", "pkg", "lnk", "url", "webloc", "ps1", "vbs",
        ] {
            assert!(!OPENABLE_EXTENSIONS.contains(&ext), "{ext}");
        }
    }
    fn registry_for(vaults: &[(&str, &Path)]) -> String {
        let recent: Vec<serde_json::Value> = vaults
            .iter()
            .map(|(id, path)| {
                serde_json::json!({ "id": id, "name": id, "path": path.to_string_lossy() })
            })
            .collect();
        serde_json::json!({ "schemaVersion": 1, "recent": recent, "lastOpened": null }).to_string()
    }

    #[test]
    fn finds_the_folder_of_a_known_vault_that_is_not_the_open_one() {
        let first = temp_dir("reg-first");
        let second = temp_dir("reg-second");
        let registry = registry_for(&[("v1", &first), ("v2", &second)]);
        // No vault is open here at all: the answer comes from the list of known vaults.
        assert_eq!(
            vault_folder_from_registry(&registry, "v2")
                .unwrap()
                .canonicalize()
                .unwrap(),
            second.canonicalize().unwrap()
        );
        assert_eq!(
            vault_folder_from_registry(&registry, "v1")
                .unwrap()
                .canonicalize()
                .unwrap(),
            first.canonicalize().unwrap()
        );
    }

    #[test]
    fn an_unknown_id_is_refused() {
        let vault = temp_dir("reg-unknown");
        let registry = registry_for(&[("v1", &vault)]);
        assert_eq!(
            vault_folder_from_registry(&registry, "nope"),
            Err(ExternalErrorCode::VaultNotKnown)
        );
        assert_eq!(
            vault_folder_from_registry("", "v1"),
            Err(ExternalErrorCode::VaultNotKnown)
        );
        assert_eq!(
            vault_folder_from_registry("{not json", "v1"),
            Err(ExternalErrorCode::VaultNotKnown)
        );
    }

    #[test]
    fn a_path_is_not_accepted_in_place_of_an_id() {
        let vault = temp_dir("reg-path");
        let elsewhere = temp_dir("reg-elsewhere");
        let registry = registry_for(&[("v1", &vault)]);
        for given in [
            vault.to_string_lossy().to_string(),
            elsewhere.to_string_lossy().to_string(),
            "/".to_string(),
            "..".to_string(),
            String::new(),
        ] {
            assert_eq!(
                vault_folder_from_registry(&registry, &given),
                Err(ExternalErrorCode::VaultNotKnown),
                "{given:?}"
            );
        }
    }

    #[test]
    fn a_vault_whose_folder_is_gone_or_is_a_file_is_refused() {
        let gone = temp_dir("reg-gone").join("deleted");
        let dir = temp_dir("reg-file");
        let file = dir.join("note.md");
        fs::write(&file, "x").unwrap();
        let registry = registry_for(&[("gone", &gone), ("file", &file)]);
        assert_eq!(
            vault_folder_from_registry(&registry, "gone"),
            Err(ExternalErrorCode::VaultFolderMissing)
        );
        assert_eq!(
            vault_folder_from_registry(&registry, "file"),
            Err(ExternalErrorCode::VaultFolderMissing)
        );
    }

    /// An attachment with its own bytes, in a fresh vault.
    fn attachment() -> (PathBuf, PathBuf, Vec<u8>) {
        let (vault, _) = vault_with(&["assets/report.pdf"]);
        let file = vault.join("assets/report.pdf");
        let bytes: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
        fs::write(&file, &bytes).unwrap();
        (vault, file, bytes)
    }

    fn assert_copy_onto_itself(file: &Path, destination: &Path, bytes: &[u8]) {
        copy_attachment(file, destination).unwrap();
        assert_eq!(fs::read(file).unwrap(), bytes, "{destination:?}");
        assert_eq!(fs::read(destination).unwrap(), bytes, "{destination:?}");
    }

    #[test]
    fn a_copy_onto_the_original_keeps_its_bytes() {
        let (vault, file, bytes) = attachment();
        assert_copy_onto_itself(&file, &file, &bytes);
        assert_copy_onto_itself(&file, &vault.join("assets/../assets/report.pdf"), &bytes);
    }

    #[test]
    fn a_copy_onto_another_case_of_the_original_keeps_its_bytes_and_name() {
        let (vault, file, bytes) = attachment();
        let other = vault.join("assets/REPORT.pdf");
        // A case-sensitive volume has no such file: there it is just another destination.
        if !other.exists() {
            return;
        }
        assert_copy_onto_itself(&file, &other, &bytes);
        let names: Vec<_> = fs::read_dir(vault.join("assets"))
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(names, ["report.pdf"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_copy_onto_a_link_to_the_original_keeps_its_bytes_and_the_link() {
        let (vault, file, bytes) = attachment();
        let symbolic = vault.join("symbolic.pdf");
        std::os::unix::fs::symlink(&file, &symbolic).unwrap();
        assert_copy_onto_itself(&file, &symbolic, &bytes);
        assert!(fs::symlink_metadata(&symbolic).unwrap().is_symlink());
        let hard = vault.join("hard.pdf");
        fs::hard_link(&file, &hard).unwrap();
        assert_copy_onto_itself(&file, &hard, &bytes);
    }

    fn names_in(folder: &Path) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(folder)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn a_copy_that_fails_halfway_leaves_the_older_file_whole_and_nothing_beside_it() {
        let (_, file, bytes) = attachment();
        let folder = temp_dir("destination");
        let destination = folder.join("copy.pdf");
        fs::write(&destination, b"older").unwrap();
        amby_core::atomic_fs::inject_nth_atomic_write_failure(1, false);
        let result = copy_attachment(&file, &destination);
        amby_core::atomic_fs::clear_atomic_write_failure();
        assert_eq!(result.unwrap_err().code, ExternalErrorCode::SaveFailed);
        assert_eq!(fs::read(&destination).unwrap(), b"older");
        assert_eq!(fs::read(&file).unwrap(), bytes);
        assert_eq!(names_in(&folder), ["copy.pdf"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_that_takes_no_temporary_file_refuses_the_copy() {
        use std::os::unix::fs::PermissionsExt;
        let (_, file, _) = attachment();
        let folder = temp_dir("closed");
        let destination = folder.join("copy.pdf");
        fs::write(&destination, b"older").unwrap();
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
        let result = copy_attachment(&file, &destination);
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(result.unwrap_err().code, ExternalErrorCode::SaveFailed);
        assert_eq!(fs::read(&destination).unwrap(), b"older");
    }

    #[test]
    fn a_copy_replaces_an_older_file_with_the_same_bytes() {
        let (_, file, bytes) = attachment();
        let folder = temp_dir("destination");
        let destination = folder.join("copy.pdf");
        fs::write(&destination, b"older").unwrap();
        copy_attachment(&file, &destination).unwrap();
        assert_eq!(fs::read(&destination).unwrap(), bytes);
        assert_eq!(names_in(&folder), ["copy.pdf"]);
    }

    #[test]
    fn a_read_only_destination_is_refused_before_anything_is_written() {
        let (_, file, _) = attachment();
        let folder = temp_dir("read-only");
        let destination = folder.join("copy.pdf");
        fs::write(&destination, b"older").unwrap();
        let writable = fs::metadata(&destination).unwrap().permissions();
        let mut read_only = writable.clone();
        read_only.set_readonly(true);
        fs::set_permissions(&destination, read_only).unwrap();
        // Counts the temporary files the copy starts.
        amby_core::atomic_fs::inject_nth_atomic_write_failure(0, false);
        let result = copy_attachment(&file, &destination);
        let started = amby_core::atomic_fs::clear_atomic_write_failure();
        let kept = fs::read(&destination).unwrap();
        fs::set_permissions(&destination, writable).unwrap();
        assert_eq!(result.unwrap_err().code, ExternalErrorCode::SaveFailed);
        assert_eq!(kept, b"older");
        assert_eq!(started, 0);
        assert_eq!(names_in(&folder), ["copy.pdf"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_copy_onto_a_link_to_another_file_fills_that_file_and_keeps_the_link() {
        let (_, file, bytes) = attachment();
        let folder = temp_dir("linked");
        let (other, link) = (folder.join("other.pdf"), folder.join("link.pdf"));
        fs::write(&other, b"older").unwrap();
        std::os::unix::fs::symlink(&other, &link).unwrap();
        copy_attachment(&file, &link).unwrap();
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        assert_eq!(fs::read(&other).unwrap(), bytes);
        assert_eq!(names_in(&folder), ["link.pdf", "other.pdf"]);
    }
}
