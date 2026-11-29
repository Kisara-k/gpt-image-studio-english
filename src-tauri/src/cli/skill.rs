//! Settings → Skill installs the bundled Skill in a directory the target tool can read.
//! - Copy to ~\.claude\skills\gpt-image-studio for Claude Code or ~\.agents\skills\gpt-image-studio for Codex and other tools.
//!   Cursor, VS Code, and OpenCode can read either location. Only replace or remove directories owned by this app.
//! - The installer bundles skills\gpt-image-studio under resources. Development builds use the folder in the repository.
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

/// Name of the Skill directory.
const NAME: &str = "gpt-image-studio";

/// Serialize boot-time updates and Settings changes so they cannot use the same temporary folders concurrently.
static EDIT_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SkillTarget {
    /// `~\.claude\skills`，Claude Code
    Claude,
    /// ~\.agents\skills, used by Codex and other tools.
    Agents,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum State {
    /// User directory unavailable.
    NotFound,
    /// Skill absent.
    Absent,
    /// Installed Skill matches the current version.
    Added,
    /// Installed Skill is outdated.
    Outdated,
    /// The folder belongs to a different Skill.
    Invalid,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SkillStatus {
    id: SkillTarget,
    path: String,
    state: State,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    skill_dir: String,
    skills: Vec<SkillStatus>,
}

fn home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

fn bundled_skill(app: &AppHandle) -> Result<PathBuf, String> {
    if cfg!(debug_assertions) {
        let repo = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("src-tauri is in the repository root");
        return Ok(repo.join("skills").join(NAME));
    }
    let res = app.path().resource_dir().map_err(|err| {
        log::warn!("Could not get the resource folder: {err}");
        "Skill folder not found. Reinstall GPT Image Studio".to_string()
    })?;
    Ok(res.join("skills").join(NAME))
}

fn skill_path(target: SkillTarget) -> Option<PathBuf> {
    let parent = match target {
        SkillTarget::Claude => ".claude",
        SkillTarget::Agents => ".agents",
    };
    Some(home()?.join(parent).join("skills").join(NAME))
}

/// Require the app's SKILL.md before replacing or removing a directory.
fn is_ours(dir: &Path) -> bool {
    fs::read_to_string(dir.join("SKILL.md"))
        .is_ok_and(|s| s.lines().any(|l| l.trim() == format!("name: {NAME}")))
}

/// All bundled files exist in the destination with identical contents.
fn same_files(src: &Path, dst: &Path) -> io::Result<bool> {
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let to = dst.join(entry.file_name());
        let same = if entry.file_type()?.is_dir() {
            to.is_dir() && same_files(&entry.path(), &to)?
        } else {
            fs::read(entry.path())? == fs::read(&to).unwrap_or_default()
        };
        if !same {
            return Ok(false);
        }
    }
    Ok(true)
}

fn copy_dir(src: &Path, dst: &Path) -> io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let to = dst.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &to)?;
        } else {
            fs::copy(entry.path(), to)?;
        }
    }
    Ok(())
}

/// Antivirus and indexing can hold files briefly. Retry Windows access denied (5), sharing violation (32), and lock violation (33).
/// Double the delay starting at 10 ms for about 1.3 seconds total. Return the error if the file stays locked.
fn retry<T>(mut op: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    let mut wait = Duration::from_millis(10);
    loop {
        match op() {
            Err(err)
                if cfg!(windows)
                    && matches!(err.raw_os_error(), Some(5 | 32 | 33))
                    && wait < Duration::from_secs(1) =>
            {
                std::thread::sleep(wait);
                wait *= 2;
            }
            result => return result,
        }
    }
}

/// Put replacement and backup folders above skills so tools cannot discover duplicate Skill names.
/// Resolve symlinks before choosing the parent so the temporary directory stays on the same volume for renames.
fn swap_dirs(dst: &Path) -> io::Result<(PathBuf, PathBuf)> {
    let skills = fs::canonicalize(
        dst.parent()
            .ok_or_else(|| io::Error::other("The Skill folder has no parent"))?,
    )?;
    let base = skills
        .parent()
        .ok_or_else(|| io::Error::other("The skills folder has no parent"))?;
    Ok((
        base.join(format!(".{NAME}-skill-new")),
        base.join(format!(".{NAME}-skill-old")),
    ))
}

