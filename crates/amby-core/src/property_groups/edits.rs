//! Edits of one note: the value into the header, the look into the group, and the operations
//! that touch both (appendix З: З9, З24–З29, З55). A refusal comes before the first write (З28).

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde_json::{json, Value};
use ulid::Ulid;

use super::error::PropertyError;
use super::files::{self, read_entry, require_groups, update_entry, EDIT_ATTEMPTS};
use super::header::{
    check_name, look_of, open_note, resolve, same_name, set_look, Look, NoteAccess,
};
use super::panel::{refresh_cache, resolve_note, Resolved};
use super::{Design, KeyMatch, NoteEntry, RecoverReport, RenameHint};
use crate::atomic_fs::{replace_bytes, ReplaceError};
use crate::frontmatter::{self, HeaderKeys};
use crate::paths::{hold_text_write, TextWriteLock};

// ----- preparation -----

/// A note ready for an edit: its header can be trusted, its group can be written. The text lock is
/// held as long as this lives, so what was checked stays true for sync, the CLI and MCP.
struct Ctx {
    _text_write: Option<TextWriteLock>,
    access: NoteAccess,
    entry: Option<NoteEntry>,
    resolved: Resolved,
}

/// The checks that come before any write (З12, З25, З28, З48, З51).
fn prepare(conn: &Connection, vault: &Path, note_id: &str) -> Result<Ctx, PropertyError> {
    require_groups(vault)?;
    let text_write = hold_text_write(vault)?;
    let access = open_note(conn, vault, note_id)?;
    let (file, bad) = files::read_group(vault, note_id)?;
    if !bad.is_empty() {
        return Err(PropertyError::Damaged(
            "The file of the group has a line that cannot be used".to_string(),
        ));
    }
    let entry = file.entries.into_iter().find(|e| e.id == note_id);
    let resolved = resolve_note(&access.keys, entry.as_ref(), false);
    Ok(Ctx {
        _text_write: text_write,
        access,
        entry,
        resolved,
    })
}

impl Ctx {
    fn property(&self, name: &str) -> Option<&super::ActiveProperty> {
        self.resolved
            .active
            .iter()
            .find(|p| same_name(&p.name, name))
    }

    fn record_name(&self, name: &str) -> Option<String> {
        self.entry
            .as_ref()?
            .props
            .keys()
            .find(|key| same_name(key, name))
            .cloned()
    }

    /// Every name of the note: keys of the header and records (З47).
    fn names(&self) -> BTreeSet<String> {
        self.access
            .keys
            .iter()
            .map(|k| k.key.clone())
            .chain(self.entry.iter().flat_map(|e| e.props.keys().cloned()))
            .map(|name| amby_sync_core::engine::props_groups::name_key(&name))
            .collect()
    }
}

/// Drops from `order` and `dismissedRenames` what points at nothing (З44, З47). Called only by
/// real writes.
fn prune(entry: &mut NoteEntry, names: &BTreeSet<String>) {
    let alive = |name: &str| names.contains(&amby_sync_core::engine::props_groups::name_key(name));
    entry.order.retain(|name| alive(name));
    entry
        .dismissed_renames
        .retain(|[old, new]| alive(old) && alive(new));
}

/// Whether the checks made on `access` hold for `text` too: the same note, a header that reads, and
/// every key in `names` as it was (the same spelling and value, or absent).
fn still_holds(access: &NoteAccess, note_id: &str, text: &str, names: &[&str]) -> bool {
    let parsed = frontmatter::parse_markdown(text);
    if parsed.frontmatter_status.is_malformed() || parsed.id.as_deref() != Some(note_id) {
        return false;
    }
    let HeaderKeys::Keys(keys) = frontmatter::header_keys(text) else {
        return false;
    };
    names
        .iter()
        .all(|name| resolve(&keys, name, None) == resolve(&access.keys, name, None))
}

