//! The property panel against an append of the CLI or MCP to the same note.

use super::testkit::*;
use super::*;
use crate::note_edit::{Edit, EditKind};

#[test]
fn an_append_reported_as_saved_survives_edits_of_a_property() {
    let fx = fx();
    let note = id(1);
    fx.note(&note, "N.md", "mood: calm\n");
    let done = std::sync::atomic::AtomicBool::new(false);
    let vault = fx.vault.clone();
    let appended = std::thread::scope(|scope| {
        let writer = scope.spawn(|| {
            let mut saved = Vec::new();
            for index in 0..60 {
                let line = format!("APPEND {index:02}");
                let edit = Edit::prepare(&vault, "N.md", None, EditKind::Append, &line);
                if edit.is_ok_and(|edit| edit.commit(&vault, None, true).is_ok()) {
                    saved.push(line);
                }
            }
            done.store(true, std::sync::atomic::Ordering::Relaxed);
            saved
        });
        let mut round = 0;
        while !done.load(std::sync::atomic::Ordering::Relaxed) {
            round += 1;
            set_value(&fx.conn, &fx.vault, &note, "mood", &format!("m{round}")).unwrap();
            // A person's pace is slower still; without any pause every append is a refusal.
            std::thread::sleep(std::time::Duration::from_millis(15));
        }
        writer.join().unwrap()
    });
    let text = fx.read("N.md");
    let lost: Vec<_> = appended
        .iter()
        .filter(|line| !text.contains(*line))
        .collect();
    assert!(!appended.is_empty());
    assert!(lost.is_empty(), "lost {lost:?} of {}", appended.len());
}

#[test]
fn no_value_is_written_when_the_old_version_cannot_be_kept() {
    let fx = fx();
    let note = id(1);
    fx.note(&note, "N.md", "mood: calm\n");
    let before = fx.read("N.md");
    // A file where the folder of the history belongs.
    let history = fx.vault.join(".amby/history");
    let _ = std::fs::remove_dir_all(&history);
    std::fs::write(&history, "in the way").unwrap();
    assert!(set_value(&fx.conn, &fx.vault, &note, "mood", "new").is_err());
    assert_eq!(fx.read("N.md"), before);
}

/// The line of `note` written into its group as another program does it: the whole file at once,
/// without the text lock.
fn foreign_line(vault: &std::path::Path, note: &str, name: &str, icon: &str) {
    let path = super::files::group_path(vault, note);
    let line = super::files::canonical_line(&entry_of(note, &[(name, icon)]));
    let text = std::fs::read_to_string(&path).unwrap_or("{\"version\":1}\n".to_string());
    let mut lines: Vec<&str> = text.lines().skip(1).collect();
    lines.retain(|old| !old.contains(note));
    lines.push(&line);
    lines.sort_by_key(|line| {
        let value: serde_json::Value = serde_json::from_str(line).unwrap();
        value["id"].as_str().unwrap().to_string()
    });
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, format!("{{\"version\":1}}\n{}\n", lines.join("\n"))).unwrap();
}

/// Runs `edit` while another writer has the text lock, does `foreign` under it and lets go.
fn behind_a_writer<T>(fx: &Fx, foreign: impl FnOnce() + Send, edit: impl FnOnce() -> T) -> T {
    let (locked, wait) = std::sync::mpsc::channel();
    let vault = fx.vault.clone();
    std::thread::scope(|scope| {
        scope.spawn(move || {
            let _lock = crate::paths::lock_text_write(&vault).unwrap();
            locked.send(()).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(400));
            foreign();
        });
        wait.recv().unwrap();
        edit()
    })
}

#[test]
fn a_line_of_another_note_saved_in_the_last_instant_stays_in_the_group() {
    let (a, b) = ids_in_one_group();
    for existing in [true, false] {
        let fx = fx();
        fx.note(&a, "A.md", "mood: calm\n");
        if existing {
            put_entry(
                &fx.conn,
                &fx.vault,
                &a,
                Some(entry_of(&a, &[("mood", "1")])),
            )
            .unwrap();
        }
        let (vault, other) = (fx.vault.clone(), b.clone());
        crate::atomic_fs::before_replacing(&files::group_path(&fx.vault, &a), move || {
            foreign_line(&vault, &other, "place", "7");
        });
        set_appearance(&fx.conn, &fx.vault, &a, "mood", "2", "").unwrap();
        assert_eq!(
            fx.props(&a)["mood"]["icon"],
            "2",
            "existing file: {existing}"
        );
        assert_eq!(
            fx.props(&b)["place"]["icon"],
            "7",
            "existing file: {existing}"
        );
    }
}

#[test]
fn removing_the_last_line_keeps_a_line_saved_in_the_last_instant() {
    let (a, b) = ids_in_one_group();
    let fx = fx();
    fx.note(&a, "A.md", "mood: calm\n");
    put_entry(
        &fx.conn,
        &fx.vault,
        &a,
        Some(entry_of(&a, &[("mood", "1")])),
    )
    .unwrap();
    let (vault, other) = (fx.vault.clone(), b.clone());
    crate::atomic_fs::before_replacing(&files::group_path(&fx.vault, &a), move || {
        foreign_line(&vault, &other, "place", "7");
    });
    put_entry(&fx.conn, &fx.vault, &a, None).unwrap();
    assert!(fx.line(&a).is_none());
    assert_eq!(fx.props(&b)["place"]["icon"], "7");
}

