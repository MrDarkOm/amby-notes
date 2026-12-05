//! Waiting for a vault that another command or the desktop holds.
//!
//! The lease is only tried, never queued for, so a command that finds it taken tries again for a
//! while. The desktop is asked only while the lease is taken, because it may be the holder. Two
//! of its answers mean that nothing was executed: no desktop to connect to (`vaultBusy`) and a
//! desktop that has another vault open (`vaultNotActive`). Every other answer is final: a lost
//! one cannot tell a rejected request from a published one, so it is never sent again.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

pub use amby_core::tool_set::Patience;

/// How often a desktop that refused is asked again: it may have opened this vault since.
const ASK_AGAIN: Duration = Duration::from_secs(1);

static OLDER_DESKTOP: AtomicBool = AtomicBool::new(false);

/// Whether the last answer of [`run`] was a desktop that could not read the request until the
/// time was up: the open Amby may be older than the command.
pub fn older_desktop_suspected() -> bool {
    OLDER_DESKTOP.load(Ordering::Relaxed)
}

/// What a desktop that cannot read a request answers; it does so before it runs anything.
fn unread(code: &str) -> bool {
    matches!(code, "invalidArguments" | "desktopProtocolVersion")
}

/// An error that carries a stable code.
pub trait Coded: From<&'static str> {
    fn code(&self) -> &str;
}

impl Coded for String {
    fn code(&self) -> &str {
        self
    }
}

/// Runs `offline` under the vault's lease, or hands the request to the desktop that holds it.
///
/// `repeatable` is `Mutation::repeatable_after_unread`: such a request is also asked again after
/// the desktop said it could not read it, because a second run cannot write twice. At the end of
/// the wait that answer is returned, and [`older_desktop_suspected`] says so.
pub fn run<T, E: Coded>(
    mut offline: impl FnMut() -> Result<T, &'static str>,
    mut desktop: impl FnMut() -> Result<T, E>,
    repeatable: bool,
) -> Result<T, E> {
    let mut patience = Patience::new();
    let mut asked: Option<Instant> = None;
    let mut unread_answer: Option<E> = None;
    loop {
        match offline() {
            Err("vaultBusy") => {}
            other => return other.map_err(E::from),
        }
        if asked.is_none_or(|at| at.elapsed() >= ASK_AGAIN) {
            match desktop() {
                Err(error) if matches!(error.code(), "vaultBusy" | "vaultNotActive") => {
                    unread_answer = None;
                }
                Err(error) if repeatable && unread(error.code()) => unread_answer = Some(error),
                other => return other,
            }
            asked = Some(Instant::now());
        }
        if !patience.pause() {
            return Err(match unread_answer {
                Some(error) => {
                    OLDER_DESKTOP.store(true, Ordering::Relaxed);
                    error
                }
                None => "vaultBusy".into(),
            });
        }
    }
}
