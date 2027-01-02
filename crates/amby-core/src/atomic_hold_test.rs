use super::*;
use std::sync::{Arc, Mutex};

fn note(name: &str) -> (std::path::PathBuf, std::path::PathBuf) {
    let dir = std::env::temp_dir().join(format!("amby-hold-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("note.md");
    fs::write(&path, "before").unwrap();
    (dir, path)
}

fn save(path: &Path) -> Result<(), ReplaceError> {
    super::super::replace_checked(None, path, Some(b"before"), b"mine", || Ok(()))
}

#[test]
fn another_program_cannot_write_into_the_note_between_the_check_and_the_rename() {
    let (dir, path) = note("write");
    let seen = Arc::new(Mutex::new(None));
    let (target, outcome) = (path.clone(), seen.clone());
    before_held_rename(move || {
        let write = fs::write(&target, "theirs").map_err(|error| error.raw_os_error());
        let read = fs::read_to_string(&target).unwrap();
        *outcome.lock().unwrap() = Some((write, read));
    });
    assert!(save(&path).is_ok());
    let seen = seen.lock().unwrap().take();
    assert_eq!(seen, Some((Err(Some(32)), "before".to_string())));
    assert_eq!(fs::read_to_string(&path).unwrap(), "mine");
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_note_another_program_is_writing_is_not_replaced() {
    let (dir, path) = note("busy");
    let theirs = fs::OpenOptions::new().write(true).open(&path).unwrap();
    assert!(matches!(save(&path), Err(ReplaceError::Failed(_))));
    assert_eq!(fs::read_to_string(&path).unwrap(), "before");
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    drop(theirs);
    assert!(save(&path).is_ok());
    assert_eq!(fs::read_to_string(&path).unwrap(), "mine");
    fs::remove_dir_all(dir).unwrap();
}
