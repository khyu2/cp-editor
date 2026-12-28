pub mod cache;
pub mod pch;

use crate::compiler::cache::BuildCache;
use crate::compiler::pch::PchManager;
use crate::error::{AppError, AppResult};
use crate::models::{BuildCacheStats, CompileOutcome, Language, LanguageProfile, PchStatusInfo};
use crate::toolchain::diagnostics::parse_diagnostics;
use regex::Regex;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Instant;
use tokio::process::Command;
use uuid::Uuid;

pub struct TempWorkDir {
    path: PathBuf,
}

impl TempWorkDir {
    pub fn create(prefix: &str) -> AppResult<Self> {
        let path = std::env::temp_dir().join(format!("cp-editor-{prefix}-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&path)?;
        Ok(Self { path })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempWorkDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

pub enum ArtifactStorage {
    Ephemeral(TempWorkDir),
    Cached(PathBuf),
}

pub struct CompiledArtifact {
    pub _storage: ArtifactStorage,
    pub command: String,
    pub args: Vec<String>,
    pub cwd: PathBuf,
}

#[derive(Debug, Clone, Copy)]
pub struct CompileOptions {
    pub memory_limit_mb: u64,
    pub use_cache: bool,
    pub use_pch: bool,
}

impl Default for CompileOptions {
    fn default() -> Self {
        Self {
            memory_limit_mb: 512,
            use_cache: true,
            use_pch: true,
        }
    }
}

#[derive(Clone)]
pub struct CompilerService {
    cache: BuildCache,
    pch: PchManager,
}

impl CompilerService {
    pub fn new(cache_root: PathBuf) -> AppResult<Self> {
        let build_cache = BuildCache::new(cache_root.join("build-cache"))?;
        let pch = PchManager::new(cache_root.join("pch"))?;
        Ok(Self {
            cache: build_cache,
            pch,
        })
    }

    pub fn default_cache_root() -> PathBuf {
        dirs::cache_dir()
            .unwrap_or_else(std::env::temp_dir)
            .join("cp-editor")
    }

    pub fn cache_stats(&self) -> BuildCacheStats {
        self.cache.stats()
    }

    pub fn clear_all_caches(&self) -> AppResult<()> {
        self.cache.clear()?;
        self.pch.clear()?;
        Ok(())
    }

    pub async fn pch_status(&self, profile: &LanguageProfile, enabled: bool) -> PchStatusInfo {
        self.pch.status(profile, enabled).await
    }

    pub async fn cached_pch_flags(
        &self,
        code: &str,
        profile: &LanguageProfile,
        enabled: bool,
    ) -> Vec<String> {
        if !enabled || !PchManager::code_uses_bits_stdcpp(code) {
            return vec![];
        }
        self.pch
            .get_cached_pch(profile)
            .await
            .map(|art| art.extra_flags)
            .unwrap_or_default()
    }

    pub async fn compile(
        &self,
        language: Language,
        code: &str,
        profile: &LanguageProfile,
        options: CompileOptions,
    ) -> AppResult<(CompileOutcome, Option<CompiledArtifact>)> {
        match language {
            Language::Cpp => self.compile_cpp(code, profile, options).await,
            Language::Python => self.compile_python(code, profile, options).await,
            Language::Java => self.compile_java(code, profile, options).await,
        }
    }

    async fn compile_cpp(
        &self,
        code: &str,
        profile: &LanguageProfile,
        options: CompileOptions,
    ) -> AppResult<(CompileOutcome, Option<CompiledArtifact>)> {
        let bin_name = if cfg!(windows) { "main.exe" } else { "main" };

        let pch_art = if options.use_pch && PchManager::code_uses_bits_stdcpp(code) {
            self.pch.ensure_pch(profile).await
        } else {
            None
        };
        let pch_used = pch_art.is_some();

        if options.use_cache {
            let fp = self.cache.compiler_fingerprint(&profile.compiler_path).await;
            let key = self.cache.compute_key(
                Language::Cpp,
                &profile.compiler_path,
                &fp,
                &profile.compile_flags,
                pch_art.as_ref().map(|p| p.key.as_str()),
                code,
            );
            let dir = self.cache.entry_dir(&key);
            let bin_path = dir.join(bin_name);
            if bin_path.exists() {
                self.cache.touch_entry(&dir);
                return Ok((
                    CompileOutcome {
                        success: true,
                        elapsed_ms: 0,
                        stderr: String::new(),
                        diagnostics: vec![],
                        cache_hit: true,
                        pch_used,
                    },
                    Some(CompiledArtifact {
                        _storage: ArtifactStorage::Cached(dir.clone()),
                        command: bin_path.to_string_lossy().to_string(),
                        args: profile.run_flags.clone(),
                        cwd: dir,
                    }),
                ));
            }
            return self
                .build_cpp_into_cached(code, profile, &dir, bin_name, pch_art.as_ref())
                .await;
        }

        let work_dir = TempWorkDir::create("cpp")?;
        let dir = work_dir.path().to_path_buf();
        let (outcome, bin_path) =
            run_cpp_compiler(code, profile, &dir, bin_name, pch_art.as_ref()).await?;
        if !outcome.success {
            return Ok((outcome, None));
        }
        Ok((
            outcome,
            Some(CompiledArtifact {
                _storage: ArtifactStorage::Ephemeral(work_dir),
                command: bin_path.to_string_lossy().to_string(),
                args: profile.run_flags.clone(),
                cwd: dir,
            }),
        ))
    }

    async fn build_cpp_into_cached(
        &self,
        code: &str,
        profile: &LanguageProfile,
        cache_dir: &Path,
        bin_name: &str,
        pch_art: Option<&pch::PchArtifact>,
    ) -> AppResult<(CompileOutcome, Option<CompiledArtifact>)> {
        let staging = TempWorkDir::create("cpp-stage")?;
        let (outcome, staged_bin) =
            run_cpp_compiler(code, profile, staging.path(), bin_name, pch_art).await?;
        if !outcome.success {
            return Ok((outcome, None));
        }

        tokio::fs::create_dir_all(cache_dir).await?;
        let final_bin = cache_dir.join(bin_name);
        if tokio::fs::rename(&staged_bin, &final_bin).await.is_err() {
            tokio::fs::copy(&staged_bin, &final_bin).await?;
        }
        self.cache.touch_entry(cache_dir);
        self.cache.prune();

        Ok((
            outcome,
            Some(CompiledArtifact {
                _storage: ArtifactStorage::Cached(cache_dir.to_path_buf()),
                command: final_bin.to_string_lossy().to_string(),
                args: profile.run_flags.clone(),
                cwd: cache_dir.to_path_buf(),
            }),
        ))
    }

    async fn compile_python(
        &self,
        code: &str,
        profile: &LanguageProfile,
        options: CompileOptions,
    ) -> AppResult<(CompileOutcome, Option<CompiledArtifact>)> {
        let python_bin = profile
            .runtime_path
            .as_deref()
            .unwrap_or(&profile.compiler_path);

        if options.use_cache {
            let fp = self.cache.compiler_fingerprint(python_bin).await;
            let key = self.cache.compute_key(
                Language::Python,
                python_bin,
                &fp,
                &profile.run_flags,
                None,
                code,
            );
            let dir = self.cache.entry_dir(&key);
            let src_path = dir.join("main.py");
            let verified_marker = dir.join(".verified");
            if src_path.exists() && verified_marker.exists() {
                self.cache.touch_entry(&dir);
                let mut args = profile.run_flags.clone();
                args.push(src_path.to_string_lossy().to_string());
                return Ok((
                    CompileOutcome {
                        success: true,
                        elapsed_ms: 0,
                        stderr: String::new(),
                        diagnostics: vec![],
                        cache_hit: true,
                        pch_used: false,
                    },
                    Some(CompiledArtifact {
                        _storage: ArtifactStorage::Cached(dir.clone()),
                        command: python_bin.to_string(),
                        args,
                        cwd: dir,
                    }),
                ));
            }

            let staging = TempWorkDir::create("py-stage")?;
            let staged_src = staging.path().join("main.py");
            tokio::fs::write(&staged_src, code).await?;
            let outcome = verify_python_syntax(python_bin, &staged_src, staging.path()).await?;
            if !outcome.success {
                return Ok((outcome, None));
            }

            tokio::fs::create_dir_all(&dir).await?;
            tokio::fs::write(&src_path, code).await?;
            tokio::fs::write(&verified_marker, b"1").await?;
            self.cache.touch_entry(&dir);
            self.cache.prune();

            let mut args = profile.run_flags.clone();
            args.push(src_path.to_string_lossy().to_string());
            return Ok((
                outcome,
                Some(CompiledArtifact {
                    _storage: ArtifactStorage::Cached(dir.clone()),
                    command: python_bin.to_string(),
                    args,
                    cwd: dir,
                }),
            ));
        }

        let work_dir = TempWorkDir::create("py")?;
        let src_path = work_dir.path().join("main.py");
        tokio::fs::write(&src_path, code).await?;
        let outcome = verify_python_syntax(python_bin, &src_path, work_dir.path()).await?;
        if !outcome.success {
            return Ok((outcome, None));
        }
        let mut args = profile.run_flags.clone();
        args.push(src_path.to_string_lossy().to_string());
        let cwd = work_dir.path().to_path_buf();
        Ok((
            outcome,
            Some(CompiledArtifact {
                _storage: ArtifactStorage::Ephemeral(work_dir),
                command: python_bin.to_string(),
                args,
                cwd,
            }),
        ))
    }

    async fn compile_java(
        &self,
        code: &str,
        profile: &LanguageProfile,
        options: CompileOptions,
    ) -> AppResult<(CompileOutcome, Option<CompiledArtifact>)> {
        let (class_name, cleaned_source) = prepare_java_source(code);
        let java_bin = profile.runtime_path.as_deref().unwrap_or("java");

        if options.use_cache {
            let fp = self.cache.compiler_fingerprint(&profile.compiler_path).await;
            let key = self.cache.compute_key(
                Language::Java,
                &profile.compiler_path,
                &fp,
                &profile.compile_flags,
                None,
                &cleaned_source,
            );
            let dir = self.cache.entry_dir(&key);
            let class_file = dir.join(format!("{class_name}.class"));
            if class_file.exists() {
                self.cache.touch_entry(&dir);
                let args = build_java_run_args(profile, options.memory_limit_mb, &dir, &class_name);
                return Ok((
                    CompileOutcome {
                        success: true,
                        elapsed_ms: 0,
                        stderr: String::new(),
                        diagnostics: vec![],
                        cache_hit: true,
                        pch_used: false,
                    },
                    Some(CompiledArtifact {
                        _storage: ArtifactStorage::Cached(dir.clone()),
                        command: java_bin.to_string(),
                        args,
                        cwd: dir,
                    }),
                ));
            }

            let staging = TempWorkDir::create("java-stage")?;
            let outcome =
                run_javac(&cleaned_source, &class_name, profile, staging.path()).await?;
            if !outcome.success {
                return Ok((outcome, None));
            }

            tokio::fs::create_dir_all(&dir).await?;
            copy_class_files(staging.path(), &dir).await?;
            self.cache.touch_entry(&dir);
            self.cache.prune();

            let args = build_java_run_args(profile, options.memory_limit_mb, &dir, &class_name);
            return Ok((
                outcome,
                Some(CompiledArtifact {
                    _storage: ArtifactStorage::Cached(dir.clone()),
                    command: java_bin.to_string(),
                    args,
                    cwd: dir,
                }),
            ));
        }

        let work_dir = TempWorkDir::create("java")?;
        let outcome = run_javac(&cleaned_source, &class_name, profile, work_dir.path()).await?;
        if !outcome.success {
            return Ok((outcome, None));
        }
        let cwd = work_dir.path().to_path_buf();
        let args = build_java_run_args(profile, options.memory_limit_mb, &cwd, &class_name);
        Ok((
            outcome,
            Some(CompiledArtifact {
                _storage: ArtifactStorage::Ephemeral(work_dir),
                command: java_bin.to_string(),
                args,
                cwd,
            }),
        ))
    }
}

async fn run_cpp_compiler(
    code: &str,
    profile: &LanguageProfile,
    dir: &Path,
    bin_name: &str,
    pch_art: Option<&pch::PchArtifact>,
) -> AppResult<(CompileOutcome, PathBuf)> {
    let src_path = dir.join("main.cpp");
    let bin_path = dir.join(bin_name);
    tokio::fs::write(&src_path, code).await?;

    let started = Instant::now();
    let mut cmd = new_command(&profile.compiler_path);
    if let Some(pch) = pch_art {
        cmd.args(&pch.extra_flags);
    }
    let output = cmd
        .args(&profile.compile_flags)
        .arg(&src_path)
        .arg("-o")
        .arg(&bin_path)
        .current_dir(dir)
        .output()
        .await
        .map_err(|e| {
            AppError::Toolchain(format!(
                "Failed to spawn C++ compiler '{}': {e}",
                profile.compiler_path
            ))
        })?;

    let elapsed_ms = started.elapsed().as_millis() as u64;
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    let diagnostics = parse_diagnostics(Language::Cpp, &stderr);
    let success = output.status.success();

    Ok((
        CompileOutcome {
            success,
            elapsed_ms,
            stderr,
            diagnostics,
            cache_hit: false,
            pch_used: pch_art.is_some(),
        },
        bin_path,
    ))
}

async fn verify_python_syntax(
    python_bin: &str,
    src_path: &Path,
    cwd: &Path,
) -> AppResult<CompileOutcome> {
    let started = Instant::now();
    let output = new_command(python_bin)
        .arg("-m")
        .arg("py_compile")
        .arg(src_path)
        .current_dir(cwd)
        .output()
        .await
        .map_err(|e| {
            AppError::Toolchain(format!("Failed to spawn Python runtime '{python_bin}': {e}"))
        })?;

    let elapsed_ms = started.elapsed().as_millis() as u64;
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    let diagnostics = parse_diagnostics(Language::Python, &stderr);
    Ok(CompileOutcome {
        success: output.status.success(),
        elapsed_ms,
        stderr,
        diagnostics,
        cache_hit: false,
        pch_used: false,
    })
}

async fn run_javac(
    cleaned_source: &str,
    class_name: &str,
    profile: &LanguageProfile,
    dir: &Path,
) -> AppResult<CompileOutcome> {
    let src_path = dir.join(format!("{class_name}.java"));
    tokio::fs::write(&src_path, cleaned_source).await?;

    let started = Instant::now();
    let output = new_command(&profile.compiler_path)
        .args(&profile.compile_flags)
        .arg(&src_path)
        .current_dir(dir)
        .output()
        .await
        .map_err(|e| {
            AppError::Toolchain(format!(
                "Failed to spawn Java compiler '{}': {e}",
                profile.compiler_path
            ))
        })?;

    let elapsed_ms = started.elapsed().as_millis() as u64;
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    let diagnostics = parse_diagnostics(Language::Java, &stderr);
    Ok(CompileOutcome {
        success: output.status.success(),
        elapsed_ms,
        stderr,
        diagnostics,
        cache_hit: false,
        pch_used: false,
    })
}

pub(crate) fn new_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

async fn copy_class_files(from: &Path, to: &Path) -> AppResult<()> {
    let mut rd = tokio::fs::read_dir(from).await?;
    while let Some(entry) = rd.next_entry().await? {
        let p = entry.path();
        if p.extension().and_then(|e| e.to_str()) == Some("class") {
            if let Some(name) = p.file_name() {
                let dest = to.join(name);
                if tokio::fs::rename(&p, &dest).await.is_err() {
                    tokio::fs::copy(&p, &dest).await?;
                }
            }
        }
    }
    Ok(())
}

fn build_java_run_args(
    profile: &LanguageProfile,
    memory_limit_mb: u64,
    dir: &Path,
    class_name: &str,
) -> Vec<String> {
    let mut args = profile.run_flags.clone();
    let has_xmx = args.iter().any(|a| a.starts_with("-Xmx"));
    if !has_xmx && memory_limit_mb > 0 {
        args.push(format!("-Xmx{}m", memory_limit_mb.clamp(64, 4096)));
    }
    args.push("-cp".into());
    args.push(dir.to_string_lossy().to_string());
    args.push(class_name.to_string());
    args
}

fn package_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^\s*package\s+[A-Za-z0-9_.]+\s*;\s*$").expect("valid regex"))
}

fn public_class_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?m)\bpublic\s+(?:(?:final|abstract|sealed|non-sealed)\s+)*class\s+([A-Za-z_][A-Za-z0-9_]*)\b")
            .expect("valid regex")
    })
}

