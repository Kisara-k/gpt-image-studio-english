//! Move each top-level entry from the old save folder to the new one.
//! Rename without overwriting on the same drive. Across drives, copy while preserving metadata, verify the size, then delete the source.
//! Remove this attempt's incomplete copy if it fails. Use numbered names for destination conflicts.
//! Move entries independently and leave any failed originals where they were.
use std::ffi::OsStr;
use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};

use serde::Serialize;

#[derive(Debug, Default, PartialEq, Eq)]
pub struct DirStats {
    pub files: u64,
    pub bytes: u64,
}

/// Known folders use hidden system files such as desktop.ini for localized names and icons. Leave them in place.
fn is_hidden_system(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM
        meta.file_attributes() & 0x6 == 0x6
    }
    #[cfg(not(windows))]
    {
        let _ = meta;
        false
    }
}

/// Count files and bytes recursively without following links. Skip unreadable entries.
/// With keep_source, exclude top-level hidden system files to match move_contents.
pub fn dir_stats(dir: &Path, keep_source: bool) -> DirStats {
    let mut stats = DirStats::default();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(current) = stack.pop() {
        let Ok(entries) = fs::read_dir(&current) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(meta) = fs::symlink_metadata(entry.path()) else {
                continue;
            };
            if meta.is_dir() {
                stack.push(entry.path());
                continue;
            }
            if keep_source && current == dir && is_hidden_system(&meta) {
                continue;
            }
            stats.files += 1;
            stats.bytes += meta.len();
        }
    }
    stats
}

/// Two canonical folders are equal or one contains the other.
pub fn is_nested(a: &Path, b: &Path) -> bool {
    a.starts_with(b) || b.starts_with(a)
}

/// Use the same numbered names as saves, such as "name (2).ext" for files and "name (2)" for folders.
fn candidates<'a>(
    dir: &'a Path,
    name: &'a OsStr,
    is_dir: bool,
) -> impl Iterator<Item = PathBuf> + 'a {
    let base = Path::new(name);
    let (stem, ext) = match (is_dir, base.file_stem(), base.extension()) {
        (false, Some(stem), Some(ext)) => (stem.to_string_lossy(), Some(ext.to_string_lossy())),
        _ => (name.to_string_lossy(), None),
    };
    std::iter::once(dir.join(name)).chain((2..=999).map(move |n| match &ext {
        Some(ext) => dir.join(format!("{stem} ({n}).{ext}")),
        None => dir.join(format!("{stem} ({n})")),
    }))
}

#[cfg(windows)]
pub(crate) fn wide(path: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}

