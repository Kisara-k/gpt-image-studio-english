//! The default data folder is data/ under the installation, or src-tauri/dev-data/ for development.
//! A custom data folder is stored as one UTF-8 path line in the installation's data-dir pointer file.
//! For a removable installation and same-drive data, omit the drive letter so it survives reassignment. Otherwise store the full path.
//! After the user confirms a new folder, write data-dir.pending and restart before initializing logging, storage, and the window.
//! Copy the old directory, verify file sizes, and flush the files. Update data-dir and remove the old directory only after success.
//! Data migration runs at startup because WebView2's folder is set on creation and SQLite and WebView2 lock files while running.
//! If a step fails, remove this attempt's copies, keep using the old folder, and report the reason after startup.
use std::fs;
use std::io::{self, ErrorKind, Write};
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager, State, WebviewWindow};

use crate::files::{self, SystemDirs};
use crate::migrate;

const POINTER: &str = "data-dir";
/// Pending migration, one line each: old folder, new folder, initiating process ID, and the pointer content to commit.
/// An empty fourth line means the destination is the default folder and the pointer must be deleted.
const PENDING: &str = "data-dir.pending";
/// Rename PENDING to this marker before migration and delete it after completion. A leftover marker means migration was interrupted.
const RUNNING: &str = "data-dir.migrating";
/// Open exclusively during migration so a second app instance cannot migrate the same data.
const LOCK: &str = "data-dir.lock";

const NETWORK: &str = "Network locations are unsupported.";
const ROOT: &str = "Choose a folder below the drive root.";
const PROTECTED: &str = "Choose a folder other than the user folder or AppData.";
const KNOWN: &str = "Choose or create a subfolder inside Downloads, Pictures, or Documents.";
const SYSTEM: &str = "Choose a folder outside system locations such as Windows and Program Files.";
const CLOUD: &str = "Choose a folder outside cloud storage such as OneDrive.";
const IN_INSTALL: &str =
    "Choose a folder outside the installation folder to keep it during uninstall.";
const SAME: &str = "This is the current data folder.";
const NESTED: &str = "Choose a folder that is neither inside nor contains the current data folder.";
const NOT_EMPTY: &str = "Choose an empty folder.";
const CANCELLED: &str = "Canceled";

/// Progress::cancel values: 0 running, 1 canceled, 2 committing and no longer cancelable.
const COMMITTED: i32 = 2;

static CURRENT: OnceLock<PathBuf> = OnceLock::new();
static CUSTOM: AtomicBool = AtomicBool::new(false);
static NOTICES: Mutex<Vec<Notice>> = Mutex::new(Vec::new());

/// The frontend consumes and displays the startup data folder result. kind is success or warning.
/// message is a short conclusion and can include bold markup. paths has label and path pairs. Each details entry is a paragraph.
#[derive(Debug, Clone, Serialize)]
pub struct Notice {
    kind: &'static str,
    title: String,
    message: String,
    paths: Vec<(String, String)>,
    details: Vec<String>,
}

fn notice(
    kind: &'static str,
    title: &str,
    message: &str,
    paths: &[(&str, &Path)],
    details: Vec<String>,
) -> Option<Notice> {
    Some(Notice {
        kind,
        title: title.into(),
        message: message.into(),
        paths: paths
            .iter()
            .map(|(label, path)| (label.to_string(), path.display().to_string()))
            .collect(),
        details,
    })
}

/// Release builds use the executable directory. Debug builds including tauri dev use src-tauri/.
pub fn base_dir() -> io::Result<PathBuf> {
    if cfg!(debug_assertions) {
        return Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")));
    }
    let exe = std::env::current_exe()?;
    exe.parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| io::Error::other("Could not locate the app folder"))
}

fn default_dir(base: &Path) -> PathBuf {
    base.join(if cfg!(debug_assertions) {
        "dev-data"
    } else {
        "data"
    })
}

/// prepare fixes the folder for this process. Before prepare, including during tests, use the default.
pub fn current() -> io::Result<PathBuf> {
    if let Some(dir) = CURRENT.get() {
        return Ok(dir.clone());
    }
    base_dir().map(|base| default_dir(&base))
}

fn disk(path: &Path) -> Option<u8> {
    match path.components().next() {
        Some(Component::Prefix(prefix)) => match prefix.kind() {
            Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => {
                Some(letter.to_ascii_uppercase())
            }
            _ => None,
        },
        _ => None,
    }
}

/// UNC paths and mapped network drives are excluded because SQLite can be corrupted on network file systems.
fn is_network(path: &Path) -> bool {
    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return false;
    };
    match prefix.kind() {
        Prefix::UNC(..) | Prefix::VerbatimUNC(..) | Prefix::DeviceNS(_) => true,
        Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => is_remote_drive(letter),
        Prefix::Verbatim(_) => false,
    }
}

#[cfg(windows)]
fn is_remote_drive(letter: u8) -> bool {
    use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
    let root = migrate::wide(Path::new(&format!("{}:\\", letter as char)));
    // DRIVE_REMOTE
    unsafe { GetDriveTypeW(root.as_ptr()) == 4 }
}

#[cfg(not(windows))]
fn is_remote_drive(_letter: u8) -> bool {
    false
}

/// Compare normalized absolute paths case-insensitively.
fn same_path(a: &Path, b: &Path) -> bool {
    let full = |path: &Path| files::normalize(path).to_string_lossy().to_lowercase();
    full(a) == full(b)
}

/// Detect removable drives with DRIVE_REMOVABLE or a USB bus type.
/// This includes USB HDDs and SSDs that report as fixed disks. An unsuccessful query is treated as non-removable.
#[cfg(windows)]
fn is_removable_drive(letter: u8) -> bool {
    use std::ffi::c_void;
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Storage::FileSystem::{
        BusTypeUsb, CreateFileW, GetDriveTypeW, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
    };
    use windows_sys::Win32::System::Ioctl::{
        PropertyStandardQuery, StorageDeviceProperty, IOCTL_STORAGE_QUERY_PROPERTY,
        STORAGE_DEVICE_DESCRIPTOR, STORAGE_PROPERTY_QUERY,
    };
    use windows_sys::Win32::System::IO::DeviceIoControl;

    let root = migrate::wide(Path::new(&format!("{}:\\", letter as char)));
    // DRIVE_REMOVABLE
    if unsafe { GetDriveTypeW(root.as_ptr()) } == 2 {
        return true;
    }
    // Open the volume for property queries without read or write access.
    let volume = migrate::wide(Path::new(&format!("\\\\.\\{}:", letter as char)));
    let handle = unsafe {
        CreateFileW(
            volume.as_ptr(),
            0,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            std::ptr::null(),
            OPEN_EXISTING,
            0,
            std::ptr::null_mut(),
        )
    };
    if handle == INVALID_HANDLE_VALUE {
        return false;
    }
    let query = STORAGE_PROPERTY_QUERY {
        PropertyId: StorageDeviceProperty,
        QueryType: PropertyStandardQuery,
        AdditionalParameters: [0],
    };
    // Reserve room for vendor and model strings after the descriptor. Only the fixed BusType field is read.
    #[repr(C)]
    struct Output {
        desc: STORAGE_DEVICE_DESCRIPTOR,
        extra: [u8; 1024],
    }
    let mut out: Output = unsafe { std::mem::zeroed() };
    let mut returned = 0u32;
    let ok = unsafe {
        DeviceIoControl(
            handle,
            IOCTL_STORAGE_QUERY_PROPERTY,
            &query as *const STORAGE_PROPERTY_QUERY as *const c_void,
            size_of::<STORAGE_PROPERTY_QUERY>() as u32,
            &mut out as *mut Output as *mut c_void,
            size_of::<Output>() as u32,
            &mut returned,
            std::ptr::null_mut(),
        )
    };
    unsafe { CloseHandle(handle) };
    let filled = std::mem::offset_of!(STORAGE_DEVICE_DESCRIPTOR, BusType) + 4;
    ok != 0 && returned as usize >= filled && out.desc.BusType == BusTypeUsb
}

#[cfg(not(windows))]
fn is_removable_drive(_letter: u8) -> bool {
    false
}

/// Whether the installation is on a removable device.
fn removable_base(base: &Path) -> bool {
    disk(base).is_some_and(is_removable_drive)
}

/// Pointer text for the new folder. None removes the pointer when switching to the default folder.
/// Omit the drive letter only when a removable installation and the data folder share a volume.
/// Use a full path for ordinary installations so moving the executable to another drive keeps its data path valid.
fn pointer_text(base: &Path, to: &Path, removable: bool) -> Option<String> {
    if files::normalize(to) == files::normalize(&default_dir(base)) {
        return None;
    }
    let text = to.display().to_string();
    match (disk(base), disk(to)) {
        (Some(a), Some(b)) if removable && a == b && text.as_bytes().get(1) == Some(&b':') => {
            Some(text[2..].to_string())
        }
        _ => Some(text),
    }
}

/// Resolve drive-relative paths using the installation's drive letter.
fn parse_pointer(base: &Path, line: &str) -> PathBuf {
    if line.starts_with('\\') && !line.starts_with("\\\\") {
        if let Some(Component::Prefix(prefix)) = base.components().next() {
            let mut path = prefix.as_os_str().to_owned();
            path.push(line);
            return PathBuf::from(path);
        }
    }
    PathBuf::from(line)
}

