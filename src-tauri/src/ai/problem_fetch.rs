use crate::ai::types::ProblemStatementFetchResult;
use scraper::{Html, Selector};
use std::time::Duration;
use url::Url;

const MAX_STATEMENT_CHARS: usize = 12_000;

fn normalize_whitespace(raw: &str) -> String {
    let mut lines = Vec::new();
    let mut empty_streak = 0usize;

    for raw_line in raw.lines() {
        let collapsed: String = raw_line.split_whitespace().collect::<Vec<_>>().join(" ");
        if collapsed.is_empty() {
            empty_streak += 1;
            if empty_streak <= 1 && !lines.is_empty() {
                lines.push(String::new());
            }
        } else {
            empty_streak = 0;
            lines.push(collapsed);
        }
    }

    let joined = lines.join("\n").trim().to_string();
    if joined.chars().count() > MAX_STATEMENT_CHARS {
        let mut clipped: String = joined.chars().take(MAX_STATEMENT_CHARS).collect();
        clipped.push_str("\n... (본문이 길어 일부 생략됨)");
        clipped
    } else {
        joined
    }
}

fn collect_selector_text(doc: &Html, selector_str: &str) -> Option<String> {
    let selector = Selector::parse(selector_str).ok()?;
    let mut parts = Vec::new();
    for el in doc.select(&selector) {
        let raw = el.text().collect::<Vec<_>>().join("\n");
        let norm = normalize_whitespace(&raw);
        if !norm.is_empty() {
            parts.push(norm);
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("\n\n"))
    }
}

fn is_bot_or_login_wall(html: &str) -> bool {
    let lower = html.to_ascii_lowercase();
    lower.contains("cf-challenge")
        || lower.contains("cf-turnstile")
        || lower.contains("just a moment...")
        || lower.contains("attention required! | cloudflare")
        || lower.contains("checking your browser before accessing")
        || lower.contains("g-recaptcha")
}

pub fn extract_statement_from_html(url: &Url, html: &str) -> Option<String> {
    if is_bot_or_login_wall(html) {
        return None;
    }

    let doc = Html::parse_document(html);
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();

    if host.contains("acmicpc.net") {
        let mut sections = Vec::new();
        for (title, sel) in [
            ("[문제]", "#problem_description"),
            ("[입력]", "#problem_input"),
            ("[출력]", "#problem_output"),
            ("[제한]", "#problem_limit"),
            ("[힌트]", "#problem_hint"),
        ] {
            if let Some(body) = collect_selector_text(&doc, sel) {
                sections.push(format!("{title}\n{body}"));
            }
        }
        if !sections.is_empty() {
            return Some(normalize_whitespace(&sections.join("\n\n")));
        }
    }

    if host.contains("atcoder.jp") {
        for sel in [
            "#task-statement .lang-en",
            "#task-statement .lang-ja",
            "#task-statement",
        ] {
            if let Some(body) = collect_selector_text(&doc, sel) {
                if body.chars().count() >= 40 {
                    return Some(body);
                }
            }
        }
    }

    if host.contains("codeforces.com") {
        if let Some(body) = collect_selector_text(&doc, ".problem-statement") {
            if body.chars().count() >= 40 {
                return Some(body);
            }
        }
    }

    // Generic fallback for other public judge pages
    for sel in [
        ".problem-description",
        "#problem-statement",
        "article",
        "main",
        "[role=\"main\"]",
    ] {
        if let Some(body) = collect_selector_text(&doc, sel) {
            if body.chars().count() >= 60 {
                return Some(body);
            }
        }
    }

    None
}

