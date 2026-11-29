//! The updater plugin verifies update signatures when it downloads packages.
//! Keep the verified installer in <data-dir>/updates/ with its version and SHA-256.
//! Install the downloaded version after restart or even if a newer version has been published in the meantime.
use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

use crate::proxy::{Proxy, Route};
use crate::{files, storage};

const META_FILE: &str = "update.json";
const PACKAGE_FILE: &str = "update.bin";

/// Allow one download or install at a time. Validation skips files that are still being written.
static BUSY: AtomicBool = AtomicBool::new(false);

struct BusyGuard;

impl Drop for BusyGuard {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::Release);
    }
}

fn acquire() -> Result<BusyGuard, String> {
    if BUSY.swap(true, Ordering::AcqRel) {
        return Err("An update is already in progress".into());
    }
    Ok(BusyGuard)
}

/// Keep the completed Update handle in memory to install without another network check.
static DOWNLOADED: Mutex<Option<Update>> = Mutex::new(None);

#[derive(Serialize, Deserialize)]
struct Meta {
    version: String,
    sha256: String,
}

#[derive(Clone, Serialize)]
pub struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

fn updates_dir() -> Result<PathBuf, String> {
    storage::data_dir()
        .map(|dir| dir.join("updates"))
        .map_err(|err| format!("Could not locate the data folder: {err}"))
}

fn parse_version(raw: &str) -> Option<Version> {
    Version::parse(raw.trim().trim_start_matches('v')).ok()
}

fn read_meta(dir: &Path) -> Option<Meta> {
    serde_json::from_slice(&fs::read(dir.join(META_FILE)).ok()?).ok()
}

/// Read a verified installer only if it is newer than the running version. Startup handles older files.
/// Remove a package if its SHA-256 does not match.
fn read_saved(dir: &Path, current: &Version) -> Option<(Meta, Vec<u8>)> {
    let meta =
        read_meta(dir).filter(|meta| parse_version(&meta.version).is_some_and(|v| v > *current))?;
    let bytes = fs::read(dir.join(PACKAGE_FILE))
        .ok()
        .filter(|bytes| format!("{:x}", Sha256::digest(bytes)) == meta.sha256);
    let Some(bytes) = bytes else {
        if let Err(err) = fs::remove_dir_all(dir) {
            log::warn!("Could not delete the update after verification failed: {err}");
        }
        return None;
    };
    Some((meta, bytes))
}

fn save(dir: &Path, update: &Update, bytes: &[u8]) -> std::io::Result<()> {
    if dir.exists() {
        fs::remove_dir_all(dir)?;
    }
    fs::create_dir_all(dir)?;
    fs::write(dir.join(PACKAGE_FILE), bytes)?;
    // Write metadata last so interrupted downloads cannot look complete.
    let meta = Meta {
        version: update.version.clone(),
        sha256: format!("{:x}", Sha256::digest(bytes)),
    };
    fs::write(dir.join(META_FILE), serde_json::to_vec(&meta)?)
}

/// Another Windows process holds the file (ERROR_SHARING_VIOLATION or ERROR_LOCK_VIOLATION).
fn is_locked(err: &io::Error) -> bool {
    cfg!(windows) && matches!(err.raw_os_error(), Some(32 | 33))
}

/// Put actionable save failures in complete messages so the frontend does not remove the guidance as colon-delimited detail.
fn save_error(err: io::Error) -> String {
    if is_locked(&err) {
        return "The update file is in use. Try again shortly".into();
    }
    match err.kind() {
        ErrorKind::StorageFull => "Not enough disk space to save the update".into(),
        ErrorKind::PermissionDenied => "Cannot save the update without write access".into(),
        _ => format!("Could not save the update: {err}"),
    }
}

/// Common installation failures occur while copying to a temporary folder or starting the installer with ShellExecute.
fn install_error(err: Error) -> String {
    let Error::Io(err) = err else {
        return match err {
            Error::InvalidUpdaterFormat | Error::BinaryNotFoundInArchive => {
                "Invalid installer format. Download the update again".into()
            }
            err => format!("Could not install the update: {err}"),
        };
    };
    if is_locked(&err) {
        return "The installer is in use. Try again shortly".into();
    }
    match err.kind() {
        ErrorKind::StorageFull => "Not enough disk space to write the installer".into(),
        ErrorKind::PermissionDenied => "The installer could not be written or started. Security software may be blocking it".into(),
        ErrorKind::NotFound => "The installer is missing. Security software may have removed it. Download the update again".into(),
        _ => format!("Could not install the update: {err}"),
    }
}

