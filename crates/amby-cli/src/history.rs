use std::fmt::Write as _;
use std::path::Path;

use amby_core::cli_ipc::{Action, Payload};
use amby_core::index::read_only::{visible_note, ReadVault};
use amby_core::note_versions;
use amby_core::structural;
use serde_json::json;

use crate::args::{History, Options};
use crate::{
    busy, choose_note, relative, request_desktop, stdout_field, terminal_field, Error, Output,
};

pub fn run(root: &Path, command: History, options: &Options, ru: bool) -> Result<Output, Error> {
    let note = match &command {
        History::List { note } | History::Show { note, .. } | History::Restore { note, .. } => note,
    };
    let path = note.replace('\\', "/");
    let path = if visible_note(root, &path).is_ok() {
        path
    } else {
        relative(root, &choose_note(&ReadVault::open(root)?, note)?.path)?
    };
    match command {
        History::List { .. } => {
            let listing = note_versions::list_read_only(
                root,
                &path,
                options.limit.unwrap_or(note_versions::MAX_VERSIONS),
            )?;
            let mut text = String::new();
            for entry in listing["versions"].as_array().into_iter().flatten() {
                let id = entry["id"].as_str().unwrap_or_default();
                let reason = stdout_field(entry["reason"].as_str().unwrap_or_default());
                // Scripts keep the raw milliseconds; a person reads a local date.
                let created = entry["createdAtMs"]
                    .as_i64()
                    .filter(|_| terminal_field::stdout_is_terminal())
                    .and_then(terminal_field::local_time)
                    .unwrap_or_else(|| entry["createdAtMs"].to_string());
                let _ = writeln!(text, "{id}\t{created}\t{reason}\t{}", entry["sizeBytes"],);
            }
            if text.is_empty() {
                text = if ru {
                    "Сохранённых версий нет.\n"
                } else {
                    "No saved versions.\n"
                }
                .to_owned();
            }
            Ok(Output::new(listing, text))
        }
        History::Show { id, .. } => {
            let snapshot = note_versions::read_for_note(root, &path, &id)?;
            let content = snapshot["content"].as_str().unwrap_or_default().to_owned();
            Ok(Output::new(snapshot, content))
        }
        History::Restore { id, .. } => restore(root, &path, &id, options, ru),
    }
}

fn restore(
    root: &Path,
    path: &str,
    id: &str,
    options: &Options,
    ru: bool,
) -> Result<Output, Error> {
    // Reject a malformed version ID locally so `invalidArguments` from desktop delegation
    // reliably indicates an older desktop that does not recognize `restoreVersion`.
    note_versions::validate_id(id)?;
    let result = if options.dry_run {
        note_versions::restore_for_note(root, path, id, true)?
    } else {
        busy::run(
            || {
                let _lease = structural::try_lease(root)?;
                note_versions::restore_for_note(root, path, id, false)
            },
            || match request_desktop(
                root,
                Action::RestoreVersion {
                    path: path.to_owned(),
                    id: id.to_owned(),
                },
            ) {
                Ok(Payload::RestoreVersion(value)) => Ok(value),
                Ok(_) => Err(Error::from("desktopRequestInterrupted")),
                Err(mut error) => {
                    if matches!(error.code, "invalidArguments" | "desktopProtocolVersion") {
                        error.detail.insert("olderDesktop".into(), json!(true));
                        let hint = if ru {
                            "Открытый Amby, возможно, старше этой команды. Обновите или перезапустите его."
                        } else {
                            "The open Amby may be older than this command. Update or restart it."
                        };
                        error.detail.insert("hint".into(), json!(hint));
                    }
                    Err(error)
                }
            },
            false,
        )?
    };
    let shown_path = stdout_field(result["path"].as_str().unwrap_or(path));
    let changed = result["changed"].as_bool().unwrap_or(false);
    let text = match (options.dry_run, changed, ru) {
        (true, true, false) if result["asCopy"] == true => {
            format!("Would restore {id} as a separate copy beside {shown_path}\n")
        }
        (true, true, true) if result["asCopy"] == true => {
            format!("Версия {id} будет восстановлена отдельной копией рядом с {shown_path}\n")
        }
        (false, true, false) if result["asCopy"] == true => {
            format!("Restored {id} as a separate copy at {shown_path}\n")
        }
        (false, true, true) if result["asCopy"] == true => {
            format!("Версия {id} восстановлена отдельной копией в {shown_path}\n")
        }
        (true, true, false) => format!("Would restore {id} to {shown_path}\n"),
        (true, true, true) => format!("Будет восстановлена версия {id} в {shown_path}\n"),
        (_, false, false) => format!("Already matches {id}: {shown_path}\n"),
        (_, false, true) => format!("Заметка уже совпадает с версией {id}: {shown_path}\n"),
        (false, true, false) => format!("Restored {id} to {shown_path}\n"),
        (false, true, true) => format!("Восстановлена версия {id} в {shown_path}\n"),
    };
    Ok(Output::new(result, text))
}
