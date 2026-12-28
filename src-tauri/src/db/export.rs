use crate::db::types::{ExportProblemsResult, ProblemRecord};
use crate::error::AppResult;
use crate::models::Language;
use std::path::{Path, PathBuf};

fn sanitize_slug(raw: &str, fallback_id: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;

    for ch in raw.trim().chars() {
        let valid = ch.is_alphanumeric() || ('\u{AC00}'..='\u{D7A3}').contains(&ch);
        if valid {
            for lc in ch.to_lowercase() {
                out.push(lc);
            }
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }

    let trimmed = out.trim_matches('-');
    let clipped: String = trimmed.chars().take(64).collect();
    let clipped = clipped.trim_matches('-');
    if clipped.is_empty() {
        format!("problem-{}", &fallback_id[..fallback_id.len().min(8)])
    } else {
        clipped.to_string()
    }
}

fn escape_yaml_str(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

fn source_filename(lang: Language) -> &'static str {
    match lang {
        Language::Cpp => "main.cpp",
        Language::Python => "main.py",
        Language::Java => "Main.java",
    }
}

fn build_note_markdown(record: &ProblemRecord, exported_langs: &[Language]) -> String {
    let mut md = String::new();
    md.push_str("---\n");
    md.push_str(&format!("title: \"{}\"\n", escape_yaml_str(&record.title)));
    md.push_str(&format!("platform: {}\n", record.platform.as_str()));
    if let Some(group) = &record.group_name {
        if !group.trim().is_empty() {
            md.push_str(&format!("group: \"{}\"\n", escape_yaml_str(group)));
        }
    }
    if let Some(url) = &record.url {
        if !url.trim().is_empty() {
            md.push_str(&format!("url: \"{}\"\n", escape_yaml_str(url)));
        }
    }
    md.push_str(&format!("status: {}\n", record.status.as_str()));
    if let Some(diff) = &record.difficulty {
        if !diff.trim().is_empty() {
            md.push_str(&format!("difficulty: \"{}\"\n", escape_yaml_str(diff)));
        }
    }
    let tags_yaml = record
        .tags
        .iter()
        .map(|t| format!("\"{}\"", escape_yaml_str(t)))
        .collect::<Vec<_>>()
        .join(", ");
    md.push_str(&format!("tags: [{tags_yaml}]\n"));

    let langs_yaml = exported_langs
        .iter()
        .map(|l| l.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    md.push_str(&format!("languages: [{langs_yaml}]\n"));
    md.push_str(&format!("updated_at_ms: {}\n", record.updated_at));
    md.push_str("---\n\n");

    md.push_str(&format!("# {}\n\n", record.title));
    if let Some(url) = &record.url {
        if !url.trim().is_empty() {
            md.push_str(&format!("- 문제 링크: {url}\n"));
        }
    }
    md.push_str(&format!(
        "- 제한: {}ms / {}MB\n\n",
        record.time_limit_ms, record.memory_limit_mb
    ));

    let trimmed_note = record.note_markdown.trim();
    if !trimmed_note.is_empty() {
        md.push_str(trimmed_note);
        md.push('\n');
    } else {
        md.push_str("## 접근 아이디어\n\n(작성된 메모가 없습니다)\n");
    }

    if let Some(stmt) = record
        .problem_statement
        .as_ref()
        .map(|s| s.text.trim())
        .filter(|s| !s.is_empty())
    {
        md.push_str("\n---\n\n## 문제 지문\n\n");
        md.push_str(stmt);
        md.push('\n');
    }

    md
}

pub fn export_records_to_dir(
    records: &[ProblemRecord],
    target_dir: &Path,
) -> AppResult<ExportProblemsResult> {
    std::fs::create_dir_all(target_dir)?;
    let mut exported_paths = Vec::new();
    let mut used_dirs: std::collections::HashSet<PathBuf> = std::collections::HashSet::new();

    for record in records {
        let platform_dir = target_dir.join(record.platform.as_str());
        let base_slug = sanitize_slug(&record.title, &record.id);
        let mut problem_dir = platform_dir.join(&base_slug);
        if used_dirs.contains(&problem_dir) {
            let suffix = &record.id[..record.id.len().min(6)];
            problem_dir = platform_dir.join(format!("{base_slug}-{suffix}"));
        }
        used_dirs.insert(problem_dir.clone());
        std::fs::create_dir_all(&problem_dir)?;

        let mut exported_langs = Vec::new();
        for lang in [Language::Cpp, Language::Python, Language::Java] {
            if let Some(sol) = record.solutions.get(&lang) {
                if !sol.code.trim().is_empty() {
                    let file_path = problem_dir.join(source_filename(lang));
                    std::fs::write(&file_path, sol.code.as_bytes())?;
                    exported_langs.push(lang);
                }
            }
        }

        let note_content = build_note_markdown(record, &exported_langs);
        std::fs::write(problem_dir.join("note.md"), note_content.as_bytes())?;

        exported_paths.push(problem_dir.to_string_lossy().to_string());
    }

    Ok(ExportProblemsResult {
        exported_count: exported_paths.len(),
        target_dir: target_dir.to_string_lossy().to_string(),
        paths: exported_paths,
    })
}
