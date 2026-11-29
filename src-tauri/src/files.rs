//! Rust owns save and folder dialogs so the frontend can write only to locations the user has selected.
//! The frontend can display the default save folder. Only Rust's folder picker can change it.
//! After changing the save folder, Rust records the old path for optional migration. The frontend cannot provide a source path.
//! Receive file chunks as binary IPC, append them to a temporary file in the destination, and rename it on completion.
//! Sending an entire file in one request can consume several gigabytes in WebView2 for a payload of only a few hundred megabytes.
use std::collections::HashMap;
use std::fs;
use std::io::{self, ErrorKind, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, Runtime, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tempfile::NamedTempFile;

use crate::data_dir;
use crate::migrate::{self, MoveReport};
use crate::storage::{self, Storage, StorageState};

/// Register folders selected during this session by ID so the frontend cannot use the write commands for arbitrary paths.
#[derive(Default)]
pub struct SaveDirs(Mutex<Vec<PathBuf>>);

#[derive(Serialize)]
pub struct SaveDir {
    token: usize,
    path: String,
}

pub(crate) fn header<'a>(request: &'a Request<'_>, name: &str) -> &'a str {
    request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
}

fn body<'a>(request: &'a Request<'_>) -> Result<&'a [u8], String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        _ => Err("The request body must be binary".into()),
    }
}

const RESERVED_NAMES: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Accept a single valid Windows filename to prevent writing outside the chosen folder using traversal, drive letters, or absolute paths.
/// Reject device names and trailing dots or spaces to prevent silent Windows renames. Reject "." and ".." through the trailing-dot rule.
fn is_plain_file_name(name: &str) -> bool {
    // Reject reserved basenames even with extensions, such as nul.txt. Windows ignores trailing spaces in the basename.
    let stem = name.split('.').next().unwrap_or_default().trim_end();
    !name.is_empty()
        && name.chars().count() <= 255
        && !name.ends_with(['.', ' '])
        && !name.contains(|c: char| c.is_control() || r#"<>:"/\|?*"#.contains(c))
        && !RESERVED_NAMES.iter().any(|r| r.eq_ignore_ascii_case(stem))
}

fn check_name(name: &str) -> Result<(), String> {
    if !is_plain_file_name(name) {
        return Err(format!("Invalid filename: {name}"));
    }
    Ok(())
}

const IN_DATA_DIR: &str = "Choose a location outside the app’s data folder.";

/// For paths that do not exist, canonicalize the nearest existing parent and append the remaining components.
pub(crate) fn normalize(path: &Path) -> PathBuf {
    let mut existing = path;
    let mut rest = Vec::new();
    loop {
        if let Ok(real) = existing.canonicalize() {
            return rest.iter().rev().fold(real, |acc, name| acc.join(name));
        }
        match (existing.parent(), existing.file_name()) {
            (Some(parent), Some(name)) => {
                rest.push(name);
                existing = parent;
            }
            _ => return path.to_path_buf(),
        }
    }
}

/// Saving inside the data folder could overwrite data.db or put an unrelated file in the orphan cleanup scope.
/// Treat unresolved ".." as inside the data folder.
fn in_data_dir(path: &Path, data_dir: &Path) -> bool {
    let path = normalize(path);
    path.components().any(|c| c == Component::ParentDir) || path.starts_with(normalize(data_dir))
}

/// Use the configured data path even if storage is unavailable so save commands still exclude it.
fn data_root(state: &State<'_, StorageState>) -> Option<PathBuf> {
    match &state.0 {
        Ok(storage) => Some(storage.root().to_path_buf()),
        Err(_) => storage::data_dir().ok(),
    }
}

fn check_outside(path: &Path, data_dir: Option<&Path>) -> Result<(), String> {
    match data_dir {
        Some(dir) if in_data_dir(path, dir) => Err(IN_DATA_DIR.into()),
        _ => Ok(()),
    }
}

fn into_path(picked: Option<FilePath>) -> Result<Option<PathBuf>, String> {
    picked
        .map(|p| {
            p.into_path()
                .map_err(|err| format!("Invalid selected path: {err}"))
        })
        .transpose()
}

/// Destination when the write commits.
enum Target {
    /// File selected by the save dialog, which has already confirmed overwrite.
    Replace(PathBuf),
    /// Name in a registered folder. Append a number if the name already exists.
    Unique(PathBuf, String),
}

struct PendingWrite {
    tmp: NamedTempFile,
    target: Target,
}

/// Stage chunked writes in the destination folder so commit is a same-volume rename.
/// Reloading or exiting drops outstanding writes and removes their temporary files.
#[derive(Default)]
pub struct Writes(Mutex<(u32, HashMap<u32, PendingWrite>)>);

impl Writes {
    fn lock(&self) -> MutexGuard<'_, (u32, HashMap<u32, PendingWrite>)> {
        self.0.lock().unwrap_or_else(|err| err.into_inner())
    }

    /// Create a temporary file in dir and return the ID used to append or commit the write.
    fn begin(&self, dir: &Path, target: Target) -> io::Result<u32> {
        let tmp = tempfile::Builder::new()
            .prefix(".gpt-image-studio-")
            .suffix(".tmp")
            .tempfile_in(dir)?;
        let mut guard = self.lock();
        guard.0 = guard.0.wrapping_add(1);
        let id = guard.0;
        guard.1.insert(id, PendingWrite { tmp, target });
        Ok(id)
    }

    /// Append a chunk. Discard the entire write if appending fails.
    fn write(&self, id: u32, bytes: &[u8]) -> Result<(), String> {
        let mut guard = self.lock();
        let pending = guard.1.get_mut(&id).ok_or(WRITE_GONE)?;
        if let Err(err) = pending.tmp.write_all(bytes) {
            guard.1.remove(&id);
            return Err(format!("Write failed: {err}"));
        }
        Ok(())
    }

    /// Rename the temporary file and return its final path. A failed rename removes the temporary file and leaves existing files intact.
    fn commit(&self, id: u32) -> Result<PathBuf, String> {
        let pending = self.lock().1.remove(&id).ok_or(WRITE_GONE)?;
        match pending.target {
            Target::Replace(path) => match pending.tmp.persist(&path) {
                Ok(_) => Ok(path),
                Err(err) => Err(format!("Could not write {}: {}", path.display(), err.error)),
            },
            Target::Unique(dir, name) => persist_unique(pending.tmp, &dir, &name)
                .map_err(|err| format!("Could not write {name}: {err}")),
        }
    }

    fn abort(&self, id: u32) {
        self.lock().1.remove(&id);
    }

    /// Drop uncommitted writes on page reload or app exit to remove temporary files.
    pub fn clear(&self) {
        self.lock().1.clear();
    }
}