/// First line of the pointer file. Return None when the file is absent.
fn read_pointer(base: &Path) -> io::Result<Option<String>> {
    match fs::read_to_string(base.join(POINTER)) {
        Ok(text) => Ok(Some(
            text.trim_start_matches('\u{feff}')
                .lines()
                .next()
                .unwrap_or_default()
                .trim()
                .to_string(),
        )),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err),
    }
}

/// Why the folder referenced by the pointer is unusable.
#[derive(Debug, PartialEq)]
enum Problem {
    /// Folder missing or inaccessible, for instance on a disconnected drive.
    Missing(PathBuf),
    /// Pointer file damaged or target disallowed. label and path identify the affected file or folder.
    Invalid {
        reason: String,
        label: &'static str,
        path: PathBuf,
    },
}

/// Use data-dir to locate data. Fall back to the default when the pointer is absent.
fn resolve(base: &Path, dirs: &SystemDirs) -> Result<PathBuf, Problem> {
    let pointer = base.join(POINTER);
    let invalid = |reason: String, label, path: &Path| Problem::Invalid {
        reason,
        label,
        path: path.to_path_buf(),
    };
    let line = match read_pointer(base) {
        Ok(None) => return Ok(default_dir(base)),
        Ok(Some(line)) => line,
        Err(err) => {
            return Err(invalid(
                format!("Could not read the data folder setting: {err}"),
                "Settings file",
                &pointer,
            ))
        }
    };
    let dir = parse_pointer(base, &line);
    if !dir.is_absolute() {
        return Err(invalid(
            "The data folder setting is not a valid folder path.".into(),
            "Settings file",
            &pointer,
        ));
    }
    if is_network(&dir) {
        return Err(invalid(
            "A network location cannot be used as the data folder.".into(),
            "Data folder",
            &dir,
        ));
    }
    if !dir.is_dir() {
        return Err(Problem::Missing(dir));
    }
    let real = files::normalize(&dir);
    if let Some(reason) = location_block(&real, &files::normalize(base), dirs) {
        return Err(invalid(
            format!("The data folder is in an unsupported location. {reason}"),
            "Data folder",
            &dir,
        ));
    }
    Ok(dir)
}

/// Flush a temporary file before renaming it to avoid a corrupt or empty pointer after a power loss.
fn write_atomic(path: &Path, text: &str) -> io::Result<()> {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let mut file = fs::File::create(&tmp)?;
    file.write_all(text.as_bytes())?;
    file.sync_all()?;
    drop(file);
    fs::rename(&tmp, path)
}

/// Write the pointer. None deletes it and selects the default folder.
fn write_pointer(base: &Path, text: Option<&str>) -> io::Result<()> {
    let pointer = base.join(POINTER);
    match text {
        Some(text) => write_atomic(&pointer, text),
        None => match fs::remove_file(&pointer) {
            Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
            other => other,
        },
    }
}

/// Check location restrictions on normalized paths. This does not test emptiness or overlap with the current data folder.
fn location_block(dir: &Path, base: &Path, dirs: &SystemDirs) -> Option<&'static str> {
    if is_network(dir) {
        return Some(NETWORK);
    }
    if dir.parent().is_none() {
        return Some(ROOT);
    }
    if dirs.protected.iter().any(|d| d.starts_with(dir)) {
        return Some(PROTECTED);
    }
    if dirs.known.iter().any(|d| d.starts_with(dir)) {
        return Some(KNOWN);
    }
    if dirs.system.iter().any(|d| migrate::is_nested(d, dir)) {
        return Some(SYSTEM);
    }
    if dirs.cloud.iter().any(|d| migrate::is_nested(d, dir)) {
        return Some(CLOUD);
    }
    if migrate::is_nested(dir, base) && dir != default_dir(base) {
        return Some(IN_INSTALL);
    }
    None
}

/// Check a normalized path against the restrictions for a new data folder.
fn target_block(to: &Path, current: &Path, base: &Path, dirs: &SystemDirs) -> Option<&'static str> {
    if to == current {
        return Some(SAME);
    }
    // If current data is in the installation's default folder, report overlap first.
    match location_block(to, base, dirs) {
        Some(IN_INSTALL) | None if migrate::is_nested(to, current) => Some(NESTED),
        other => other,
    }
}

/// The destination must be absolute, empty or absent, and allowed by target_block.
fn check_target(to: &Path, current: &Path, base: &Path, dirs: &SystemDirs) -> Result<(), String> {
    let real = files::normalize(to);
    if !to.is_absolute() || real.components().any(|c| c == Component::ParentDir) {
        return Err("Choose a folder.".into());
    }
    if is_network(to) {
        return Err(NETWORK.into());
    }
    let base = files::normalize(base);
    if let Some(reason) = target_block(&real, &files::normalize(current), &base, dirs) {
        return Err(reason.into());
    }
    if to.exists() && !to.is_dir() {
        return Err("Choose a folder.".into());
    }
    match fs::read_dir(to).map(|mut entries| entries.next().is_none()) {
        Ok(true) => Ok(()),
        Ok(false) => Err(NOT_EMPTY.into()),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!("Could not read the selected folder: {err}")),
    }
}

#[derive(Default)]
struct Progress {
    done: AtomicU64,
    total: AtomicU64,
    /// Pass a Windows BOOL to CopyFileExW so users can cancel a large file mid-copy. See COMMITTED for values.
    cancel: AtomicI32,
    finished: AtomicBool,
}

impl Progress {
    fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::Relaxed) == 1
    }
}

fn cancelled() -> io::Error {
    io::Error::new(ErrorKind::Interrupted, CANCELLED)
}

/// Omit the \\?\ prefix in messages so users can recognize the path.
pub(crate) fn shown(path: &Path) -> String {
    let raw = path.display().to_string();
    match raw.strip_prefix(r"\\?\UNC\") {
        Some(rest) => format!(r"\\{rest}"),
        None => raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string(),
    }
}

/// Fail if a destination file exists. Report bytes during the copy so progress advances even for a single large file.
#[cfg(windows)]
fn copy_file(src: &Path, dst: &Path, progress: &Progress) -> io::Result<()> {
    use std::ffi::c_void;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::Storage::FileSystem::{
        CopyFileExW, COPYPROGRESSROUTINE_PROGRESS, COPY_FILE_FAIL_IF_EXISTS,
        LPPROGRESS_ROUTINE_CALLBACK_REASON, PROGRESS_CONTINUE,
    };

    struct Ctx<'a> {
        progress: &'a Progress,
        start: u64,
    }

    unsafe extern "system" fn report(
        _total: i64,
        transferred: i64,
        _stream_size: i64,
        _stream_transferred: i64,
        _stream: u32,
        _reason: LPPROGRESS_ROUTINE_CALLBACK_REASON,
        _src: HANDLE,
        _dst: HANDLE,
        data: *const c_void,
    ) -> COPYPROGRESSROUTINE_PROGRESS {
        let ctx = unsafe { &*(data as *const Ctx) };
        ctx.progress
            .done
            .store(ctx.start + transferred as u64, Ordering::Relaxed);
        PROGRESS_CONTINUE
    }

    let ctx = Ctx {
        progress,
        start: progress.done.load(Ordering::Relaxed),
    };
    let ok = unsafe {
        CopyFileExW(
            migrate::wide(src).as_ptr(),
            migrate::wide(dst).as_ptr(),
            Some(report),
            &ctx as *const Ctx as *const c_void,
            progress.cancel.as_ptr(),
            COPY_FILE_FAIL_IF_EXISTS,
        )
    };
    if ok != 0 {
        return Ok(());
    }
    let err = io::Error::last_os_error();
    // CopyFileExW removes a partial destination on ERROR_REQUEST_ABORTED.
    if err.raw_os_error() == Some(1235) {
        return Err(cancelled());
    }
    Err(err)
}

#[cfg(not(windows))]
fn copy_file(src: &Path, dst: &Path, _progress: &Progress) -> io::Result<()> {
    migrate::copy_file(src, dst)
}

/// FlushFileBuffers needs a writable handle. Temporarily clear a file's read-only attribute as needed.
fn sync_file(path: &Path) -> io::Result<()> {
    let err = match fs::OpenOptions::new().write(true).open(path) {
        Ok(file) => return file.sync_all(),
        Err(err) => err,
    };
    let mut perms = fs::metadata(path)?.permissions();
    if err.kind() != ErrorKind::PermissionDenied || !perms.readonly() {
        return Err(err);
    }
    #[allow(clippy::permissions_set_readonly_false)]
    perms.set_readonly(false);
    fs::set_permissions(path, perms.clone())?;
    let result = fs::OpenOptions::new()
        .write(true)
        .open(path)
        .and_then(|file| file.sync_all());
    perms.set_readonly(true);
    fs::set_permissions(path, perms)?;
    result
}

