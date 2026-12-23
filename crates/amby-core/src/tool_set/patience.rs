//! Waiting for a vault that another command or the desktop holds.

use std::time::{Duration, Instant};

const WAIT: Duration = Duration::from_secs(10);
const LONGEST_WAIT: u64 = 10 * 60 * 1000;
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

impl Default for Patience {
    fn default() -> Self {
        Self::new()
    }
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