const WRITE_GONE: &str = "Saving was interrupted. Try again";

/// Use numbered names such as "name (2).ext" and "name (3).ext" if the file already exists.
/// The rename rejects overwrites, so another process cannot claim the name between selection and commit.
fn persist_unique(mut tmp: NamedTempFile, dir: &Path, name: &str) -> io::Result<PathBuf> {
    let base = Path::new(name);
    let stem = base.file_stem().and_then(|s| s.to_str()).unwrap_or(name);
    let ext = base.extension().and_then(|s| s.to_str());
    for n in 1..=999 {
        let candidate = match (n, ext) {
            (1, _) => name.to_string(),
            (_, Some(ext)) => format!("{stem} ({n}).{ext}"),
            (_, None) => format!("{stem} ({n})"),
        };
        let path = dir.join(candidate);
        match tmp.persist_noclobber(&path) {
            Ok(_) => return Ok(path),
            Err(err) if err.error.kind() == ErrorKind::AlreadyExists => tmp = err.file,
            Err(err) => return Err(err.error),
        }
    }
    Err(io::Error::new(
        ErrorKind::AlreadyExists,
        "Too many files share the same name",
    ))
}

/// Start a chunked write at the path selected in the save dialog. Canceling returns None. The dialog handles overwrite confirmation.
#[tauri::command]
pub async fn save_file(
    window: WebviewWindow,
    state: State<'_, StorageState>,
    writes: State<'_, Writes>,
    name: String,
) -> Result<Option<u32>, String> {
    check_name(&name)?;
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let ext = Path::new(&name)
            .extension()
            .and_then(|s| s.to_str())
            .map(str::to_string);
        let dialog = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_file_name(&name);
        match ext {
            Some(ext) => dialog.add_filter(format!("{} file", ext.to_uppercase()), &[&ext]),
            None => dialog,
        }
        .blocking_save_file()
    })
    .await
    .map_err(|err| format!("The save dialog closed unexpectedly: {err}"))?;
    let Some(path) = into_path(picked)? else {
        return Ok(None);
    };
    let data_dir = data_root(&state);
    let dir = path.parent().unwrap_or(Path::new(".")).to_path_buf();
    tokio::task::block_in_place(|| {
        check_outside(&dir, data_dir.as_deref())?;
        writes.begin(&dir, Target::Replace(path)).map_err(|err| {
            format!(
                "Could not create a temporary file in {}: {err}",
                dir.display()
            )
        })
    })
    .map(Some)
}

