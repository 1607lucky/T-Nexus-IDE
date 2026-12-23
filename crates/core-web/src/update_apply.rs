use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use anyhow::{bail, Context, Result};

use crate::update::{self, StagedUpdate, UpdateApplyResult};
use crate::update_restart::{append_apply_log, schedule_restart, RestartPlan};

static APPLY_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

struct ApplyGuard;

impl ApplyGuard {
    fn acquire() -> Result<Self> {
        if APPLY_IN_PROGRESS
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            bail!("正在应用升级，请勿重复操作");
        }
        Ok(Self)
    }
}

impl Drop for ApplyGuard {
    fn drop(&mut self) {
        APPLY_IN_PROGRESS.store(false, Ordering::Release);
    }
}

pub struct InstallInfo {
    pub install_dir: Option<PathBuf>,
    pub mode: String,
    pub can_self_upgrade: bool,
}

pub fn detect_install() -> InstallInfo {
    if let Ok(raw) = std::env::var("TNEXUS_INSTALL_DIR") {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            let raw_dir = PathBuf::from(trimmed);
            let dir = raw_dir.canonicalize().unwrap_or(raw_dir);
            let portable = layout_valid(&dir);
            return InstallInfo {
                install_dir: Some(dir),
                mode: if portable {
                    "portable".into()
                } else {
                    "custom".into()
                },
                can_self_upgrade: portable,
            };
        }
    }
    let Some(exe) = std::env::current_exe().ok() else {
        return InstallInfo {
            install_dir: None,
            mode: "development".into(),
            can_self_upgrade: false,
        };
    };
    let exe = exe.canonicalize().unwrap_or(exe);
    let Some(parent) = exe.parent() else {
        return InstallInfo {
            install_dir: None,
            mode: "development".into(),
            can_self_upgrade: false,
        };
    };
    if parent.file_name().is_some_and(|name| name == "bin") {
        if let Some(root) = parent.parent() {
            if layout_valid(root) {
                return portable(root.to_path_buf());
            }
        }
    }
    if layout_valid(parent) {
        return portable(parent.to_path_buf());
    }
    InstallInfo {
        install_dir: Some(parent.to_path_buf()),
        mode: "development".into(),
        can_self_upgrade: false,
    }
}

fn portable(dir: PathBuf) -> InstallInfo {
    InstallInfo {
        install_dir: Some(dir),
        mode: "portable".into(),
        can_self_upgrade: true,
    }
}

fn layout_valid(dir: &Path) -> bool {
    dir.join("web-dist").is_dir()
        || dir.join("VERSION").is_file()
        || dir.join("deploy.json").is_file()
}

pub fn staged_layout_valid(dir: &Path) -> bool {
    let (web, daemon) = if cfg!(windows) {
        ("bin/tnexus-web.exe", "bin/tnexus-daemon.exe")
    } else {
        ("bin/tnexus-web", "bin/tnexus-daemon")
    };
    dir.join(web).is_file() && dir.join(daemon).is_file()
}

pub fn apply_staged(staged: &StagedUpdate, restart: bool) -> Result<UpdateApplyResult> {
    let _guard = ApplyGuard::acquire()?;
    let staged_dir = PathBuf::from(&staged.staged_dir);
    if !staged_layout_valid(&staged_dir) {
        bail!("升级暂存目录无效，请重新下载更新");
    }
    let install = detect_install();
    let Some(install_dir) = install.install_dir.filter(|_| install.can_self_upgrade) else {
        bail!("当前为开发/源码模式，无法原地自升级；请使用 ./scripts/deploy-web.sh --upgrade 或打开 Release 页面下载");
    };
    if install_dir == staged_dir {
        bail!("安装目录与暂存目录相同，拒绝覆盖");
    }
    append_apply_log(&format!(
        "applying update {} (pid {}, restart={}, install={})",
        staged.version,
        std::process::id(),
        restart,
        install_dir.display()
    ));

    #[cfg(windows)]
    if restart {
        crate::update_apply_win::write_and_spawn(staged, &install_dir)?;
        return Ok(UpdateApplyResult {
            ok: true,
            version: staged.version.clone(),
            restarting: true,
            install_dir: install_dir.display().to_string(),
            message: format!("升级包已就绪，正在重启并应用 {}", staged.version),
        });
    }

    let backup_dir = apply_sync(&staged_dir, &install_dir)?;
    clear_staged_state();
    append_apply_log(&format!(
        "applied {} to {}",
        staged.version,
        install_dir.display()
    ));

    if restart {
        schedule_restart(RestartPlan {
            install_dir: install_dir.clone(),
            backup_dir,
            version: staged.version.clone(),
        });
        return Ok(UpdateApplyResult {
            ok: true,
            version: staged.version.clone(),
            restarting: true,
            install_dir: install_dir.display().to_string(),
            message: format!("升级文件已就绪，正在重启并应用 {}", staged.version),
        });
    }

    let _ = std::env::set_current_dir(&install_dir);
    Ok(UpdateApplyResult {
        ok: true,
        version: staged.version.clone(),
        restarting: false,
        install_dir: install_dir.display().to_string(),
        message: format!("升级文件已替换，重启后生效 ({})", staged.version),
    })
}