pub fn prepare_java_source(code: &str) -> (String, String) {
    let without_package = package_regex().replace_all(code, "").to_string();
    let class_name = public_class_regex()
        .captures(&without_package)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
        .unwrap_or_else(|| "Main".to_string());
    (class_name, without_package)
}

pub async fn compile_source(
    language: Language,
    code: &str,
    profile: &LanguageProfile,
    memory_limit_mb: u64,
) -> AppResult<(CompileOutcome, Option<CompiledArtifact>)> {
    let service = CompilerService::new(CompilerService::default_cache_root())?;
    service
        .compile(
            language,
            code,
            profile,
            CompileOptions {
                memory_limit_mb,
                use_cache: false,
                use_pch: false,
            },
        )
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::toolchain::detect::detect_toolchains;
    use tempfile::tempdir;

    #[test]
    fn strips_java_package_and_detects_public_class() {
        let src = "package boj.p1000;\n\nimport java.util.*;\npublic final class Solution {\n  public static void main(String[] args) {}\n}\n";
        let (name, cleaned) = prepare_java_source(src);
        assert_eq!(name, "Solution");
        assert!(!cleaned.contains("package boj.p1000;"));
    }

    #[test]
    fn defaults_java_class_name_to_main() {
        let src = "class Helper {}\n";
        let (name, _) = prepare_java_source(src);
        assert_eq!(name, "Main");
    }

    #[tokio::test]
    async fn caches_compiled_artifacts_across_identical_builds() {
        let dir = tempdir().unwrap();
        let service = CompilerService::new(dir.path().to_path_buf()).unwrap();
        let detected = detect_toolchains();
        let py_profile = detected.recommended.get(&Language::Python).unwrap();
        let code = "print(123)\n";
        let opts = CompileOptions {
            memory_limit_mb: 256,
            use_cache: true,
            use_pch: false,
        };

        let (first, art1) = service.compile(Language::Python, code, py_profile, opts).await.unwrap();
        assert!(first.success);
        assert!(!first.cache_hit);
        assert!(art1.is_some());

        let (second, art2) = service.compile(Language::Python, code, py_profile, opts).await.unwrap();
        assert!(second.success);
        assert!(second.cache_hit);
        assert!(art2.is_some());

        if !detected.cpp.is_empty() {
            let cpp_profile = detected.recommended.get(&Language::Cpp).unwrap();
            let cpp_code = "#include <iostream>\nint main(){ std::cout << 1; }\n";
            let (c1, _) = service.compile(Language::Cpp, cpp_code, cpp_profile, opts).await.unwrap();
            assert!(c1.success && !c1.cache_hit);
            let (c2, _) = service.compile(Language::Cpp, cpp_code, cpp_profile, opts).await.unwrap();
            assert!(c2.success && c2.cache_hit);
        }
    }
}
