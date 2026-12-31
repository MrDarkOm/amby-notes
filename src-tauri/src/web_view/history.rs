//! The browsing history of web tabs: a file of this device in the app data folder, never in a
//! vault and never synced. Addresses and titles are personal: they are not written to any log.

use std::fs;
use std::path::Path;

use amby_core::atomic_fs::atomic_write_bytes;
use serde::{Deserialize, Serialize};

pub const HISTORY_FILE: &str = "web-history.json";
pub const ERR_HISTORY: &str = "WebHistoryFailed";
const VERSION: u32 = 1;
const MAX_ENTRIES: usize = 500;
const MAX_ADDRESS_LEN: usize = 8_192;
const MAX_TITLE_CHARS: usize = 300;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WebHistoryEntry {
    pub id: String,
    pub address: String,
    pub title: String,
    /// Milliseconds since the Unix epoch.
    pub visited_at: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WebHistory {
    pub record: bool,
    /// Newest first.
    pub entries: Vec<WebHistoryEntry>,
}

/// What a shown page has to tell the history.
#[derive(Debug, Clone, PartialEq)]
pub struct Visit {
    pub address: String,
    pub title: String,
    /// The same page as last time, under another title.
    pub retitle: bool,
}

/// What one view has already reported.
#[derive(Default)]
pub struct Seen(Option<(String, String)>);

impl Seen {
    pub fn note(&mut self, address: &str, title: &str) -> Option<Visit> {
        let retitle = match &self.0 {
            Some((last, shown)) if last == address => {
                if shown == title {
                    return None;
                }
                true
            }
            _ => false,
        };
        self.0 = Some((address.to_owned(), title.to_owned()));
        Some(Visit {
            address: address.to_owned(),
            title: title.to_owned(),
            retitle,
        })
    }
}

#[derive(Serialize, Deserialize)]
struct Stored {
    version: u32,
    #[serde(flatten)]
    history: WebHistory,
}

fn read(root: &Path) -> Result<WebHistory, &'static str> {
    let text = match fs::read_to_string(root.join(HISTORY_FILE)) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(WebHistory {
                record: true,
                entries: Vec::new(),
            })
        }
        Err(_) => return Err(ERR_HISTORY),
    };
    let stored: Stored = serde_json::from_str(&text).map_err(|_| ERR_HISTORY)?;
    if stored.version != VERSION {
        return Err(ERR_HISTORY);
    }
    Ok(stored.history)
}

fn write(root: &Path, history: WebHistory) -> Result<(), &'static str> {
    let bytes = serde_json::to_vec(&Stored {
        version: VERSION,
        history,
    })
    .map_err(|_| ERR_HISTORY)?;
    atomic_write_bytes(&root.join(HISTORY_FILE), &bytes).map_err(|_| ERR_HISTORY)
}

/// Reads, changes and writes back under the app data lock, which "Start over" holds too.
fn change(root: &Path, f: impl FnOnce(&mut WebHistory) -> bool) -> Result<(), &'static str> {
    let _guard = crate::app_data::lock_app_data_writes().map_err(|_| ERR_HISTORY)?;
    let mut history = read(root)?;
    if f(&mut history) {
        write(root, history)?;
    }
    Ok(())
}

pub fn list(root: &Path) -> Result<WebHistory, &'static str> {
    read(root)
}

pub fn set_recording(root: &Path, record: bool) -> Result<(), &'static str> {
    change(root, |history| {
        history.record = record;
        true
    })
}

/// Removes one entry, or all of them. Removing all also replaces a file that cannot be read.
pub fn remove(root: &Path, id: Option<&str>) -> Result<(), &'static str> {
    let Some(id) = id else {
        let _guard = crate::app_data::lock_app_data_writes().map_err(|_| ERR_HISTORY)?;
        let record = read(root).map_or(true, |history| history.record);
        return write(
            root,
            WebHistory {
                record,
                entries: Vec::new(),
            },
        );
    };
    change(root, |history| {
        history.entries.retain(|entry| entry.id != id);
        true
    })
}

