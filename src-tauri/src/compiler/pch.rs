use super::new_command;
use crate::error::AppResult;
use crate::models::{LanguageProfile, PchStatusInfo};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use tokio::io::AsyncWriteExt;
use tokio::sync::Mutex as AsyncMutex;

#[derive(Debug, Clone)]
pub struct PchArtifact {
    pub key: String,
    pub extra_flags: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CompilerFlavor {
    Gcc,
    Clang,
}

#[derive(Debug, Clone)]
struct ProbeResult {
    supported: bool,
    flavor: CompilerFlavor,
    version_fingerprint: String,
}

#[derive(Clone)]
pub struct PchManager {
    root_dir: PathBuf,
    probes: Arc<Mutex<HashMap<String, ProbeResult>>>,
    locks: Arc<Mutex<HashMap<String, Arc<AsyncMutex<()>>>>>,
}

impl PchManager {
    pub fn new(root_dir: PathBuf) -> AppResult<Self> {
        std::fs::create_dir_all(&root_dir)?;
        Ok(Self {
            root_dir,
            probes: Arc::new(Mutex::new(HashMap::new())),
            locks: Arc::new(Mutex::new(HashMap::new())),
        })
    }

    pub fn code_uses_bits_stdcpp(code: &str) -> bool {
        code.contains("bits/stdc++.h")
    }

    pub async fn status(&self, profile: &LanguageProfile, enabled: bool) -> PchStatusInfo {
        if !enabled {
            return PchStatusInfo {
                state: "disabled".into(),
                detail: "C++ PCH is disabled in settings".into(),
            };
        }

        let probe = self.probe_compiler(profile).await;
        if !probe.supported {
            return PchStatusInfo {
                state: "unsupported".into(),
                detail: format!(
                    "'{}' does not provide <bits/stdc++.h> (use Homebrew g++ on macOS)",
                    profile.compiler_path
                ),
            };
        }

        let key = self.pch_key(profile, &probe);
        let pch_file = self.pch_output_path(&key, probe.flavor);
        if pch_file.exists() {
            PchStatusInfo {
                state: "ready".into(),
                detail: format!("Precompiled <bits/stdc++.h> ready ({})", &key[..8]),
            }
        } else {
            PchStatusInfo {
                state: "available".into(),
                detail: "Will precompile <bits/stdc++.h> automatically on next build".into(),
            }
        }
    }

    pub async fn get_cached_pch(&self, profile: &LanguageProfile) -> Option<PchArtifact> {
        let probe = self.probe_compiler(profile).await;
        if !probe.supported {
            return None;
        }
        let key = self.pch_key(profile, &probe);
        let pch_dir = self.root_dir.join(&key);
        let pch_file = self.pch_output_path(&key, probe.flavor);
        if pch_file.exists() {
            Some(self.build_artifact(&key, &pch_dir, &pch_file, probe.flavor))
        } else {
            None
        }
    }

    pub async fn ensure_pch(&self, profile: &LanguageProfile) -> Option<PchArtifact> {
        let probe = self.probe_compiler(profile).await;
        if !probe.supported {
            return None;
        }

        let key = self.pch_key(profile, &probe);
        let pch_dir = self.root_dir.join(&key);
        let pch_file = self.pch_output_path(&key, probe.flavor);

        if pch_file.exists() {
            return Some(self.build_artifact(&key, &pch_dir, &pch_file, probe.flavor));
        }

        let key_lock = self.lock_for_key(&key);
        let _guard = key_lock.lock().await;

        if pch_file.exists() {
            return Some(self.build_artifact(&key, &pch_dir, &pch_file, probe.flavor));
        }

        if self
            .compile_pch(profile, &pch_dir, &pch_file, probe.flavor)
            .await
            .is_ok()
            && pch_file.exists()
        {
            Some(self.build_artifact(&key, &pch_dir, &pch_file, probe.flavor))
        } else {
            None
        }
    }

    pub fn clear(&self) -> AppResult<()> {
        if self.root_dir.exists() {
            for entry in std::fs::read_dir(&self.root_dir)? {
                let p = entry?.path();
                if p.is_dir() {
                    let _ = std::fs::remove_dir_all(p);
                } else {
                    let _ = std::fs::remove_file(p);
                }
            }
        }
        Ok(())
    }

    async fn probe_compiler(&self, profile: &LanguageProfile) -> ProbeResult {
        let probe_key = format!("{}::{}", profile.compiler_path, profile.compile_flags.join(" "));
        if let Ok(guard) = self.probes.lock() {
            if let Some(cached) = guard.get(&probe_key) {
                return cached.clone();
            }
        }

        let version_raw = new_command(&profile.compiler_path)
            .arg("--version")
            .output()
            .await
            .ok()
            .map(|o| {
                let mut buf = o.stdout;
                buf.extend_from_slice(&o.stderr);
                String::from_utf8_lossy(&buf).to_string()
            })
            .unwrap_or_default();

        let flavor = if version_raw.to_ascii_lowercase().contains("clang") {
            CompilerFlavor::Clang
        } else {
            CompilerFlavor::Gcc
        };
        let version_fingerprint =
            blake3::hash(version_raw.as_bytes()).to_hex()[..16].to_string();

        let supported = probe_header_available(&profile.compiler_path, &profile.compile_flags).await;

        let result = ProbeResult {
            supported,
            flavor,
            version_fingerprint,
        };
        if let Ok(mut guard) = self.probes.lock() {
            guard.insert(probe_key, result.clone());
        }
        result
    }