/// Writes the note as `edit` makes it from the text on disk now. That normally is the text the
/// caller checked; when a program that does not know the text lock saved the note since, the edit
/// is made on the new text, so neither of the two is lost. It is refused when the keys it touches,
/// `names`, are not as they were checked. The old version must be kept before anything is written.
fn write_note(
    vault: &Path,
    access: &NoteAccess,
    note_id: &str,
    names: &[&str],
    reason: &str,
    edit: impl Fn(&str) -> Result<String, frontmatter::YamlBindingError>,
) -> Result<Option<Written>, PropertyError> {
    let _text_write = hold_text_write(vault)?;
    for _ in 0..EDIT_ATTEMPTS {
        let before = fs::read_to_string(&access.path)?;
        if before != access.text && !still_holds(access, note_id, &before, names) {
            break;
        }
        let content = edit(&before)?;
        if content == before {
            return Ok(None);
        }
        let bytes = frontmatter::text_bytes_from_template(&before, &content)?;
        crate::history::snapshot_before_write(vault, &access.path, &bytes, reason)?;
        match replace_bytes(vault, &access.path, before.as_bytes(), &bytes) {
            Err(ReplaceError::Changed) => {}
            written => {
                written?;
                return Ok(Some(Written {
                    before: before.into_bytes(),
                    after: bytes,
                }));
            }
        }
    }
    Err(PropertyError::Changed)
}

/// What [`write_note`] replaced and what it put there, for a caller that may have to take the
/// write back.
struct Written {
    before: Vec<u8>,
    after: Vec<u8>,
}

/// The journal folder, local, not synchronised (З28).
pub fn ops_dir(vault: &Path) -> PathBuf {
    vault.join(".amby").join("property-ops")
}

/// Writes the journal of an operation before its first write (З28).
fn begin_op(vault: &Path, body: Value) -> Result<PathBuf, PropertyError> {
    let path = ops_dir(vault).join(format!("{}.json", Ulid::generate()));
    let mut bytes = serde_json::to_vec_pretty(&body)?;
    bytes.push(b'\n');
    frontmatter::atomic_write_bytes_new(&path, &bytes)
        .map_err(|error| PropertyError::not_created("Failed to write the journal", error))?;
    Ok(path)
}

fn end_op(path: &Path) {
    let _ = fs::remove_file(path);
}

fn refresh(conn: &Connection, vault: &Path, note_id: &str) {
    let _ = refresh_cache(conn, vault, note_id);
}

/// Sets the differences of a property from a look, or removes the property when nothing differs.
fn store_look(entry: &mut NoteEntry, name: &str, look: &Look) {
    let key = entry
        .props
        .keys()
        .find(|k| same_name(k, name))
        .cloned()
        .unwrap_or_else(|| name.to_string());
    let mut diff = entry.props.remove(&key).unwrap_or_default();
    set_look(&mut diff, &key, look);
    entry.props.insert(key, diff);
}

/// Moves the record of a property to another name; the look it had is kept as differences from
/// the template of the new name (З55).
fn move_prop(
    entry: &mut NoteEntry,
    from: &str,
    look_before: &Look,
    to: &str,
    previous_name: Option<String>,
) {
    let key = entry
        .props
        .keys()
        .find(|k| same_name(k, from))
        .cloned()
        .unwrap_or_else(|| from.to_string());
    let mut diff = entry.props.remove(&key).unwrap_or_default();
    set_look(&mut diff, to, look_before);
    diff.previous_name = previous_name;
    entry.props.insert(to.to_string(), diff);
    for name in &mut entry.order {
        if same_name(name, from) {
            *name = to.to_string();
        }
    }
    for [old, new] in &mut entry.dismissed_renames {
        if same_name(new, from) {
            *new = to.to_string();
        }
        if same_name(old, from) {
            *old = to.to_string();
        }
    }
}

// ----- creation (З28) -----

/// A new property: the key goes into the header first, then the record, if any (З28). Returns
/// the name it was given (trimmed).
pub fn create_property(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    design: Design,
    value: &str,
) -> Result<String, PropertyError> {
    create(conn, vault, note_id, design, value, None, false)
}