pub fn record(root: &Path, visit: &Visit, now_ms: f64) -> Result<(), &'static str> {
    // The same check as navigation: `http` or `https` without credentials.
    let Ok(address) = super::allowed_address(&visit.address) else {
        return Ok(());
    };
    if address.len() > MAX_ADDRESS_LEN {
        return Ok(());
    }
    let title: String = visit
        .title
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_TITLE_CHARS)
        .collect();
    change(root, |history| {
        if !history.record {
            return false;
        }
        if visit.retitle {
            return match history.entries.iter_mut().find(|e| e.address == address) {
                Some(entry) => {
                    entry.title = title;
                    true
                }
                None => false,
            };
        }
        history.entries.insert(
            0,
            WebHistoryEntry {
                id: ulid::Ulid::generate().to_string(),
                address,
                title,
                visited_at: now_ms,
            },
        );
        history.entries.truncate(MAX_ENTRIES);
        true
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn visit(address: &str, title: &str) -> Visit {
        Visit {
            address: address.into(),
            title: title.into(),
            retitle: false,
        }
    }

    fn addresses(root: &Path) -> Vec<String> {
        list(root)
            .unwrap()
            .entries
            .into_iter()
            .map(|entry| entry.address)
            .collect()
    }

    #[test]
    fn visits_are_kept_newest_first_and_capped() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let empty = list(root).unwrap();
        assert!(empty.record && empty.entries.is_empty());
        for n in 0..MAX_ENTRIES + 2 {
            record(
                root,
                &visit(&format!("https://example.com/{n}"), "t"),
                n as f64,
            )
            .unwrap();
        }
        let all = addresses(root);
        assert_eq!(all.len(), MAX_ENTRIES);
        assert_eq!(all[0], format!("https://example.com/{}", MAX_ENTRIES + 1));
        assert_eq!(all[MAX_ENTRIES - 1], "https://example.com/2");
    }

    #[test]
    fn only_web_addresses_are_recorded_and_titles_are_cleaned() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for address in [
            "about:blank",
            "file:///etc/passwd",
            "https://user:secret@example.com/",
            "data:text/html,x",
        ] {
            record(root, &visit(address, "x"), 1.0).unwrap();
        }
        assert!(addresses(root).is_empty());
        let long = format!("a\nb{}", "c".repeat(400));
        record(root, &visit("http://example.com/", &long), 1.0).unwrap();
        let entry = list(root).unwrap().entries.remove(0);
        assert_eq!(entry.title.chars().count(), MAX_TITLE_CHARS);
        assert!(entry.title.starts_with("abc"));
    }

    #[test]
    fn a_new_title_of_the_same_page_renames_its_entry() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        record(root, &visit("https://example.com/", ""), 1.0).unwrap();
        record(root, &visit("https://example.org/", "Other"), 2.0).unwrap();
        record(
            root,
            &Visit {
                retitle: true,
                ..visit("https://example.com/", "Example")
            },
            3.0,
        )
        .unwrap();
        let entries = list(root).unwrap().entries;
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[1].title, "Example");
        assert_eq!(entries[1].visited_at, 1.0);
    }

    #[test]
    fn entries_are_removed_one_by_one_or_all() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        record(root, &visit("https://example.com/", "a"), 1.0).unwrap();
        record(root, &visit("https://example.org/", "b"), 1.0).unwrap();
        let first = list(root).unwrap().entries[0].id.clone();
        remove(root, Some(&first)).unwrap();
        assert_eq!(addresses(root), ["https://example.com/"]);
        set_recording(root, false).unwrap();
        remove(root, None).unwrap();
        let history = list(root).unwrap();
        assert!(history.entries.is_empty());
        assert!(!history.record, "clearing keeps the switch");
    }

    #[test]
    fn nothing_is_recorded_while_recording_is_off() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        set_recording(root, false).unwrap();
        record(root, &visit("https://example.com/", "a"), 1.0).unwrap();
        assert!(addresses(root).is_empty());
        set_recording(root, true).unwrap();
        record(root, &visit("https://example.com/", "a"), 1.0).unwrap();
        assert_eq!(addresses(root).len(), 1);
    }

    #[test]
    fn a_damaged_or_newer_file_is_left_alone_until_history_is_cleared() {
        for damaged in ["not json", r#"{"version":2,"record":false,"entries":[]}"#] {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path();
            let file = root.join(HISTORY_FILE);
            fs::write(&file, damaged).unwrap();
            assert_eq!(list(root), Err(ERR_HISTORY));
            assert!(record(root, &visit("https://example.com/", "a"), 1.0).is_err());
            assert!(set_recording(root, true).is_err());
            assert!(remove(root, Some("x")).is_err());
            assert_eq!(fs::read_to_string(&file).unwrap(), damaged);
            remove(root, None).unwrap();
            assert!(addresses(root).is_empty());
        }
    }

    #[test]
    fn a_view_reports_each_page_once_and_a_late_title_as_a_rename() {
        let mut seen = Seen::default();
        let first = seen.note("https://example.com/", "").unwrap();
        assert!(!first.retitle);
        assert_eq!(seen.note("https://example.com/", ""), None);
        assert!(
            seen.note("https://example.com/", "Example")
                .unwrap()
                .retitle
        );
        assert!(
            !seen
                .note("https://example.org/", "Example")
                .unwrap()
                .retitle
        );
        assert!(
            !seen
                .note("https://example.com/", "Example")
                .unwrap()
                .retitle
        );
    }
}