/// Copy each file, verify its size, and flush it. Abort on a symlink, copy failure, or cancellation.
fn copy_tree(from: &Path, to: &Path, progress: &Progress) -> io::Result<()> {
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        if progress.cancelled() {
            return Err(cancelled());
        }
        let (src, dst) = (entry.path(), to.join(entry.file_name()));
        let meta = fs::symlink_metadata(&src)?;
        if meta.file_type().is_symlink() {
            return Err(io::Error::other(format!(
                "The data folder contains a symbolic link and cannot be copied: {}",
                shown(&src)
            )));
        }
        if meta.is_dir() {
            fs::create_dir(&dst)?;
            copy_tree(&src, &dst, progress)?;
            continue;
        }
        let start = progress.done.load(Ordering::Relaxed);
        copy_file(&src, &dst, progress).map_err(|err| match err.kind() {
            ErrorKind::Interrupted => err,
            kind => io::Error::new(kind, format!("Could not copy {}: {err}", shown(&src))),
        })?;
        if fs::metadata(&dst)?.len() != meta.len() {
            return Err(io::Error::other(format!(
                "File size changed after copying {}",
                shown(&src)
            )));
        }
        sync_file(&dst).map_err(|err| {
            io::Error::new(
                err.kind(),
                format!("Could not write {} to disk: {err}", shown(&dst)),
            )
        })?;
        progress.done.store(start + meta.len(), Ordering::Relaxed);
    }
    Ok(())
}

/// Remove the files copied by this attempt. created lists newly created directories deepest first, starting at the destination.
/// Remove empty new parent directories and clear a preexisting destination without deleting it. Report any leftovers.
fn discard(to: &Path, created: &[PathBuf]) -> Option<String> {
    let result = if created.is_empty() {
        fs::read_dir(to).and_then(|entries| {
            entries
                .flatten()
                .try_for_each(|entry| migrate::remove_any(&entry.path()))
        })
    } else {
        fs::remove_dir_all(to)
    };
    for dir in created.iter().skip(1) {
        let _ = fs::remove_dir(dir);
    }
    result.err().map(|err| {
        log::warn!("Could not remove the partial copy in the new folder: {err}");
        "The new folder contains an incomplete copy. You can remove it.".to_string()
    })
}

/// A missing reason means cancellation. leftover describes any copies that could not be removed.
#[derive(Debug, PartialEq)]
struct Failure {
    reason: Option<String>,
    leftover: Option<String>,
}

impl Failure {
    fn new(reason: impl Into<String>) -> Self {
        Self {
            reason: Some(reason.into()),
            leftover: None,
        }
    }

    fn cancelled() -> Self {
        Self {
            reason: None,
            leftover: None,
        }
    }

    fn discarding(mut self, to: &Path, created: &[PathBuf]) -> Self {
        self.leftover = discard(to, created);
        self
    }
}

/// Copy and verify the files, then return the directories created. On failure, clean up this attempt's copies.
fn copy_verified(
    from: &Path,
    to: &Path,
    base: &Path,
    progress: &Progress,
) -> Result<Vec<PathBuf>, Failure> {
    check_target(to, from, base, &SystemDirs::default()).map_err(Failure::new)?;
    let stats = migrate::dir_stats(from, false);
    progress.total.store(stats.bytes, Ordering::Relaxed);
    let created: Vec<PathBuf> = to
        .ancestors()
        .take_while(|dir| !dir.exists())
        .map(Path::to_path_buf)
        .collect();
    if let Err(err) = fs::create_dir_all(to) {
        return Err(
            Failure::new(format!("Could not create the new folder: {err}"))
                .discarding(to, &created),
        );
    }
    // Normalize to absolute \\?\ paths to support paths longer than 260 characters.
    let result = from.canonicalize().and_then(|src| {
        copy_tree(&src, &to.canonicalize()?, progress)?;
        if migrate::dir_stats(to, false) != stats {
            return Err(io::Error::other("The copy differs from the original"));
        }
        Ok(())
    });
    match result {
        Ok(()) => Ok(created),
        Err(err) if err.kind() == ErrorKind::Interrupted => {
            Err(Failure::cancelled().discarding(to, &created))
        }
        Err(err) => Err(Failure::new(err.to_string()).discarding(to, &created)),
    }
}

/// Copy and verify the data, commit the pointer saved on confirmation to match marker line four, and remove the old directory last.
/// Return a notice if the old directory could not be fully removed.
fn change(
    base: &Path,
    from: &Path,
    to: &Path,
    pointer: Option<&str>,
    progress: &Progress,
) -> Result<Option<String>, Failure> {
    let created = copy_verified(from, to, base, progress)?;
    // Honor cancellation before committing the new pointer. Once committed, neither progress nor storage can return to the canceled state.
    if progress
        .cancel
        .compare_exchange(0, COMMITTED, Ordering::AcqRel, Ordering::Relaxed)
        .is_err()
    {
        return Err(Failure::cancelled().discarding(to, &created));
    }
    if let Err(err) = write_pointer(base, pointer) {
        let failure = Failure::new(format!("Could not write the data folder setting: {err}"));
        return Err(failure.discarding(to, &created));
    }
    Ok(fs::remove_dir_all(from).err().map(|err| err.to_string()))
}

/// Wait for the initiating process to exit and for WebView2 to release its lockfile after shutdown.
#[cfg(windows)]
fn wait_previous(pid: Option<u32>, from: &Path, progress: &Progress) -> Result<(), Failure> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
    };

    // Failure to open the process means it has already exited.
    let handle = pid.map_or(std::ptr::null_mut(), |pid| unsafe {
        OpenProcess(PROCESS_SYNCHRONIZE, 0, pid)
    });
    if !handle.is_null() {
        let mut exited = false;
        for _ in 0..300 {
            if unsafe { WaitForSingleObject(handle, 100) } == WAIT_OBJECT_0 {
                exited = true;
                break;
            }
            if progress.cancelled() {
                break;
            }
        }
        unsafe { CloseHandle(handle) };
        if progress.cancelled() {
            return Err(Failure::cancelled());
        }
        if !exited {
            log::warn!("The old app process did not exit within 30 seconds");
            return Err(Failure::new("The app did not exit in time"));
        }
    }
    let lockfile = from.join("webview").join("EBWebView").join("lockfile");
    for _ in 0..150 {
        if progress.cancelled() {
            return Err(Failure::cancelled());
        }
        match fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&lockfile)
        {
            // ERROR_SHARING_VIOLATION
            Err(err) if err.raw_os_error() == Some(32) => {
                std::thread::sleep(Duration::from_millis(100))
            }
            _ => return Ok(()),
        }
    }
    log::warn!("WebView2 did not release the old data folder within 15 seconds");
    Err(Failure::new("The previous data folder is still in use"))
}

#[cfg(not(windows))]
fn wait_previous(_pid: Option<u32>, _from: &Path, _progress: &Progress) -> Result<(), Failure> {
    Ok(())
}

