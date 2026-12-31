//! Which key of the header a property is (appendix З: З1, З24–З27), and the look of a property
//! (З45–З47): the template laid under the differences of the note.

use std::path::{Path, PathBuf};

use amby_sync_core::engine::props_groups::name_key;
use rusqlite::{Connection, OptionalExtension};
use unicode_normalization::UnicodeNormalization;

use super::error::PropertyError;
use super::{Diff, KeyMatch};
use crate::frontmatter::{self, HeaderKey, HeaderKeys};
use crate::property_template;

fn nfc(text: &str) -> String {
    text.nfc().collect()
}

/// A key of Amby, never a property (З24).
pub(super) fn is_reserved(key: &str) -> bool {
    key.trim().to_ascii_lowercase().starts_with("amby-")
}

fn find(keys: &[HeaderKey], name: &str) -> KeyMatch {
    let wanted = nfc(name);
    let usable: Vec<&HeaderKey> = keys.iter().filter(|k| !is_reserved(&k.key)).collect();
    let found = |key: &HeaderKey| KeyMatch::Found {
        key: key.key.clone(),
        value: key.value.clone(),
        complex: key.complex,
    };
    let exact: Vec<&&HeaderKey> = usable.iter().filter(|k| nfc(&k.key) == wanted).collect();
    match exact.as_slice() {
        [one] => return found(one),
        [] => {}
        many => {
            return KeyMatch::Ambiguous {
                keys: many.iter().map(|k| k.key.clone()).collect(),
            }
        }
    }
    let folded: Vec<&&HeaderKey> = usable
        .iter()
        .filter(|k| nfc(&k.key).eq_ignore_ascii_case(&wanted))
        .collect();
    match folded.as_slice() {
        [] => KeyMatch::Missing,
        [one] => found(one),
        many => KeyMatch::Ambiguous {
            keys: many.iter().map(|k| k.key.clone()).collect(),
        },
    }
}

/// Matches a name against the keys of a header: exact (after NFC), then the only match ignoring
/// ASCII case; `previous_name` only when `name` is absent (З1, З24, З29).
pub(super) fn resolve(keys: &[HeaderKey], name: &str, previous_name: Option<&str>) -> KeyMatch {
    if is_reserved(name) || name.trim().is_empty() {
        return KeyMatch::Missing;
    }
    match find(keys, name) {
        KeyMatch::Missing => match previous_name {
            Some(previous) if !is_reserved(previous) && !previous.trim().is_empty() => {
                find(keys, previous)
            }
            _ => KeyMatch::Missing,
        },
        other => other,
    }
}

/// Looks for the key of the property `name` in the header of `note_text` (З1): exact (after NFC),
/// then the only match ignoring ASCII case. Only keys that YAML reads as strings; `amby-*` keys
/// never (З24). `previous_name` is tried only when `name` is absent (З29).
pub fn match_key(note_text: &str, name: &str, previous_name: Option<&str>) -> KeyMatch {
    match frontmatter::header_keys(note_text) {
        HeaderKeys::Absent => KeyMatch::Missing,
        HeaderKeys::Unreadable => KeyMatch::HeaderUnreadable,
        HeaderKeys::Keys(keys) => resolve(&keys, name, previous_name),
    }
}

/// A note whose header can be trusted: it exists, has one `amby-id` that is its own, and a header
/// that reads (З12, З25).
pub(super) struct NoteAccess {
    pub path: PathBuf,
    pub text: String,
    pub keys: Vec<HeaderKey>,
}

/// Opens a note for the properties, or says why it cannot be trusted (З25): the header is
/// damaged, there is no id or the id is duplicated, the file is missing.
pub(super) fn open_note(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
) -> Result<NoteAccess, PropertyError> {
    crate::index::identity::ensure_unique_identity(conn, note_id)?;
    let rel: Option<String> = conn
        .query_row("SELECT path FROM notes WHERE id = ?1", [note_id], |row| {
            row.get(0)
        })
        .optional()?;
    let rel = rel.ok_or_else(|| PropertyError::NoteNotFound(note_id.to_string()))?;
    let path = vault.join(rel);
    let text = std::fs::read_to_string(&path)?;
    let parsed = frontmatter::parse_markdown(&text);
    if parsed.frontmatter_status.is_malformed() {
        return Err(PropertyError::Header(
            "Properties are unavailable while the header is malformed",
        ));
    }
    if parsed.identity_error.is_some() || parsed.id.as_deref() != Some(note_id) {
        return Err(PropertyError::NoIdentity("The note has no usable amby-id"));
    }
    match frontmatter::header_keys(&text) {
        HeaderKeys::Keys(keys) => Ok(NoteAccess { path, text, keys }),
        _ => Err(PropertyError::Header(
            "Properties are unavailable while the header is malformed",
        )),
    }
}

// ----- the look of a property (З45–З47) -----

/// Type, icon and options of a property.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Look {
    pub property_type: String,
    pub icon: String,
    pub settings: String,
    pub from_template: bool,
}