    fn pch_key(&self, profile: &LanguageProfile, probe: &ProbeResult) -> String {
        let mut hasher = blake3::Hasher::new();
        hasher.update(profile.compiler_path.as_bytes());
        hasher.update(b"\0");
        hasher.update(probe.version_fingerprint.as_bytes());
        hasher.update(b"\0");
        for flag in &profile.compile_flags {
            hasher.update(flag.as_bytes());
            hasher.update(b"\0");
        }
        hasher.finalize().to_hex()[..24].to_string()
    }

    fn pch_output_path(&self, key: &str, flavor: CompilerFlavor) -> PathBuf {
        let dir = self.root_dir.join(key);
        match flavor {
            CompilerFlavor::Gcc => dir.join("bits").join("stdc++.h.gch"),
            CompilerFlavor::Clang => dir.join("stdc++.h.pch"),
        }
    }

    fn build_artifact(
        &self,
        key: &str,
        pch_dir: &Path,
        pch_file: &Path,
        flavor: CompilerFlavor,
    ) -> PchArtifact {
        let extra_flags = match flavor {
            CompilerFlavor::Gcc => vec!["-I".into(), pch_dir.to_string_lossy().to_string()],
            CompilerFlavor::Clang => vec![
                "-include-pch".into(),
                pch_file.to_string_lossy().to_string(),
            ],
        };
        PchArtifact {
            key: key.to_string(),
            extra_flags,
        }
    }

    async fn compile_pch(
        &self,
        profile: &LanguageProfile,
        pch_dir: &Path,
        pch_file: &Path,
        flavor: CompilerFlavor,
    ) -> AppResult<()> {
        let header_path = match flavor {
            CompilerFlavor::Gcc => pch_dir.join("bits").join("stdc++.h"),
            CompilerFlavor::Clang => pch_dir.join("stdc++.h"),
        };

        if let Some(parent) = header_path.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        let header_content = match flavor {
            CompilerFlavor::Gcc => "#include_next <bits/stdc++.h>\n",
            CompilerFlavor::Clang => "#include <bits/stdc++.h>\n",
        };
        tokio::fs::write(&header_path, header_content).await?;

        let tmp_pch = pch_file.with_extension("tmp-pch");
        let output = new_command(&profile.compiler_path)
            .arg("-x")
            .arg("c++-header")
            .args(&profile.compile_flags)
            .arg(&header_path)
            .arg("-o")
            .arg(&tmp_pch)
            .output()
            .await?;

        if output.status.success() {
            tokio::fs::rename(&tmp_pch, pch_file).await?;
            Ok(())
        } else {
            let _ = tokio::fs::remove_file(&tmp_pch).await;
            Err(crate::error::AppError::Toolchain(
                String::from_utf8_lossy(&output.stderr).to_string(),
            ))
        }
    }

    fn lock_for_key(&self, key: &str) -> Arc<AsyncMutex<()>> {
        let mut guard = self.locks.lock().expect("pch lock map");
        guard
            .entry(key.to_string())
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }
}

async fn probe_header_available(compiler_path: &str, compile_flags: &[String]) -> bool {
    let mut child = match new_command(compiler_path)
        .args(compile_flags)
        .args(["-E", "-x", "c++", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(c) => c,
        Err(_) => return false,
    };

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(b"#include <bits/stdc++.h>\n").await;
        let _ = stdin.shutdown().await;
    }

    child
        .wait()
        .await
        .map(|status| status.success())
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[tokio::test]
    async fn reports_unsupported_for_nonexistent_compiler() {
        let dir = tempdir().unwrap();
        let mgr = PchManager::new(dir.path().to_path_buf()).unwrap();
        let profile = LanguageProfile {
            label: "Missing".into(),
            compiler_path: "nonexistent-cpp-compiler-xyz".into(),
            runtime_path: None,
            compile_flags: vec!["-std=c++20".into()],
            run_flags: vec![],
        };
        let status = mgr.status(&profile, true).await;
        assert_eq!(status.state, "unsupported");
        assert!(mgr.ensure_pch(&profile).await.is_none());
    }

    #[tokio::test]
    async fn reports_disabled_when_flag_is_off() {
        let dir = tempdir().unwrap();
        let mgr = PchManager::new(dir.path().to_path_buf()).unwrap();
        let profile = LanguageProfile {
            label: "C++".into(),
            compiler_path: "g++".into(),
            runtime_path: None,
            compile_flags: vec![],
            run_flags: vec![],
        };
        let status = mgr.status(&profile, false).await;
        assert_eq!(status.state, "disabled");
    }
}