pub(crate) fn pick_folder(
    window: WebviewWindow,
    start: Option<PathBuf>,
) -> Result<Option<PathBuf>, String> {
    let dialog = window.dialog().file().set_parent(&window);
    let picked = match start {
        Some(dir) => dialog.set_directory(dir),
        None => dialog,
    }
    .blocking_pick_folder();
    into_path(picked)
}

/// Register the folder for save_dir_begin and return its ID. Reuse the same ID when the folder is picked again.
fn register_dir(dirs: &SaveDirs, path: PathBuf) -> Result<SaveDir, String> {
    let mut list = dirs
        .0
        .lock()
        .map_err(|_| "The save folder list is unavailable".to_string())?;
    let token = match list.iter().position(|p| *p == path) {
        Some(idx) => idx,
        None => {
            list.push(path.clone());
            list.len() - 1
        }
    };
    Ok(SaveDir {
        token,
        path: path.display().to_string(),
    })
}

/// Pick a folder for save_dir_begin. Canceling returns None.
#[tauri::command]
pub async fn save_dir_pick(
    window: WebviewWindow,
    state: State<'_, StorageState>,
    dirs: State<'_, SaveDirs>,
) -> Result<Option<SaveDir>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || pick_folder(window, None))
        .await
        .map_err(|err| format!("The folder picker closed unexpectedly: {err}"))??;
    let Some(path) = picked else {
        return Ok(None);
    };
    let data_dir = data_root(&state);
    tokio::task::block_in_place(|| check_outside(&path, data_dir.as_deref()))?;
    register_dir(&dirs, path).map(Some)
}

/// Stage a chunked write in a folder registered by save_dir_pick or download_dir_use and return its ID.
/// Use a numbered filename at commit if the name has already been taken.
#[tauri::command]
pub async fn save_dir_begin(
    dirs: State<'_, SaveDirs>,
    writes: State<'_, Writes>,
    token: usize,
    name: String,
) -> Result<u32, String> {
    check_name(&name)?;
    let dir = dirs
        .0
        .lock()
        .ok()
        .and_then(|list| list.get(token).cloned())
        .ok_or_else(|| "Invalid save folder".to_string())?;
    tokio::task::block_in_place(|| {
        writes
            .begin(&dir, Target::Unique(dir.clone(), name.clone()))
            .map_err(|err| format!("Could not create {name}: {err}"))
    })
}

/// Append the request body to the temporary file identified by the x-id header.
#[tauri::command]
pub async fn save_write(writes: State<'_, Writes>, request: Request<'_>) -> Result<(), String> {
    let bytes = body(&request)?;
    let id = header(&request, "x-id")
        .parse::<u32>()
        .map_err(|_| WRITE_GONE.to_string())?;
    // Borrow the body from the IPC message and write it in block_in_place without copying it.
    tokio::task::block_in_place(|| writes.write(id, bytes))
}

/// Commit after the final chunk and return the full path.
#[tauri::command]
pub async fn save_commit(writes: State<'_, Writes>, id: u32) -> Result<String, String> {
    tokio::task::block_in_place(|| writes.commit(id)).map(|path| path.display().to_string())
}

/// Discard a failed frontend write and remove its temporary file. An unknown write ID does nothing.
#[tauri::command]
pub async fn save_abort(writes: State<'_, Writes>, id: u32) -> Result<(), String> {
    tokio::task::block_in_place(|| writes.abort(id));
    Ok(())
}

const DOWNLOAD_DIR_KEY: &str = "download_dir";

/// Default to the folder from the installer's <data-dir>/download-dir.txt when the user has not chosen a folder.
/// The file contains one absolute UTF-8 path outside the data folder. Otherwise use downloads/ under the installation.
/// Development builds use the ignored src-tauri/dev-downloads/ folder.
fn initial_download_dir(data_dir: &Path, base: &Path) -> PathBuf {
    let from_installer = fs::read_to_string(data_dir.join("download-dir.txt"))
        .ok()
        .map(|text| {
            let line = text.trim_start_matches('\u{feff}').lines().next();
            PathBuf::from(line.unwrap_or_default().trim())
        })
        .filter(|path| path.is_absolute() && !in_data_dir(path, data_dir));
    if let Some(dir) = from_installer {
        return dir;
    }
    let name = if cfg!(debug_assertions) {
        "dev-downloads"
    } else {
        "downloads"
    };
    base.join(name)
}

