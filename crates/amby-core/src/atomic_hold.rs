//! Checked publication on Windows. The note stays open without write sharing from the comparison
//! to the rename, so a program that saves into the file itself is refused for that instant instead
//! of losing what it wrote. A program that renames its own file over the note is not held off.
use super::*;
use std::io::Read;
use std::os::windows::fs::OpenOptionsExt;

const SHARE_READ_AND_DELETE: u32 = 0x1 | 0x4;
const ACCESS_DENIED: i32 = 5;
const SHARING_VIOLATION: i32 = 32;

#[cfg(test)]
thread_local! {
    static BEFORE_HELD_RENAME: std::cell::RefCell<Option<Box<dyn FnOnce()>>> = const { std::cell::RefCell::new(None) };
}

/// Runs `hook` once on this thread, between the comparison and the rename.
#[cfg(test)]
pub(crate) fn before_held_rename(hook: impl FnOnce() + 'static) {
    BEFORE_HELD_RENAME.with(|slot| *slot.borrow_mut() = Some(Box::new(hook)));
}

pub(super) fn replace_expected_windows(
    tmp: &Path,
    path: &Path,
    expected: &[u8],
    changed: &mut bool,
) -> Result<(), FileError> {
    // Refused while another program has the note open for writing: the save fails and is kept as
    // a draft, which loses nothing.
    let opened = retry_windows_io(|| {
        fs::OpenOptions::new()
            .read(true)
            .share_mode(SHARE_READ_AND_DELETE)
            .open(path)
    });
    let mut held = match opened {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return refuse(changed),
        Err(error) => return Err(error.into()),
    };
    let mut current = Vec::new();
    held.read_to_end(&mut current)?;
    if current != expected {
        return refuse(changed);
    }
    #[cfg(test)]
    if let Some(hook) = BEFORE_HELD_RENAME.with(|slot| slot.borrow_mut().take()) {
        hook();
    }
    match atomic_rename_with_retry(tmp, path) {
        Ok(()) => Ok(()),
        // A filesystem that will not replace an open file: compare again and rename unheld.
        Err(error)
            if matches!(
                error.raw_os_error(),
                Some(ACCESS_DENIED | SHARING_VIOLATION)
            ) =>
        {
            drop(held);
            if fs::read(path).is_ok_and(|current| current == expected) {
                return atomic_rename_with_retry(tmp, path).map_err(Into::into);
            }
            refuse(changed)
        }
        Err(error) => Err(error.into()),
    }
}

fn refuse(changed: &mut bool) -> Result<(), FileError> {
    *changed = true;
    Err(FileError::failed(ReplaceError::Changed.to_string()))
}

#[cfg(test)]
#[path = "atomic_hold_test.rs"]
mod tests;