/// Migrate in a background thread. If it takes more than half a second, show progress on the main thread before creating the window.
fn with_progress(
    progress: &Progress,
    work: impl FnOnce() -> Result<Option<String>, Failure> + Send,
) -> Result<Option<String>, Failure> {
    std::thread::scope(|scope| {
        let worker = scope.spawn(|| {
            let result = work();
            progress.finished.store(true, Ordering::Release);
            result
        });
        for _ in 0..10 {
            if worker.is_finished() {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        #[cfg(windows)]
        if !worker.is_finished() {
            dialog::progress(progress);
        }
        worker
            .join()
            .unwrap_or_else(|_| Err(Failure::new("The migration thread ended unexpectedly")))
    })
}

fn run_pending(base: &Path, current: &Path) -> (PathBuf, Option<Notice>) {
    let failed = |failure: Failure, to: &Path| {
        let (title, mut details) = match failure.reason {
            None => ("Data folder change canceled", vec![]),
            Some(reason) => (
                "Could not change the data folder",
                vec![format!("Reason: {reason}")],
            ),
        };
        details.extend(failure.leftover);
        let mut rows = vec![("Previous folder", current)];
        if !to.as_os_str().is_empty() {
            rows.push(("New folder", to));
        }
        let notice = notice(
            "warning",
            title,
            "Your data is still in the previous folder.",
            &rows,
            details,
        );
        (current.to_path_buf(), notice)
    };
    let (pending, running) = (base.join(PENDING), base.join(RUNNING));
    // Rename the pending marker first so a crash leaves an interrupted-migration notice instead of retrying the copy.
    if let Err(err) = fs::rename(&pending, &running) {
        let _ = fs::remove_file(&pending);
        return failed(Failure::new(err.to_string()), Path::new(""));
    }
    let text = fs::read_to_string(&running).unwrap_or_default();
    // Use split instead of lines so a blank fourth line is read when migrating to the default folder.
    let mut lines = text.split('\n').map(|line| line.trim_end_matches('\r'));
    let from = PathBuf::from(lines.next().unwrap_or_default());
    let to = PathBuf::from(lines.next().unwrap_or_default());
    let pid = lines.next().and_then(|line| line.trim().parse().ok());
    // Line four contains the pointer computed at confirmation. A blank line removes the pointer. Compute it for legacy records with no fourth line.
    // A blank fourth line only means deletion for the default folder. An old three-line marker may also end in a newline.
    let pointer = match lines.next() {
        Some(line) if !line.is_empty() || same_path(&to, &default_dir(base)) => {
            (!line.is_empty()).then(|| line.to_string())
        }
        _ => pointer_text(base, &to, removable_base(base)),
    };
    let result = if from.as_os_str().is_empty()
        || to.as_os_str().is_empty()
        || files::normalize(&from) != files::normalize(current)
    {
        Err(Failure::new("The data folder changed after confirmation"))
    } else {
        let progress = Progress::default();
        with_progress(&progress, || {
            wait_previous(pid, &from, &progress)?;
            change(base, &from, &to, pointer.as_deref(), &progress)
        })
    };
    let _ = fs::remove_file(&running);
    match result {
        Ok(None) => {
            let notice = notice(
                "success",
                "Data folder changed",
                "Data folder changed",
                &[],
                vec![],
            );
            (to, notice)
        }
        Ok(Some(detail)) => {
            log::warn!("Could not fully remove the previous data folder: {detail}");
            let notice = notice(
                "warning",
                "Data folder changed",
                "The old folder could not be fully cleared. You can remove it manually.",
                &[("New folder", &to), ("Previous folder", &from)],
                vec![],
            );
            (to, notice)
        }
        Err(failure) => failed(failure, &to),
    }
}

/// An interrupted-migration notice checks whether the final pointer write completed. Use the original pointer from before asking about fallback.
/// Compare its raw content with line four. Paths alone cannot distinguish same-name folders on different drives or drive-relative paths.
fn interrupted(
    base: &Path,
    dir: &Path,
    pointer: &io::Result<Option<String>>,
    text: &str,
) -> Option<Notice> {
    // Use split instead of lines to distinguish a blank fourth line from a legacy marker without one.
    let mut lines = text.split('\n').map(|line| line.trim_end_matches('\r'));
    let from = Path::new(lines.next().unwrap_or_default());
    let to = Path::new(lines.next().unwrap_or_default());
    let expected = lines.nth(1);
    let rows = [("Previous folder", from), ("New folder", to)];
    let title = "The last data folder change did not finish";
    let (Some(expected), Ok(raw)) = (expected, pointer) else {
        return notice(
            "warning",
            title,
            "The app could not verify that all files were copied. Compare the folders and verify the new one before deleting the old one.",
            &rows,
            vec![],
        );
    };
    let written = match raw {
        None => expected.is_empty() && same_path(to, &default_dir(base)),
        Some(line) => !expected.is_empty() && line == expected,
    };
    if !written {
        return notice(
            "warning",
            title,
            "Your data is still in the previous folder. You can remove the new folder.",
            &rows,
            vec![],
        );
    }
    // If the pointer was committed and the app is using that directory, the old directory can be removed.
    let recorded = match raw {
        None => default_dir(base),
        Some(line) => parse_pointer(base, line),
    };
    if same_path(dir, &recorded) {
        return notice(
            "warning",
            "Data folder changed",
            "The app switched to the new folder. You can remove the previous folder.",
            &rows,
            vec![],
        );
    }
    notice(
        "warning",
        title,
        "The data was copied to the new folder, but that folder cannot be accessed. Keep the previous folder.",
        &rows,
        vec![],
    )
}

/// Options when the referenced folder is unavailable.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Choice {
    Retry,
    /// Delete the pointer and use the default data folder.
    UseDefault,
    /// If the dialog cannot open, use the default for this session and keep the pointer.
    Skip,
    Exit,
}

/// Open the migration lock exclusively. It is deleted when closed.
fn lock(base: &Path) -> io::Result<fs::File> {
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_FLAG_DELETE_ON_CLOSE
        opts.share_mode(0).custom_flags(0x0400_0000);
    }
    opts.open(base.join(LOCK))
}

/// Resolve the data folder after completing pending migrations. Call ask when the referenced location is unusable.
fn startup(
    base: &Path,
    dirs: &SystemDirs,
    ask: &mut dyn FnMut(&Problem) -> Choice,
) -> (PathBuf, Vec<Notice>) {
    // Read the original pointer before prompting, since the user may choose to delete it and interrupted migration still needs its content.
    let pointer = read_pointer(base);
    let default = default_dir(base);
    let mut notices = Vec::new();
    // Include the previous path in the notice so the user can recover their data.
    let recorded = match &pointer {
        Ok(Some(line)) => parse_pointer(base, line),
        _ => PathBuf::new(),
    };
    let rows: Vec<(&str, &Path)> = [
        ("Previous data folder", recorded.as_path()),
        ("Default folder", default.as_path()),
    ]
    .into_iter()
    .filter(|(_, path)| !path.as_os_str().is_empty())
    .collect();
    let mut dir = loop {
        match resolve(base, dirs) {
            Ok(dir) => break dir,
            Err(problem) => match ask(&problem) {
                Choice::Retry => continue,
                Choice::UseDefault => {
                    let _ = fs::remove_file(base.join(POINTER));
                    notices.extend(notice(
                        "warning",
                        "Switched to the default data folder",
                        "Images and settings will stay in the previous folder.",
                        &rows,
                        vec![],
                    ));
                    break default.clone();
                }
                Choice::Skip => {
                    notices.extend(notice(
                        "warning",
                        "Using the default data folder for this session",
                        match problem {
                            Problem::Missing(_) => {
                                "The old data folder could not be found. The app is using the default folder. Reconnect the drive and restart to restore access."
                            }
                            Problem::Invalid { .. } => "The previous data folder setting is invalid. The app is using the default folder for this session.",
                        },
                        &rows,
                        vec![],
                    ));
                    break default.clone();
                }
                Choice::Exit => std::process::exit(0),
            },
        }
    };
    let running = base.join(RUNNING);
    if !base.join(PENDING).exists() && !running.exists() {
        return (dir, notices);
    }
    match lock(base) {
        // ERROR_SHARING_VIOLATION means another instance is already migrating and showing progress. Exit this instance.
        Err(err) if err.raw_os_error() == Some(32) => std::process::exit(0),
        Err(err) => {
            let _ = fs::remove_file(base.join(PENDING));
            notices.extend(notice(
                "warning",
                "Could not change the data folder",
                "Your data is still in the previous folder.",
                &[("Previous folder", &dir)],
                vec![format!(
                    "Reason: The installation folder is not writable ({err})"
                )],
            ));
        }
        Ok(_lock) => {
            if let Ok(text) = fs::read_to_string(&running) {
                notices.extend(interrupted(base, &dir, &pointer, &text));
                let _ = fs::remove_file(&running);
            }
            if base.join(PENDING).exists() {
                let (next, result) = run_pending(base, &dir);
                dir = next;
                notices.extend(result);
            }
        }
    }
    (dir, notices)
}

/// Run first during startup.
pub fn prepare() {
    let Ok(base) = base_dir() else {
        return;
    };
    let default = default_dir(&base);
    #[cfg(windows)]
    let mut ask = |problem: &Problem| dialog::ask(problem, &default);
    #[cfg(not(windows))]
    let mut ask = |_: &Problem| Choice::Skip;
    let (dir, notices) = startup(&base, &files::env_dirs(), &mut ask);
    CUSTOM.store(
        files::normalize(&dir) != files::normalize(&default),
        Ordering::Relaxed,
    );
    let _ = CURRENT.set(dir);
    for notice in &notices {
        eprintln!("[data-dir] {} {}", notice.message, notice.details.join(" "));
    }
    *NOTICES.lock().unwrap_or_else(|err| err.into_inner()) = notices;
}

/// Log after startup since prepare runs before logging is initialized.
pub fn log_notice() {
    for notice in NOTICES.lock().unwrap_or_else(|err| err.into_inner()).iter() {
        if notice.kind == "warning" {
            log::warn!(
                "{}: {} {}",
                notice.title,
                notice.message,
                notice.details.join(" ")
            );
        }
    }
}

#[derive(Serialize)]
pub struct Startup {
    notices: Vec<Notice>,
    /// When a custom data folder is unavailable, suggest choosing a new location rather than reinstalling.
    custom: bool,
}

/// Startup data folder notice, returned once.
#[tauri::command]
pub fn data_dir_notice() -> Startup {
    Startup {
        notices: std::mem::take(&mut *NOTICES.lock().unwrap_or_else(|err| err.into_inner())),
        custom: CUSTOM.load(Ordering::Relaxed),
    }
}