/// What a name looks like with no record: the template or plain text without an icon (З45).
pub(super) fn base_look(name: &str) -> Look {
    match property_template::lookup(name) {
        Some(found) => Look {
            property_type: found.property_type,
            icon: found.icon,
            settings: found.settings,
            from_template: true,
        },
        None => Look {
            property_type: "text".to_string(),
            icon: String::new(),
            settings: String::new(),
            from_template: false,
        },
    }
}

/// The template laid under the differences of the note (З46).
pub(super) fn look_of(name: &str, diff: Option<&Diff>) -> Look {
    let mut look = base_look(name);
    if let Some(diff) = diff {
        if let Some(icon) = &diff.icon {
            look.icon = icon.clone();
        }
        if let Some(property_type) = &diff.property_type {
            look.property_type = property_type.clone();
        }
        if let Some(settings) = &diff.settings {
            look.settings = settings.clone();
        }
    }
    look
}

/// Puts `look` into `diff` as the differences from the template (or plain text) for `name`
/// (З47): a field equal to the base is not written.
pub(super) fn set_look(diff: &mut Diff, name: &str, look: &Look) {
    let base = base_look(name);
    diff.icon = (look.icon != base.icon).then(|| look.icon.clone());
    diff.property_type =
        (look.property_type != base.property_type).then(|| look.property_type.clone());
    diff.settings = (!same_settings(&look.settings, &base.settings)).then(|| look.settings.clone());
}

/// Does the value fit the type (З26)? An empty value fits every type.
pub(super) fn fits_type(value: &str, property_type: &str) -> bool {
    let value = value.trim();
    if value.is_empty() {
        return true;
    }
    match property_type {
        "checkbox" => matches!(value.to_ascii_lowercase().as_str(), "true" | "false"),
        "number" => value.parse::<f64>().is_ok(),
        _ => true,
    }
}

/// The options and the default of a select, from either form of `settings` (З62): the new JSON
/// `{"options":[…],"default":"…"}`, or the old comma list.
fn read_settings(settings: &str) -> (Vec<String>, Option<String>) {
    if settings.trim_start().starts_with('{') {
        if let Ok(serde_json::Value::Object(map)) = serde_json::from_str(settings) {
            let options: Vec<String> = map
                .get("options")
                .and_then(serde_json::Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(serde_json::Value::as_str)
                        .map(|item| item.trim().to_string())
                        .filter(|item| !item.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            let default = map
                .get("default")
                .and_then(serde_json::Value::as_str)
                .filter(|d| options.iter().any(|o| o == d))
                .map(str::to_string);
            return (options, default);
        }
    }
    (
        settings
            .split(',')
            .map(|option| option.trim().to_string())
            .filter(|option| !option.is_empty())
            .collect(),
        None,
    )
}

/// The options of a select, whichever form `settings` has (З62).
pub(super) fn options_of(settings: &str) -> Vec<String> {
    read_settings(settings).0
}

/// The colours chosen for the options, by option (З63): none in the old form or when the map is
/// absent, so "no colour chosen" and an empty map are the same.
fn colors_of(settings: &str) -> serde_json::Map<String, serde_json::Value> {
    if settings.trim_start().starts_with('{') {
        if let Ok(serde_json::Value::Object(map)) = serde_json::from_str(settings) {
            if let Some(serde_json::Value::Object(colors)) = map.get("colors") {
                return colors.clone();
            }
        }
    }
    serde_json::Map::new()
}

/// Do two `settings` say the same: the same options, default and colours, in either form
/// (З62, З63)?
pub(super) fn same_settings(a: &str, b: &str) -> bool {
    read_settings(a) == read_settings(b) && colors_of(a) == colors_of(b)
}

/// Is a value of a select outside its options (З45)?
pub(super) fn outside_options(value: &str, property_type: &str, settings: &str) -> bool {
    if !matches!(property_type, "select") || value.trim().is_empty() {
        return false;
    }
    let options = options_of(settings);
    !options.is_empty() && !options.iter().any(|option| option == value.trim())
}

/// Is `name` usable as the name of a property (З24, З47)?
pub(super) fn check_name(name: &str) -> Result<(), PropertyError> {
    if name.trim().is_empty() {
        return Err(PropertyError::InvalidName("Property name cannot be empty"));
    }
    if is_reserved(name) {
        return Err(PropertyError::InvalidName(
            "A property name cannot start with amby-",
        ));
    }
    if !frontmatter::is_safe_binding_key(name) {
        return Err(PropertyError::InvalidName(
            "Property name has characters a header key cannot have",
        ));
    }
    Ok(())
}

/// The same name after NFC and without ASCII case (З47).
pub(super) fn same_name(a: &str, b: &str) -> bool {
    name_key(a) == name_key(b)
}

/// Icon, type and options of a record shown without a key, for the interface (З3).
pub fn look_for_view(name: &str, diff: &Diff) -> (String, String, String) {
    let look = look_of(name, Some(diff));
    (look.icon, look.property_type, look.settings)
}
