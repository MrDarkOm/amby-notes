use crate::args::{self, Command};
use amby_core::paths;
use amby_core::vault::scan::normalize_rel_path;
use std::path::{Component, Path, PathBuf};

/// Free-form text and local input files never pass through vault path resolution.
/// Restore also has its own namespace: its argument names an item inside the archive.
pub fn translate(root: &Path, command: &mut Command) -> Result<(), &'static str> {
    use Command::*;
    let input = match command {
        List(folder) => return translate_path(root, folder, ""),
        Cat(note)
        | View(note)
        | Outline(note)
        | Open(note)
        | InteractiveEdit(note)
        | Patch(note)
        | Info(note)
        | Attachments(note)
        | Section { note, .. }
        | Links { note, .. }
        | Edit { note, .. }
        | Attach { note, .. }
        | History(
            args::History::List { note }
            | args::History::Show { note, .. }
            | args::History::Restore { note, .. },
        )
        | Prop(
            args::Prop::List(note)
            | args::Prop::Set { note, .. }
            | args::Prop::Style { note, .. }
            | args::Prop::Rename { note, .. }
            | args::Prop::Delete { note, .. }
            | args::Prop::Order { note, .. },
        ) => note,
        Archive(path) | Delete(path) | AttachmentRead(path) | Rename { path, .. } => path,
        Move { path, folder } => {
            translate_path(root, path, ".")?;
            folder
        }
        Bulk(args::Bulk::Move { folder }) => folder,
        Workshop(args::Workshop::New { parent, .. }) => parent,
        Db(command) => return translate_db(root, command),
        _ => return Ok(()),
    };
    translate_path(root, input, ".")
}

fn translate_db(root: &Path, command: &mut args::Db) -> Result<(), &'static str> {
    use args::Db;
    let database = match command {
        Db::List => return Ok(()),
        Db::Create { parent, .. } => return translate_path(root, parent, "."),
        Db::Show(database)
        | Db::Guide(database)
        | Db::Rows(database)
        | Db::New { database, .. }
        | Db::ViewAdd { database, .. }
        | Db::Rename { database, .. }
        | Db::FieldRename { database, .. }
        | Db::FieldAdd { database, .. }
        | Db::OptionAdd { database, .. } => database,
        Db::Cat { database, row }
        | Db::View { database, row }
        | Db::Append { database, row }
        | Db::Set { database, row, .. }
        | Db::Delete { database, row } => {
            translate_path(root, row, ".")?;
            database
        }
        Db::Link {
            database,
            row,
            targets,
            ..
        } => {
            translate_path(root, row, ".")?;
            for target in targets {
                translate_path(root, target, ".")?;
            }
            database
        }
        Db::RelationAdd {
            database, target, ..
        } => {
            translate_path(root, target, ".")?;
            database
        }
    };
    translate_path(root, database, ".")
}

/// The selected root is already canonical. Resolve aliases above the vault, then keep the
/// path inside it intact so a missing leaf still works with normal lookup and creation rules.
pub fn translate_path(
    root: &Path,
    input: &mut String,
    root_marker: &str,
) -> Result<(), &'static str> {
    let path = Path::new(input);
    if !path.is_absolute() {
        return Ok(());
    }
    if path.components().any(|part| part == Component::ParentDir) {
        return Err("accessDenied");
    }
    let relative = match path.strip_prefix(root) {
        Ok(relative) => relative.to_path_buf(),
        Err(_) => {
            // Stop at the first ancestor inside the vault. Canonicalizing a later component
            // could hide an in-vault symlink from the command's relative-path checks.
            let ancestors: Vec<_> = path.ancestors().collect();
            ancestors
                .into_iter()
                .rev()
                .find_map(|ancestor| {
                    let canonical = ancestor.canonicalize().ok()?;
                    let prefix = match canonical.strip_prefix(root) {
                        Ok(prefix) => prefix,
                        Err(_) if same_directory(root, &canonical) => Path::new(""),
                        Err(_) => return None,
                    };
                    Some(prefix.join(path.strip_prefix(ancestor).ok()?))
                })
                .ok_or("accessDenied")?
        }
    };
    if relative.as_os_str().is_empty() {
        *input = root_marker.to_owned();
        return Ok(());
    }
    let relative = relative.components().collect::<PathBuf>();
    let canonical = paths::confine(root, &root.join(&relative)).map_err(|_| "accessDenied")?;
    let canonical = canonical.strip_prefix(root).map_err(|_| "accessDenied")?;
    // Check both spellings so aliases such as Windows short names cannot hide a service path.
    for path in [&relative, canonical] {
        for component in path.components() {
            let Component::Normal(name) = component else {
                return Err("accessDenied");
            };
            // CLI relative paths use forward slashes even on Windows.
            if name
                .to_str()
                .is_none_or(|name| name.starts_with('.') || name.contains('\\'))
            {
                return Err("accessDenied");
            }
        }
    }
    paths::confine_rel_no_symlinks(root, &normalize_rel_path(&relative))
        .map_err(|_| "accessDenied")?;
    *input = normalize_rel_path(canonical);
    Ok(())
}

#[cfg(unix)]
fn same_directory(root: &Path, canonical: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;

    // Some case-insensitive Unix filesystems preserve the spelling passed to canonicalize.
    // Only the filesystem's directory identity can establish that both spellings match.
    std::fs::metadata(root)
        .ok()
        .zip(std::fs::metadata(canonical).ok())
        .is_some_and(|(root, candidate)| {
            candidate.is_dir() && root.dev() == candidate.dev() && root.ino() == candidate.ino()
        })
}

#[cfg(not(unix))]
fn same_directory(_root: &Path, _canonical: &Path) -> bool {
    false
}