/// At startup, remove obsolete or unrecognizable update packages.
/// Also clean the updater's temporary installer folders because the plugin calls process::exit before it can remove them.
/// Only remove folders named <app>-<version>-updater-<six random characters> whose version is at most the current version.
pub fn cleanup(app_name: &str, current: &Version) {
    if let Ok(dir) = updates_dir() {
        let stale = dir.exists()
            && read_meta(&dir)
                .and_then(|meta| parse_version(&meta.version))
                .is_none_or(|v| v <= *current);
        if stale {
            if let Err(err) = fs::remove_dir_all(&dir) {
                log::warn!("Could not remove the old update file: {err}");
            }
        }
    }
    let Ok(entries) = fs::read_dir(std::env::temp_dir()) else {
        return;
    };
    let prefix = format!("{app_name}-");
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some((version, suffix)) = name
            .to_str()
            .and_then(|name| name.strip_prefix(&prefix))
            .and_then(|rest| rest.rsplit_once("-updater-"))
        else {
            continue;
        };
        let installed = parse_version(version).is_some_and(|v| v <= *current);
        let random = suffix.len() == 6 && suffix.chars().all(|c| c.is_ascii_alphanumeric());
        if !installed || !random || !entry.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        // If the installer still holds a file, retry cleanup at the next startup.
        if let Err(err) = fs::remove_dir_all(entry.path()) {
            log::warn!("Could not remove the temporary installer: {err}");
        }
    }
}

/// When any is true, get an Update handle without comparing versions.
async fn check<R: Runtime>(app: &AppHandle<R>, any: bool) -> Result<Update, String> {
    let builder = app.updater_builder().timeout(Duration::from_secs(30));
    // Reuse the API proxy. Update retains the proxy settings from its check for the subsequent download.
    let builder = match app.state::<Proxy>().route() {
        Route::System => builder,
        Route::Direct => builder.no_proxy(),
        Route::Via(url) => builder.proxy(url),
    };
    let builder = if any {
        builder.version_comparator(|_, _| true)
    } else {
        builder
    };
    // Debug builds can use a local mock update source from the environment. Release builds always use the configured source.
    #[cfg(debug_assertions)]
    let builder = match std::env::var("GIP_UPDATER_ENDPOINT") {
        Ok(url) => {
            let url = url
                .parse()
                .map_err(|err| format!("Invalid update source URL: {err}"))?;
            builder
                .endpoints(vec![url])
                .map_err(|err| format!("Invalid update source URL: {err}"))?
        }
        Err(_) => builder,
    };
    let updater = builder
        .build()
        .map_err(|err| format!("Could not initialize the update: {err}"))?;
    match updater.check().await {
        Ok(Some(update)) => Ok(update),
        Ok(None) => Err("The update source has no newer desktop version".into()),
        Err(Error::ReleaseNotFound) => Err("The update source has no installer information".into()),
        Err(Error::TargetNotFound(_) | Error::TargetsNotFound(_)) => {
            Err("The update has no installer for this system".into())
        }
        Err(err @ (Error::Reqwest(_) | Error::Network(_))) => {
            log::warn!("Could not check for desktop updates: {err}");
            Err("Could not connect. Check the network and proxy settings and try again".into())
        }
        Err(err) => Err(format!("Could not check for desktop updates: {err}")),
    }
}

/// Return the version of a verified local installer newer than the running app, or None.
#[tauri::command]
pub async fn update_ready<R: Runtime>(app: AppHandle<R>) -> Result<Option<String>, String> {
    if BUSY.load(Ordering::Acquire) {
        return Ok(None);
    }
    let dir = updates_dir()?;
    let current = app.package_info().version.clone();
    tauri::async_runtime::spawn_blocking(move || {
        read_saved(&dir, &current).map(|(meta, _)| meta.version)
    })
    .await
    .map_err(|err| format!("Update verification ended unexpectedly: {err}"))
}