#[test]
fn a_look_made_from_an_older_line_of_the_same_note_does_not_replace_a_newer_one() {
    let note = id(1);
    let fx = fx();
    fx.note(&note, "N.md", "mood: calm\n");
    put_entry(
        &fx.conn,
        &fx.vault,
        &note,
        Some(entry_of(&note, &[("mood", "1")])),
    )
    .unwrap();
    let (vault, same) = (fx.vault.clone(), note.clone());
    crate::atomic_fs::before_replacing(&files::group_path(&fx.vault, &note), move || {
        foreign_line(&vault, &same, "mood", "9");
    });
    assert!(set_appearance(&fx.conn, &fx.vault, &note, "mood", "2", "").is_err());
    assert_eq!(fx.props(&note)["mood"]["icon"], "9");
}

#[test]
fn an_edit_of_the_options_keeps_the_icon_a_writer_with_the_text_lock_just_saved() {
    let note = id(1);
    let fx = fx();
    fx.note(&note, "N.md", "mood: calm\n");
    put_entry(
        &fx.conn,
        &fx.vault,
        &note,
        Some(entry_of(&note, &[("mood", "1")])),
    )
    .unwrap();
    let vault = fx.vault.clone();
    behind_a_writer(
        &fx,
        || foreign_line(&vault, &note, "mood", "9"),
        || set_appearance_fields(&fx.conn, &fx.vault, &note, "mood", None, Some("a,b")),
    )
    .unwrap();
    assert_eq!(fx.props(&note)["mood"]["icon"], "9");
    assert_eq!(fx.props(&note)["mood"]["settings"], "a,b");
}

#[test]
fn a_property_another_writer_added_first_is_not_created_over_its_value() {
    let note = id(1);
    let added = format!("---\namby-id: {note}\nmood: calm\n---\nТекст\n");
    for waiting in [true, false] {
        let fx = fx();
        fx.note(&note, "N.md", "");
        let (path, text) = (fx.vault.join("N.md"), added.clone());
        let save = move || std::fs::write(&path, text).unwrap();
        let create = || create_property(&fx.conn, &fx.vault, &note, design("mood"), "");
        let created = if waiting {
            behind_a_writer(&fx, save, create)
        } else {
            crate::atomic_fs::before_replacing(&fx.vault.join("N.md"), save);
            create()
        };
        // in the last instant it is the refusal of a changed note
        let refused = created.unwrap_err();
        let taken = matches!(refused, PropertyError::NameTaken(_));
        assert_eq!(taken, waiting, "{refused}");
        assert_eq!(fx.read("N.md"), added, "waiting: {waiting}");
        assert!(fx.line(&note).is_none(), "waiting: {waiting}");
    }
}

#[test]
fn an_edit_is_made_again_on_a_new_body_but_not_over_a_new_value_of_its_key() {
    let note = id(1);
    let text = |value: &str, body: &str| {
        format!("---\namby-id: {note}\nmood: {value}\nplace: home\n---\n{body}\n")
    };
    for (saved, expected) in [
        (text("calm", "New body"), Some(text("bright", "New body"))),
        (text("angry", "Текст"), None),
    ] {
        let fx = fx();
        fx.note(&note, "N.md", "mood: calm\nplace: home\n");
        let path = fx.vault.join("N.md");
        let (target, bytes) = (path.clone(), saved.clone());
        crate::atomic_fs::before_replacing(&path, move || std::fs::write(target, bytes).unwrap());
        let result = set_value(&fx.conn, &fx.vault, &note, "mood", "bright");
        assert_eq!(result.is_ok(), expected.is_some());
        assert_eq!(fx.read("N.md"), expected.unwrap_or(saved));
    }
}

#[test]
fn a_rename_does_not_make_a_second_key_of_a_name_that_appeared_meanwhile() {
    let note = id(1);
    let fx = fx();
    fx.note(&note, "N.md", "mood: calm\n");
    let path = fx.vault.join("N.md");
    let saved = format!("---\namby-id: {note}\nmood: calm\nfeeling: kept\n---\nТекст\n");
    let (target, bytes) = (path.clone(), saved.clone());
    crate::atomic_fs::before_replacing(&path, move || std::fs::write(target, bytes).unwrap());
    assert!(rename_property(&fx.conn, &fx.vault, &note, "mood", "feeling").is_err());
    assert_eq!(fx.read("N.md"), saved);
}

#[test]
fn competing_group_at_publication_is_preserved() {
    let (a, b) = ids_in_one_group();
    for other in [&a, &b] {
        let fx = fx();
        let line = files::canonical_line(&entry_of(other, &[("place", "7")]));
        let bytes = format!("{{\"version\":1}}\n{line}\n");
        crate::atomic_fs::create_target_at_publish(bytes.as_bytes());
        let result = put_entry(
            &fx.conn,
            &fx.vault,
            &a,
            Some(entry_of(&a, &[("mood", "2")])),
        );
        if other == &a {
            assert!(matches!(result, Err(PropertyError::Changed)));
            assert_eq!(fx.group_bytes(&a).unwrap(), bytes.as_bytes());
        } else {
            result.unwrap();
            assert!(fx.read(&fx.group_rel(&a)).lines().any(|row| row == line));
            assert_eq!(fx.props(&a)["mood"]["icon"], "2");
        }
    }
}
