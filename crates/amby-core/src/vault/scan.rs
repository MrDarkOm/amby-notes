pub use crate::frontmatter::is_amby_id;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use walkdir::DirEntry;

pub struct ScannedNote {
    pub frontmatter_status: crate::model::FrontmatterStatus,
    pub path: PathBuf,
    pub rel_path: String,
    pub parsed_id: Option<String>,
    pub display_title: Option<String>,
    pub identity_error: Option<String>,
    pub body: String,
    pub frontmatter_tags: Vec<String>,
    pub mtime: i64,
    pub mtime_ns: Option<i64>,
    pub size: i64,
    /// Set when the file's precise mtime+size match the index, so its body was not read
    /// and the existing row can be kept as-is.
    pub unchanged: bool,
}

pub fn path_string(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

pub fn normalize_rel_path(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

pub fn abs_from_rel(vault: &Path, rel_path: &str) -> PathBuf {
    rel_path
        .split('/')
        .filter(|p| !p.is_empty())
        .fold(vault.to_path_buf(), |acc, part| acc.join(part))
}

pub fn is_markdown(path: &Path) -> bool {
    path.extension().is_some_and(|ext| ext == "md")
}

/// `._<name>`, where macOS keeps the attributes of `<name>` on a disk that has none (exFAT, FAT,
/// many network folders). It belongs to the system: never a note, a journal or a database file.
pub fn is_companion_file(path: &Path) -> bool {
    path.file_name()
        .is_some_and(|name| name.to_string_lossy().starts_with("._"))
}

pub fn is_canvas(path: &Path) -> bool {
    path.extension().is_some_and(|ext| ext == "canvas")
}

pub fn is_sketch(path: &Path) -> bool {
    path.extension().is_some_and(|ext| ext == "excalidraw")
}

pub fn file_stem(path: &Path) -> String {
    path.file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string()
}

pub fn file_name(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string()
}

pub fn is_hidden(entry: &DirEntry) -> bool {
    entry
        .file_name()
        .to_str()
        .map(|name| name.starts_with('.') && name != ".")
        .unwrap_or(false)
}

pub fn is_bundle_dir(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    let name = file_name(dir);
    dir.join(format!("{name}.md")).is_file()
        || dir.join(format!("{name}.canvas")).is_file()
        || dir.join(format!("{name}.excalidraw")).is_file()
}

pub fn is_database_dir(dir: &Path) -> bool {
    dir.is_dir() && crate::database::discovery::find_manifest_path(dir).is_some()
}

/// Directories that never contain user notes: Amby's own data, other tools'
/// metadata, the trash and attachments. Every traversal (index, link refactor,
/// migration, database discovery) shares this list so they cannot drift apart.
pub const RESERVED_DIRECTORIES: &[&str] = &[".amby", ".obsidian", ".git", ".trash", "assets"];

pub fn is_reserved_directory(name: &str) -> bool {
    RESERVED_DIRECTORIES.contains(&name)
}

/// Like [`is_reserved_directory`] plus a database's own `.ambd` service folder.
pub fn is_service_directory(name: &str) -> bool {
    name == ".ambd" || is_reserved_directory(name)
}

pub fn should_descend(entry: &DirEntry) -> bool {
    // Never reject the walk root itself (e.g. a vault folder whose own name starts with `.`).
    if entry.depth() == 0 {
        return true;
    }
    if is_hidden(entry) {
        return false;
    }
    let name = entry.file_name().to_string_lossy();
    !is_reserved_directory(name.as_ref())
}

/// Whether a failed look at a path says that nothing is there. Any other failure (no access, a disk
/// that does not answer) says nothing about the file: it must not be treated as deleted.
pub fn says_gone(error: &std::io::Error) -> bool {
    use std::io::ErrorKind::{NotADirectory, NotFound};
    matches!(error.kind(), NotFound | NotADirectory)
}

/// Nobody can tell whether there is something at `path`.
pub fn is_out_of_reach(path: &Path) -> bool {
    fs::symlink_metadata(path).is_err_and(|error| !says_gone(&error))
}

/// The folder below the root of a walk that the walk could not enter, though it is there.
pub fn closed_folder(error: &walkdir::Error) -> Option<&Path> {
    let reason = error.io_error()?;
    (error.depth() > 0 && !says_gone(reason))
        .then(|| error.path())
        .flatten()
}

pub struct FileStamp {
    /// Unix seconds retained for UI date compatibility.
    pub mtime: i64,
    /// Unknown or unrepresentable timestamps must never qualify for a cache hit.
    pub mtime_ns: Option<i64>,
    pub size: i64,
}

pub fn metadata_stamp(path: &Path) -> std::io::Result<FileStamp> {
    fs::metadata(path).map(|meta| stamp_of(&meta))
}

pub fn stamp_of(meta: &fs::Metadata) -> FileStamp {
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok());
    FileStamp {
        mtime: modified.map(|d| d.as_secs() as i64).unwrap_or(0),
        mtime_ns: modified.and_then(|d| i64::try_from(d.as_nanos()).ok()),
        size: meta.len() as i64,
    }
}

pub fn word_count(content: &str) -> usize {
    content
        .lines()
        .map(|line| {
            let trimmed = line.trim_start();
            let hashes = trimmed.bytes().take_while(|byte| *byte == b'#').count();
            if (1..=6).contains(&hashes) && trimmed.as_bytes().get(hashes) == Some(&b' ') {
                &trimmed[hashes + 1..]
            } else {
                line
            }
        })
        .flat_map(str::split_whitespace)
        .count()
}

pub fn title_for(path: &Path, body: &str) -> String {
    body.lines()
        .find_map(|line| line.trim().strip_prefix("# ").map(str::trim))
        .filter(|title| !title.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| file_stem(path))
}

/// Resolve a note title using the same precedence everywhere a note is
/// indexed: explicit Amby title, then the first Markdown H1, then filename.
/// The source is only read by callers that already have it, so this helper is
/// pure and never rewrites frontmatter.
pub fn title_for_markdown(path: &Path, source: &str) -> String {
    let parsed = crate::frontmatter::parse_markdown(source);
    parsed
        .display_title
        .unwrap_or_else(|| title_for(path, &parsed.body))
}
