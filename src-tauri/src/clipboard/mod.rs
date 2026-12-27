use crate::models::{Language, SubmissionCopyResult};
use regex::Regex;
use std::sync::OnceLock;

#[derive(Debug, Clone, Copy)]
pub struct SubmitCopyOptions {
    pub strip_local_blocks: bool,
    pub java_force_main: bool,
}

impl Default for SubmitCopyOptions {
    fn default() -> Self {
        Self {
            strip_local_blocks: true,
            java_force_main: true,
        }
    }
}

fn package_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^\s*package\s+[A-Za-z0-9_.]+\s*;\s*\r?\n?").expect("regex"))
}

fn java_public_class_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?m)(\bpublic\s+(?:(?:final|abstract|sealed|non-sealed)\s+)*class\s+)([A-Za-z_][A-Za-z0-9_]*)\b")
            .expect("regex")
    })
}

fn ifdef_local_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^\s*#\s*(?:ifdef\s+LOCAL|if\s+defined\s*\(\s*LOCAL\s*\)|if\s+defined\s+LOCAL)\b")
            .expect("regex")
    })
}

fn any_pp_if_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\s*#\s*(?:if|ifdef|ifndef)\b").expect("regex"))
}

fn pp_else_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\s*#\s*else\b").expect("regex"))
}

fn pp_endif_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\s*#\s*endif\b").expect("regex"))
}

pub fn prepare_submission_code(
    language: Language,
    code: &str,
    opts: SubmitCopyOptions,
) -> SubmissionCopyResult {
    let mut working = code.replace("\r\n", "\n");
    let mut stripped_blocks = 0usize;

    if opts.strip_local_blocks {
        let marker = match language {
            Language::Python => "#",
            Language::Cpp | Language::Java => "//",
        };
        let (after_markers, marker_count) = strip_marker_blocks(&working, marker);
        working = after_markers;
        stripped_blocks += marker_count;

        if language == Language::Cpp {
            let (after_ifdef, ifdef_count) = strip_cpp_ifdef_local(&working);
            working = after_ifdef;
            stripped_blocks += ifdef_count;
        }
    }

    let mut renamed_java_class: Option<String> = None;
    let mut java_constructor_warning = false;

    if language == Language::Java {
        working = package_regex().replace_all(&working, "").to_string();

        if opts.java_force_main {
            let found = java_public_class_regex().captures(&working).and_then(|cap| {
                let prefix = cap.get(1)?.as_str().to_string();
                let name = cap.get(2)?.as_str().to_string();
                Some((prefix, name))
            });
            if let Some((prefix, name)) = found {
                if !name.is_empty() && name != "Main" {
                    let ctor_re = Regex::new(&format!(r"\b{}\s*\(", regex::escape(&name))).ok();
                    if let Some(re) = ctor_re {
                        java_constructor_warning = re.is_match(&working);
                    }
                    working = java_public_class_regex()
                        .replace(&working, format!("{prefix}Main"))
                        .to_string();
                    renamed_java_class = Some(name);
                }
            }
        }
    }

    working = collapse_excess_blank_lines(&working);
    let char_count = working.chars().count();

    SubmissionCopyResult {
        code: working,
        stripped_blocks,
        renamed_java_class,
        java_constructor_warning,
        char_count,
    }
}

fn strip_marker_blocks(code: &str, comment_prefix: &str) -> (String, usize) {
    let start_tag = format!("{comment_prefix} @local-start");
    let end_tag = format!("{comment_prefix} @local-end");
    let mut out = Vec::new();
    let mut skipping = false;
    let mut count = 0usize;

    for line in code.lines() {
        let trimmed = line.trim();
        if !skipping && trimmed.starts_with(&start_tag) {
            skipping = true;
            count += 1;
            continue;
        }
        if skipping {
            if trimmed.starts_with(&end_tag) {
                skipping = false;
            }
            continue;
        }
        out.push(line);
    }

    let mut joined = out.join("\n");
    if code.ends_with('\n') && !joined.is_empty() {
        joined.push('\n');
    }
    (joined, count)
}

