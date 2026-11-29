//! Write warnings and errors to <data-dir>/logs/. Forward Rust logs to the developer console.
use std::fs::{self, OpenOptions};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::plugin::TauriPlugin;
use tauri::Runtime;
use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy, WEBVIEW_TARGET};

use crate::storage;

/// The Write log files setting controls file logging only. The console and devtools forwarding stay enabled.
static FILE_ENABLED: AtomicBool = AtomicBool::new(true);

fn logs_dir() -> std::io::Result<PathBuf> {
    Ok(storage::data_dir()?.join("logs"))
}

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    let builder = tauri_plugin_log::Builder::new()
        .clear_targets()
        .level(log::LevelFilter::Warn)
        .timezone_strategy(TimezoneStrategy::UseLocal)
        .max_file_size(5 * 1024 * 1024)
        // Rotate files at about 5 MB and retain up to two older files.
        .rotation_strategy(RotationStrategy::KeepSome(2))
        .target(Target::new(TargetKind::Stderr))
        // Forward only Rust logs. Frontend logs are already printed, and its console wrapper would create a feedback loop.
        .target(Target::new(TargetKind::Webview).filter(|meta| {
            !matches!(meta.target().strip_prefix(WEBVIEW_TARGET), Some(rest) if rest.is_empty() || rest.starts_with("::"))
        }));
    // Check that the log file can be opened for append before initializing the plugin. Use console logging alone if it cannot.
    // Rotation can still fail when another process locks the oversized log or an old file that needs removing.
    let file = logs_dir().and_then(|dir| {
        fs::create_dir_all(&dir)?;
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("app.log"))?;
        Ok(dir)
    });
    match file {
        Ok(path) => builder.target(
            Target::new(TargetKind::Folder {
                path,
                file_name: Some("app".into()),
            })
            .filter(|_| FILE_ENABLED.load(Ordering::Relaxed)),
        ),
        Err(err) => {
            eprintln!("[log] The log file is not writable. File logging is unavailable: {err}");
            builder
        }
    }
    .build()
}

/// Frontend messages use the same file logging switch. Logging starts enabled until the frontend sends its setting.
#[tauri::command]
pub fn log_set_enabled(enabled: bool) {
    FILE_ENABLED.store(enabled, Ordering::Relaxed);
}

/// Open only the log folder. The frontend cannot pass an arbitrary path.
#[tauri::command]
pub async fn log_open_dir() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        let dir = logs_dir().map_err(|err| format!("Could not locate the log folder: {err}"))?;
        fs::create_dir_all(&dir)
            .map_err(|err| format!("Could not create the log folder: {err}"))?;
        tauri_plugin_opener::open_path(&dir, None::<&str>)
            .map_err(|err| format!("Could not open the log folder: {err}"))
    })
    .await
    .map_err(|err| format!("The log folder operation ended unexpectedly: {err}"))?
}
