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
