//! Local desktop launch arguments and queued note opens.

use std::collections::VecDeque;
use std::ffi::OsString;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use amby_core::desktop_launch::OPEN_NOTE_FLAG;
use amby_core::index::read_only::visible_note;
use serde::Serialize;
use tauri::{Emitter, Manager};

use crate::lock_util::LockExt;
use crate::path_grants::PathGrants;

const EVENT: &str = "amby:cli-open";
const MAX_PENDING: usize = 16;

#[derive(Clone, Serialize, specta::Type)]
pub struct CliOpenNote {
    vault: String,
    path: String,
}

#[derive(Default)]
pub struct PendingCliOpens(Mutex<VecDeque<CliOpenNote>>);

const DEV_UPDATES_FLAG: &str = "--dev-updates";
const DEV_UPDATES_EVENT: &str = "amby:dev-updates-launch";

#[derive(Default)]
pub struct DevUpdatesLaunch(AtomicBool);

fn split_launch_args(arguments: impl IntoIterator<Item = OsString>) -> (bool, Vec<OsString>) {
    let mut dev_updates = false;
    let open_args = arguments
        .into_iter()
        .filter(|argument| {
            if argument == DEV_UPDATES_FLAG {
                dev_updates = true;
                return false;
            }
            true
        })
        .collect();
    (dev_updates, open_args)
}

pub fn handle_launch(app: &tauri::AppHandle, arguments: impl IntoIterator<Item = OsString>) {
    let (dev_updates, open_args) = split_launch_args(arguments);
    if dev_updates
        && !app
            .state::<DevUpdatesLaunch>()
            .0
            .swap(true, Ordering::Relaxed)
    {
        let _ = app.emit(DEV_UPDATES_EVENT, ());
    }
    enqueue(app, open_args);
}

/// Whether this desktop session received the Dev updates launch flag.
#[tauri::command]
#[specta::specta]
pub fn dev_updates_launch_enabled(launch: tauri::State<'_, DevUpdatesLaunch>) -> bool {
    launch.0.load(Ordering::Relaxed)
}

fn parse(arguments: impl IntoIterator<Item = OsString>) -> Option<CliOpenNote> {
    let [flag, vault, path] = arguments.into_iter().collect::<Vec<_>>().try_into().ok()?;
    if flag != OPEN_NOTE_FLAG || !Path::new(&vault).is_absolute() {
        return None;
    }
    let vault = Path::new(&vault).canonicalize().ok()?;
    let path = path.into_string().ok()?;
    visible_note(&vault, &path).ok()?;
    Some(CliOpenNote {
        vault: vault.into_os_string().into_string().ok()?,
        path,
    })
}

pub fn enqueue(app: &tauri::AppHandle, arguments: impl IntoIterator<Item = OsString>) {
    let Some(request) = parse(arguments) else {
        return;
    };
    let queue = app.state::<PendingCliOpens>();
    let mut pending = queue.0.lock_or_recover();
    if pending.len() == MAX_PENDING {
        pending.pop_front();
    }
    pending.push_back(request);
    drop(pending);
    // The queue also covers launches before the main webview can listen.
    let _ = app.emit_to("main", EVENT, ());
}

#[tauri::command]
#[specta::specta]
pub fn take_cli_open(
    window: tauri::WebviewWindow,
    pending: tauri::State<'_, PendingCliOpens>,
    grants: tauri::State<'_, PathGrants>,
) -> Option<CliOpenNote> {
    if window.label() != "main" {
        return None;
    }
    let mut pending = pending.0.lock_or_recover();
    while let Some(request) = pending.pop_front() {
        let vault = Path::new(&request.vault);
        if vault.canonicalize().is_ok_and(|real| real == vault)
            && visible_note(vault, &request.path).is_ok()
        {
            // Only the validated argv request can grant a folder. The renderer
            // supplies no paths to this command.
            grants.grant_folder(vault);
            return Some(request);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dev_updates_is_a_gui_flag_and_preserves_a_note_open_request() {
        let split = |args: &[&str]| split_launch_args(args.iter().map(OsString::from));
        let note = [OPEN_NOTE_FLAG, "/vault", "note.md"];
        let expected = note.map(OsString::from).to_vec();
        assert_eq!(split(&[DEV_UPDATES_FLAG]), (true, vec![]));
        assert_eq!(split(&note), (false, expected.clone()));
        assert_eq!(
            split(&[DEV_UPDATES_FLAG, note[0], note[1], note[2]]),
            (true, expected.clone())
        );
        assert_eq!(
            split(&[note[0], note[1], note[2], DEV_UPDATES_FLAG]),
            (true, expected)
        );
        assert_eq!(
            split(&["--dev-updates=true"]),
            (false, vec!["--dev-updates=true".into()])
        );
    }
}
