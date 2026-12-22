//! Agent run watchdog: guards against silently hung LLM streams that would
//! otherwise leave a session stuck in `streaming` forever (for example when a
//! proxy keeps sending empty keep-alive frames that reset the per-chunk idle
//! timeout). If no agent event is observed for the configured limit, the run is
//! cancelled, which makes the normal cancellation path emit `error` + `done`.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;
use tracing::warn;

const DEFAULT_IDLE_LIMIT_SECS: u64 = 300;
const MAX_CHECK_INTERVAL: Duration = Duration::from_secs(10);
const MIN_CHECK_INTERVAL: Duration = Duration::from_millis(200);

/// Shared clock the emit loop updates on every agent event.
/// Can be paused while waiting for user approval or question input so the
/// watchdog never cancels a run that is legitimately waiting on a human.
pub struct ActivityState {
    last_ms: AtomicU64,
    paused: AtomicBool,
}

pub type ActivityClock = Arc<ActivityState>;

pub fn new_activity_clock() -> ActivityClock {
    Arc::new(ActivityState {
        last_ms: AtomicU64::new(now_ms()),
        paused: AtomicBool::new(false),
    })
}

pub fn touch(clock: &ActivityClock) {
    clock.last_ms.store(now_ms(), Ordering::Relaxed);
}

pub fn set_paused(clock: &ActivityClock, paused: bool) {
    clock.last_ms.store(now_ms(), Ordering::Relaxed);
    clock.paused.store(paused, Ordering::Relaxed);
}

/// Watches an activity clock and cancels the run when it goes silent too long.
pub struct Watchdog {
    done: Arc<AtomicBool>,
    handle: JoinHandle<()>,
}

impl Watchdog {
    pub fn start(token: CancellationToken, clock: ActivityClock) -> Self {
        let done = Arc::new(AtomicBool::new(false));
        let done_task = Arc::clone(&done);
        let limit_ms = idle_limit_ms();
        let interval = check_interval(limit_ms);
        let handle = tokio::spawn(async move {
            loop {
                tokio::time::sleep(interval).await;
                if done_task.load(Ordering::Relaxed) || token.is_cancelled() {
                    return;
                }
                if clock.paused.load(Ordering::Relaxed) {
                    continue;
                }
                let idle = now_ms().saturating_sub(clock.last_ms.load(Ordering::Relaxed));
                if idle >= limit_ms {
                    warn!(
                        "agent watchdog: no activity for {}s, cancelling request",
                        idle / 1000
                    );
                    token.cancel();
                    return;
                }
            }
        });
        Self { done, handle }
    }

    pub fn finish(&self) {
        self.done.store(true, Ordering::Relaxed);
    }
}

impl Drop for Watchdog {
    fn drop(&mut self) {
        self.done.store(true, Ordering::Relaxed);
        self.handle.abort();
    }
}

fn check_interval(limit_ms: u64) -> Duration {
    let tenth = Duration::from_millis((limit_ms / 10).max(1));
    tenth.clamp(MIN_CHECK_INTERVAL, MAX_CHECK_INTERVAL)
}

fn idle_limit_ms() -> u64 {
    let secs = std::env::var("TNEXUS_AGENT_IDLE_TIMEOUT_SECS")
        .ok()
        .and_then(|raw| raw.trim().parse::<u64>().ok())
        .filter(|secs| *secs > 0)
        .unwrap_or(DEFAULT_IDLE_LIMIT_SECS);
    secs * 1000
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn touch_advances_clock() {
        let clock = new_activity_clock();
        let before = clock.last_ms.load(Ordering::Relaxed);
        std::thread::sleep(Duration::from_millis(5));
        touch(&clock);
        assert!(clock.last_ms.load(Ordering::Relaxed) >= before);
    }

    #[tokio::test]
    async fn watchdog_cancels_after_idle() {
        std::env::set_var("TNEXUS_AGENT_IDLE_TIMEOUT_SECS", "1");
        let token = CancellationToken::new();
        let clock = Arc::new(ActivityState {
            last_ms: AtomicU64::new(now_ms() - 5_000),
            paused: AtomicBool::new(false),
        });
        let watchdog = Watchdog::start(token.clone(), clock);
        tokio::time::sleep(Duration::from_millis(1_800)).await;
        assert!(token.is_cancelled());
        watchdog.finish();
        std::env::remove_var("TNEXUS_AGENT_IDLE_TIMEOUT_SECS");
    }

    #[tokio::test]
    async fn paused_watchdog_does_not_cancel_while_waiting_for_user() {
        std::env::set_var("TNEXUS_AGENT_IDLE_TIMEOUT_SECS", "1");
        let token = CancellationToken::new();
        let clock = Arc::new(ActivityState {
            last_ms: AtomicU64::new(now_ms() - 5_000),
            paused: AtomicBool::new(true),
        });
        let watchdog = Watchdog::start(token.clone(), clock);
        tokio::time::sleep(Duration::from_millis(600)).await;
        assert!(!token.is_cancelled());
        watchdog.finish();
        std::env::remove_var("TNEXUS_AGENT_IDLE_TIMEOUT_SECS");
    }
}