fn storage<'a>(state: &'a State<'_, StorageState>) -> Result<&'a Storage, String> {
    state.0.as_deref().map_err(|err| err.message.clone())
}

/// Store the default save folder in the meta table. The frontend can only update it through download_dir_pick.
/// Use block_in_place because this accesses the database and disk.
fn download_dir(storage: &Storage) -> Result<PathBuf, String> {
    let saved = storage
        .meta_get(DOWNLOAD_DIR_KEY)
        .map_err(|err| err.message)?;
    if let Some(dir) = saved {
        return Ok(PathBuf::from(dir));
    }
    let base = data_dir::base_dir()
        .map_err(|err| format!("Could not locate the installation folder: {err}"))?;
    Ok(initial_download_dir(storage.root(), &base))
}

/// Create the folder if necessary. Test write access with a temporary file so unavailable drives and permissions fail early.
fn ensure_writable(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    tempfile::tempfile_in(dir)?;
    Ok(())
}

#[tauri::command]
pub async fn download_dir_get(state: State<'_, StorageState>) -> Result<String, String> {
    let storage = storage(&state)?;
    let dir = tokio::task::block_in_place(|| download_dir(storage))?;
    Ok(dir.display().to_string())
}

/// download_dir_pick records the old folder for migration. The frontend cannot choose a different source.
#[derive(Default)]
pub struct MigrateSource(Mutex<Option<PathBuf>>);

const NESTED: &str = "The old and new folders cannot contain one another.";
const CONTAINS_DATA: &str = "The previous folder contains app data or program files.";
const SYSTEM_DIR: &str = "The previous folder is a drive root, user folder, or system folder.";

/// For canonical system paths, exclude the user's home, AppData Roaming and Local, and any of their ancestors from migration.
/// Move contents of known folders such as Downloads or Pictures while preserving the folder. Exclude their ancestors.
/// The Windows, Program Files, ProgramData, temp, and OneDrive folders only restrict data folder placement.
#[derive(Default)]
pub(crate) struct SystemDirs {
    pub protected: Vec<PathBuf>,
    pub known: Vec<PathBuf>,
    pub system: Vec<PathBuf>,
    pub cloud: Vec<PathBuf>,
}

fn env_paths(names: &[&str]) -> Vec<PathBuf> {
    names
        .iter()
        .filter_map(std::env::var_os)
        .filter(|value| !value.is_empty())
        .map(|value| normalize(Path::new(&value)))
        .collect()
}