/// Rename without replacing on the same volume. Return AlreadyExists for conflicts or ERROR_NOT_SAME_DEVICE across drives.
#[cfg(windows)]
fn rename_noreplace(src: &Path, dst: &Path) -> io::Result<()> {
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;
    // Omit MOVEFILE_REPLACE_EXISTING and MOVEFILE_COPY_ALLOWED.
    if unsafe { MoveFileExW(wide(src).as_ptr(), wide(dst).as_ptr(), 0) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

/// On non-Windows tests, verify that the destination is unused before renaming.
#[cfg(not(windows))]
fn rename_noreplace(src: &Path, dst: &Path) -> io::Result<()> {
    if fs::symlink_metadata(dst).is_ok() {
        return Err(ErrorKind::AlreadyExists.into());
    }
    fs::rename(src, dst)
}

fn is_cross_device(err: &io::Error) -> bool {
    // Windows ERROR_NOT_SAME_DEVICE.
    err.kind() == ErrorKind::CrossesDevices || (cfg!(windows) && err.raw_os_error() == Some(17))
}

/// Clear read-only attributes before deleting files or folders.
pub(crate) fn remove_any(path: &Path) -> io::Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if meta.is_dir() {
        return fs::remove_dir_all(path);
    }
    match fs::remove_file(path) {
        Err(err) if err.kind() == ErrorKind::PermissionDenied && meta.permissions().readonly() => {
            let mut perms = meta.permissions();
            #[allow(clippy::permissions_set_readonly_false)]
            perms.set_readonly(false);
            fs::set_permissions(path, perms)?;
            fs::remove_file(path)
        }
        other => other,
    }
}

/// Copy a file while preserving attributes and modification time. Return AlreadyExists for a conflict.
#[cfg(windows)]
pub(crate) fn copy_file(src: &Path, dst: &Path) -> io::Result<()> {
    use windows_sys::Win32::Storage::FileSystem::{CopyFileExW, COPY_FILE_FAIL_IF_EXISTS};
    let ok = unsafe {
        CopyFileExW(
            wide(src).as_ptr(),
            wide(dst).as_ptr(),
            None,
            std::ptr::null(),
            std::ptr::null_mut(),
            COPY_FILE_FAIL_IF_EXISTS,
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(not(windows))]
pub(crate) fn copy_file(src: &Path, dst: &Path) -> io::Result<()> {
    let meta = fs::metadata(src)?;
    let mut reader = fs::File::open(src)?;
    let mut writer = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dst)?;
    io::copy(&mut reader, &mut writer)?;
    writer.set_times(fs::FileTimes::new().set_modified(meta.modified()?))?;
    writer.set_permissions(meta.permissions())
}

/// Create an empty folder or copy the file, failing with AlreadyExists if any destination entry exists.
fn create_target(src: &Path, dst: &Path, meta: &fs::Metadata) -> io::Result<()> {
    if meta.file_type().is_symlink() {
        return Err(io::Error::new(
            ErrorKind::Unsupported,
            "Shortcuts cannot be moved across drives",
        ));
    }
    if meta.is_dir() {
        return fs::create_dir(dst);
    }
    // CopyFileExW returns access denied for a conflicting directory, so check for any existing entry first.
    if fs::symlink_metadata(dst).is_ok() {
        return Err(ErrorKind::AlreadyExists.into());
    }
    copy_file(src, dst).inspect_err(|err| {
        // On failure, remove only an incomplete file created by this attempt. An existing file reports AlreadyExists.
        // A conflicting directory may appear after the check. Leave it untouched.
        if err.kind() == ErrorKind::AlreadyExists {
            return;
        }
        if fs::symlink_metadata(dst).is_ok_and(|m| m.is_file()) {
            let _ = fs::remove_file(dst);
        }
    })
}

/// Complete dst after create_target by verifying the file size or recursively copying folder contents.
fn copy_into(src: &Path, dst: &Path, meta: &fs::Metadata) -> io::Result<()> {
    if !meta.is_dir() {
        if fs::metadata(dst)?.len() != meta.len() {
            return Err(io::Error::other("File size changed after copying"));
        }
        return Ok(());
    }
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let (from, to) = (entry.path(), dst.join(entry.file_name()));
        let meta = fs::symlink_metadata(&from)?;
        create_target(&from, &to, &meta)?;
        copy_into(&from, &to, &meta)?;
    }
    Ok(())
}

#[derive(Debug)]
enum MoveError {
    /// Retry with the next numbered name if the destination is taken.
    Taken,
    Failed(io::Error),
    /// The copy is complete, but removing the original failed.
    NotRemoved(io::Error),
}

/// For a cross-drive move, create the top-level target separately. If creation fails, the operation owns nothing to clean up.
/// If a later step fails, remove that target and preserve the source. Delete the source only after a complete copy.
fn copy_then_remove(src: &Path, dst: &Path) -> Result<(), MoveError> {
    let meta = fs::symlink_metadata(src).map_err(MoveError::Failed)?;
    match create_target(src, dst, &meta) {
        Ok(()) => {}
        Err(err) if err.kind() == ErrorKind::AlreadyExists => return Err(MoveError::Taken),
        Err(err) => return Err(MoveError::Failed(err)),
    }
    if let Err(err) = copy_into(src, dst, &meta) {
        if let Err(cleanup) = remove_any(dst) {
            log::warn!(
                "Could not remove the incomplete copy {}: {cleanup}",
                dst.display()
            );
        }
        return Err(MoveError::Failed(err));
    }
    remove_any(src).map_err(MoveError::NotRemoved)
}

/// Check for any existing entry because a conflicting folder can make rename return a different error from AlreadyExists.
fn move_entry(src: &Path, dst: &Path) -> Result<(), MoveError> {
    if fs::symlink_metadata(dst).is_ok() {
        return Err(MoveError::Taken);
    }
    match rename_noreplace(src, dst) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == ErrorKind::AlreadyExists => Err(MoveError::Taken),
        Err(err) if is_cross_device(&err) => copy_then_remove(src, dst),
        Err(err) => Err(MoveError::Failed(err)),
    }
}

