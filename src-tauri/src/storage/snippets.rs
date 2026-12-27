use crate::error::{AppError, AppResult};
use crate::models::{CodeSnippet, Language, SnippetBundle};
use serde::Deserialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum StringOrVec {
    One(String),
    Many(Vec<String>),
}

impl StringOrVec {
    fn into_vec(self) -> Vec<String> {
        match self {
            StringOrVec::One(s) => vec![s],
            StringOrVec::Many(v) => v,
        }
    }

    fn into_body(self) -> String {
        match self {
            StringOrVec::One(s) => s,
            StringOrVec::Many(v) => v.join("\n"),
        }
    }
}

#[derive(Debug, Deserialize)]
struct RawVsCodeSnippet {
    prefix: StringOrVec,
    body: StringOrVec,
    description: Option<String>,
    scope: Option<String>,
}

/// Strips JSONC `//` line comments, `/* */` block comments, and trailing commas
/// while preserving content inside JSON string literals.
pub fn strip_jsonc(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let len = chars.len();
    let mut no_comments = String::with_capacity(input.len());
    let mut i = 0;
    let mut in_string = false;
    let mut escaped = false;

    while i < len {
        let ch = chars[i];
        if in_string {
            no_comments.push(ch);
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            i += 1;
            continue;
        }

        if ch == '"' {
            in_string = true;
            no_comments.push(ch);
            i += 1;
            continue;
        }

        if ch == '/' && i + 1 < len && chars[i + 1] == '/' {
            i += 2;
            while i < len && chars[i] != '\n' {
                i += 1;
            }
            continue;
        }

        if ch == '/' && i + 1 < len && chars[i + 1] == '*' {
            i += 2;
            while i + 1 < len && !(chars[i] == '*' && chars[i + 1] == '/') {
                i += 1;
            }
            i = (i + 2).min(len);
            continue;
        }

        no_comments.push(ch);
        i += 1;
    }

    strip_trailing_commas(&no_comments)
}

fn strip_trailing_commas(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let len = chars.len();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut in_string = false;
    let mut escaped = false;

    while i < len {
        let ch = chars[i];
        if in_string {
            out.push(ch);
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            i += 1;
            continue;
        }

        if ch == '"' {
            in_string = true;
            out.push(ch);
            i += 1;
            continue;
        }

        if ch == ',' {
            let mut j = i + 1;
            while j < len && chars[j].is_whitespace() {
                j += 1;
            }
            if j < len && (chars[j] == '}' || chars[j] == ']') {
                i += 1;
                continue;
            }
        }

        out.push(ch);
        i += 1;
    }

    out
}

pub fn parse_vscode_snippets(
    raw_jsonc: &str,
    default_scope: Option<Language>,
) -> AppResult<Vec<CodeSnippet>> {
    let cleaned = strip_jsonc(raw_jsonc);
    if cleaned.trim().is_empty() {
        return Ok(vec![]);
    }

    let parsed: HashMap<String, RawVsCodeSnippet> = serde_json::from_str(&cleaned)
        .map_err(|e| AppError::Storage(format!("Invalid VS Code snippets JSON: {e}")))?;

    let mut snippets: Vec<CodeSnippet> = parsed
        .into_iter()
        .filter_map(|(name, raw)| {
            let prefixes: Vec<String> = raw
                .prefix
                .into_vec()
                .into_iter()
                .map(|p| p.trim().to_string())
                .filter(|p| !p.is_empty())
                .collect();
            if prefixes.is_empty() {
                return None;
            }

            let scope = resolve_scope(raw.scope.as_deref(), default_scope);
            Some(CodeSnippet {
                name,
                prefixes,
                body: raw.body.into_body(),
                description: raw.description,
                scope,
            })
        })
        .collect();

    snippets.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(snippets)
}

fn resolve_scope(scope_str: Option<&str>, default_scope: Option<Language>) -> Vec<Language> {
    if let Some(raw) = scope_str {
        let mut langs = Vec::new();
        for token in raw.split(',') {
            let mapped = match token.trim().to_ascii_lowercase().as_str() {
                "cpp" | "c++" | "c" | "cc" => Some(Language::Cpp),
                "python" | "py" => Some(Language::Python),
                "java" => Some(Language::Java),
                _ => None,
            };
            if let Some(l) = mapped {
                if !langs.contains(&l) {
                    langs.push(l);
                }
            }
        }
        if !langs.is_empty() {
            return langs;
        }
    }

    match default_scope {
        Some(lang) => vec![lang],
        None => vec![Language::Cpp, Language::Python, Language::Java],
    }
}