/// Resolve system locations that can be found from environment variables before an AppHandle exists. Known folders are resolved separately.
pub(crate) fn env_dirs() -> SystemDirs {
    let mut system = env_paths(&[
        "SystemRoot",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "ProgramW6432",
        "ProgramData",
    ]);
    system.push(normalize(&std::env::temp_dir()));
    SystemDirs {
        protected: env_paths(&["USERPROFILE", "APPDATA", "LOCALAPPDATA"]),
        known: Vec::new(),
        system,
        cloud: env_paths(&["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]),
    }
}

pub(crate) fn system_dirs<R: Runtime>(app: &AppHandle<R>) -> SystemDirs {
    let path = app.path();
    let mut dirs = env_dirs();
    dirs.known = [
        path.download_dir(),
        path.picture_dir(),
        path.desktop_dir(),
        path.document_dir(),
        path.video_dir(),
        path.audio_dir(),
        path.public_dir(),
    ]
    .into_iter()
    .flatten()
    .map(|dir| normalize(&dir))
    .collect();
    dirs.protected.extend(
        [path.home_dir(), path.data_dir(), path.local_data_dir()]
            .into_iter()
            .flatten()
            .map(|dir| normalize(&dir)),
    );
    dirs
}

/// Check normalized candidates. Only test overlap here because check_outside already rejects paths inside the data folder.
fn migration_block(
    from: &Path,
    to: &Path,
    data_dir: &Path,
    dirs: &SystemDirs,
) -> Option<&'static str> {
    if from.parent().is_none()
        || dirs.protected.iter().any(|dir| dir.starts_with(from))
        || dirs
            .known
            .iter()
            .any(|dir| dir != from && dir.starts_with(from))
    {
        return Some(SYSTEM_DIR);
    }
    if migrate::is_nested(from, data_dir) {
        return Some(CONTAINS_DATA);
    }
    if migrate::is_nested(from, to) {
        return Some(NESTED);
    }
    None
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviousDir {
    path: String,
    files: u64,
    bytes: u64,
    /// Reason the folder cannot be migrated.
    blocked: Option<&'static str>,
    /// Keep the source itself when it is a known folder.
    keep_source: bool,
}

#[derive(Serialize)]
pub struct DirChange {
    path: String,
    /// Return source file statistics so the frontend can ask whether to move the files.
    previous: Option<PreviousDir>,
}

/// Return statistics only for a distinct existing source outside the data folder. Use block_in_place because this walks the directory.
fn previous_dir(old: &Path, new: &Path, data_dir: &Path, dirs: &SystemDirs) -> Option<PreviousDir> {
    let (old_real, new_real) = (normalize(old), normalize(new));
    if old_real == new_real || !old.is_dir() || in_data_dir(old, data_dir) {
        return None;
    }
    let blocked = migration_block(&old_real, &new_real, &normalize(data_dir), dirs);
    let keep_source = dirs.known.contains(&old_real);
    // Return the reason without walking a rejected source, which could be an entire drive.
    let stats = match blocked {
        Some(_) => migrate::DirStats::default(),
        None => migrate::dir_stats(old, keep_source),
    };
    if blocked.is_none() && stats.files == 0 {
        return None;
    }
    Some(PreviousDir {
        path: old.display().to_string(),
        files: stats.files,
        bytes: stats.bytes,
        blocked,
        keep_source,
    })
}

/// Recheck migration eligibility and decide whether to keep the source folder.
fn check_migration(
    from: &Path,
    to: &Path,
    data_dir: &Path,
    dirs: &SystemDirs,
) -> Result<bool, String> {
    check_outside(from, Some(data_dir))?;
    check_outside(to, Some(data_dir))?;
    let from_real = normalize(from);
    if let Some(reason) = migration_block(&from_real, &normalize(to), &normalize(data_dir), dirs) {
        return Err(reason.into());
    }
    Ok(dirs.known.contains(&from_real))
}

/// Choose the new default save folder and report any files in the old folder. Canceling returns None.
#[tauri::command]
pub async fn download_dir_pick(
    window: WebviewWindow,
    state: State<'_, StorageState>,
    source: State<'_, MigrateSource>,
) -> Result<Option<DirChange>, String> {
    // Clear the pending source before every pick so canceling or failing cannot migrate a stale path.
    source
        .0
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .take();
    let storage = storage(&state)?;
    let dirs = system_dirs(window.app_handle());
    let old = tokio::task::block_in_place(|| download_dir(storage))?;
    // Start the picker in the current folder if it exists. Otherwise let Windows choose the location.
    let start = Some(old.clone()).filter(|d| d.is_dir());
    let picked = tauri::async_runtime::spawn_blocking(move || pick_folder(window, start))
        .await
        .map_err(|err| format!("The folder picker closed unexpectedly: {err}"))??;
    let Some(path) = picked else {
        return Ok(None);
    };
    let previous = tokio::task::block_in_place(|| {
        check_outside(&path, Some(storage.root()))?;
        storage
            .meta_set(DOWNLOAD_DIR_KEY, &path.display().to_string())
            .map_err(|err| {
                format!(
                    "Could not save the default save folder setting: {}",
                    err.message
                )
            })?;
        Ok::<_, String>(previous_dir(&old, &path, storage.root(), &dirs))
    })?;
    *source.0.lock().unwrap_or_else(|err| err.into_inner()) = previous
        .as_ref()
        .filter(|p| p.blocked.is_none())
        .map(|_| old);
    Ok(Some(DirChange {
        path: path.display().to_string(),
        previous,
    }))
}

/// Move the old folder's contents to the new default. Remove the emptied source except for known folders.
#[tauri::command]
pub async fn download_dir_migrate(
    app: AppHandle,
    state: State<'_, StorageState>,
    source: State<'_, MigrateSource>,
) -> Result<MoveReport, String> {
    let storage = storage(&state)?;
    let from = source
        .0
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .take()
        .ok_or(
            "There is no previous save folder to move. Select a new default save folder again",
        )?;
    let dirs = system_dirs(&app);
    let (to, keep_source) = tokio::task::block_in_place(|| {
        let to = download_dir(storage)?;
        let keep = check_migration(&from, &to, storage.root(), &dirs)?;
        Ok::<_, String>((to, keep))
    })?;
    tauri::async_runtime::spawn_blocking(move || migrate::move_contents(&from, &to, keep_source))
        .await
        .map_err(|err| format!("The move operation ended unexpectedly: {err}"))?
        .map_err(|err| format!("Move failed: {err}"))
}

/// In default mode, verify that the save folder is writable and register it for save_dir_begin.
#[tauri::command]
pub async fn download_dir_use(
    state: State<'_, StorageState>,
    dirs: State<'_, SaveDirs>,
) -> Result<SaveDir, String> {
    let storage = storage(&state)?;
    let dir = tokio::task::block_in_place(|| {
        let dir = download_dir(storage)?;
        // Recheck the data-folder restriction before saving even though only download_dir_pick writes the meta entry.
        check_outside(&dir, Some(storage.root()))?;
        ensure_writable(&dir).map_err(|err| {
            log::warn!("Default save folder unavailable ({}): {err}", dir.display());
            format!(
                "Default save folder unavailable: {}. Choose another folder or select Ask each time under Settings → General.",
                dir.display()
            )
        })?;
        Ok::<_, String>(dir)
    })?;
    register_dir(&dirs, dir)
}

/// Open only the default save folder and create it if needed.
#[tauri::command]
pub async fn download_dir_open(state: State<'_, StorageState>) -> Result<(), String> {
    let storage = storage(&state)?;
    let dir = tokio::task::block_in_place(|| {
        let dir = download_dir(storage)?;
        fs::create_dir_all(&dir)
            .map_err(|err| format!("Could not create {}: {err}", dir.display()))?;
        Ok::<_, String>(dir)
    })?;
    tauri_plugin_opener::open_path(&dir, None::<&str>)
        .map_err(|err| format!("Could not open the default save folder: {err}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_paths_in_file_name() {
        assert!(is_plain_file_name("backup_2026-10-09.zip"));
        assert!(is_plain_file_name("收藏 图片.png"));
        assert!(is_plain_file_name("console.png"));
        assert!(is_plain_file_name("com10.png"));
        assert!(is_plain_file_name(&"图".repeat(255)));
        let long = "a".repeat(256);
        for name in [
            "a?.png",
            "a\u{1}.png",
            "a\tb.png",
            "con",
            "NUL.txt",
            "Com1.tar.gz",
            "lpt9",
            "aux .png",
            "a.zip.",
            "a.zip ",
            &long,
            "",
            ".",
            "..",
            "../a.zip",
            "a/b.zip",
            "a\\b.zip",
            "C:a.zip",
            "C:\\a.zip",
        ] {
            assert!(!is_plain_file_name(name), "{name}");
        }
    }

    fn entries(dir: &Path) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn chunked_write_replaces_existing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.zip");
        fs::write(&path, b"old").unwrap();
        let writes = Writes::default();
        let id = writes
            .begin(dir.path(), Target::Replace(path.clone()))
            .unwrap();
        writes.write(id, b"ne").unwrap();
        // Before commit, the existing file is untouched and the temporary file is in the same directory.
        assert_eq!(fs::read(&path).unwrap(), b"old");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
        writes.write(id, b"w").unwrap();
        assert_eq!(writes.commit(id).unwrap(), path);
        assert_eq!(fs::read(&path).unwrap(), b"new");
        assert_eq!(entries(dir.path()), ["a.zip"]);
        // A committed write ID cannot be reused.
        assert_eq!(writes.write(id, b"x").unwrap_err(), WRITE_GONE);
        assert_eq!(writes.commit(id).unwrap_err(), WRITE_GONE);
    }

    #[test]
    fn abort_and_clear_remove_temp_files() {
        let dir = tempfile::tempdir().unwrap();
        let writes = Writes::default();
        let target = || Target::Unique(dir.path().to_path_buf(), "a.zip".into());
        let a = writes.begin(dir.path(), target()).unwrap();
        let b = writes.begin(dir.path(), target()).unwrap();
        let c = writes.begin(dir.path(), target()).unwrap();
        assert_ne!(a, b);
        writes.write(a, b"x").unwrap();
        writes.abort(a);
        writes.abort(a);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
        writes.clear();
        assert!(entries(dir.path()).is_empty());
        assert_eq!(writes.commit(b).unwrap_err(), WRITE_GONE);
        assert_eq!(writes.write(c, b"x").unwrap_err(), WRITE_GONE);
    }

    #[test]
    fn commit_failure_keeps_target_and_removes_temp() {
        let dir = tempfile::tempdir().unwrap();
        // A directory at the destination prevents the rename.
        let path = dir.path().join("a.zip");
        fs::create_dir(&path).unwrap();
        let writes = Writes::default();
        let id = writes
            .begin(dir.path(), Target::Replace(path.clone()))
            .unwrap();
        writes.write(id, b"x").unwrap();
        assert!(writes.commit(id).is_err());
        assert!(path.is_dir());
        assert_eq!(entries(dir.path()), ["a.zip"]);
    }

    #[test]
    fn initial_download_dir_prefers_installer_file() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        fs::create_dir_all(&data).unwrap();
        let fallback = dir.path().join(if cfg!(debug_assertions) {
            "dev-downloads"
        } else {
            "downloads"
        });
        assert_eq!(initial_download_dir(&data, dir.path()), fallback);
        // Ignore relative paths.
        fs::write(data.join("download-dir.txt"), "downloads").unwrap();
        assert_eq!(initial_download_dir(&data, dir.path()), fallback);
        // Ignore paths inside the data folder, including subfolders that do not exist yet.
        for inside in [data.clone(), data.join("images"), data.join("x").join("y")] {
            fs::write(data.join("download-dir.txt"), inside.display().to_string()).unwrap();
            assert_eq!(
                initial_download_dir(&data, dir.path()),
                fallback,
                "{}",
                inside.display()
            );
        }
        let picked = dir.path().join("图片 下载");
        fs::write(
            data.join("download-dir.txt"),
            format!("\u{feff}{}\r\nignored", picked.display()),
        )
        .unwrap();
        assert_eq!(initial_download_dir(&data, dir.path()), picked);
    }

    #[test]
    fn detects_paths_in_data_dir() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        fs::create_dir_all(data.join("images")).unwrap();
        assert!(in_data_dir(&data, &data));
        assert!(in_data_dir(&data.join("images"), &data));
        assert!(in_data_dir(&data.join("new").join("sub"), &data));
        // A ".." segment can lead back into the data folder.
        assert!(in_data_dir(
            &dir.path().join("other").join("..").join("data"),
            &data
        ));
        assert!(!in_data_dir(&dir.path().join("downloads"), &data));
        assert!(!in_data_dir(dir.path(), &data));
        // A matching name prefix alone does not imply containment.
        assert!(!in_data_dir(&dir.path().join("data2"), &data));
        assert_eq!(
            check_outside(&data.join("images"), Some(&data)).unwrap_err(),
            IN_DATA_DIR
        );
        assert!(check_outside(&data, None).is_ok());
    }

    #[test]
    fn previous_dir_and_migration_checks() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("data");
        let old = root.path().join("old");
        let new = root.path().join("new");
        fs::create_dir_all(&data).unwrap();
        fs::create_dir_all(old.join("empty")).unwrap();
        fs::create_dir_all(&new).unwrap();
        let dirs = SystemDirs::default();
        // Skip the prompt for an empty or absent source or when the destination is unchanged.
        assert!(previous_dir(&old, &new, &data, &dirs).is_none());
        assert!(previous_dir(&root.path().join("missing"), &new, &data, &dirs).is_none());
        fs::write(old.join("a.png"), b"abc").unwrap();
        assert!(previous_dir(&old, &old, &data, &dirs).is_none());
        let prev = previous_dir(&old, &new, &data, &dirs).unwrap();
        assert_eq!(
            (prev.files, prev.bytes, prev.blocked, prev.keep_source),
            (1, 3, None, false)
        );
        assert_eq!(check_migration(&old, &new, &data, &dirs), Ok(false));
        // Reject either direction of overlap between source and destination.
        let inner = old.join("inner");
        fs::create_dir_all(&inner).unwrap();
        let outer = root.path().join("outer");
        let old2 = outer.join("old2");
        fs::create_dir_all(&old2).unwrap();
        fs::write(old2.join("b.png"), b"b").unwrap();
        assert_eq!(
            previous_dir(&old, &inner, &data, &dirs).unwrap().blocked,
            Some(NESTED)
        );
        assert_eq!(
            previous_dir(&old2, &outer, &data, &dirs).unwrap().blocked,
            Some(NESTED)
        );
        assert_eq!(
            check_migration(&old, &inner, &data, &dirs).unwrap_err(),
            NESTED
        );
        assert_eq!(
            check_migration(&old2, &outer, &data, &dirs).unwrap_err(),
            NESTED
        );
        assert_eq!(
            check_migration(&old, &old, &data, &dirs).unwrap_err(),
            NESTED
        );
        // Reject an ancestor of the data folder without walking it.
        let prev = previous_dir(root.path(), &new, &data, &dirs).unwrap();
        assert_eq!((prev.blocked, prev.files), (Some(CONTAINS_DATA), 0));
        assert_eq!(
            check_migration(root.path(), &new, &data, &dirs).unwrap_err(),
            CONTAINS_DATA
        );
        // Paths inside the data folder are excluded from migration.
        assert_eq!(
            check_migration(&old, &data.join("images"), &data, &dirs).unwrap_err(),
            IN_DATA_DIR
        );
        fs::write(data.join("x.png"), b"x").unwrap();
        assert!(previous_dir(&data, &new, &data, &dirs).is_none());
        // Reject the user's home and its ancestors. A known folder may be emptied but is kept.
        let sys = SystemDirs {
            protected: vec![normalize(&old)],
            known: vec![normalize(&old2)],
            system: vec![],
            cloud: vec![],
        };
        assert_eq!(
            previous_dir(&old, &new, &data, &sys).unwrap().blocked,
            Some(SYSTEM_DIR)
        );
        assert_eq!(
            check_migration(&old, &new, &data, &sys).unwrap_err(),
            SYSTEM_DIR
        );
        let prev = previous_dir(&old2, &new, &data, &sys).unwrap();
        assert_eq!((prev.blocked, prev.keep_source), (None, true));
        assert_eq!(check_migration(&old2, &new, &data, &sys), Ok(true));
    }

    #[cfg(windows)]
    #[test]
    fn blocks_drive_roots_and_home_ancestors() {
        let dirs = SystemDirs {
            protected: vec![
                PathBuf::from(r"C:\Users\me"),
                PathBuf::from(r"C:\Users\me\AppData\Roaming"),
                PathBuf::from(r"C:\Users\me\AppData\Local"),
            ],
            known: vec![PathBuf::from(r"D:\Shell\Pictures")],
            system: vec![],
            cloud: vec![],
        };
        let data = Path::new(r"D:\Apps\GIP\data");
        let to = Path::new(r"E:\新地址");
        for from in [
            r"C:\",
            r"D:\",
            r"\\?\C:\",
            r"C:\Users",
            r"C:\Users\me",
            r"C:\Users\me\AppData",
            r"C:\Users\me\AppData\Local",
            r"D:\Shell",
        ] {
            assert_eq!(
                migration_block(Path::new(from), to, data, &dirs),
                Some(SYSTEM_DIR),
                "{from}"
            );
        }
        for from in [r"D:\Apps", r"D:\Apps\GIP"] {
            assert_eq!(
                migration_block(Path::new(from), to, data, &dirs),
                Some(CONTAINS_DATA),
                "{from}"
            );
        }
        for from in [
            r"C:\Users\me\Pictures",
            r"D:\Apps\GIP\downloads",
            r"D:\图片",
            r"D:\Shell\Pictures",
            r"C:\Users\me\AppData\Local\Temp\x",
        ] {
            assert_eq!(
                migration_block(Path::new(from), to, data, &dirs),
                None,
                "{from}"
            );
        }
    }

    #[test]
    fn register_dir_reuses_token() {
        let dirs = SaveDirs::default();
        let a = register_dir(&dirs, PathBuf::from("C:\\a")).unwrap();
        let b = register_dir(&dirs, PathBuf::from("C:\\b")).unwrap();
        let again = register_dir(&dirs, PathBuf::from("C:\\a")).unwrap();
        assert_eq!((a.token, b.token, again.token), (0, 1, 0));
        assert_eq!(dirs.0.lock().unwrap().len(), 2);
    }

    #[test]
    fn ensure_writable_creates_missing_dir() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("a").join("b");
        ensure_writable(&target).unwrap();
        // The write test leaves no temporary file.
        assert_eq!(fs::read_dir(&target).unwrap().count(), 0);
        // Fail if a regular file occupies the folder path.
        let blocked = dir.path().join("file");
        fs::write(&blocked, b"").unwrap();
        assert!(ensure_writable(&blocked).is_err());
    }

    #[test]
    fn numbers_duplicate_names() {
        let dir = tempfile::tempdir().unwrap();
        let writes = Writes::default();
        let save = |name: &str, bytes: &[u8]| {
            let target = Target::Unique(dir.path().to_path_buf(), name.into());
            let id = writes.begin(dir.path(), target).unwrap();
            writes.write(id, bytes).unwrap();
            let path = writes.commit(id).unwrap();
            path.file_name().unwrap().to_string_lossy().into_owned()
        };
        let names: Vec<_> = (0..3u8).map(|i| save("a.zip", &[i])).collect();
        assert_eq!(names, ["a.zip", "a (2).zip", "a (3).zip"]);
        // Existing files are preserved.
        assert_eq!(fs::read(dir.path().join("a.zip")).unwrap(), [0]);
        assert_eq!(fs::read(dir.path().join("a (3).zip")).unwrap(), [2]);
        assert_eq!(save("noext", b""), "noext");
        assert_eq!(save("noext", b""), "noext (2)");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 5);
    }
}