/// The value a new property of the CLI or MCP starts with.
pub enum FirstValue<'a> {
    Text(&'a str),
    List(&'a [String]),
}

/// [`create_property`] with the value in the same write of the note, all or nothing: a value the
/// type refuses writes nothing, and a record that cannot be written puts the note back.
pub fn create_property_with_value(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    design: Design,
    value: FirstValue<'_>,
) -> Result<String, PropertyError> {
    create(conn, vault, note_id, design, "", Some(value), true)
}

fn create(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    design: Design,
    value: &str,
    then: Option<FirstValue<'_>>,
    all_or_nothing: bool,
) -> Result<String, PropertyError> {
    let name = design.name.trim().to_string();
    check_name(&name)?;
    let ctx = prepare(conn, vault, note_id)?;
    // A key of the header holds a value of the person, with a record of its look or not, in one
    // spelling or several: it is never created again over that value.
    let has_record = ctx
        .entry
        .as_ref()
        .is_some_and(|e| e.props.keys().any(|k| same_name(k, &name)));
    let has_key = matches!(
        resolve(&ctx.access.keys, &name, None),
        KeyMatch::Found { .. } | KeyMatch::Ambiguous { .. }
    );
    if has_record || has_key {
        return Err(PropertyError::NameTaken(name));
    }
    if matches!(then, Some(FirstValue::Text(text)) if text.trim().is_empty()) {
        refuse_clearing_status(vault, &ctx.access.path, &name)?;
    }
    let journal = begin_op(
        vault,
        json!({"version": 1, "op": "create", "noteId": note_id, "name": name}),
    )?;
    let written = write_note(
        vault,
        &ctx.access,
        note_id,
        &[&name],
        "property-create",
        |text| {
            let kind = &design.property_type;
            let created =
                frontmatter::upsert_frontmatter_property(text, note_id, &name, value, kind)?;
            match then {
                None => Ok(created),
                Some(FirstValue::Text(value)) => {
                    frontmatter::upsert_frontmatter_property(&created, note_id, &name, value, kind)
                }
                Some(FirstValue::List(items)) => {
                    frontmatter::upsert_frontmatter_list(&created, note_id, &name, items)
                }
            }
        },
    )?;
    let look = Look {
        property_type: design.property_type.clone(),
        icon: design.icon.clone(),
        settings: design.settings.clone(),
        from_template: false,
    };
    let mut names = ctx.names();
    names.insert(amby_sync_core::engine::props_groups::name_key(&name));
    let recorded = update_entry(conn, vault, note_id, |old| {
        let mut entry = old.unwrap_or_default();
        store_look(&mut entry, &name, &look);
        if !entry.order.is_empty() {
            entry.order.push(name.clone());
        }
        prune(&mut entry, &names);
        Ok(Some(entry))
    });
    if let Err(error) = recorded {
        // Without this the journal finishes the operation later, as it does for the app.
        if let Some(written) = written.filter(|_| all_or_nothing) {
            if replace_bytes(vault, &ctx.access.path, &written.after, &written.before).is_ok() {
                end_op(&journal);
            }
        }
        return Err(error);
    }
    end_op(&journal);
    refresh(conn, vault, note_id);
    Ok(name)
}

// ----- value (З1, З24, З26) -----

/// Writes the value into the found spelling of the key (З1, З24, З26).
/// A Status of a database row always has a value: the property panel cannot clear it.
fn refuse_clearing_status(vault: &Path, path: &Path, name: &str) -> Result<(), PropertyError> {
    match crate::vault_tools::database_values::row_property(vault, path, name) {
        Ok(Some((_, property))) if crate::database::format::status_is_required(&property) => Err(
            PropertyError::Refused("A Status cannot be cleared: it always has a value".to_string()),
        ),
        _ => Ok(()),
    }
}

pub fn set_value(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    name: &str,
    value: &str,
) -> Result<(), PropertyError> {
    require_groups(vault)?;
    let _text_write = hold_text_write(vault)?;
    let access = open_note(conn, vault, note_id)?;
    if value.trim().is_empty() {
        refuse_clearing_status(vault, &access.path, name)?;
    }
    let (entry, state) = super::panel::group_state(vault, note_id)?;
    if state.own_line_bad || state.format_newer {
        return Err(PropertyError::ReadOnly);
    }
    let resolved = resolve_note(&access.keys, entry.as_ref(), false);
    let property = resolved
        .active
        .iter()
        .find(|p| same_name(&p.name, name))
        .ok_or_else(|| PropertyError::NotFound(format!("No such property: {name}")))?;
    if property.read_only {
        return Err(PropertyError::Header(
            "This value cannot be rewritten without loss",
        ));
    }
    let names = [property.key.as_str()];
    write_note(vault, &access, note_id, &names, "property-upsert", |text| {
        frontmatter::upsert_frontmatter_property(
            text,
            note_id,
            &property.key,
            value,
            &property.property_type,
        )
    })?;
    refresh(conn, vault, note_id);
    Ok(())
}

/// Writes a list as the value of a multi-select: the items as they are, one YAML item each, never
/// glued with commas (З62).
pub fn set_list_value(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    name: &str,
    items: &[String],
) -> Result<(), PropertyError> {
    require_groups(vault)?;
    let _text_write = hold_text_write(vault)?;
    let access = open_note(conn, vault, note_id)?;
    let (entry, state) = super::panel::group_state(vault, note_id)?;
    if state.own_line_bad || state.format_newer {
        return Err(PropertyError::ReadOnly);
    }
    let resolved = resolve_note(&access.keys, entry.as_ref(), false);
    let property = resolved
        .active
        .iter()
        .find(|p| same_name(&p.name, name))
        .ok_or_else(|| PropertyError::NotFound(format!("No such property: {name}")))?;
    if property.read_only {
        return Err(PropertyError::Header(
            "This value cannot be rewritten without loss",
        ));
    }
    let names = [property.key.as_str()];
    write_note(vault, &access, note_id, &names, "property-upsert", |text| {
        frontmatter::upsert_frontmatter_list(text, note_id, &property.key, items)
    })?;
    refresh(conn, vault, note_id);
    Ok(())
}

/// Changes the type: the record first, then the value when it is rewritten and the conversion is
/// reversible (З26, З28).
pub fn change_type(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    name: &str,
    property_type: &str,
) -> Result<(), PropertyError> {
    let ctx = prepare(conn, vault, note_id)?;
    refuse_clearing_status(vault, &ctx.access.path, name)?;
    let property = ctx.property(name).cloned();
    let record = ctx.record_name(name);
    let (name, mut look) = match (&property, &record) {
        (Some(p), _) => (
            p.name.clone(),
            look_of(
                &p.name,
                ctx.entry.as_ref().and_then(|e| e.props.get(&p.name)),
            ),
        ),
        (None, Some(record)) => (
            record.clone(),
            look_of(record, ctx.entry.as_ref().and_then(|e| e.props.get(record))),
        ),
        _ => return Err(PropertyError::NotFound(format!("No such property: {name}"))),
    };
    look.property_type = property_type.to_string();
    let journal = begin_op(
        vault,
        json!({"version": 1, "op": "type", "noteId": note_id, "name": name}),
    )?;
    let names = ctx.names();
    update_entry(conn, vault, note_id, |old| {
        let mut entry = old.unwrap_or_default();
        store_look(&mut entry, &name, &look);
        prune(&mut entry, &names);
        Ok(Some(entry))
    })?;
    if let Some(p) = property.filter(|p| !p.read_only) {
        let converted = frontmatter::property_value_to_yaml_value(&p.value, property_type);
        let reversible = frontmatter::value_as_text(&converted).trim() == p.value.trim();
        if reversible {
            let keys = [p.key.as_str()];
            write_note(
                vault,
                &ctx.access,
                note_id,
                &keys,
                "property-upsert",
                |text| {
                    frontmatter::upsert_frontmatter_property(
                        text,
                        note_id,
                        &p.key,
                        &p.value,
                        property_type,
                    )
                },
            )?;
        }
    }
    end_op(&journal);
    refresh(conn, vault, note_id);
    Ok(())
}

// ----- look only (З9, З47) -----

/// Only the look: icon and settings. One line of one file, the note is not touched (З9, З47).
pub fn set_appearance(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    name: &str,
    icon: &str,
    settings: &str,
) -> Result<(), PropertyError> {
    set_appearance_fields(conn, vault, note_id, name, Some(icon), Some(settings))
}

/// The look field by field: a field that is `None` is not touched (З60). A change of the icon
/// never carries options it has not seen, and a change of the options never carries an icon.
pub fn set_appearance_fields(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    name: &str,
    icon: Option<&str>,
    settings: Option<&str>,
) -> Result<(), PropertyError> {
    let ctx = prepare(conn, vault, note_id)?;
    let (name, mut look) = match (ctx.property(name), ctx.record_name(name)) {
        (Some(p), _) => (
            p.name.clone(),
            look_of(
                &p.name,
                ctx.entry.as_ref().and_then(|e| e.props.get(&p.name)),
            ),
        ),
        (None, Some(record)) => (
            record.clone(),
            look_of(
                &record,
                ctx.entry.as_ref().and_then(|e| e.props.get(&record)),
            ),
        ),
        _ => return Err(PropertyError::NotFound(format!("No such property: {name}"))),
    };
    if let Some(icon) = icon {
        look.icon = icon.to_string();
    }
    if let Some(settings) = settings {
        look.settings = settings.to_string();
    }
    let names = ctx.names();
    update_entry(conn, vault, note_id, |old| {
        let mut entry = old.clone().unwrap_or_default();
        store_look(&mut entry, &name, &look);
        if Some(&entry.props) == old.as_ref().map(|e| &e.props) {
            return Ok(old);
        }
        prune(&mut entry, &names);
        Ok(Some(entry))
    })?;
    refresh(conn, vault, note_id);
    Ok(())
}

/// The order of the panel: names. Written to `order` only when it differs from the order of the
/// header (З47).
pub fn reorder(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    names: &[String],
) -> Result<(), PropertyError> {
    let ctx = prepare(conn, vault, note_id)?;
    let header_order: Vec<String> = {
        let plain = resolve_note(
            &ctx.access.keys,
            ctx.entry
                .as_ref()
                .map(|e| NoteEntry {
                    order: Vec::new(),
                    ..e.clone()
                })
                .as_ref(),
            false,
        );
        plain.active.iter().map(|p| p.name.clone()).collect()
    };
    let wanted: Vec<String> = names
        .iter()
        .filter(|name| {
            header_order.iter().any(|h| same_name(h, name))
                || ctx
                    .entry
                    .as_ref()
                    .is_some_and(|e| e.props.keys().any(|k| same_name(k, name)))
        })
        .cloned()
        .collect();
    let effective: Vec<String> = wanted
        .iter()
        .filter_map(|n| header_order.iter().find(|h| same_name(h, n)).cloned())
        .chain(
            header_order
                .iter()
                .filter(|h| !wanted.iter().any(|n| same_name(n, h)))
                .cloned(),
        )
        .collect();
    let needs_order = effective != header_order;
    let all = ctx.names();
    update_entry(conn, vault, note_id, |old| {
        let mut entry = old.unwrap_or_default();
        let before = entry.order.clone();
        entry.order = if needs_order {
            wanted.clone()
        } else {
            Vec::new()
        };
        if entry.order == before {
            return Ok(Some(entry));
        }
        prune(&mut entry, &all);
        Ok(Some(entry))
    })?;
    refresh(conn, vault, note_id);
    Ok(())
}

// ----- deletion (З28) -----

/// Deletes a property: the key goes from the header first, then the record (З28).
pub fn delete_property(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    name: &str,
) -> Result<(), PropertyError> {
    let ctx = prepare(conn, vault, note_id)?;
    let property = ctx.property(name).cloned();
    let record = ctx.record_name(name);
    if property.is_none() && record.is_none() {
        return Err(PropertyError::NotFound(format!("No such property: {name}")));
    }
    if let Some(p) = &property {
        if p.read_only {
            return Err(PropertyError::Header(
                "This key cannot be removed without loss",
            ));
        }
    }
    let journal = begin_op(
        vault,
        json!({"version": 1, "op": "delete", "noteId": note_id, "name": name}),
    )?;
    if let Some(p) = &property {
        let keys = [p.key.as_str()];
        write_note(
            vault,
            &ctx.access,
            note_id,
            &keys,
            "property-delete",
            |text| frontmatter::remove_frontmatter_property(text, &p.key),
        )?;
    }
    if let Some(record) = record {
        let mut names = ctx.names();
        names.remove(&amby_sync_core::engine::props_groups::name_key(&record));
        update_entry(conn, vault, note_id, |old| {
            let mut entry = old.unwrap_or_default();
            entry.props.remove(&record);
            entry.order.retain(|o| !same_name(o, &record));
            prune(&mut entry, &names);
            Ok(Some(entry))
        })?;
    }
    end_op(&journal);
    refresh(conn, vault, note_id);
    Ok(())
}

// ----- rename (З9, З28, З55) -----

/// Renames a property: the record with `previousName`, the header, then `previousName` removed.
/// A property with no record and not from the template changes only the key of the header, the
/// line is written for the time of the operation only (З9, З28, З55).
pub fn rename_property(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    name: &str,
    new_name: &str,
) -> Result<(), PropertyError> {
    let new_name = new_name.trim().to_string();
    check_name(&new_name)?;
    let ctx = prepare(conn, vault, note_id)?;
    let property = ctx
        .property(name)
        .cloned()
        .ok_or_else(|| PropertyError::NotFound(format!("No such property: {name}")))?;
    if property.read_only {
        return Err(PropertyError::Header(
            "This property cannot be renamed without loss",
        ));
    }
    let others = ctx
        .resolved
        .active
        .iter()
        .filter(|p| p.name != property.name)
        .any(|p| same_name(&p.name, &new_name))
        || ctx
            .access
            .keys
            .iter()
            .any(|k| k.key != property.key && same_name(&k.key, &new_name))
        || ctx.entry.as_ref().is_some_and(|e| {
            e.props
                .keys()
                .any(|k| k != &property.name && same_name(k, &new_name))
        });
    if others {
        return Err(PropertyError::NameTaken(new_name));
    }
    let look_before = look_of(
        &property.name,
        ctx.entry.as_ref().and_then(|e| e.props.get(&property.name)),
    );
    let mut names = ctx.names();
    names.remove(&amby_sync_core::engine::props_groups::name_key(
        &property.name,
    ));
    names.insert(amby_sync_core::engine::props_groups::name_key(&new_name));
    let journal = begin_op(
        vault,
        json!({
            "version": 1, "op": "rename", "noteId": note_id,
            "name": property.name, "newName": new_name,
            "headerHash": super::files::blake3_hex(ctx.access.text.as_bytes()),
        }),
    )?;
    // 1. the record with `previousName`
    let old_name = property.name.clone();
    update_entry(conn, vault, note_id, |old| {
        let mut entry = old.unwrap_or_default();
        move_prop(
            &mut entry,
            &old_name,
            &look_before,
            &new_name,
            Some(old_name.clone()),
        );
        prune(&mut entry, &names);
        Ok(Some(entry))
    })?;
    // 2. the key of the header
    let keys = [property.key.as_str(), new_name.as_str()];
    write_note(
        vault,
        &ctx.access,
        note_id,
        &keys,
        "property-rename",
        |text| frontmatter::rename_yaml_key_lossless(text, &property.key, &new_name),
    )?;
    // 3. `previousName` is not needed any more
    update_entry(conn, vault, note_id, |old| {
        let mut entry = old.unwrap_or_default();
        if let Some(diff) = entry.props.get_mut(&new_name) {
            diff.previous_name = None;
        }
        Ok(Some(entry))
    })?;
    end_op(&journal);
    refresh(conn, vault, note_id);
    Ok(())
}

// ----- sleeping records (З3, З3а, З34) -----

fn dormant_record(ctx: &Ctx, name: &str) -> Result<String, PropertyError> {
    ctx.resolved
        .dormant
        .iter()
        .find(|d| same_name(&d.name, name))
        .map(|d| d.name.clone())
        .ok_or_else(|| PropertyError::NotFound(format!("No sleeping property: {name}")))
}

/// «Вернуть»: the key is added to the header with an empty value (З3).
pub fn restore_dormant(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    name: &str,
) -> Result<(), PropertyError> {
    let ctx = prepare(conn, vault, note_id)?;
    let name = dormant_record(&ctx, name)?;
    let look = look_of(&name, ctx.entry.as_ref().and_then(|e| e.props.get(&name)));
    let keys = [name.as_str()];
    write_note(
        vault,
        &ctx.access,
        note_id,
        &keys,
        "property-upsert",
        |text| {
            frontmatter::upsert_frontmatter_property(text, note_id, &name, "", &look.property_type)
        },
    )?;
    refresh(conn, vault, note_id);
    Ok(())
}

/// «Удалить окончательно»: a copy in `property-backups/<note-id>/<ULID>.json` first, then the
/// record of the property leaves the line (З3, З34).
pub fn purge_dormant(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    name: &str,
) -> Result<(), PropertyError> {
    let ctx = prepare(conn, vault, note_id)?;
    let name = dormant_record(&ctx, name)?;
    if let Some(entry) = &ctx.entry {
        super::identity::write_backup(vault, note_id, entry, "purged")?;
    }
    let mut names = ctx.names();
    names.remove(&amby_sync_core::engine::props_groups::name_key(&name));
    update_entry(conn, vault, note_id, |old| {
        let mut entry = old.unwrap_or_default();
        entry.props.remove(&name);
        entry.order.retain(|o| !same_name(o, &name));
        prune(&mut entry, &names);
        Ok(Some(entry))
    })?;
    refresh(conn, vault, note_id);
    Ok(())
}

/// «Перенести»: the record is renamed in the line; the header is not touched (З3а).
pub fn accept_rename_hint(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    hint: &RenameHint,
) -> Result<(), PropertyError> {
    let ctx = prepare(conn, vault, note_id)?;
    let old = dormant_record(&ctx, &hint.old_name)?;
    let fresh = ctx
        .resolved
        .active
        .iter()
        .find(|p| same_name(&p.name, &hint.new_name) && !p.has_record)
        .cloned()
        .ok_or_else(|| PropertyError::NotFound(format!("No such key: {}", hint.new_name)))?;
    let look = look_of(&old, ctx.entry.as_ref().and_then(|e| e.props.get(&old)));
    let mut names = ctx.names();
    names.remove(&amby_sync_core::engine::props_groups::name_key(&old));
    update_entry(conn, vault, note_id, |entry| {
        let mut entry = entry.unwrap_or_default();
        move_prop(&mut entry, &old, &look, &fresh.name, None);
        prune(&mut entry, &names);
        Ok(Some(entry))
    })?;
    refresh(conn, vault, note_id);
    Ok(())
}

/// «Нет»: the pair goes to `dismissedRenames` of the record (З3а, З44).
pub fn dismiss_rename_hint(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    hint: &RenameHint,
) -> Result<(), PropertyError> {
    let ctx = prepare(conn, vault, note_id)?;
    let pair = [hint.old_name.clone(), hint.new_name.clone()];
    update_entry(conn, vault, note_id, |entry| {
        let mut entry = entry.unwrap_or_default();
        if !entry
            .dismissed_renames
            .iter()
            .any(|[a, b]| same_name(a, &pair[0]) && same_name(b, &pair[1]))
        {
            entry.dismissed_renames.push(pair.clone());
            entry.dismissed_renames.sort();
        }
        Ok(Some(entry))
    })?;
    let _ = ctx;
    refresh(conn, vault, note_id);
    Ok(())
}

// ----- finishing what this device began (З29) -----

/// At the opening of a vault: finishes what **this device** began, by its own journal
/// `.amby/property-ops/` (З28, З29). Never walks the files; a line that came by sync with a
/// `previousName` is only read.
pub fn recover_operations(conn: &Connection, vault: &Path) -> Result<RecoverReport, PropertyError> {
    let mut report = RecoverReport::default();
    let Ok(listing) = fs::read_dir(ops_dir(vault)) else {
        return Ok(report);
    };
    let mut journals: Vec<PathBuf> = listing
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "json"))
        .filter(|p| !crate::vault::scan::is_companion_file(p))
        .collect();
    journals.sort();
    for path in journals {
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        // Never follow symlinks or quarantine directories named `*.json/`.
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.is_file() => {}
            Ok(_) => {
                report.failed.push(format!("{name}: not a regular file"));
                continue;
            }
            Err(error) => {
                report.failed.push(format!("{name}: {error}"));
                continue;
            }
        }
        let body: Option<Value> = fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok());
        // A journal that cannot be read, is not an object or is of a newer version is evidence
        // of an operation this code cannot judge: keep it, byte for byte, never delete it.
        let readable = body.as_ref().filter(|body| {
            body.is_object()
                && body
                    .get("version")
                    .is_none_or(|version| version.as_u64() == Some(1))
        });
        let Some(body) = readable else {
            quarantine_journal(&path, &mut report);
            continue;
        };
        match body.get("op").and_then(Value::as_str) {
            Some("rename") => {
                let non_empty_str = |key: &str| {
                    body.get(key)
                        .and_then(Value::as_str)
                        .filter(|value| !value.is_empty())
                };
                let (Some(note), Some(old), Some(new)) = (
                    non_empty_str("noteId"),
                    non_empty_str("name"),
                    non_empty_str("newName"),
                ) else {
                    // Malformed rename evidence: preserve byte-for-byte, never delete.
                    quarantine_journal(&path, &mut report);
                    continue;
                };
                if let Err(error) = finish_rename(conn, vault, note, old, new, &mut report) {
                    // Keep the journal and continue so earlier quarantined entries and
                    // remaining journals are never dropped or skipped.
                    report.failed.push(format!("{name}: {error}"));
                    continue;
                }
                end_op(&path);
            }
            Some("create" | "type" | "delete") => {
                end_op(&path);
            }
            _ => {
                // Unknown, missing or non-string `op`: preserve byte-for-byte, never delete.
                quarantine_journal(&path, &mut report);
            }
        }
    }
    Ok(report)
}