/// Selected and unconfirmed target. The frontend cannot pass a different folder when confirming.
#[derive(Default)]
pub struct PickedDir(Mutex<Option<PathBuf>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataDirChange {
    from: String,
    to: String,
    files: u64,
    bytes: u64,
    /// Why the selected directory cannot be used.
    blocked: Option<String>,
}

/// Pick and validate a destination, then return both paths and the data size. Canceling returns None.
#[tauri::command]
pub async fn data_dir_pick(
    window: WebviewWindow,
    picked: State<'_, PickedDir>,
) -> Result<Option<DataDirChange>, String> {
    picked
        .0
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .take();
    let base =
        base_dir().map_err(|err| format!("Could not locate the installation folder: {err}"))?;
    let from = current().map_err(|err| format!("Could not locate the data folder: {err}"))?;
    let dirs = files::system_dirs(window.app_handle());
    let start = from.parent().map(Path::to_path_buf);
    let chosen = tauri::async_runtime::spawn_blocking(move || files::pick_folder(window, start))
        .await
        .map_err(|err| format!("The folder picker closed unexpectedly: {err}"))??;
    let Some(to) = chosen else {
        return Ok(None);
    };
    let checked = tokio::task::block_in_place(|| {
        check_target(&to, &from, &base, &dirs).map(|()| migrate::dir_stats(&from, false))
    });
    let (stats, blocked) = match checked {
        Ok(stats) => {
            *picked.0.lock().unwrap_or_else(|err| err.into_inner()) = Some(to.clone());
            (stats, None)
        }
        Err(reason) => (migrate::DirStats::default(), Some(reason)),
    };
    Ok(Some(DataDirChange {
        from: from.display().to_string(),
        to: to.display().to_string(),
        files: stats.files,
        bytes: stats.bytes,
        blocked,
    }))
}

/// Record the pending change and restart to migrate on the next launch.
#[tauri::command]
pub async fn data_dir_change(app: AppHandle, picked: State<'_, PickedDir>) -> Result<(), String> {
    let to = picked
        .0
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .take()
        .ok_or("No new data folder is pending. Select it again.")?;
    let base =
        base_dir().map_err(|err| format!("Could not locate the installation folder: {err}"))?;
    let from = current().map_err(|err| format!("Could not locate the data folder: {err}"))?;
    let dirs = files::system_dirs(&app);
    tokio::task::block_in_place(|| {
        check_target(&to, &from, &base, &dirs)?;
        let text = format!(
            "{}\n{}\n{}\n{}",
            from.display(),
            to.display(),
            std::process::id(),
            pointer_text(&base, &to, removable_base(&base)).unwrap_or_default()
        );
        write_atomic(&base.join(PENDING), &text)
            .map_err(|err| format!("Could not start moving the data folder. Check write access to the installation folder and try again. ({err})"))
    })?;
    // Request a normal exit so the Exit handler releases the instance lock and finishes saving, then start the new process.
    app.request_restart();
    Ok(())
}

/// Native TaskDialog used before creating the main window.
#[cfg(windows)]
mod dialog {
    use std::path::Path;
    use std::sync::atomic::Ordering;

    use windows_sys::core::HRESULT;
    use windows_sys::Win32::Foundation::{HWND, LPARAM, S_FALSE, S_OK, WPARAM};
    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    use windows_sys::Win32::UI::Controls::{
        TASKDIALOGCONFIG, TASKDIALOG_BUTTON, TDCBF_CANCEL_BUTTON, TDE_CONTENT, TDF_CALLBACK_TIMER,
        TDF_SHOW_PROGRESS_BAR, TDM_CLICK_BUTTON, TDM_ENABLE_BUTTON, TDM_SET_PROGRESS_BAR_POS,
        TDM_SET_PROGRESS_BAR_RANGE, TDM_UPDATE_ELEMENT_TEXT, TDN_BUTTON_CLICKED, TDN_CREATED,
        TDN_TIMER, TD_WARNING_ICON,
    };
    use windows_sys::Win32::UI::HiDpi::{
        SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{PostMessageW, SendMessageW, IDCANCEL};

    use super::{Choice, Problem, Progress, COMMITTED};

    const TITLE: &str = "GPT Image Studio";

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(Some(0)).collect()
    }

    fn size(bytes: u64) -> String {
        let mb = bytes as f64 / 1024.0 / 1024.0;
        if mb >= 1024.0 {
            return format!("{:.2} GB", mb / 1024.0);
        }
        format!("{mb:.1} MB")
    }

    type TaskDialogIndirect = unsafe extern "system" fn(
        *const TASKDIALOGCONFIG,
        *mut i32,
        *mut i32,
        *mut windows_sys::core::BOOL,
    ) -> HRESULT;

    /// Load TaskDialogIndirect dynamically. It requires common controls v6, which the application manifest enables.
    /// A static import would prevent programs without the manifest, such as test binaries, from starting.
    fn task_dialog() -> Option<TaskDialogIndirect> {
        let proc = unsafe {
            let lib = LoadLibraryW(wide("comctl32.dll").as_ptr());
            if lib.is_null() {
                return None;
            }
            GetProcAddress(lib, c"TaskDialogIndirect".as_ptr().cast())
        }?;
        // Set DPI awareness before tao creates the window so the startup dialog stays sharp on high-DPI displays.
        unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        Some(unsafe {
            std::mem::transmute::<unsafe extern "system" fn() -> isize, TaskDialogIndirect>(proc)
        })
    }

    fn set_content(hwnd: HWND, text: &str) {
        let text = wide(text);
        unsafe {
            SendMessageW(
                hwnd,
                TDM_UPDATE_ELEMENT_TEXT as u32,
                TDE_CONTENT as usize,
                text.as_ptr() as isize,
            )
        };
    }

    unsafe extern "system" fn callback(
        hwnd: HWND,
        msg: u32,
        _wparam: WPARAM,
        _lparam: LPARAM,
        data: isize,
    ) -> HRESULT {
        let progress = unsafe { &*(data as *const Progress) };
        match msg as i32 {
            // Report progress on a scale of 0 to 1,000.
            TDN_CREATED => unsafe {
                SendMessageW(hwnd, TDM_SET_PROGRESS_BAR_RANGE as u32, 0, 1000 << 16);
            },
            TDN_TIMER => {
                if progress.finished.load(Ordering::Acquire) {
                    unsafe { PostMessageW(hwnd, TDM_CLICK_BUTTON as u32, IDCANCEL as usize, 0) };
                    return S_OK;
                }
                let state = progress.cancel.load(Ordering::Relaxed);
                if state == COMMITTED {
                    unsafe { SendMessageW(hwnd, TDM_ENABLE_BUTTON as u32, IDCANCEL as usize, 0) };
                }
                let (done, total) = (
                    progress.done.load(Ordering::Relaxed),
                    progress.total.load(Ordering::Relaxed),
                );
                if state == 1 || total == 0 {
                    return S_OK;
                }
                let permille = (done.min(total) * 1000 / total) as usize;
                unsafe { SendMessageW(hwnd, TDM_SET_PROGRESS_BAR_POS as u32, permille, 0) };
                let text = format!(
                    "Copied {} of {} ({}%)",
                    size(done),
                    size(total),
                    permille / 10
                );
                set_content(hwnd, &text);
            }
            TDN_BUTTON_CLICKED => {
                if progress.finished.load(Ordering::Acquire) {
                    return S_OK;
                }
                // Once committing, ignore cancellation. Otherwise wait for the worker to remove partial copies before closing.
                unsafe { SendMessageW(hwnd, TDM_ENABLE_BUTTON as u32, IDCANCEL as usize, 0) };
                if progress
                    .cancel
                    .compare_exchange(0, 1, Ordering::AcqRel, Ordering::Relaxed)
                    .is_ok()
                {
                    set_content(hwnd, "Canceling…");
                }
                return S_FALSE;
            }
            _ => {}
        }
        S_OK
    }

    pub fn progress(progress: &Progress) {
        let Some(task_dialog) = task_dialog() else {
            return;
        };
        let title = wide(TITLE);
        let heading = wide("Moving data folder");
        let content = wide("Preparing…");
        let footer = wide("The app opens when the move is complete.");
        let config = TASKDIALOGCONFIG {
            cbSize: size_of::<TASKDIALOGCONFIG>() as u32,
            dwFlags: TDF_SHOW_PROGRESS_BAR | TDF_CALLBACK_TIMER,
            dwCommonButtons: TDCBF_CANCEL_BUTTON,
            pszWindowTitle: title.as_ptr(),
            pszMainInstruction: heading.as_ptr(),
            pszContent: content.as_ptr(),
            pszFooter: footer.as_ptr(),
            pfCallback: Some(callback),
            lpCallbackData: progress as *const Progress as isize,
            ..Default::default()
        };
        let result = unsafe {
            task_dialog(
                &config,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if result != S_OK {
            eprintln!("[data-dir] Could not show the progress dialog: 0x{result:08X}");
        }
    }

    /// Return the zero-based index of a custom button, or None if the dialog is closed.
    fn choose(heading: &str, content: &str, footer: &str, buttons: &[&str]) -> Option<usize> {
        let task_dialog = task_dialog()?;
        let (title, heading, content, footer) =
            (wide(TITLE), wide(heading), wide(content), wide(footer));
        let labels: Vec<Vec<u16>> = buttons.iter().map(|label| wide(label)).collect();
        let items: Vec<TASKDIALOG_BUTTON> = labels
            .iter()
            .enumerate()
            .map(|(idx, label)| TASKDIALOG_BUTTON {
                nButtonID: 100 + idx as i32,
                pszButtonText: label.as_ptr(),
            })
            .collect();
        let mut config = TASKDIALOGCONFIG {
            cbSize: size_of::<TASKDIALOGCONFIG>() as u32,
            pszWindowTitle: title.as_ptr(),
            pszMainInstruction: heading.as_ptr(),
            pszContent: content.as_ptr(),
            pszFooter: footer.as_ptr(),
            cButtons: items.len() as u32,
            pButtons: items.as_ptr(),
            nDefaultButton: 100,
            ..Default::default()
        };
        config.Anonymous1.pszMainIcon = TD_WARNING_ICON;
        let mut clicked = 0;
        let result = unsafe {
            task_dialog(
                &config,
                &mut clicked,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if result != S_OK {
            return None;
        }
        usize::try_from(clicked - 100)
            .ok()
            .filter(|idx| *idx < buttons.len())
    }

    /// For an unavailable data folder, offer retry, a confirmed switch to the default, or exit.
    pub fn ask(problem: &Problem, default: &Path) -> Choice {
        let (heading, content, footer) = match problem {
            Problem::Missing(dir) => (
                "Data folder not found",
                "The storage device may be disconnected.".to_string(),
                format!("Data folder: {}", dir.display()),
            ),
            Problem::Invalid {
                reason,
                label,
                path,
            } => (
                "Invalid data folder setting",
                reason.clone(),
                format!("{label}: {}", path.display()),
            ),
        };
        loop {
            match choose(
                heading,
                &content,
                &footer,
                &["Retry", "Use default folder", "Exit"],
            ) {
                // If the dialog cannot open, use the default for this session and keep the pointer.
                None if task_dialog().is_none() => return Choice::Skip,
                Some(0) => return Choice::Retry,
                Some(1) => {
                    let old = match problem {
                        Problem::Missing(dir) => Some(dir),
                        Problem::Invalid {
                            label: "Data folder",
                            path,
                            ..
                        } => Some(path),
                        Problem::Invalid { .. } => None,
                    };
                    let footer = match old {
                        Some(old) => format!(
                            "Previous data folder: {}\nDefault folder: {}",
                            old.display(),
                            default.display()
                        ),
                        None => format!("Default folder: {}", default.display()),
                    };
                    let confirm = choose(
                        "Use the default folder?",
                        "Images and settings will stay in the previous folder.",
                        &footer,
                        &["Use default folder", "Back"],
                    );
                    if confirm == Some(0) {
                        return Choice::UseDefault;
                    }
                }
                _ => return Choice::Exit,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_with_data() -> (tempfile::TempDir, PathBuf) {
        let root = tempfile::tempdir().unwrap();
        let data = default_dir(root.path());
        fs::create_dir_all(data.join("images").join("ab")).unwrap();
        fs::write(data.join("data.db"), b"db").unwrap();
        fs::write(data.join("images").join("ab").join("x.png"), b"png").unwrap();
        (root, data)
    }

    fn none() -> SystemDirs {
        SystemDirs::default()
    }

    fn all_text(notice: &Notice) -> String {
        format!(
            "{} {} {}",
            notice.title,
            notice.message,
            notice.details.join(" ")
        )
    }

    #[test]
    fn resolves_pointer() {
        let (root, data) = base_with_data();
        let base = root.path();
        assert_eq!(resolve(base, &none()), Ok(data.clone()));
        let other = tempfile::tempdir().unwrap();
        let other = other.path().join("其他 位置");
        fs::create_dir_all(&other).unwrap();
        fs::write(
            base.join(POINTER),
            format!("\u{feff}{}\r\n", other.display()),
        )
        .unwrap();
        assert_eq!(resolve(base, &none()), Ok(other.clone()));
        // Referenced folder is missing.
        let missing = other.join("missing");
        fs::write(base.join(POINTER), missing.display().to_string()).unwrap();
        assert_eq!(resolve(base, &none()), Err(Problem::Missing(missing)));
        // Damaged pointer: relative path, empty file, or invalid encoding.
        for text in ["relative\\dir", "", "\u{fffd}\u{fffd}"] {
            fs::write(base.join(POINTER), text).unwrap();
            assert!(
                matches!(resolve(base, &none()), Err(Problem::Invalid { .. })),
                "{text}"
            );
        }
        fs::write(base.join(POINTER), [0xff, 0xfe, 0x00]).unwrap();
        assert!(matches!(
            resolve(base, &none()),
            Err(Problem::Invalid { .. })
        ));
        // Targets inside the installation or a cloud sync folder are disallowed.
        let inside = base.join("inside");
        fs::create_dir_all(&inside).unwrap();
        fs::write(base.join(POINTER), inside.display().to_string()).unwrap();
        assert!(
            matches!(resolve(base, &none()), Err(Problem::Invalid { reason, .. }) if reason.contains(IN_INSTALL))
        );
        fs::write(base.join(POINTER), other.display().to_string()).unwrap();
        let cloud = SystemDirs {
            cloud: vec![files::normalize(other.parent().unwrap())],
            ..SystemDirs::default()
        };
        assert!(
            matches!(resolve(base, &cloud), Err(Problem::Invalid { reason, .. }) if reason.contains(CLOUD))
        );
    }

    /// For a same-drive target, resolve a pointer without a drive letter using the installation drive.
    #[cfg(windows)]
    #[test]
    fn pointer_omits_drive_on_same_disk() {
        let base = Path::new(r"E:\Apps\GIP");
        // Omit the drive letter for a removable installation and same-drive data.
        assert_eq!(
            pointer_text(base, Path::new(r"E:\GIP 数据"), true).as_deref(),
            Some(r"\GIP 数据")
        );
        assert_eq!(
            pointer_text(base, Path::new(r"D:\GIP 数据"), true).as_deref(),
            Some(r"D:\GIP 数据")
        );
        // Store a full path for a regular installation.
        assert_eq!(
            pointer_text(base, Path::new(r"E:\GIP 数据"), false).as_deref(),
            Some(r"E:\GIP 数据")
        );
        assert_eq!(pointer_text(base, &default_dir(base), true), None);
        assert_eq!(pointer_text(base, &default_dir(base), false), None);
        // Continue to support pointers without a drive letter when reading.
        assert_eq!(
            parse_pointer(Path::new(r"F:\Apps\GIP"), r"\GIP 数据"),
            PathBuf::from(r"F:\GIP 数据")
        );
        assert_eq!(
            parse_pointer(base, r"D:\GIP 数据"),
            PathBuf::from(r"D:\GIP 数据")
        );
        assert_eq!(
            parse_pointer(base, r"\\server\share"),
            PathBuf::from(r"\\server\share")
        );
        // Round-trip the pointer using a temporary directory on the test installation drive.
        let (root, _) = base_with_data();
        let new = root.path().with_extension("同盘");
        fs::create_dir_all(&new).unwrap();
        let text = pointer_text(root.path(), &new, true);
        write_pointer(root.path(), text.as_deref()).unwrap();
        let written = fs::read_to_string(root.path().join(POINTER)).unwrap();
        assert!(
            written.starts_with('\\') && !written.starts_with(r"\\"),
            "{written}"
        );
        assert_eq!(resolve(root.path(), &none()), Ok(new.clone()));
        fs::remove_dir(&new).unwrap();
    }

    /// Treat the usual fixed C: and D: drives as non-removable when present.
    #[cfg(windows)]
    #[test]
    fn local_disks_are_not_removable() {
        for letter in *b"CD" {
            if Path::new(&format!("{}:\\", letter as char)).exists() {
                assert!(!is_removable_drive(letter), "{}:", letter as char);
            }
        }
        // Treat a nonexistent drive as non-removable if its query fails.
        if !Path::new("Q:\\").exists() {
            assert!(!is_removable_drive(b'Q'));
        }
    }

    #[cfg(windows)]
    #[test]
    fn rejects_network_locations() {
        assert!(is_network(Path::new(r"\\server\share\gip")));
        assert!(is_network(Path::new(r"\\?\UNC\server\share\gip")));
        assert!(!is_network(Path::new(r"C:\gip")));
        let (root, data) = base_with_data();
        assert_eq!(
            check_target(
                Path::new(r"\\server\share\gip"),
                &data,
                root.path(),
                &none()
            )
            .unwrap_err(),
            NETWORK
        );
        fs::write(root.path().join(POINTER), r"\\server\share\gip").unwrap();
        assert!(matches!(
            resolve(root.path(), &none()),
            Err(Problem::Invalid { .. })
        ));
    }

    #[test]
    fn checks_target_rules() {
        let (root, data) = base_with_data();
        let base = root.path();
        let outside = tempfile::tempdir().unwrap();
        let new = outside.path().join("新数据");
        assert_eq!(check_target(&new, &data, base, &none()), Ok(()));
        fs::create_dir_all(&new).unwrap();
        assert_eq!(check_target(&new, &data, base, &none()), Ok(()));
        fs::write(new.join("a.txt"), b"a").unwrap();
        assert_eq!(
            check_target(&new, &data, base, &none()).unwrap_err(),
            NOT_EMPTY
        );
        assert_eq!(
            check_target(&new.join("a.txt"), &data, base, &none()).unwrap_err(),
            "Choose a folder."
        );
        assert!(check_target(Path::new("relative"), &data, base, &none()).is_err());
        assert_eq!(check_target(&data, &data, base, &none()).unwrap_err(), SAME);
        for nested in [data.join("images"), data.join("new")] {
            assert_eq!(
                check_target(&nested, &data, base, &none()).unwrap_err(),
                NESTED
            );
        }
        // Reject the installation directory and everything under it except the default data folder.
        let other = outside.path().join("cur");
        fs::create_dir_all(&other).unwrap();
        assert_eq!(
            check_target(base, &other, base, &none()).unwrap_err(),
            IN_INSTALL
        );
        assert_eq!(
            check_target(&base.join("other"), &other, base, &none()).unwrap_err(),
            IN_INSTALL
        );
        // Switching back to an empty or absent default folder is allowed from a custom location.
        fs::remove_dir_all(&data).unwrap();
        assert_eq!(check_target(&data, &other, base, &none()), Ok(()));
    }

    #[cfg(windows)]
    #[test]
    fn blocks_system_locations() {
        let dirs = SystemDirs {
            protected: vec![
                PathBuf::from(r"C:\Users\me"),
                PathBuf::from(r"C:\Users\me\AppData\Roaming"),
                PathBuf::from(r"C:\Users\me\AppData\Local"),
            ],
            known: vec![
                PathBuf::from(r"C:\Users\me\Pictures"),
                PathBuf::from(r"D:\Shell\图片"),
            ],
            system: vec![
                PathBuf::from(r"C:\Windows"),
                PathBuf::from(r"C:\Program Files"),
            ],
            cloud: vec![PathBuf::from(r"C:\Users\me\OneDrive")],
        };
        let current = Path::new(r"C:\Users\me\AppData\Local\GIP\data");
        let base = Path::new(r"C:\Users\me\AppData\Local\GIP");
        let cases = [
            (r"C:\", Some(ROOT)),
            (r"\\?\D:\", Some(ROOT)),
            (r"\\?\UNC\server\share\x", Some(NETWORK)),
            (r"C:\Users", Some(PROTECTED)),
            (r"C:\Users\me", Some(PROTECTED)),
            (r"C:\Users\me\AppData", Some(PROTECTED)),
            (r"C:\Users\me\AppData\Local", Some(PROTECTED)),
            (r"C:\Users\me\Pictures", Some(KNOWN)),
            (r"D:\Shell", Some(KNOWN)),
            (r"C:\Windows\x", Some(SYSTEM)),
            (r"C:\Program Files\GIP", Some(SYSTEM)),
            (r"C:\Users\me\OneDrive", Some(CLOUD)),
            (r"C:\Users\me\OneDrive\GIP", Some(CLOUD)),
            (r"C:\Users\me\AppData\Local\GIP\data", Some(SAME)),
            (r"C:\Users\me\AppData\Local\GIP\data\images", Some(NESTED)),
            (r"C:\Users\me\AppData\Local\GIP\other", Some(IN_INSTALL)),
            (r"C:\Users\me\Pictures\GIP 数据", None),
            (r"C:\Users\me\AppData\Local\其他", None),
            (r"D:\GIP 数据", None),
        ];
        for (to, expected) in cases {
            assert_eq!(
                target_block(Path::new(to), current, base, &dirs),
                expected,
                "{to}"
            );
        }
    }

    #[test]
    fn change_copies_switches_and_removes_old() {
        let (root, data) = base_with_data();
        let base = root.path();
        let outside = tempfile::tempdir().unwrap();
        let new = outside.path().join("a").join("新数据");
        let progress = Progress::default();
        let text = pointer_text(base, &new, false);
        assert_eq!(
            change(base, &data, &new, text.as_deref(), &progress),
            Ok(None)
        );
        assert!(!data.exists());
        assert_eq!(fs::read(new.join("data.db")).unwrap(), b"db");
        assert_eq!(
            fs::read(new.join("images").join("ab").join("x.png")).unwrap(),
            b"png"
        );
        assert_eq!(progress.done.load(Ordering::Relaxed), 5);
        assert_eq!(progress.cancel.load(Ordering::Relaxed), COMMITTED);
        assert_eq!(resolve(base, &none()), Ok(new.clone()));
        // Remove the pointer when switching to the default data folder.
        assert_eq!(
            change(base, &new, &data, None, &Progress::default()),
            Ok(None)
        );
        assert!(!base.join(POINTER).exists());
        assert!(!new.exists());
        assert_eq!(resolve(base, &none()), Ok(data.clone()));
        assert_eq!(fs::read(data.join("data.db")).unwrap(), b"db");
    }

    /// Flush read-only files and preserve their read-only attribute after copying.
    #[test]
    fn syncs_readonly_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ro.bin");
        fs::write(&path, b"ro").unwrap();
        let mut perms = fs::metadata(&path).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&path, perms).unwrap();
        sync_file(&path).unwrap();
        let mut perms = fs::metadata(&path).unwrap().permissions();
        assert!(perms.readonly());
        #[allow(clippy::permissions_set_readonly_false)]
        perms.set_readonly(false);
        fs::set_permissions(&path, perms).unwrap();
        assert!(sync_file(&dir.path().join("missing")).is_err());
        // Flush the pointer before renaming it and leave no temporary file.
        write_atomic(&dir.path().join("p"), "abc").unwrap();
        assert_eq!(fs::read_to_string(dir.path().join("p")).unwrap(), "abc");
        assert!(!dir.path().join("p.tmp").exists());
    }

    #[test]
    fn change_rejects_non_empty_target() {
        let (root, data) = base_with_data();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("keep.txt"), b"keep").unwrap();
        let err = change(
            root.path(),
            &data,
            outside.path(),
            Some("x"),
            &Progress::default(),
        )
        .unwrap_err();
        assert_eq!(err, Failure::new(NOT_EMPTY));
        assert_eq!(fs::read(outside.path().join("keep.txt")).unwrap(), b"keep");
        assert!(data.join("data.db").exists());
        assert!(!root.path().join(POINTER).exists());
    }

    #[test]
    fn cancel_discards_copy_and_keeps_old() {
        let (root, data) = base_with_data();
        let outside = tempfile::tempdir().unwrap();
        // Clear the contents of a preexisting empty folder without deleting it.
        let progress = Progress::default();
        progress.cancel.store(1, Ordering::Relaxed);
        let err = change(root.path(), &data, outside.path(), Some("x"), &progress).unwrap_err();
        assert_eq!(err, Failure::cancelled());
        assert!(outside.path().is_dir());
        assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 0);
        assert!(data.join("images").join("ab").join("x.png").exists());
        assert!(!root.path().join(POINTER).exists());
        // Remove newly created parent folders up to the first preexisting parent.
        let progress = Progress::default();
        progress.cancel.store(1, Ordering::Relaxed);
        let deep = outside.path().join("a").join("b").join("新数据");
        assert_eq!(
            change(root.path(), &data, &deep, Some("x"), &progress).unwrap_err(),
            Failure::cancelled()
        );
        assert!(!outside.path().join("a").exists());
        assert!(outside.path().is_dir());
    }

    /// If a source file is held exclusively, remove partial copies and leave the source and pointer untouched.
    #[cfg(windows)]
    #[test]
    fn copy_failure_keeps_old_data() {
        use std::os::windows::fs::OpenOptionsExt;

        let (root, data) = base_with_data();
        let old = root.path().join("old");
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("data.db"), b"old").unwrap();
        fs::write(old.join("z.bin"), b"locked").unwrap();
        let lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(old.join("z.bin"))
            .unwrap();
        let outside = tempfile::tempdir().unwrap();
        let new = outside.path().join("新数据");
        let err = change(root.path(), &old, &new, Some("x"), &Progress::default())
            .unwrap_err()
            .reason
            .unwrap();
        drop(lock);
        assert!(err.contains("z.bin"), "{err}");
        assert!(!err.contains(r"\\?\"), "{err}");
        assert!(!new.exists());
        assert_eq!(fs::read(old.join("data.db")).unwrap(), b"old");
        assert_eq!(fs::read(old.join("z.bin")).unwrap(), b"locked");
        assert!(!root.path().join(POINTER).exists());
        assert!(data.exists());
    }

    /// Cancel while waiting for the old process. Continue immediately if it is already gone.
    #[cfg(windows)]
    #[test]
    fn wait_previous_honors_cancel() {
        let dir = tempfile::tempdir().unwrap();
        let progress = Progress::default();
        assert_eq!(wait_previous(None, dir.path(), &progress), Ok(()));
        // The current process is still running, so cancellation must return immediately.
        progress.cancel.store(1, Ordering::Relaxed);
        assert_eq!(
            wait_previous(Some(std::process::id()), dir.path(), &progress),
            Err(Failure::cancelled())
        );
        // The lockfile is in use and the operation has been canceled.
        use std::os::windows::fs::OpenOptionsExt;
        let lockfile = dir.path().join("webview").join("EBWebView");
        fs::create_dir_all(&lockfile).unwrap();
        let held = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .share_mode(0)
            .open(lockfile.join("lockfile"))
            .unwrap();
        assert_eq!(
            wait_previous(None, dir.path(), &progress),
            Err(Failure::cancelled())
        );
        drop(held);
        assert_eq!(
            wait_previous(None, dir.path(), &Progress::default()),
            Ok(())
        );
    }

    /// On an interrupted migration, inspect the original pointer to determine whether the move committed, then clear the marker without recopying.
    #[test]
    fn startup_reports_interrupted_migration() {
        let (root, data) = base_with_data();
        let base = root.path();
        let outside = tempfile::tempdir().unwrap();
        let new = outside.path().join("新数据");
        let running = format!(
            "{}\n{}\n1\n{}",
            data.display(),
            new.display(),
            pointer_text(base, &new, false).unwrap()
        );
        let mut never = |_: &Problem| -> Choice { panic!("Unexpected confirmation") };

        // If the pointer was never written, the copy can be removed.
        fs::write(base.join(RUNNING), &running).unwrap();
        let (dir, notices) = startup(base, &none(), &mut never);
        let notice = notices.into_iter().last();
        assert_eq!(dir, data);
        assert!(all_text(&notice.unwrap()).contains("You can remove"));
        assert!(!base.join(RUNNING).exists());

        // A committed pointer to an accessible destination indicates a completed migration.
        fs::create_dir_all(&new).unwrap();
        write_pointer(base, pointer_text(base, &new, false).as_deref()).unwrap();
        fs::write(base.join(RUNNING), &running).unwrap();
        let (dir, notices) = startup(base, &none(), &mut never);
        let notice = notices.into_iter().last();
        assert_eq!(dir, new);
        assert!(all_text(&notice.unwrap()).contains("switched to the new folder"));
        assert!(data.join("data.db").exists());
        assert!(!base.join(RUNNING).exists() && !base.join(LOCK).exists());

        // If the committed destination is inaccessible, still use the original pointer to detect completion after fallback. Keep the old folder.
        fs::remove_dir(&new).unwrap();
        fs::write(base.join(RUNNING), &running).unwrap();
        let mut asked = 0;
        let mut use_default = |problem: &Problem| {
            assert_eq!(*problem, Problem::Missing(new.clone()));
            asked += 1;
            if asked == 1 {
                Choice::Retry
            } else {
                Choice::UseDefault
            }
        };
        let (dir, notices) = startup(base, &none(), &mut use_default);
        assert_eq!(notices[0].title, "Switched to the default data folder");
        assert_eq!(notices[0].paths[0].1, new.display().to_string());
        let notice = notices.into_iter().last();
        assert_eq!(asked, 2);
        assert_eq!(dir, data);
        assert!(!base.join(POINTER).exists());
        let msg = all_text(&notice.unwrap());
        assert!(
            msg.contains("cannot be accessed") && !msg.contains("You can remove"),
            "{msg}"
        );
    }

    fn interrupted_text(base: &Path, dir: &str, pointer: Option<&str>, marker: &str) -> String {
        let pointer = Ok(pointer.map(str::to_string));
        all_text(&interrupted(base, Path::new(dir), &pointer, marker).unwrap())
    }

    /// Compare the raw pointer with the exact fourth marker line to detect completion.
    #[test]
    fn interrupted_compares_pointer_text() {
        // Copy interrupted during a move to a different drive with the same folder name. The old pointer stores a full path.
        let base = Path::new(r"C:\Apps\GIP");
        let marker = "D:\\GIP 数据\nE:\\GIP 数据\n1\nE:\\GIP 数据";
        let msg = interrupted_text(base, r"D:\GIP 数据", Some(r"D:\GIP 数据"), marker);
        assert!(
            msg.contains("data is still in the previous folder") && !msg.contains("switched to the new folder"),
            "{msg}"
        );
        let msg = interrupted_text(base, r"E:\GIP 数据", Some(r"E:\GIP 数据"), marker);
        assert!(msg.contains("switched to the new folder"), "{msg}");

        // The old folder is on the installation drive and its pointer omits the drive letter when the copy is interrupted.
        let base = Path::new(r"D:\Apps\GIP");
        let msg = interrupted_text(base, r"D:\GIP 数据", Some(r"\GIP 数据"), marker);
        assert!(
            msg.contains("data is still in the previous folder") && !msg.contains("switched to the new folder"),
            "{msg}"
        );

        // A removable drive is E: during migration and F: after restarting. The pointer omits the drive letter.
        let marker = "E:\\old\nE:\\GIP 数据\n1\n\\GIP 数据";
        let base = Path::new(r"F:\Apps\GIP");
        let msg = interrupted_text(base, r"F:\GIP 数据", Some(r"\GIP 数据"), marker);
        assert!(msg.contains("switched to the new folder"), "{msg}");
        // If the app falls back to the default after a move, keep the old folder even though the new pointer was saved.
        let msg = interrupted_text(base, r"F:\Apps\GIP\data", Some(r"\GIP 数据"), marker);
        assert!(
            msg.contains("cannot be accessed") && !msg.contains("You can remove"),
            "{msg}"
        );

        // Migrating to the default removes the pointer on success. An unfinished move still points to the old folder.
        let default = default_dir(base).display().to_string();
        let marker = "F:\\old\n".to_string() + &default + "\n1\n";
        let msg = interrupted_text(base, &default, None, &marker);
        assert!(msg.contains("switched to the new folder"), "{msg}");
        let msg = interrupted_text(base, r"F:\old", Some(r"\old"), &marker);
        assert!(msg.contains("data is still in the previous folder"), "{msg}");

        // A legacy marker without a fourth line and an unreadable pointer are inconclusive.
        let msg = interrupted_text(base, r"F:\old", Some(r"\old"), "F:\\old\nE:\\new\n1");
        assert!(msg.contains("could not verify"), "{msg}");
        let failed: io::Result<Option<String>> = Err(io::Error::other("x"));
        let notice = interrupted(base, Path::new(r"F:\old"), &failed, &marker).unwrap();
        assert!(all_text(&notice).contains("could not verify"));
    }

    /// When the pointer cannot be read, leave the unknown original path out of the notice.
    #[test]
    fn startup_hides_empty_recorded_dir() {
        let (root, data) = base_with_data();
        let base = root.path();
        fs::create_dir_all(base.join(POINTER)).unwrap();
        let (dir, notices) = startup(base, &none(), &mut |_: &Problem| Choice::Skip);
        assert_eq!(dir, data);
        assert_eq!(notices[0].paths.len(), 1);
        assert_eq!(notices[0].paths[0].0, "Default folder");
    }

    /// Skip uses the default for this session and keeps the pointer.
    #[test]
    fn startup_skip_keeps_pointer() {
        let (root, data) = base_with_data();
        let base = root.path();
        fs::write(
            base.join(POINTER),
            base.join("x").join("missing").display().to_string(),
        )
        .unwrap();
        let (dir, notices) = startup(base, &none(), &mut |_: &Problem| Choice::Skip);
        assert_eq!(dir, data);
        assert_eq!(notices.len(), 1);
        assert_eq!(notices[0].title, "Using the default data folder for this session");
        assert!(base.join(POINTER).exists());
    }

    /// A trailing newline in a legacy three-line marker cannot indicate deletion. The new pointer must name the new directory.
    #[test]
    fn run_pending_old_marker_with_trailing_newline() {
        let (root, data) = base_with_data();
        let base = root.path();
        let outside = tempfile::tempdir().unwrap();
        let new = outside.path().join("新数据");
        let marker = format!("{}\n{}\n0\n", data.display(), new.display());
        fs::write(base.join(PENDING), &marker).unwrap();
        let (dir, notice) = run_pending(base, &data);
        assert_eq!(dir, new);
        assert_eq!(notice.unwrap().kind, "success");
        assert!(base.join(POINTER).exists());
        assert_eq!(resolve(base, &none()), Ok(new.clone()));
        // A blank fourth line and missing pointer do not imply completion if the destination is not the default.
        let pointer: io::Result<Option<String>> = Ok(None);
        let notice = interrupted(base, &data, &pointer, &marker).unwrap();
        assert!(all_text(&notice).contains("data is still in the previous folder"));
    }

    /// On startup, migrate pending data. Switch on success and cancel if the source differs from the marker. Clear markers either way.
    #[test]
    fn run_pending_switches_or_keeps() {
        let (root, data) = base_with_data();
        let base = root.path();
        let outside = tempfile::tempdir().unwrap();
        let new = outside.path().join("新数据");
        let other = outside.path().join("other");
        fs::write(
            base.join(PENDING),
            format!("{}\n{}\n", other.display(), new.display()),
        )
        .unwrap();
        let (dir, notice) = run_pending(base, &data);
        assert_eq!(dir, data);
        let notice = notice.unwrap();
        assert!(all_text(&notice).contains("data is still in the previous folder"));
        assert_eq!(notice.paths.len(), 2);
        assert!(!new.exists());
        assert!(!base.join(PENDING).exists() && !base.join(RUNNING).exists());

        fs::write(
            base.join(PENDING),
            format!(
                "{}\n{}\n0\n{}",
                data.display(),
                new.display(),
                pointer_text(base, &new, false).unwrap()
            ),
        )
        .unwrap();
        let (dir, notice) = run_pending(base, &data);
        assert_eq!(dir, new);
        assert_eq!(notice.unwrap().kind, "success");
        assert!(!data.exists());
        assert_eq!(resolve(base, &none()), Ok(new));
        assert!(!base.join(PENDING).exists() && !base.join(RUNNING).exists());
    }
}