pub async fn fetch_problem_statement(raw_url: &str) -> ProblemStatementFetchResult {
    let trimmed = raw_url.trim();
    let parsed = match Url::parse(trimmed) {
        Ok(u) if u.scheme() == "http" || u.scheme() == "https" => u,
        _ => {
            return ProblemStatementFetchResult {
                status: "manual_required".into(),
                text: None,
                message: "유효한 문제 URL이 없습니다. 지문을 직접 붙여넣어 주세요.".into(),
                source_url: trimmed.to_string(),
            };
        }
    };

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::limited(5))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")
        .build()
    {
        Ok(c) => c,
        Err(err) => {
            return ProblemStatementFetchResult {
                status: "error".into(),
                text: None,
                message: format!("HTTP 클라이언트 오류: {err}"),
                source_url: trimmed.to_string(),
            };
        }
    };

    let resp = match client
        .get(parsed.clone())
        .header("Accept", "text/html,application/xhtml+xml")
        .header("Accept-Language", "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7")
        .send()
        .await
    {
        Ok(r) => r,
        Err(err) => {
            return ProblemStatementFetchResult {
                status: "manual_required".into(),
                text: None,
                message: format!(
                    "문제 페이지에 연결하지 못했습니다 ({err}). 지문을 직접 붙여넣어 주세요."
                ),
                source_url: trimmed.to_string(),
            };
        }
    };

    let status = resp.status();
    if status.as_u16() == 401 || status.as_u16() == 403 || status.as_u16() == 429 || status.as_u16() == 503 {
        return ProblemStatementFetchResult {
            status: "manual_required".into(),
            text: None,
            message: format!(
                "페이지 접근이 제한되었습니다 (HTTP {}). 브라우저에서 문제 지문을 복사해 아래 칸에 붙여넣어 주세요.",
                status.as_u16()
            ),
            source_url: trimmed.to_string(),
        };
    }

    if !status.is_success() {
        return ProblemStatementFetchResult {
            status: "manual_required".into(),
            text: None,
            message: format!(
                "문제 페이지를 불러오지 못했습니다 (HTTP {}). 지문을 직접 붙여넣어 주세요.",
                status.as_u16()
            ),
            source_url: trimmed.to_string(),
        };
    }

    let html = match resp.text().await {
        Ok(t) => t,
        Err(err) => {
            return ProblemStatementFetchResult {
                status: "manual_required".into(),
                text: None,
                message: format!("응답 본문 읽기 실패 ({err}). 지문을 직접 붙여넣어 주세요."),
                source_url: trimmed.to_string(),
            };
        }
    };

    match extract_statement_from_html(&parsed, &html) {
        Some(text) => ProblemStatementFetchResult {
            status: "ready".into(),
            text: Some(text),
            message: "문제 지문을 자동으로 불러왔습니다.".into(),
            source_url: trimmed.to_string(),
        },
        None => ProblemStatementFetchResult {
            status: "manual_required".into(),
            text: None,
            message: "자동 추출에 실패했습니다 (봇 차단·로그인 필요 또는 미지원 구조). 지문을 직접 붙여넣어 주세요.".into(),
            source_url: trimmed.to_string(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_boj_problem_sections() {
        let url = Url::parse("https://www.acmicpc.net/problem/1000").unwrap();
        let html = r#"
            <html><body>
                <div id="problem_description"><p>두 정수 A와 B를 입력받은 다음, A+B를 출력하는 프로그램을 작성하시오.</p></div>
                <div id="problem_input"><p>첫째 줄에 A와 B가 주어진다. (0 < A, B < 10)</p></div>
                <div id="problem_output"><p>첫째 줄에 A+B를 출력한다.</p></div>
            </body></html>
        "#;
        let extracted = extract_statement_from_html(&url, html).unwrap();
        assert!(extracted.contains("[문제]"));
        assert!(extracted.contains("A+B"));
        assert!(extracted.contains("[입력]"));
        assert!(extracted.contains("[출력]"));
    }

    #[test]
    fn extracts_atcoder_english_statement() {
        let url = Url::parse("https://atcoder.jp/contests/abc300/tasks/abc300_a").unwrap();
        let html = r#"
            <html><body>
                <div id="task-statement">
                    <span class="lang-en"><section><h3>Problem Statement</h3><p>Given N integers, find the index where C_i equals A + B.</p></section></span>
                </div>
            </body></html>
        "#;
        let extracted = extract_statement_from_html(&url, html).unwrap();
        assert!(extracted.contains("Problem Statement"));
        assert!(extracted.contains("A + B"));
    }

    #[test]
    fn rejects_cloudflare_challenge_gracefully() {
        let url = Url::parse("https://codeforces.com/problemset/problem/4/A").unwrap();
        let html = "<html><head><title>Just a moment...</title></head><body><div class='cf-challenge'>Verify</div></body></html>";
        assert!(extract_statement_from_html(&url, html).is_none());
    }
}