fn strip_cpp_ifdef_local(code: &str) -> (String, usize) {
    #[derive(Clone, Copy, PartialEq, Eq)]
    enum LocalFrameState {
        SkippingThen,
        KeepingElse,
    }

    let is_skipping = |stack: &[(usize, LocalFrameState)]| -> bool {
        stack.iter().any(|(_, s)| *s == LocalFrameState::SkippingThen)
    };

    let mut out = Vec::new();
    let mut local_stack: Vec<(usize, LocalFrameState)> = Vec::new();
    let mut depth: usize = 0;
    let mut count: usize = 0;

    for line in code.lines() {
        if ifdef_local_regex().is_match(line) {
            depth += 1;
            local_stack.push((depth, LocalFrameState::SkippingThen));
            count += 1;
            continue;
        }

        if any_pp_if_regex().is_match(line) {
            depth += 1;
            if !is_skipping(&local_stack) {
                out.push(line);
            }
            continue;
        }

        if pp_else_regex().is_match(line) {
            if let Some((d, state)) = local_stack.last_mut() {
                if *d == depth && *state == LocalFrameState::SkippingThen {
                    *state = LocalFrameState::KeepingElse;
                    continue;
                }
            }
            if !is_skipping(&local_stack) {
                out.push(line);
            }
            continue;
        }

        if pp_endif_regex().is_match(line) {
            if let Some((d, _)) = local_stack.last() {
                if *d == depth {
                    local_stack.pop();
                    depth = depth.saturating_sub(1);
                    continue;
                }
            }
            let skip = is_skipping(&local_stack);
            depth = depth.saturating_sub(1);
            if !skip {
                out.push(line);
            }
            continue;
        }

        if !is_skipping(&local_stack) {
            out.push(line);
        }
    }

    let mut joined = out.join("\n");
    if code.ends_with('\n') && !joined.is_empty() {
        joined.push('\n');
    }
    (joined, count)
}

fn collapse_excess_blank_lines(code: &str) -> String {
    let mut out = Vec::new();
    let mut blank_run = 0usize;
    for line in code.lines() {
        if line.trim().is_empty() {
            blank_run += 1;
            if blank_run <= 2 {
                out.push("");
            }
        } else {
            blank_run = 0;
            out.push(line);
        }
    }
    let mut joined = out.join("\n");
    if code.ends_with('\n') && !joined.is_empty() {
        joined.push('\n');
    }
    joined
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_cpp_ifdef_local_including_nested_and_keeps_else() {
        let src = r#"#include <iostream>
#ifdef LOCAL
#ifdef VERBOSE
#define dbg(x) std::cerr << x << '\n'
#endif
#else
#define dbg(x)
#endif
int main() {
    // @local-start
    freopen("in.txt", "r", stdin);
    // @local-end
    std::cout << 42 << '\n';
}
"#;
        let res = prepare_submission_code(Language::Cpp, src, SubmitCopyOptions::default());
        assert_eq!(res.stripped_blocks, 2);
        assert!(!res.code.contains("VERBOSE"));
        assert!(!res.code.contains("freopen"));
        assert!(res.code.contains("#define dbg(x)"));
        assert!(res.code.contains("std::cout << 42"));
    }

    #[test]
    fn strips_python_local_markers() {
        let src = "import sys\n# @local-start\nprint('debug', file=sys.stderr)\n# @local-end\nprint(1)\n";
        let res = prepare_submission_code(Language::Python, src, SubmitCopyOptions::default());
        assert_eq!(res.stripped_blocks, 1);
        assert!(!res.code.contains("debug"));
        assert!(res.code.contains("print(1)"));
    }

    #[test]
    fn prepares_java_submission_strips_package_and_renames_to_main() {
        let src = "package boj.p1000;\nimport java.util.*;\npublic class Solution {\n  Solution() {}\n  public static void main(String[] args) {}\n}\n";
        let res = prepare_submission_code(Language::Java, src, SubmitCopyOptions::default());
        assert!(!res.code.contains("package boj.p1000;"));
        assert!(res.code.contains("public class Main {"));
        assert_eq!(res.renamed_java_class.as_deref(), Some("Solution"));
        assert!(res.java_constructor_warning);
    }
}