/// Moves a journal this code cannot interpret into `quarantine/` beside the journals (a name
/// that is taken gets the next free one). When even that fails the file stays where it is and
/// is met again at the next opening; it is never deleted.
fn quarantine_journal(path: &Path, report: &mut RecoverReport) {
    use crate::recovery_quarantine::{move_into_quarantine, QuarantineError};
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let Some(directory) = path.parent().map(|parent| parent.join("quarantine")) else {
        report
            .failed
            .push(format!("{name}: quarantine failed: missing directory"));
        return;
    };
    match move_into_quarantine(&directory, &[path]) {
        Ok(targets) => {
            let quarantined_name = targets
                .first()
                .and_then(|target| target.file_name())
                .map(|file_name| file_name.to_string_lossy().into_owned())
                .unwrap_or(name);
            report.quarantined.push(quarantined_name);
        }
        Err(error) => {
            let detail = match error {
                QuarantineError::MissingName => "missing name".to_owned(),
                QuarantineError::CreateDir(io) | QuarantineError::Rename(io) => io.to_string(),
                QuarantineError::ExhaustedNames => "no free quarantine name".to_owned(),
            };
            tracing::warn!(event = "property_ops_quarantine_failed", detail = %name, error = %detail);
            report
                .failed
                .push(format!("{name}: quarantine failed: {detail}"));
        }
    }
}