fn apply_sync(staged_dir: &Path, install_dir: &Path) -> Result<PathBuf> {
    let parent = install_dir.parent().context("安装目录缺少父目录")?;
    let name = install_dir
        .file_name()
        .and_then(|n| n.to_str())
        .context("安装目录名称无效")?;
    let new_dir = parent.join(format!("{name}.new"));
    let backup_dir = parent.join(format!("{name}.backup"));

    // Move cwd outside install_dir before renaming it so macOS never returns EBUSY.
    leave_dir_if_inside(install_dir);

    let _ = fs::remove_dir_all(&new_dir);
    let _ = fs::remove_dir_all(&backup_dir);
    copy_dir_all(staged_dir, &new_dir).context("copy staged update")?;
    ensure_executable_permissions(&new_dir)?;

    if install_dir.exists() {
        fs::rename(install_dir, &backup_dir).context("backup existing install")?;
    }
    if let Err(err) = fs::rename(&new_dir, install_dir) {
        let _ = fs::rename(&backup_dir, install_dir);
        return Err(err).context("swap new install into place");
    }
    let _ = fs::remove_dir_all(&new_dir);
    let _ = fs::remove_dir_all(staged_dir);
    Ok(backup_dir)
}

fn leave_dir_if_inside(install_dir: &Path) {
    let Ok(cwd) = std::env::current_dir() else {
        return;
    };
    if cwd.starts_with(install_dir) {
        if let Some(home) = std::env::var("HOME")
            .ok()
            .or_else(|| std::env::var("USERPROFILE").ok())
            .map(PathBuf::from)
        {
            if !home.starts_with(install_dir) && std::env::set_current_dir(&home).is_ok() {
                return;
            }
        }
        #[cfg(not(windows))]
        let _ = std::env::set_current_dir("/");
    }
}

fn ensure_executable_permissions(root: &Path) -> Result<()> {
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::PermissionsExt;
        for rel in ["bin/tnexus-web", "bin/tnexus-daemon"] {
            let path = root.join(rel);
            if path.is_file() {
                fs::set_permissions(&path, fs::Permissions::from_mode(0o755))
                    .with_context(|| format!("chmod +x {}", path.display()))?;
            }
        }
    }
    #[cfg(windows)]
    let _ = root;
    Ok(())
}

fn clear_staged_state() {
    let mut state = update::load_state();
    if state.staged.is_some() {
        state.staged = None;
        let _ = update::save_state(&state);
    }
}

fn copy_dir_all(src: &Path, dst: &Path) -> Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let target = dst.join(entry.file_name());
        if ty.is_symlink() {
            copy_symlink(&entry.path(), &target)?;
        } else if ty.is_dir() {
            copy_dir_all(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn copy_symlink(src: &Path, dst: &Path) -> Result<()> {
    let link_target = fs::read_link(src)?;
    std::os::unix::fs::symlink(link_target, dst)?;
    Ok(())
}

#[cfg(windows)]
fn copy_symlink(src: &Path, dst: &Path) -> Result<()> {
    fs::copy(src, dst)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_staged_layout_requirement() {
        let dir = std::env::temp_dir().join(format!("tnexus-stage-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("bin")).expect("mkdir");
        assert!(!staged_layout_valid(&dir));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn copy_dir_all_copies_nested_files() {
        let base = std::env::temp_dir().join(format!("tnexus-copy-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("src/bin")).expect("mkdir");
        fs::write(base.join("src/bin/a.txt"), "hello").expect("write");
        copy_dir_all(&base.join("src"), &base.join("dst")).expect("copy");
        assert_eq!(
            fs::read_to_string(base.join("dst/bin/a.txt")).expect("read"),
            "hello"
        );
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn apply_guard_blocks_concurrent_runs() {
        let guard = ApplyGuard::acquire().expect("first acquire");
        assert!(ApplyGuard::acquire().is_err());
        drop(guard);
        assert!(ApplyGuard::acquire().is_ok());
    }

    #[cfg(not(windows))]
    #[test]
    fn apply_sync_swaps_install_sets_executable_and_preserves_symlinks() {
        use std::os::unix::fs::PermissionsExt;

        let base = std::env::temp_dir().join(format!("tnexus-swap-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let install = base.join("web-app");
        let staged = base.join("staged");
        fs::create_dir_all(install.join("bin")).expect("mkdir install");
        fs::write(install.join("VERSION"), "0.1.13").expect("write old version");
        fs::create_dir_all(staged.join("bin")).expect("mkdir staged");
        fs::write(staged.join("VERSION"), "0.1.14").expect("write new version");
        fs::write(staged.join("bin/tnexus-web"), "#!/bin/sh\n").expect("write web");
        fs::write(staged.join("bin/tnexus-daemon"), "#!/bin/sh\n").expect("write daemon");
        std::os::unix::fs::symlink("VERSION", staged.join("VERSION.link")).expect("symlink");

        let backup = apply_sync(&staged, &install).expect("apply_sync");
        assert_eq!(
            fs::read_to_string(install.join("VERSION")).expect("new version"),
            "0.1.14"
        );
        assert_eq!(
            fs::read_to_string(backup.join("VERSION")).expect("backup version"),
            "0.1.13"
        );
        assert!(!staged.exists());
        let mode = fs::metadata(install.join("bin/tnexus-web"))
            .expect("meta")
            .permissions()
            .mode();
        assert_eq!(mode & 0o111, 0o111);
        let link = fs::read_link(install.join("VERSION.link")).expect("read symlink");
        assert_eq!(link, PathBuf::from("VERSION"));
        let _ = fs::remove_dir_all(&base);
    }
}
