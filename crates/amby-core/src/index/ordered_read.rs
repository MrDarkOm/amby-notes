//! Reading on several threads with the results handed over in order.

use super::error::IndexError;
use std::collections::HashMap;
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};

/// How much may be read ahead of the item that is handed over next.
#[derive(Clone, Copy)]
pub(super) struct Limits {
    pub(super) workers: usize,
    /// Items.
    pub(super) ahead: usize,
    /// The sum of what `prepare` says the items cost, in bytes for files.
    pub(super) cost: usize,
}

struct Queue<T> {
    /// The next item that a thread takes.
    next: usize,
    /// The item that is handed over next.
    awaited: usize,
    held: usize,
    ready: HashMap<usize, (usize, T)>,
    stopped: bool,
}

struct Shared<T> {
    queue: Mutex<Queue<T>>,
    changed: Condvar,
}

impl<T> Shared<T> {
    fn lock(&self) -> MutexGuard<'_, Queue<T>> {
        self.queue.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn wait<'a>(&self, queue: MutexGuard<'a, Queue<T>>) -> MutexGuard<'a, Queue<T>> {
        self.changed
            .wait(queue)
            .unwrap_or_else(PoisonError::into_inner)
    }
}

/// Ends the work of every thread when the one that holds it leaves, also by a panic.
struct StopAll<'a, T>(&'a Shared<T>);
impl<T> Drop for StopAll<'_, T> {
    fn drop(&mut self) {
        self.0.lock().stopped = true;
        self.0.changed.notify_all();
    }
}

/// Read the items `0..count` on several threads and give them to `consume` on this one, in order.
/// `prepare` tells what an item costs before it is read. `consume` answers whether to go on.
pub(super) fn read_in_order<P, T: Send>(
    count: usize,
    limits: Limits,
    prepare: impl Fn(usize) -> (usize, P) + Sync,
    read: impl Fn(usize, P) -> T + Sync,
    mut consume: impl FnMut(T) -> Result<bool, IndexError>,
) -> Result<(), IndexError> {
    let shared = Shared {
        queue: Mutex::new(Queue {
            next: 0,
            awaited: 0,
            held: 0,
            ready: HashMap::new(),
            stopped: false,
        }),
        changed: Condvar::new(),
    };
    let work = || {
        let stop_on_panic = StopAll(&shared);
        while let Some((index, cost, prepared)) = take(&shared, count, limits, &prepare) {
            let item = read(index, prepared);
            shared.lock().ready.insert(index, (cost, item));
            shared.changed.notify_all();
        }
        // The other threads still have items in hand.
        std::mem::forget(stop_on_panic);
    };
    std::thread::scope(|scope| {
        let _stop = StopAll(&shared);
        for _ in 0..limits.workers.clamp(1, count.max(1)) {
            scope.spawn(work);
        }
        for index in 0..count {
            let mut queue = shared.lock();
            let item = loop {
                if let Some((cost, item)) = queue.ready.remove(&index) {
                    queue.held -= cost;
                    queue.awaited = index + 1;
                    break item;
                }
                if queue.stopped {
                    return Err("A thread that reads the notes has failed".to_owned().into());
                }
                queue = shared.wait(queue);
            };
            drop(queue);
            shared.changed.notify_all();
            if !consume(item)? {
                break;
            }
        }
        Ok(())
    })
}

/// The next item for a thread once the limits allow it; the awaited one is always allowed, so that
/// a file larger than the whole limit cannot stop the reading.
fn take<P, T>(
    shared: &Shared<T>,
    count: usize,
    limits: Limits,
    prepare: &impl Fn(usize) -> (usize, P),
) -> Option<(usize, usize, P)> {
    let index = {
        let mut queue = shared.lock();
        while !queue.stopped && queue.next < count && queue.next >= queue.awaited + limits.ahead {
            queue = shared.wait(queue);
        }
        if queue.stopped || queue.next >= count {
            return None;
        }
        queue.next += 1;
        queue.next - 1
    };
    let (cost, prepared) = prepare(index);
    let mut queue = shared.lock();
    while !queue.stopped && index != queue.awaited && queue.held + cost > limits.cost {
        queue = shared.wait(queue);
    }
    if queue.stopped {
        return None;
    }
    queue.held += cost;
    Some((index, cost, prepared))
}
