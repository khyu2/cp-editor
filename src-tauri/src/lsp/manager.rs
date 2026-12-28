use crate::error::{AppError, AppResult};
use futures_util::StreamExt;
use std::io::Write;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub const CLANGD_VERSION: &str = "23.1.0";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClangdSource {
    Custom,
    Managed,
    System,
}

impl ClangdSource {
    pub fn as_str(&self) -> &'static str {
        match self {
            ClangdSource::Custom => "custom",
            ClangdSource::Managed => "managed",
            ClangdSource::System => "system",
        }
    }
}

pub fn managed_clangd_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("tools").join("clangd")
}

pub fn managed_clangd_binary(data_dir: &Path) -> PathBuf {
    let bin_name = if cfg!(windows) {
        "clangd.exe"
    } else {
        "clangd"
    };
    managed_clangd_dir(data_dir).join("bin").join(bin_name)
}

pub fn resolve_clangd(
    custom_path: Option<&str>,
    data_dir: &Path,
) -> Option<(PathBuf, ClangdSource)> {
    if let Some(raw) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(raw);
        if p.is_file() {
            return Some((p, ClangdSource::Custom));
        }
        if let Ok(found) = which::which(raw) {
            return Some((found, ClangdSource::Custom));
        }
    }

    let managed = managed_clangd_binary(data_dir);
    if managed.is_file() {
        return Some((managed, ClangdSource::Managed));
    }

    if let Ok(found) = which::which("clangd") {
        return Some((found, ClangdSource::System));
    }

    None
}

pub fn clangd_download_url() -> AppResult<String> {
    let asset = if cfg!(target_os = "windows") {
        format!("clangd-windows-{CLANGD_VERSION}.zip")
    } else if cfg!(target_os = "macos") {
        format!("clangd-mac-{CLANGD_VERSION}.zip")
    } else if cfg!(target_os = "linux") {
        format!("clangd-linux-{CLANGD_VERSION}.zip")
    } else {
        return Err(AppError::Toolchain(
            "Unsupported OS for managed clangd download".into(),
        ));
    };

    Ok(format!(
        "https://github.com/clangd/clangd/releases/download/{CLANGD_VERSION}/{asset}"
    ))
}

pub async fn download_and_install_clangd<F>(data_dir: &Path, on_progress: F) -> AppResult<PathBuf>
where
    F: Fn(u8) + Send + Sync + 'static,
{
    let url = clangd_download_url()?;
    let tools_dir = data_dir.join("tools");
    tokio::fs::create_dir_all(&tools_dir).await?;

    let tmp_zip = tools_dir.join(format!("clangd-{}.zip.part", Uuid::new_v4()));
    let tmp_extract = tools_dir.join(format!("clangd-extract-{}", Uuid::new_v4()));

    let client = reqwest::Client::builder()
        .user_agent("cp-editor")
        .connect_timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| AppError::Toolchain(format!("Failed to initialize HTTP client: {e}")))?;

    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|e| AppError::Toolchain(format!("Failed to download clangd: {e}")))?;

    if !response.status().is_success() {
        return Err(AppError::Toolchain(format!(
            "clangd download returned HTTP {}",
            response.status()
        )));
    }

    let total_size = response.content_length().unwrap_or(0);
    let mut downloaded: u64 = 0;
    let mut last_percent: u8 = 0;
    on_progress(1);

    let mut file = std::fs::File::create(&tmp_zip)?;
    let mut stream = response.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| {
            let _ = std::fs::remove_file(&tmp_zip);
            AppError::Toolchain(format!("Download interrupted: {e}"))
        })?;
        file.write_all(&chunk)?;
        downloaded += chunk.len() as u64;
        if total_size > 0 {
            let pct = ((downloaded.saturating_mul(92)) / total_size).min(92) as u8;
            if pct > last_percent {
                last_percent = pct;
                on_progress(pct);
            }
        }
    }
    file.flush()?;
    drop(file);

    on_progress(94);

    let zip_path_clone = tmp_zip.clone();
    let extract_dir_clone = tmp_extract.clone();
    let extract_res = tokio::task::spawn_blocking(move || {
        extract_clangd_zip(&zip_path_clone, &extract_dir_clone)
    })
    .await
    .map_err(|e| AppError::Toolchain(format!("Extraction task failed: {e}")))?;

    let _ = std::fs::remove_file(&tmp_zip);

    if let Err(err) = extract_res {
        let _ = std::fs::remove_dir_all(&tmp_extract);
        return Err(err);
    }

    on_progress(98);

    let bin_name = if cfg!(windows) {
        "clangd.exe"
    } else {
        "clangd"
    };
    let extracted_bin = tmp_extract.join("bin").join(bin_name);
    if !extracted_bin.is_file() {
        let _ = std::fs::remove_dir_all(&tmp_extract);
        return Err(AppError::Toolchain(
            "Downloaded clangd archive did not contain bin/clangd".into(),
        ));
    }

    let final_dir = managed_clangd_dir(data_dir);
    let backup_dir = tools_dir.join(format!("clangd-old-{}", Uuid::new_v4()));
    let had_existing = final_dir.exists();
    if had_existing {
        std::fs::rename(&final_dir, &backup_dir).map_err(|e| {
            let _ = std::fs::remove_dir_all(&tmp_extract);
            AppError::Toolchain(format!(
                "Could not replace existing managed clangd (is it still running?): {e}"
            ))
        })?;
    }

    if let Err(e) = std::fs::rename(&tmp_extract, &final_dir) {
        if had_existing {
            let _ = std::fs::rename(&backup_dir, &final_dir);
        }
        let _ = std::fs::remove_dir_all(&tmp_extract);
        return Err(AppError::Toolchain(format!(
            "Failed to finalize managed clangd directory: {e}"
        )));
    }

    if had_existing {
        let _ = std::fs::remove_dir_all(&backup_dir);
    }

    on_progress(100);
    Ok(managed_clangd_binary(data_dir))
}

