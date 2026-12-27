use crate::models::{CheckerMode, DiffLine, DiffOp, PreviewText};
use similar::{ChangeTag, TextDiff};

pub const PREVIEW_LIMIT_BYTES: usize = 64 * 1024;
pub const DIFF_MAX_LINES: usize = 1500;

pub fn truncate_preview(raw: &str, max_bytes: usize) -> PreviewText {
    let total_bytes = raw.len();
    if total_bytes <= max_bytes {
        return PreviewText {
            text: raw.to_string(),
            truncated: false,
            total_bytes,
        };
    }

    let mut end = max_bytes;
    while end > 0 && !raw.is_char_boundary(end) {
        end -= 1;
    }

    PreviewText {
        text: raw[..end].to_string(),
        truncated: true,
        total_bytes,
    }
}

pub fn evaluate_output(expected: &str, actual: &str, mode: &CheckerMode) -> bool {
    match mode {
        CheckerMode::TokenIgnoreWhitespace => {
            let mut exp_tokens = expected.split_whitespace();
            let mut act_tokens = actual.split_whitespace();
            loop {
                match (exp_tokens.next(), act_tokens.next()) {
                    (Some(e), Some(a)) if e == a => continue,
                    (None, None) => return true,
                    _ => return false,
                }
            }
        }
        CheckerMode::FloatingPoint { epsilon } => {
            let eps = epsilon.abs();
            let mut exp_tokens = expected.split_whitespace();
            let mut act_tokens = actual.split_whitespace();
            loop {
                match (exp_tokens.next(), act_tokens.next()) {
                    (Some(e), Some(a)) => {
                        if !tokens_match_float(e, a, eps) {
                            return false;
                        }
                    }
                    (None, None) => return true,
                    _ => return false,
                }
            }
        }
        CheckerMode::Exact => {
            normalize_newlines(expected) == normalize_newlines(actual)
        }
    }
}

fn tokens_match_float(expected: &str, actual: &str, epsilon: f64) -> bool {
    if expected == actual {
        return true;
    }
    match (expected.parse::<f64>(), actual.parse::<f64>()) {
        (Ok(e), Ok(a)) if e.is_finite() && a.is_finite() => {
            let diff = (e - a).abs();
            let scale = e.abs().max(a.abs()).max(1.0);
            diff <= epsilon * scale
        }
        _ => false,
    }
}

fn normalize_newlines(s: &str) -> String {
    s.replace("\r\n", "\n")
}

pub fn build_diff(expected: &str, actual: &str, max_lines: usize) -> Vec<DiffLine> {
    let exp_norm = normalize_newlines(expected);
    let act_norm = normalize_newlines(actual);
    let diff = TextDiff::from_lines(&exp_norm, &act_norm);
    let mut lines = Vec::new();
    let mut old_idx: usize = 1;
    let mut new_idx: usize = 1;

    for change in diff.iter_all_changes() {
        if lines.len() >= max_lines {
            break;
        }
        let content = change.value().trim_end_matches('\n').to_string();
        match change.tag() {
            ChangeTag::Equal => {
                lines.push(DiffLine {
                    op: DiffOp::Equal,
                    old_line: Some(old_idx),
                    new_line: Some(new_idx),
                    content,
                });
                old_idx += 1;
                new_idx += 1;
            }
            ChangeTag::Delete => {
                lines.push(DiffLine {
                    op: DiffOp::Delete,
                    old_line: Some(old_idx),
                    new_line: None,
                    content,
                });
                old_idx += 1;
            }
            ChangeTag::Insert => {
                lines.push(DiffLine {
                    op: DiffOp::Insert,
                    old_line: None,
                    new_line: Some(new_idx),
                    content,
                });
                new_idx += 1;
            }
        }
    }

    lines
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_checker_ignores_trailing_whitespace_and_newlines() {
        assert!(evaluate_output(
            "1 2 3\n4 5\n",
            "  1   2\t3 \r\n 4 5   ",
            &CheckerMode::TokenIgnoreWhitespace
        ));
        assert!(!evaluate_output(
            "1 2 3",
            "1 2 4",
            &CheckerMode::TokenIgnoreWhitespace
        ));
    }

    #[test]
    fn floating_point_checker_handles_absolute_and_relative_error() {
        let mode = CheckerMode::FloatingPoint { epsilon: 1e-6 };
        assert!(evaluate_output("3.1415926", "3.141593", &mode));
        assert!(evaluate_output("1000000.0", "1000000.5", &mode));
        assert!(!evaluate_output("3.14", "3.15", &mode));
        assert!(evaluate_output("YES 0.5000001", "YES 0.5", &mode));
        assert!(!evaluate_output("YES 0.5", "NO 0.5", &mode));
    }

    #[test]
    fn preview_truncation_respects_utf8_boundaries() {
        let korean = "가나다라마바사"; // 21 bytes (3 bytes per char)
        let preview = truncate_preview(korean, 7);
        assert!(preview.truncated);
        assert_eq!(preview.total_bytes, 21);
        assert_eq!(preview.text, "가나");
    }

    #[test]
    fn diff_builds_expected_operations() {
        let diff = build_diff("a\nb\nc\n", "a\nx\nc\n", 100);
        assert_eq!(diff.len(), 4);
        assert_eq!(diff[0].op, DiffOp::Equal);
        assert_eq!(diff[1].op, DiffOp::Delete);
        assert_eq!(diff[2].op, DiffOp::Insert);
        assert_eq!(diff[3].op, DiffOp::Equal);
    }
}