fn finish_rename(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    old: &str,
    new: &str,
    report: &mut RecoverReport,
) -> Result<(), PropertyError> {
    if storage_is_not_groups(vault) {
        return Ok(());
    }
    let _text_write = hold_text_write(vault)?;
    let Some(entry) = read_entry(vault, note_id)? else {
        return Ok(());
    };
    let pending = entry.props.iter().find(|(name, diff)| {
        same_name(name, new)
            && diff
                .previous_name
                .as_deref()
                .is_some_and(|p| same_name(p, old))
    });
    let Some((name, _)) = pending else {
        return Ok(());
    };
    let name = name.clone();
    let Ok(access) = open_note(conn, vault, note_id) else {
        report.left_for_inspection.push(note_id.to_string());
        return Ok(());
    };
    let has = |wanted: &str| matches!(resolve(&access.keys, wanted, None), KeyMatch::Found { .. });
    if has(&name) {
        update_entry(conn, vault, note_id, |entry| {
            let mut entry = entry.unwrap_or_default();
            if let Some(diff) = entry.props.get_mut(&name) {
                diff.previous_name = None;
            }
            Ok(Some(entry))
        })?;
        report.completed.push(note_id.to_string());
    } else if has(old) {
        update_entry(conn, vault, note_id, |entry| {
            let mut entry = entry.unwrap_or_default();
            let look = look_of(&name, entry.props.get(&name));
            move_prop(&mut entry, &name, &look, old, None);
            Ok(Some(entry))
        })?;
        report.rolled_back.push(note_id.to_string());
    } else {
        report.left_for_inspection.push(note_id.to_string());
    }
    refresh(conn, vault, note_id);
    Ok(())
}

fn storage_is_not_groups(vault: &Path) -> bool {
    !matches!(files::storage_mode(vault), Ok(super::StorageMode::Groups))
}

// ----- the app-owned pages flag -----

/// The app-owned header key that asks for the paged view of a note (docs/vault-format.md).
pub const PAGES_FLAG_FIELD: &str = "amby-pages";

/// Writes `amby-pages: true|false`, or removes it for `None`. The key is app-owned, so it lives
/// outside the property panel and the group files; the rest of the header keeps its bytes.
pub fn set_pages_flag(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    flag: Option<bool>,
) -> Result<(), PropertyError> {
    let _text_write = hold_text_write(vault)?;
    let access = open_note(conn, vault, note_id)?;
    write_note(
        vault,
        &access,
        note_id,
        &[],
        "pages-flag",
        |text| match flag {
            Some(value) => frontmatter::upsert_frontmatter_property(
                text,
                note_id,
                PAGES_FLAG_FIELD,
                if value { "true" } else { "false" },
                "checkbox",
            ),
            None => frontmatter::remove_frontmatter_property(text, PAGES_FLAG_FIELD),
        },
    )?;
    refresh(conn, vault, note_id);
    Ok(())
}