/// Replace any older package with the requested version. Send download progress through on_progress.
/// version comes from the newest release. Wait if latest.json has not been published for that version yet.
#[tauri::command]
pub async fn update_download<R: Runtime>(
    app: AppHandle<R>,
    version: String,
    on_progress: Channel<Progress>,
) -> Result<(), String> {
    let _busy = acquire()?;
    let mut update = check(&app, false).await?;
    if parse_version(&update.version) != parse_version(&version) {
        return Err("The latest installer is still being published. Try again shortly".into());
    }
    // The plugin has no default download timeout, so a stalled connection would leave the UI waiting indefinitely.
    update.timeout = Some(Duration::from_secs(600));
    let mut downloaded = 0u64;
    let mut last = Instant::now();
    let bytes = update
        .download(
            |len, total| {
                downloaded += len as u64;
                // Throttle progress callbacks because small download chunks would generate too many IPC messages.
                if last.elapsed() < Duration::from_millis(100) && total != Some(downloaded) {
                    return;
                }
                last = Instant::now();
                let _ = on_progress.send(Progress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(|err| {
            log::warn!("Could not download the update: {err}");
            match err {
                Error::Reqwest(err) if err.is_timeout() => {
                    "The update download timed out. Try again".into()
                }
                Error::Reqwest(_) | Error::Network(_) => {
                    "Could not connect. Check the network and proxy settings and try again".into()
                }
                Error::Minisign(_)
                | Error::Base64(_)
                | Error::SignatureUtf8(_)
                | Error::MissingSignedVersion
                | Error::SignedVersionMismatch { .. } => {
                    "The update signature could not be verified".into()
                }
                err => format!("Could not download the update: {err}"),
            }
        })?;
    let dir = updates_dir()?;
    let saved = update.clone();
    tauri::async_runtime::spawn_blocking(move || save(&dir, &saved, &bytes))
        .await
        .map_err(|err| format!("Saving the update ended unexpectedly: {err}"))?
        .map_err(|err| {
            log::warn!("Could not save the update: {err}");
            save_error(err)
        })?;
    *DOWNLOADED.lock().unwrap() = Some(update);
    Ok(())
}

/// Verify and install the downloaded package. The Windows installer restarts the app after the plugin exits.
/// Install requires an Update handle. On Windows the package determines the installer type and the version only names the temporary file.
/// Reuse this session's download handle. After restart, check for an Update handle and set its version to the local package version.
#[tauri::command]
pub async fn update_install<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let _busy = acquire()?;
    let dir = updates_dir()?;
    let current = app.package_info().version.clone();
    let (meta, bytes) = tauri::async_runtime::spawn_blocking(move || read_saved(&dir, &current))
        .await
        .map_err(|err| format!("Update verification ended unexpectedly: {err}"))?
        .ok_or("The local installer is invalid. Download the update again")?;
    let cached = DOWNLOADED
        .lock()
        .unwrap()
        .clone()
        .filter(|update| parse_version(&update.version) == parse_version(&meta.version));
    let update = match cached {
        Some(update) => update,
        None => {
            let mut update = check(&app, true).await?;
            update.version = meta.version;
            update
        }
    };
    // Drop unfinished saves before installation because the Windows updater exits without emitting RunEvent::Exit.
    app.state::<files::Writes>().clear();
    update.install(bytes).map_err(|err| {
        log::warn!("Could not install the update: {err}");
        install_error(err)
    })?;
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_errors_explain_fixable_causes() {
        assert_eq!(
            save_error(ErrorKind::StorageFull.into()),
            "Not enough disk space to save the update"
        );
        assert_eq!(
            save_error(ErrorKind::PermissionDenied.into()),
            "Cannot save the update without write access"
        );
        assert!(save_error(io::Error::other("x")).starts_with("Could not save the update:"));
    }

    #[cfg(windows)]
    #[test]
    fn save_and_install_errors_detect_locked_files() {
        assert_eq!(
            save_error(io::Error::from_raw_os_error(32)),
            "The update file is in use. Try again shortly"
        );
        assert_eq!(
            save_error(io::Error::from_raw_os_error(33)),
            "The update file is in use. Try again shortly"
        );
        assert_eq!(
            install_error(Error::Io(io::Error::from_raw_os_error(32))),
            "The installer is in use. Try again shortly"
        );
        // ERROR_ACCESS_DENIED and ERROR_FILE_NOT_FOUND map through ErrorKind.
        assert_eq!(
            install_error(Error::Io(io::Error::from_raw_os_error(5))),
            "The installer could not be written or started. Security software may be blocking it"
        );
        assert_eq!(
            install_error(Error::Io(io::Error::from_raw_os_error(2))),
            "The installer is missing. Security software may have removed it. Download the update again"
        );
    }

    #[test]
    fn install_errors_explain_fixable_causes() {
        assert_eq!(
            install_error(Error::Io(ErrorKind::StorageFull.into())),
            "Not enough disk space to write the installer"
        );
        assert_eq!(
            install_error(Error::InvalidUpdaterFormat),
            "Invalid installer format. Download the update again"
        );
        assert!(install_error(Error::TempDirNotFound).starts_with("Could not install the update:"));
    }
}
