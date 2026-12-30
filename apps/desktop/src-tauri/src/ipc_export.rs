//! 导出落盘：把导出内容写进「下载」文件夹，返回真实路径作为保存回执。
//! 不覆盖同名文件；只能在访达里定位本功能写出的位置。契约见 `spec/ipc/03a-speaker-config-export.md`。

use std::io::Write;
use std::path::{Path, PathBuf};

use ptt_core::{AppError, ErrorCode};
use tauri::{AppHandle, Manager};

use crate::ipc::Res;

/// 允许写出的扩展名。
const EXTENSIONS: [&str; 4] = ["md", "txt", "srt", "json"];
/// 同名文件最多避让次数。
const MAX_COPIES: u32 = 200;

/// 文件名只取最后一段；控制字符与路径分隔符换成空格，扩展名必须在白名单内。
fn safe_name(name: &str) -> Option<(String, String)> {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '/' | '\\' | ':') {
                ' '
            } else {
                c
            }
        })
        .collect();
    let (stem, ext) = cleaned.trim().rsplit_once('.')?;
    let stem = stem.trim().trim_start_matches('.');
    let stem: String = stem.chars().take(80).collect();
    (!stem.is_empty() && EXTENSIONS.contains(&ext)).then(|| (stem, ext.to_string()))
}

/// 写新建的文件；中途失败就删掉半截文件，不把不完整的导出留在下载文件夹里。
fn fill(
    path: &Path,
    mut file: std::fs::File,
    write: impl FnOnce(&mut std::fs::File) -> std::io::Result<()>,
) -> std::io::Result<()> {
    let result = write(&mut file);
    if result.is_err() {
        drop(file);
        let _ = std::fs::remove_file(path);
    }
    result
}

/// 写到 `dir` 下，重名就加「 (2)」「 (3)」……
fn write_new(dir: &Path, name: &str, content: &str) -> std::io::Result<PathBuf> {
    let (stem, ext) = safe_name(name)
        .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidInput, "bad export name"))?;
    for n in 1..=MAX_COPIES {
        let file = if n == 1 {
            format!("{stem}.{ext}")
        } else {
            format!("{stem} ({n}).{ext}")
        };
        let path = dir.join(file);
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(f) => {
                fill(&path, f, |f| {
                    f.write_all(content.as_bytes())?;
                    f.sync_all()
                })?;
                return Ok(path);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        "too many copies",
    ))
}

/// 把导出内容存进「下载」文件夹，返回完整路径。
#[tauri::command]
#[specta::specta]
pub fn export_save(app: AppHandle, name: String, content: String) -> Res<String> {
    let dir = app
        .path()
        .download_dir()
        .map_err(|_| AppError::internal("download_dir_unavailable"))?;
    let path = write_new(&dir, &name, &content).map_err(|e| {
        AppError::with_detail(ErrorCode::Internal, format!("export_write:{:?}", e.kind()))
    })?;
    Ok(path.to_string_lossy().into_owned())
}

/// 在访达里定位刚导出的文件；不在「下载」文件夹里的路径一律拒绝。
#[tauri::command]
#[specta::specta]
pub fn export_reveal(app: AppHandle, path: String) -> Res<bool> {
    let p = PathBuf::from(path);
    let inside = app
        .path()
        .download_dir()
        .ok()
        .is_some_and(|d| p.parent() == Some(d.as_path()));
    Ok(inside && p.is_file() && crate::platform::reveal_in_file_manager(&p).is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn export_never_overwrites_and_returns_the_written_path() {
        let d = tempfile::tempdir().unwrap();
        let a = write_new(d.path(), "会议.md", "一").unwrap();
        let b = write_new(d.path(), "会议.md", "二").unwrap();
        assert_eq!(a.file_name().unwrap(), "会议.md");
        assert_eq!(b.file_name().unwrap(), "会议 (2).md");
        assert_eq!(std::fs::read_to_string(a).unwrap(), "一");
        assert_eq!(std::fs::read_to_string(b).unwrap(), "二");
    }

    #[test]
    fn a_failed_write_leaves_no_partial_file() {
        let d = tempfile::tempdir().unwrap();
        let path = d.path().join("半截.md");
        let file = std::fs::File::create(&path).unwrap();
        let err = fill(&path, file, |f| {
            f.write_all("前半".as_bytes())?;
            Err(std::io::Error::new(std::io::ErrorKind::StorageFull, "full"))
        });
        assert!(err.is_err());
        assert!(!path.exists());
    }

    #[test]
    fn export_name_cannot_escape_the_folder_or_pick_another_type() {
        let d = tempfile::tempdir().unwrap();
        let p = write_new(d.path(), "../../etc/会议.md", "x").unwrap();
        assert_eq!(p.parent().unwrap(), d.path());
        assert!(write_new(d.path(), "run.sh", "x").is_err());
        assert!(write_new(d.path(), ".md", "x").is_err());
    }
}