pub fn default_snippet_files() -> [(&'static str, &'static str); 3] {
    [
        (
            "cpp",
            r#"{
  // Built-in CP starter snippets (VS Code .code-snippets format)
  "Fast I/O": {
    "prefix": "fastio",
    "body": [
      "ios::sync_with_stdio(false);",
      "cin.tie(nullptr);",
      "$0"
    ],
    "description": "Disable stdio sync and untie cin"
  },
  "Disjoint Set Union": {
    "prefix": "dsu",
    "body": [
      "struct DSU {",
      "    vector<int> p, sz;",
      "    DSU(int n) : p(n), sz(n, 1) { iota(p.begin(), p.end(), 0); }",
      "    int find(int x) { return p[x] == x ? x : p[x] = find(p[x]); }",
      "    bool unite(int a, int b) {",
      "        a = find(a); b = find(b);",
      "        if (a == b) return false;",
      "        if (sz[a] < sz[b]) swap(a, b);",
      "        p[b] = a; sz[a] += sz[b];",
      "        return true;",
      "    }",
      "};",
      "$0"
    ],
    "description": "Union-Find with path compression and union by size"
  },
  "For Loop": {
    "prefix": "fori",
    "body": [
      "for (int ${1:i} = 0; ${1:i} < ${2:n}; ++${1:i}) {",
      "    $0",
      "}"
    ],
    "description": "Standard 0..n loop"
  }
}
"#,
        ),
        (
            "python",
            r#"{
  "Fast Input": {
    "prefix": "fastio",
    "body": [
      "import sys",
      "input = sys.stdin.readline",
      "$0"
    ],
    "description": "Fast line reader via sys.stdin.readline"
  },
  "Int List Input": {
    "prefix": "ints",
    "body": "list(map(int, input().split()))$0",
    "description": "Read a line of space-separated integers"
  }
}
"#,
        ),
        (
            "java",
            r#"{
  "Fast Reader": {
    "prefix": "fastio",
    "body": [
      "BufferedReader br = new BufferedReader(new InputStreamReader(System.in));",
      "StringTokenizer st = new StringTokenizer(br.readLine());",
      "$0"
    ],
    "description": "BufferedReader + StringTokenizer boilerplate"
  }
}
"#,
        ),
    ]
}

pub fn snippet_key_to_scope(key: &str) -> Option<Language> {
    match key {
        "cpp" => Some(Language::Cpp),
        "python" => Some(Language::Python),
        "java" => Some(Language::Java),
        _ => None,
    }
}

pub fn validate_snippet_key(key: &str) -> AppResult<&str> {
    match key {
        "cpp" | "python" | "java" | "global" => Ok(key),
        _ => Err(AppError::Storage(format!(
            "Unsupported snippet bucket '{key}' (expected cpp, python, java, or global)"
        ))),
    }
}

pub fn load_bundle_from_dir(snippets_dir: &Path) -> AppResult<SnippetBundle> {
    std::fs::create_dir_all(snippets_dir)?;

    for (key, content) in default_snippet_files() {
        let p = snippets_dir.join(format!("{key}.code-snippets"));
        if !p.exists() {
            let _ = std::fs::write(&p, content);
        }
    }

    let mut snippets = Vec::new();
    let mut raw_files = HashMap::new();

    for key in ["cpp", "python", "java", "global"] {
        let path = snippets_dir.join(format!("{key}.code-snippets"));
        if !path.exists() {
            raw_files.insert(key.to_string(), "{\n}\n".to_string());
            continue;
        }
        let raw = std::fs::read_to_string(&path)?;
        raw_files.insert(key.to_string(), raw.clone());
        if let Ok(parsed) = parse_vscode_snippets(&raw, snippet_key_to_scope(key)) {
            snippets.extend(parsed);
        }
    }

    Ok(SnippetBundle {
        snippets,
        raw_files,
    })
}

pub fn snippet_file_path(snippets_dir: &Path, key: &str) -> AppResult<PathBuf> {
    let valid = validate_snippet_key(key)?;
    Ok(snippets_dir.join(format!("{valid}.code-snippets")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn parses_jsonc_with_comments_urls_and_trailing_commas() {
        let jsonc = r#"{
            // Line comment
            /* Block comment */
            "My Snip": {
                "prefix": ["ms", "mysnip",],
                "body": [
                    "// keep comment inside string: https://example.com",
                    "int ${1:x} = 0;$0",
                ],
                "description": "Demo",
            },
        }"#;

        let parsed = parse_vscode_snippets(jsonc, Some(Language::Cpp)).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].prefixes, vec!["ms", "mysnip"]);
        assert!(parsed[0].body.contains("https://example.com"));
        assert_eq!(parsed[0].scope, vec![Language::Cpp]);
    }

    #[test]
    fn seeds_and_loads_default_snippet_bundle() {
        let dir = tempdir().unwrap();
        let bundle = load_bundle_from_dir(dir.path()).unwrap();
        assert!(bundle.snippets.iter().any(|s| s.prefixes.contains(&"dsu".to_string())));
        assert!(bundle.raw_files.contains_key("cpp"));
        assert!(bundle.raw_files.contains_key("python"));
        assert!(bundle.raw_files.contains_key("java"));
    }
}