/// Stage a full copy before replacing the installed Skill. Preserve the installed version if any step fails.
fn replace_dir(src: &Path, dst: &Path) -> io::Result<()> {
    let (new, old) = swap_dirs(dst)?;
    // Restore a lone backup left by an interrupted replacement before removing other temporary directories.
    if !dst.exists() && old.exists() {
        retry(|| fs::rename(&old, dst))?;
    }
    for dir in [&new, &old] {
        if dir.exists() {
            retry(|| fs::remove_dir_all(dir))?;
        }
    }
    if let Err(err) = copy_dir(src, &new) {
        let _ = retry(|| fs::remove_dir_all(&new));
        return Err(err);
    }
    if dst.exists() {
        if let Err(err) = retry(|| fs::rename(dst, &old)) {
            let _ = retry(|| fs::remove_dir_all(&new));
            return Err(err);
        }
    }
    if let Err(err) = retry(|| fs::rename(&new, dst)) {
        if old.exists() {
            let _ = retry(|| fs::rename(&old, dst));
        }
        let _ = retry(|| fs::remove_dir_all(&new));
        return Err(err);
    }
    if old.exists() {
        if let Err(err) = retry(|| fs::remove_dir_all(&old)) {
            log::warn!("Could not remove the old Skill {}: {err}", old.display());
        }
    }
    Ok(())
}

fn skill_status(target: SkillTarget, src: &Path) -> SkillStatus {
    let Some(dst) = skill_path(target) else {
        return SkillStatus {
            id: target,
            path: String::new(),
            state: State::NotFound,
        };
    };
    SkillStatus {
        id: target,
        path: crate::data_dir::shown(&dst),
        state: dir_state(src, &dst),
    }
}

fn dir_state(src: &Path, dst: &Path) -> State {
    if !dst.exists() {
        // Report an interrupted replacement with only its backup remaining as outdated, so startup can restore and update it.
        let interrupted = swap_dirs(dst).is_ok_and(|(_, old)| old.exists());
        return if interrupted {
            State::Outdated
        } else {
            State::Absent
        };
    }
    if !is_ours(dst) {
        return State::Invalid;
    }
    match same_files(src, dst) {
        Ok(true) => State::Added,
        Ok(false) => State::Outdated,
        Err(err) => {
            log::warn!("Could not compare Skill {}: {err}", dst.display());
            State::Outdated
        }
    }
}

fn edit_skill(target: SkillTarget, src: &Path, install: bool) -> Result<(), String> {
    let _guard = EDIT_LOCK.lock().unwrap_or_else(|err| err.into_inner());
    let dst = skill_path(target).ok_or("User folder not found. Copy the Skill manually")?;
    if dst.exists() && !is_ours(&dst) {
        return Err(format!(
            "A different Skill named {NAME} already exists here. Move it before installing"
        ));
    }
    let result = if install {
        fs::create_dir_all(dst.parent().expect("skill_path has a parent"))
            .and_then(|_| replace_dir(src, &dst))
    } else {
        // Remove backups left by interrupted replacements too. Otherwise the Skill would still appear outdated.
        let mut dirs = vec![dst.clone()];
        if let Ok((new, old)) = swap_dirs(&dst) {
            dirs.extend([new, old]);
        }
        dirs.iter()
            .filter(|dir| dir.exists())
            .try_for_each(|dir| retry(|| fs::remove_dir_all(dir)))
    };
    result.map_err(|err| {
        log::warn!(
            "Could not {} Skill {}: {err}",
            if install { "install" } else { "remove" },
            dst.display()
        );
        if install {
            "Could not install the Skill. Try again or copy it manually from the Skill folder"
                .to_string()
        } else {
            "Could not remove the Skill. Try again".to_string()
        }
    })
}

/// Apply any change on a blocking thread, then read the current status.
async fn run(
    app: AppHandle,
    edit: impl FnOnce(&Path) -> Result<(), String> + Send + 'static,
) -> Result<Info, String> {
    let src = bundled_skill(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        edit(&src)?;
        Ok(Info {
            skills: [SkillTarget::Claude, SkillTarget::Agents]
                .iter()
                .map(|&t| skill_status(t, &src))
                .collect(),
            skill_dir: crate::data_dir::shown(&src),
        })
    })
    .await
    .map_err(|err| format!("Could not check Skill installation status: {err}"))?
}

#[tauri::command]
pub async fn skill_info(app: AppHandle) -> Result<Info, String> {
    run(app, |_| Ok(())).await
}

#[tauri::command]
pub async fn skill_install(app: AppHandle, target: SkillTarget) -> Result<Info, String> {
    run(app, move |src| edit_skill(target, src, true)).await
}

#[tauri::command]
pub async fn skill_remove(app: AppHandle, target: SkillTarget) -> Result<Info, String> {
    run(app, move |src| edit_skill(target, src, false)).await
}

#[tauri::command]
pub async fn skill_open_dir(app: AppHandle) -> Result<(), String> {
    let dir = bundled_skill(&app)?;
    tauri::async_runtime::spawn_blocking(move || tauri_plugin_opener::open_path(&dir, None::<&str>))
        .await
        .map_err(|err| format!("Could not open Skill folder: {err}"))?
        .map_err(|err| {
            log::warn!("Could not open Skill folder: {err}");
            "Cannot open the Skill folder. Reinstall GPT Image Studio".to_string()
        })
}

#[cfg(test)]
mod tests;
