use crate::models::{Diagnostic, DiagnosticSeverity, Language};
use regex::Regex;
use std::sync::OnceLock;

fn cpp_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?m)^.+?:(\d+):(?:(\d+):)?\s*(fatal error|error|warning|note):\s*(.+)$")
            .expect("valid cpp diagnostic regex")
    })
}

fn java_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?m)^.+?\.java:(\d+):\s*(error|warning):\s*(.+)$")
            .expect("valid java diagnostic regex")
    })
}

fn python_file_line_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"File ".*?", line (\d+)"#).expect("valid python line regex")
    })
}

pub fn parse_diagnostics(language: Language, stderr: &str) -> Vec<Diagnostic> {
    match language {
        Language::Cpp => parse_cpp(stderr),
        Language::Java => parse_java(stderr),
        Language::Python => parse_python(stderr),
    }
}

fn parse_cpp(stderr: &str) -> Vec<Diagnostic> {
    cpp_regex()
        .captures_iter(stderr)
        .filter_map(|cap| {
            let line = cap.get(1)?.as_str().parse::<u32>().ok()?;
            let column = cap.get(2).and_then(|m| m.as_str().parse::<u32>().ok());
            let severity = match cap.get(3)?.as_str() {
                "warning" => DiagnosticSeverity::Warning,
                "note" => DiagnosticSeverity::Info,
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

fn parse_java(stderr: &str) -> Vec<Diagnostic> {
    java_regex()
        .captures_iter(stderr)
        .filter_map(|cap| {
            let line = cap.get(1)?.as_str().parse::<u32>().ok()?;
            let severity = match cap.get(2)?.as_str() {
                "warning" => DiagnosticSeverity::Warning,
                _ => DiagnosticSeverity::Error,
            };
            let message = cap.get(3)?.as_str().trim().to_string();
            Some(Diagnostic {
                line,
                column: None,
                end_line: None,
                end_column: None,
                severity,
                message,
            })
        })
        .collect()
}

fn parse_python(stderr: &str) -> Vec<Diagnostic> {
    let lines: Vec<&str> = stderr.lines().collect();
    let error_msg = lines
        .iter()
        .rev()
        .find(|line| !line.trim().is_empty())
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| "Python error".to_string());

    let mut last_line_num: Option<u32> = None;
    for cap in python_file_line_regex().captures_iter(stderr) {
        if let Some(num) = cap.get(1).and_then(|m| m.as_str().parse::<u32>().ok()) {
            last_line_num = Some(num);
        }
    }

    match last_line_num {
        Some(line) => vec![Diagnostic {
            line,
            column: None,
            end_line: None,
            end_column: None,
            severity: DiagnosticSeverity::Error,
            message: error_msg,
        }],
        None => vec![],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_gcc_and_clang_errors() {
        let stderr = "\
/tmp/work/main.cpp:12:15: error: expected ';' before '}' token
/tmp/work/main.cpp:8:9: warning: unused variable 'x' [-Wunused-variable]
/tmp/work/main.cpp:1:10: fatal error: missing.h: No such file or directory
";
        let diags = parse_diagnostics(Language::Cpp, stderr);
        assert_eq!(diags.len(), 3);
        assert_eq!(diags[0].line, 12);
        assert_eq!(diags[0].column, Some(15));
        assert_eq!(diags[0].severity, DiagnosticSeverity::Error);
        assert_eq!(diags[1].severity, DiagnosticSeverity::Warning);
        assert_eq!(diags[2].severity, DiagnosticSeverity::Error);
    }

    #[test]
    fn parses_javac_errors() {
        let stderr = "\
/tmp/work/Main.java:7: error: ';' expected
        int x = 10
                  ^
1 error
";
        let diags = parse_diagnostics(Language::Java, stderr);
        assert_eq!(diags.len(), 1);
        assert_eq!(diags[0].line, 7);
        assert_eq!(diags[0].severity, DiagnosticSeverity::Error);
        assert_eq!(diags[0].message, "';' expected");
    }

    #[test]
    fn parses_python_syntax_and_runtime_errors() {
        let stderr = r#"  File "/tmp/work/main.py", line 4
    if x == 1
             ^
SyntaxError: expected ':'
"#;
        let diags = parse_diagnostics(Language::Python, stderr);
        assert_eq!(diags.len(), 1);
        assert_eq!(diags[0].line, 4);
        assert_eq!(diags[0].message, "SyntaxError: expected ':'");
    }
}
