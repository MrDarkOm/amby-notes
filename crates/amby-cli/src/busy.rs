//! Waiting for a vault that another command or the desktop holds.
//!
//! The lease is only tried, never queued for, so a command that finds it taken tries again for a
//! while. The desktop is asked only while the lease is taken, because it may be the holder. Two
//! of its answers mean that nothing was executed: no desktop to connect to (`vaultBusy`) and a
//! desktop that has another vault open (`vaultNotActive`). Every other answer is final: a lost
//! one cannot tell a rejected request from a published one, so it is never sent again.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const WAIT: Duration = Duration::from_secs(10);
const LONGEST_WAIT: u64 = 10 * 60 * 1000;
/// How often a desktop that refused is asked again: it may have opened this vault since.
const ASK_AGAIN: Duration = Duration::from_secs(1);
const FIRST_PAUSE: u64 = 5;
const LONGEST_PAUSE: u64 = 80;

/// How long to wait; `AMBY_LOCK_WAIT_MS` overrides it.
fn limit() -> Duration {
    std::env::var("AMBY_LOCK_WAIT_MS")
        .ok()
        .and_then(|value| value.parse::<u64>().ok())
        .map_or(WAIT, |wait| Duration::from_millis(wait.min(LONGEST_WAIT)))
}

/// Short pauses that grow and differ between processes, so that they do not run in step.
pub struct Patience {
    until: Instant,
    pause: u64,
    seed: u64,
}

impl Patience {
    pub fn new() -> Self {
        let clock = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |time| u64::from(time.subsec_nanos()));
        Self {
            until: Instant::now() + limit(),
            pause: FIRST_PAUSE,
            seed: clock ^ (u64::from(std::process::id()) << 32) | 1,
        }
    }

    /// Pauses before another try; `false` when the time is up.
    pub fn pause(&mut self) -> bool {
        let left = self.until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return false;
        }
        // xorshift: the pauses only have to differ.
        self.seed ^= self.seed << 13;
        self.seed ^= self.seed >> 7;
        self.seed ^= self.seed << 17;
        let pause = self.pause / 2 + self.seed % self.pause;
        self.pause = (self.pause * 2).min(LONGEST_PAUSE);
        std::thread::sleep(Duration::from_millis(pause).min(left));
        true
    }
}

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