/// Failed entries include the original absolute path without the \\?\ prefix so users can find or copy it.
#[derive(Debug, Serialize)]
pub struct MoveIssue {
    pub path: String,
    pub error: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveReport {
    /// Number of top-level entries moved.
    pub moved: usize,
    /// Number of entries renamed to avoid collisions.
    pub renamed: usize,
    /// Entries that could not be moved, with reasons. They remain in the source folder.
    pub failed: Vec<MoveIssue>,
    /// Entries copied successfully whose originals could not be removed, with reasons.
    pub not_removed: Vec<MoveIssue>,
    /// Whether the source folder was removed after becoming empty.
    pub source_removed: bool,
}

/// Move all top-level entries from from to to, creating the destination if necessary. Callers must rule out identical and nested paths.
/// With keep_source, retain the original known folder even after it is empty.
pub fn move_contents(from: &Path, to: &Path, keep_source: bool) -> io::Result<MoveReport> {
    fs::create_dir_all(to)?;
    let shown = from.to_path_buf();
    // If the original path is a junction or symlink, keep it and its target. Canonicalization follows the link.
    let is_link = fs::symlink_metadata(from).is_ok_and(|meta| meta.file_type().is_symlink());
    // Normalize to absolute \\?\ paths to support paths longer than 260 characters.
    let (from, to) = (from.canonicalize()?, to.canonicalize()?);
    // Collect entries before moving them so the directory does not change while iterating.
    let entries: Vec<_> = fs::read_dir(&from)?.collect();
    let mut report = MoveReport::default();
    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(err) => {
                report.failed.push(MoveIssue {
                    path: shown.display().to_string(),
                    error: format!("Could not read the entry: {err}"),
                });
                continue;
            }
        };
        let name = entry.file_name();
        let issue = |err: String| MoveIssue {
            path: shown.join(&name).display().to_string(),
            error: err,
        };
        let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
        if keep_source && !is_dir && entry.metadata().is_ok_and(|meta| is_hidden_system(&meta)) {
            continue;
        }
        let mut result = Err(MoveError::Taken);
        let mut target = None;
        for dst in candidates(&to, &name, is_dir) {
            result = move_entry(&entry.path(), &dst);
            target = Some(dst);
            if !matches!(result, Err(MoveError::Taken)) {
                break;
            }
        }
        let renamed = target.as_deref().and_then(Path::file_name) != Some(name.as_os_str());
        match result {
            Ok(()) => {
                report.moved += 1;
                if renamed {
                    report.renamed += 1;
                }
            }
            Err(MoveError::Taken) => report.failed.push(issue(
                "Too many entries in the target folder share the same name".into(),
            )),
            Err(MoveError::Failed(err)) => report.failed.push(issue(err.to_string())),
            Err(MoveError::NotRemoved(err)) => report.not_removed.push(issue(err.to_string())),
        }
    }
    // Delete only the source folder itself. remove_dir fails if it still contains entries.
    report.source_removed = !keep_source && !is_link && fs::remove_dir(&from).is_ok();
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn counts_files_recursively() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.png"), b"12345").unwrap();
        fs::create_dir_all(dir.path().join("sub").join("deep")).unwrap();
        fs::write(dir.path().join("sub").join("deep").join("b.png"), b"123").unwrap();
        assert_eq!(
            dir_stats(dir.path(), false),
            DirStats { files: 2, bytes: 8 }
        );
        assert_eq!(
            dir_stats(&dir.path().join("missing"), false),
            DirStats::default()
        );
    }

    #[test]
    fn moves_all_contents_on_same_drive() {
        let root = tempfile::tempdir().unwrap();
        let from = root.path().join("old");
        let to = root.path().join("new").join("nested");
        fs::create_dir_all(from.join("相册")).unwrap();
        fs::write(from.join("a.png"), b"a").unwrap();
        fs::write(from.join("相册").join("b.png"), b"b").unwrap();
        let report = move_contents(&from, &to, false).unwrap();
        assert_eq!((report.moved, report.renamed), (2, 0));
        assert!(report.failed.is_empty() && report.not_removed.is_empty());
        assert!(report.source_removed);
        assert!(!from.exists());
        assert_eq!(names(&to), ["a.png", "相册"]);
        assert_eq!(fs::read(to.join("相册").join("b.png")).unwrap(), b"b");
    }

    #[test]
    fn keeps_known_folder_itself() {
        let root = tempfile::tempdir().unwrap();
        let from = root.path().join("图片");
        let to = root.path().join("new");
        fs::create_dir_all(&from).unwrap();
        fs::write(from.join("a.png"), b"a").unwrap();
        let report = move_contents(&from, &to, true).unwrap();
        assert_eq!(report.moved, 1);
        assert!(!report.source_removed);
        assert!(from.is_dir());
        assert!(names(&from).is_empty());
    }

    #[test]
    fn renames_on_conflict_without_overwriting() {
        let root = tempfile::tempdir().unwrap();
        let from = root.path().join("old");
        let to = root.path().join("new");
        fs::create_dir_all(from.join("相册")).unwrap();
        fs::create_dir_all(to.join("相册")).unwrap();
        fs::write(from.join("a.png"), b"from").unwrap();
        fs::write(from.join("noext"), b"from").unwrap();
        fs::write(from.join("相册").join("x.png"), b"from").unwrap();
        fs::write(to.join("a.png"), b"to").unwrap();
        fs::write(to.join("a (2).png"), b"to2").unwrap();
        fs::write(to.join("noext"), b"to").unwrap();
        fs::write(to.join("相册").join("x.png"), b"to").unwrap();
        let report = move_contents(&from, &to, false).unwrap();
        assert_eq!((report.moved, report.renamed), (3, 3));
        assert!(report.source_removed);
        assert_eq!(
            names(&to),
            [
                "a (2).png",
                "a (3).png",
                "a.png",
                "noext",
                "noext (2)",
                "相册",
                "相册 (2)"
            ]
        );
        // Preserve existing files in the destination.
        assert_eq!(fs::read(to.join("a.png")).unwrap(), b"to");
        assert_eq!(fs::read(to.join("a (2).png")).unwrap(), b"to2");
        assert_eq!(fs::read(to.join("a (3).png")).unwrap(), b"from");
        assert_eq!(fs::read(to.join("相册").join("x.png")).unwrap(), b"to");
        assert_eq!(
            fs::read(to.join("相册 (2)").join("x.png")).unwrap(),
            b"from"
        );
    }

    #[test]
    fn same_drive_rename_never_replaces() {
        let root = tempfile::tempdir().unwrap();
        let (src, dst) = (root.path().join("a.png"), root.path().join("b.png"));
        fs::write(&src, b"src").unwrap();
        fs::write(&dst, b"dst").unwrap();
        assert!(matches!(move_entry(&src, &dst), Err(MoveError::Taken)));
        assert_eq!(fs::read(&src).unwrap(), b"src");
        assert_eq!(fs::read(&dst).unwrap(), b"dst");
    }

    #[test]
    fn detects_nested_dirs() {
        let a = Path::new(r"C:\图片");
        assert!(is_nested(a, a));
        assert!(is_nested(a, &a.join("子目录")));
        assert!(is_nested(&a.join("子目录"), a));
        assert!(!is_nested(a, Path::new(r"C:\图片2")));
        assert!(!is_nested(a, Path::new(r"D:\图片")));
    }

    #[test]
    fn copy_then_remove_moves_tree_and_keeps_mtime() {
        let root = tempfile::tempdir().unwrap();
        let src = root.path().join("src");
        fs::create_dir_all(src.join("sub")).unwrap();
        fs::write(src.join("a.png"), b"aaa").unwrap();
        fs::write(src.join("sub").join("b.png"), b"bb").unwrap();
        let old = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_600_000_000);
        fs::File::options()
            .write(true)
            .open(src.join("a.png"))
            .unwrap()
            .set_modified(old)
            .unwrap();
        let dst = root.path().join("dst");
        copy_then_remove(&src, &dst).unwrap();
        assert!(!src.exists());
        assert_eq!(fs::read(dst.join("a.png")).unwrap(), b"aaa");
        assert_eq!(fs::read(dst.join("sub").join("b.png")).unwrap(), b"bb");
        assert_eq!(
            fs::metadata(dst.join("a.png")).unwrap().modified().unwrap(),
            old
        );
    }

    #[test]
    fn copy_then_remove_deletes_readonly_source() {
        let root = tempfile::tempdir().unwrap();
        let src = root.path().join("ro.png");
        fs::write(&src, b"ro").unwrap();
        let mut perms = fs::metadata(&src).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&src, perms).unwrap();
        let dst = root.path().join("moved.png");
        copy_then_remove(&src, &dst).unwrap();
        assert!(!src.exists());
        assert_eq!(fs::read(&dst).unwrap(), b"ro");
        // Preserve the file's read-only attribute.
        assert!(fs::metadata(&dst).unwrap().permissions().readonly());
        let mut perms = fs::metadata(&dst).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        perms.set_readonly(false);
        fs::set_permissions(&dst, perms).unwrap();
    }

    #[test]
    fn copy_failure_keeps_source_and_existing_target() {
        let root = tempfile::tempdir().unwrap();
        let src = root.path().join("src.png");
        fs::write(&src, b"src").unwrap();
        // An existing target cannot be overwritten or deleted.
        let taken = root.path().join("taken.png");
        fs::write(&taken, b"taken").unwrap();
        assert!(matches!(
            copy_then_remove(&src, &taken),
            Err(MoveError::Taken)
        ));
        assert_eq!(fs::read(&taken).unwrap(), b"taken");
        // Keep an existing folder that has the same name.
        let dir = root.path().join("dir");
        fs::create_dir_all(dir.join("keep")).unwrap();
        let src_dir = root.path().join("srcdir");
        fs::create_dir_all(&src_dir).unwrap();
        assert!(matches!(
            copy_then_remove(&src_dir, &dir),
            Err(MoveError::Taken)
        ));
        assert!(dir.join("keep").is_dir());
        // If the target parent is missing, the copy fails and the source is preserved.
        assert!(matches!(
            copy_then_remove(&src, &root.path().join("missing").join("a.png")),
            Err(MoveError::Failed(_))
        ));
        assert_eq!(fs::read(&src).unwrap(), b"src");
    }

    /// Leave and report an exclusively opened file that cannot be moved. Move the other entries and keep the source folder.
    #[cfg(windows)]
    #[test]
    fn partial_failure_keeps_unmoved_files() {
        use std::os::windows::fs::OpenOptionsExt;

        let root = tempfile::tempdir().unwrap();
        let from = root.path().join("old");
        let to = root.path().join("new");
        fs::create_dir_all(&from).unwrap();
        fs::write(from.join("a.png"), b"a").unwrap();
        fs::write(from.join("locked.png"), b"locked").unwrap();
        fs::write(from.join("z.png"), b"z").unwrap();
        let lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(from.join("locked.png"))
            .unwrap();
        let report = move_contents(&from, &to, false).unwrap();
        drop(lock);
        assert_eq!(report.moved, 2);
        assert_eq!(report.failed.len(), 1);
        assert_eq!(
            report.failed[0].path,
            from.join("locked.png").display().to_string()
        );
        assert!(!report.failed[0].error.is_empty());
        assert!(!report.source_removed);
        assert_eq!(names(&from), ["locked.png"]);
        assert_eq!(fs::read(from.join("locked.png")).unwrap(), b"locked");
        assert_eq!(names(&to), ["a.png", "z.png"]);
    }

    /// If the source can be read but cannot be deleted, keep the new copy and report the old path separately.
    #[cfg(windows)]
    #[test]
    fn reports_copied_but_not_removed() {
        use std::os::windows::fs::OpenOptionsExt;

        let root = tempfile::tempdir().unwrap();
        let src = root.path().join("a.png");
        fs::write(&src, b"a").unwrap();
        // FILE_SHARE_READ allows other processes to read the file but prevents deletion.
        let lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&src)
            .unwrap();
        let dst = root.path().join("b.png");
        let result = copy_then_remove(&src, &dst);
        drop(lock);
        assert!(matches!(result, Err(MoveError::NotRemoved(_))));
        assert_eq!(fs::read(&src).unwrap(), b"a");
        assert_eq!(fs::read(&dst).unwrap(), b"a");
    }

    #[cfg(windows)]
    fn set_hidden_system(path: &Path) {
        use windows_sys::Win32::Storage::FileSystem::{
            SetFileAttributesW, FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_SYSTEM,
        };
        let ok = unsafe {
            SetFileAttributesW(
                wide(path).as_ptr(),
                FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM,
            )
        };
        assert_ne!(ok, 0);
    }

    /// Keep and exclude a known folder's hidden system files such as desktop.ini. Move them normally in other folders.
    #[cfg(windows)]
    #[test]
    fn known_folder_keeps_hidden_system_files() {
        let root = tempfile::tempdir().unwrap();
        let from = root.path().join("图片");
        fs::create_dir_all(from.join("sub")).unwrap();
        fs::write(from.join("a.png"), b"a").unwrap();
        fs::write(from.join("desktop.ini"), b"[.ShellClassInfo]").unwrap();
        set_hidden_system(&from.join("desktop.ini"));
        fs::write(from.join("sub").join("desktop.ini"), b"x").unwrap();
        set_hidden_system(&from.join("sub").join("desktop.ini"));
        assert_eq!(dir_stats(&from, true), DirStats { files: 2, bytes: 2 });
        assert_eq!(dir_stats(&from, false).files, 3);
        let to = root.path().join("new");
        let report = move_contents(&from, &to, true).unwrap();
        assert_eq!(report.moved, 2);
        assert!(!report.source_removed);
        assert_eq!(names(&from), ["desktop.ini"]);
        // When moving a child folder, move its hidden system files with it.
        assert_eq!(names(&to), ["a.png", "sub"]);
        assert_eq!(names(&to.join("sub")), ["desktop.ini"]);
        // Apply the exception only to known folders.
        let other = root.path().join("other");
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("desktop.ini"), b"x").unwrap();
        set_hidden_system(&other.join("desktop.ini"));
        let report = move_contents(&other, &root.path().join("new2"), false).unwrap();
        assert_eq!(report.moved, 1);
        assert!(report.source_removed);
    }

    /// Keep the resolved target of a source junction made by mklink /J.
    #[cfg(windows)]
    #[test]
    fn keeps_junction_target_after_move() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("real");
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("a.png"), b"a").unwrap();
        let link = root.path().join("link");
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&target)
            .output()
            .unwrap();
        assert!(status.status.success());
        let report = move_contents(&link, &root.path().join("new"), false).unwrap();
        assert_eq!(report.moved, 1);
        assert!(!report.source_removed);
        assert!(target.is_dir());
        fs::remove_dir(&link).unwrap();
    }

    /// Do not leave a destination file when reading the source fails.
    #[cfg(windows)]
    #[test]
    fn failed_copy_leaves_no_target() {
        use std::os::windows::fs::OpenOptionsExt;

        let root = tempfile::tempdir().unwrap();
        let src = root.path().join("a.png");
        fs::write(&src, b"a").unwrap();
        let lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&src)
            .unwrap();
        let dst = root.path().join("b.png");
        let result = copy_then_remove(&src, &dst);
        drop(lock);
        assert!(matches!(result, Err(MoveError::Failed(_))));
        assert!(!dst.exists());
        assert_eq!(fs::read(&src).unwrap(), b"a");
    }

    /// A folder occupying a source filename remains untouched. Use a name such as "name (2)" during folder migration.
    #[test]
    fn file_onto_existing_dir_is_taken() {
        let root = tempfile::tempdir().unwrap();
        let src = root.path().join("a.png");
        fs::write(&src, b"src").unwrap();
        let dir = root.path().join("dir");
        fs::create_dir_all(dir.join("inner")).unwrap();
        fs::write(dir.join("inner").join("keep.png"), b"keep").unwrap();
        assert!(matches!(
            copy_then_remove(&src, &dir),
            Err(MoveError::Taken)
        ));
        assert!(matches!(move_entry(&src, &dir), Err(MoveError::Taken)));
        assert_eq!(
            fs::read(dir.join("inner").join("keep.png")).unwrap(),
            b"keep"
        );
        assert_eq!(fs::read(&src).unwrap(), b"src");

        let from = root.path().join("old");
        let to = root.path().join("new");
        fs::create_dir_all(&from).unwrap();
        fs::create_dir_all(to.join("a.png")).unwrap();
        fs::write(to.join("a.png").join("keep.txt"), b"keep").unwrap();
        fs::write(from.join("a.png"), b"from").unwrap();
        let report = move_contents(&from, &to, false).unwrap();
        assert_eq!((report.moved, report.renamed), (1, 1));
        assert_eq!(
            fs::read(to.join("a.png").join("keep.txt")).unwrap(),
            b"keep"
        );
        assert_eq!(fs::read(to.join("a (2).png")).unwrap(), b"from");
    }
}
