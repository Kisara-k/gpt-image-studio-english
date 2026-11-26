//! The frontend handles close confirmation and saves settings before destroying the window.
//! A hung page cannot run its listener, so ordinary close requests and Alt+F4 would otherwise fail.
//! Start a timer on close. Destroy an unresponsive window if the frontend has not acknowledged the request before the deadline.
//! The acknowledgement stops the timer while the frontend confirms and saves, so the user can take time to decide.
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use tauri::{Runtime, Window};

const TIMEOUT: Duration = Duration::from_secs(8);

/// Pending close request ID. Zero means there is no request.
static PENDING: AtomicU64 = AtomicU64::new(0);
static NEXT: AtomicU64 = AtomicU64::new(0);

pub fn on_close_requested<R: Runtime>(window: &Window<R>) {
    let id = NEXT.fetch_add(1, Ordering::Relaxed) + 1;
    // Keep the original deadline across repeated close requests.
    if PENDING
        .compare_exchange(0, id, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(TIMEOUT);
        if PENDING
            .compare_exchange(id, 0, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }
        log::warn!("The page did not respond to the close request. Closing the window");
        if let Err(err) = window.destroy() {
            log::warn!("Could not force the window to close: {err}");
        }
    });
}

/// Acknowledge as soon as the frontend begins handling the close request.
#[tauri::command]
pub fn close_ack() {
    PENDING.store(0, Ordering::Release);
}