pub fn uninstall_managed_clangd(data_dir: &Path) -> AppResult<()> {
    let dir = managed_clangd_dir(data_dir);
    if dir.exists() {
        std::fs::remove_dir_all(&dir)?;
    }
    Ok(())
}

pub fn extract_clangd_zip(zip_path: &Path, dest_dir: &Path) -> AppResult<()> {
    let file = std::fs::File::open(zip_path)?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| AppError::Toolchain(format!("Invalid clangd zip archive: {e}")))?;

    std::fs::create_dir_all(dest_dir)?;

    // Determine whether all entries share a single top-level directory (e.g. `clangd_23.1.0/`).
    let mut single_root: Option<String> = None;
    let mut all_share_root = true;
    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|e| AppError::Toolchain(format!("Zip entry error: {e}")))?;
        let Some(rel) = entry.enclosed_name() else {
            return Err(AppError::Toolchain("Unsafe path inside zip archive".into()));
        };
        let Some(first) = rel.components().next() else {
            continue;
        };
        let first_str = first.as_os_str().to_string_lossy().to_string();
        match &single_root {
            None => single_root = Some(first_str),
            Some(prev) if prev == &first_str => {}
            Some(_) => {
                all_share_root = false;
                break;
            }
        }
    }

    let strip_prefix = if all_share_root { single_root } else { None };

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| AppError::Toolchain(format!("Zip entry read error: {e}")))?;
        let Some(enclosed) = entry.enclosed_name() else {
            return Err(AppError::Toolchain("Unsafe path inside zip archive".into()));
        };

        let rel_path: PathBuf = match &strip_prefix {
            Some(root) => enclosed
                .strip_prefix(root)
                .unwrap_or(&enclosed)
                .to_path_buf(),
            None => enclosed,
        };

        if rel_path.as_os_str().is_empty() {
            continue;
        }

        let out_path = dest_dir.join(&rel_path);
        if entry.is_dir() {
            std::fs::create_dir_all(&out_path)?;
        } else {
            if let Some(parent) = out_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let mut out_file = std::fs::File::create(&out_path)?;
            std::io::copy(&mut entry, &mut out_file)?;

            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = entry.unix_mode().unwrap_or(0o644);
                let in_bin = rel_path
                    .components()
                    .next()
                    .map(|c| c.as_os_str() == "bin")
                    .unwrap_or(false);
                let final_mode = if in_bin { mode | 0o755 } else { mode };
                let _ = std::fs::set_permissions(&out_path, std::fs::Permissions::from_mode(final_mode));
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::tempdir;

    #[test]
    fn resolve_clangd_prefers_custom_then_managed() {
        let tmp = tempdir().unwrap();
        let data_dir = tmp.path();

        let managed_bin = managed_clangd_binary(data_dir);
        std::fs::create_dir_all(managed_bin.parent().unwrap()).unwrap();
        std::fs::write(&managed_bin, b"fake").unwrap();

        let (found, src) = resolve_clangd(None, data_dir).unwrap();
        assert_eq!(src, ClangdSource::Managed);
        assert_eq!(found, managed_bin);

        let custom_bin = tmp.path().join("my-clangd");
        std::fs::write(&custom_bin, b"custom").unwrap();

        let (found_custom, src_custom) =
            resolve_clangd(Some(custom_bin.to_str().unwrap()), data_dir).unwrap();
        assert_eq!(src_custom, ClangdSource::Custom);
        assert_eq!(found_custom, custom_bin);
    }

    #[test]
    fn extract_clangd_zip_strips_top_level_dir() {
        let tmp = tempdir().unwrap();
        let zip_path = tmp.path().join("test.zip");
        let dest_dir = tmp.path().join("out");

        {
            let file = std::fs::File::create(&zip_path).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            let options = zip::write::SimpleFileOptions::default();
            zip.start_file("clangd_23.1.0/bin/clangd.exe", options)
                .unwrap();
            zip.write_all(b"binary-content").unwrap();
            zip.start_file("clangd_23.1.0/lib/clang/23/include/stddef.h", options)
                .unwrap();
            zip.write_all(b"// header").unwrap();
            zip.finish().unwrap();
        }

        extract_clangd_zip(&zip_path, &dest_dir).unwrap();
        assert!(dest_dir.join("bin").join("clangd.exe").is_file());
        assert!(dest_dir
            .join("lib")
            .join("clang")
            .join("23")
            .join("include")
            .join("stddef.h")
            .is_file());
    }
}
