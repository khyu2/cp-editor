use crate::error::{AppError, AppResult};
use crate::models::{CompileOutcome, Language, LanguageProfile};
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

pub struct CompiledArtifact {
    pub _work_dir: TempWorkDir,
    pub command: String,
    pub args: Vec<String>,
    pub cwd: PathBuf,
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
    match language {
        Language::Cpp => compile_cpp(code, profile).await,
        Language::Python => compile_python(code, profile).await,
        Language::Java => compile_java(code, profile, memory_limit_mb).await,
    }
}

async fn compile_cpp(
    code: &str,
    profile: &LanguageProfile,
) -> AppResult<(CompileOutcome, Option<CompiledArtifact>)> {
    let work_dir = TempWorkDir::create("cpp")?;
    let src_path = work_dir.path().join("main.cpp");
    let bin_name = if cfg!(windows) { "main.exe" } else { "main" };
    let bin_path = work_dir.path().join(bin_name);
    tokio::fs::write(&src_path, code).await?;

    let started = Instant::now();
    let output = Command::new(&profile.compiler_path)
        .args(&profile.compile_flags)
        .arg(&src_path)
        .arg("-o")
        .arg(&bin_path)
        .current_dir(work_dir.path())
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

    let outcome = CompileOutcome {
        success,
        elapsed_ms,
        stderr,
        diagnostics,
    };

    if !success {
        return Ok((outcome, None));
    }

    let cwd = work_dir.path().to_path_buf();
    let artifact = CompiledArtifact {
        _work_dir: work_dir,
        command: bin_path.to_string_lossy().to_string(),
        args: profile.run_flags.clone(),
        cwd,
    };
    Ok((outcome, Some(artifact)))
}

async fn compile_python(
    code: &str,
    profile: &LanguageProfile,
) -> AppResult<(CompileOutcome, Option<CompiledArtifact>)> {
    let work_dir = TempWorkDir::create("py")?;
    let src_path = work_dir.path().join("main.py");
    tokio::fs::write(&src_path, code).await?;

    let python_bin = profile
        .runtime_path
        .as_deref()
        .unwrap_or(&profile.compiler_path);

    let started = Instant::now();
    let output = Command::new(python_bin)
        .arg("-m")
        .arg("py_compile")
        .arg(&src_path)
        .current_dir(work_dir.path())
        .output()
        .await
        .map_err(|e| {
            AppError::Toolchain(format!("Failed to spawn Python runtime '{python_bin}': {e}"))
        })?;

    let elapsed_ms = started.elapsed().as_millis() as u64;
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    let diagnostics = parse_diagnostics(Language::Python, &stderr);
    let success = output.status.success();

    let outcome = CompileOutcome {
        success,
        elapsed_ms,
        stderr,
        diagnostics,
    };

    if !success {
        return Ok((outcome, None));
    }

    let mut args = profile.run_flags.clone();
    args.push(src_path.to_string_lossy().to_string());
    let cwd = work_dir.path().to_path_buf();

    let artifact = CompiledArtifact {
        _work_dir: work_dir,
        command: python_bin.to_string(),
        args,
        cwd,
    };
    Ok((outcome, Some(artifact)))
}

async fn compile_java(
    code: &str,
    profile: &LanguageProfile,
    memory_limit_mb: u64,
) -> AppResult<(CompileOutcome, Option<CompiledArtifact>)> {
    let work_dir = TempWorkDir::create("java")?;
    let (class_name, cleaned_source) = prepare_java_source(code);
    let src_path = work_dir.path().join(format!("{class_name}.java"));
    tokio::fs::write(&src_path, cleaned_source).await?;

    let started = Instant::now();
    let output = Command::new(&profile.compiler_path)
        .args(&profile.compile_flags)
        .arg(&src_path)
        .current_dir(work_dir.path())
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
    let success = output.status.success();

    let outcome = CompileOutcome {
        success,
        elapsed_ms,
        stderr,
        diagnostics,
    };

    if !success {
        return Ok((outcome, None));
    }

    let java_bin = profile.runtime_path.as_deref().unwrap_or("java");
    let mut args = profile.run_flags.clone();
    let has_xmx = args.iter().any(|a| a.starts_with("-Xmx"));
    if !has_xmx && memory_limit_mb > 0 {
        args.push(format!("-Xmx{}m", memory_limit_mb.clamp(64, 4096)));
    }
    args.push("-cp".into());
    args.push(work_dir.path().to_string_lossy().to_string());
    args.push(class_name);

    let cwd = work_dir.path().to_path_buf();
    let artifact = CompiledArtifact {
        _work_dir: work_dir,
        command: java_bin.to_string(),
        args,
        cwd,
    };
    Ok((outcome, Some(artifact)))
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
