use crate::error::AppResult;
use crate::models::{BuildCacheStats, Language};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;
use tokio::process::Command;

const DEFAULT_MAX_ENTRIES: usize = 64;
const DEFAULT_MAX_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Clone)]
pub struct BuildCache {
    root_dir: PathBuf,
    fingerprints: Arc<Mutex<HashMap<String, String>>>,
}

impl BuildCache {
    pub fn new(root_dir: PathBuf) -> AppResult<Self> {
        std::fs::create_dir_all(&root_dir)?;
        Ok(Self {
            root_dir,
            fingerprints: Arc::new(Mutex::new(HashMap::new())),
        })
    }

    pub fn root_dir(&self) -> &Path {
        &self.root_dir
    }

    pub async fn compiler_fingerprint(&self, compiler_path: &str) -> String {
        if let Ok(guard) = self.fingerprints.lock() {
            if let Some(fp) = guard.get(compiler_path) {
                return fp.clone();
            }
        }

        let version_raw = Command::new(compiler_path)
            .arg("--version")
            .output()
            .await
            .ok()
            .map(|o| {
                let mut combined = o.stdout;
                combined.extend_from_slice(&o.stderr);
                String::from_utf8_lossy(&combined).to_string()
            })
            .unwrap_or_default();

        let fp = blake3::hash(version_raw.as_bytes()).to_hex()[..16].to_string();
        if let Ok(mut guard) = self.fingerprints.lock() {
            guard.insert(compiler_path.to_string(), fp.clone());
        }
        fp
    }

    pub fn compute_key(
        &self,
        language: Language,
        compiler_path: &str,
        fingerprint: &str,
        compile_flags: &[String],
        pch_key: Option<&str>,
        code: &str,
    ) -> String {
        let mut hasher = blake3::Hasher::new();
        hasher.update(language.as_str().as_bytes());
        hasher.update(b"\0");
        hasher.update(compiler_path.as_bytes());
        hasher.update(b"\0");
        hasher.update(fingerprint.as_bytes());
        hasher.update(b"\0");
        for flag in compile_flags {
            hasher.update(flag.as_bytes());
            hasher.update(b"\0");
        }
        hasher.update(pch_key.unwrap_or("").as_bytes());
        hasher.update(b"\0");
        hasher.update(code.as_bytes());
        hasher.finalize().to_hex()[..32].to_string()
    }

    pub fn entry_dir(&self, key: &str) -> PathBuf {
        self.root_dir.join(key)
    }

    pub fn touch_entry(&self, dir: &Path) {
        let _ = std::fs::write(dir.join(".last_used"), b"1");
    }

    pub fn prune(&self) {
        self.prune_with_limits(DEFAULT_MAX_ENTRIES, DEFAULT_MAX_BYTES);
    }

    pub fn prune_with_limits(&self, max_entries: usize, max_bytes: u64) {
        let Ok(read_dir) = std::fs::read_dir(&self.root_dir) else {
            return;
        };

        let mut entries: Vec<(PathBuf, SystemTime, u64)> = Vec::new();
        for item in read_dir.flatten() {
            let path = item.path();
            if !path.is_dir() {
                continue;
            }
            let stamp = path
                .join(".last_used")
                .metadata()
                .and_then(|m| m.modified())
                .or_else(|_| item.metadata().and_then(|m| m.modified()))
                .unwrap_or(SystemTime::UNIX_EPOCH);
            let size = dir_size_bytes(&path);
            entries.push((path, stamp, size));
        }

        // Newest first so we can pop oldest entries from the tail.
        entries.sort_by_key(|a| std::cmp::Reverse(a.1));

        let mut total_bytes: u64 = entries.iter().map(|e| e.2).sum();
        while entries.len() > max_entries || total_bytes > max_bytes {
            let Some((old_path, _, old_size)) = entries.pop() else {
                break;
            };
            let _ = std::fs::remove_dir_all(old_path);
            total_bytes = total_bytes.saturating_sub(old_size);
        }
    }

    pub fn stats(&self) -> BuildCacheStats {
        let Ok(read_dir) = std::fs::read_dir(&self.root_dir) else {
            return BuildCacheStats {
                entry_count: 0,
                total_bytes: 0,
            };
        };

        let mut entry_count = 0usize;
        let mut total_bytes = 0u64;
        for item in read_dir.flatten() {
            let path = item.path();
            if path.is_dir() {
                entry_count += 1;
                total_bytes += dir_size_bytes(&path);
            }
        }
        BuildCacheStats {
            entry_count,
            total_bytes,
        }
    }

    pub fn clear(&self) -> AppResult<()> {
        if self.root_dir.exists() {
            for item in std::fs::read_dir(&self.root_dir)? {
                let path = item?.path();
                if path.is_dir() {
                    let _ = std::fs::remove_dir_all(path);
                } else {
                    let _ = std::fs::remove_file(path);
                }
            }
        }
        Ok(())
    }
}

pub fn dir_size_bytes(path: &Path) -> u64 {
    let Ok(rd) = std::fs::read_dir(path) else {
        return 0;
    };
    let mut sum = 0u64;
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            sum += dir_size_bytes(&p);
        } else if let Ok(meta) = entry.metadata() {
            sum += meta.len();
        }
    }
    sum
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn cache_key_changes_when_flags_or_code_change() {
        let dir = tempdir().unwrap();
        let cache = BuildCache::new(dir.path().to_path_buf()).unwrap();
        let flags1 = vec!["-O2".into(), "-std=c++20".into()];
        let flags2 = vec!["-O0".into(), "-std=c++20".into()];

        let k1 = cache.compute_key(Language::Cpp, "g++", "fp1", &flags1, None, "int main(){}");
        let k2 = cache.compute_key(Language::Cpp, "g++", "fp1", &flags1, None, "int main(){}");
        let k3 = cache.compute_key(Language::Cpp, "g++", "fp1", &flags2, None, "int main(){}");
        let k4 = cache.compute_key(Language::Cpp, "g++", "fp1", &flags1, None, "int main(){return 0;}");

        assert_eq!(k1, k2);
        assert_ne!(k1, k3);
        assert_ne!(k1, k4);
    }

    #[test]
    fn prunes_oldest_entries_beyond_limit() {
        let dir = tempdir().unwrap();
        let cache = BuildCache::new(dir.path().to_path_buf()).unwrap();
        for i in 0..4 {
            let p = cache.entry_dir(&format!("entry-{i}"));
            std::fs::create_dir_all(&p).unwrap();
            std::fs::write(p.join("bin"), vec![0u8; 64]).unwrap();
            cache.touch_entry(&p);
            std::thread::sleep(std::time::Duration::from_millis(15));
        }

        cache.prune_with_limits(2, u64::MAX);
        assert_eq!(cache.stats().entry_count, 2);
    }
}
