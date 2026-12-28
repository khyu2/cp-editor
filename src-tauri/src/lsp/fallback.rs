use crate::compiler::{new_command, TempWorkDir};
use crate::models::{Diagnostic, DiagnosticSeverity, LanguageProfile};
use regex::Regex;
use std::sync::OnceLock;

fn main_cpp_diag_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?m)^(?:.*[\\/])?main\.cpp:(\d+):(?:(\d+):)?\s*(fatal error|error|warning):\s*(.+)$",
        )
        .expect("valid fallback diagnostic regex")
    })
}

pub fn parse_main_cpp_diagnostics(stderr: &str) -> Vec<Diagnostic> {
    main_cpp_diag_regex()
        .captures_iter(stderr)
        .filter_map(|cap| {
            let line = cap.get(1)?.as_str().parse::<u32>().ok()?;
            let column = cap.get(2).and_then(|m| m.as_str().parse::<u32>().ok());
            let severity = match cap.get(3)?.as_str() {
                "warning" => DiagnosticSeverity::Warning,
                _ => DiagnosticSeverity::Error,
            };
            let message = cap.get(4)?.as_str().trim().to_string();
            Some(Diagnostic {
                line,
                column,
                end_line: None,
                end_column: None,
                severity,
                message,
            })
        })
        .collect()
}

pub async fn run_cpp_syntax_check(
    code: &str,
    profile: &LanguageProfile,
    cached_pch_flags: &[String],
) -> Vec<Diagnostic> {
    let Ok(work_dir) = TempWorkDir::create("lint") else {
        return vec![];
    };
    let src_path = work_dir.path().join("main.cpp");
    if tokio::fs::write(&src_path, code).await.is_err() {
        return vec![];
    }

    let mut cmd = new_command(&profile.compiler_path);
    if !cached_pch_flags.is_empty() {
        cmd.args(cached_pch_flags);
    }

    // Filter out flags that interfere with syntax-only checking.
    for flag in &profile.compile_flags {
        if flag == "-o" || flag == "-c" {
            continue;
        }
        cmd.arg(flag);
    }

    cmd.arg("-fsyntax-only")
        .arg("-fno-diagnostics-color")
        .arg(&src_path)
        .current_dir(work_dir.path());

    let output = match tokio::time::timeout(std::time::Duration::from_secs(6), cmd.output()).await {
        Ok(Ok(out)) => out,
        _ => return vec![],
    };

    let stderr = String::from_utf8_lossy(&output.stderr);
    parse_main_cpp_diagnostics(&stderr)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_out_system_header_notes_and_keeps_main_cpp_errors() {
        let stderr = "\
In file included from C:/mingw64/include/c++/16.2.0/vector:66,
                 from C:\\temp\\main.cpp:2:
C:/mingw64/include/c++/16.2.0/bits/stl_vector.h:128:10: note: candidate function not viable
C:\\temp\\main.cpp:7:12: error: expected ';' before 'return'
C:\\temp\\main.cpp:5:9: warning: unused variable 'unused' [-Wunused-variable]
";
        let diags = parse_main_cpp_diagnostics(stderr);
        assert_eq!(diags.len(), 2);
        assert_eq!(diags[0].line, 7);
        assert_eq!(diags[0].column, Some(12));
        assert_eq!(diags[0].severity, DiagnosticSeverity::Error);
        assert_eq!(diags[1].line, 5);
        assert_eq!(diags[1].severity, DiagnosticSeverity::Warning);
    }
}
