use crate::ai::providers::{BuiltPrompt, PromptTurn};
use crate::ai::types::{AiActionKind, AiCaseContext, AiChatRequest};
use crate::models::{Language, Verdict};

const MAX_STATEMENT_CHARS: usize = 4_000;
const MAX_CODE_CHARS: usize = 8_000;
const MAX_STDERR_CHARS: usize = 1_200;
const MAX_CASE_TEXT_CHARS: usize = 400;
const MAX_HISTORY_TURNS: usize = 4;
const MAX_HISTORY_MSG_CHARS: usize = 600;

fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max_chars).collect();
    out.push_str("…(생략)");
    out
}

fn number_lines(code: &str) -> String {
    let trimmed = truncate_chars(code, MAX_CODE_CHARS);
    trimmed
        .lines()
        .enumerate()
        .map(|(i, line)| format!("{}|{line}", i + 1))
        .collect::<Vec<_>>()
        .join("\n")
}

fn lang_name(lang: Language) -> &'static str {
    match lang {
        Language::Cpp => "C++20",
        Language::Python => "Python3",
        Language::Java => "Java",
    }
}

fn max_output_tokens_for(action: AiActionKind) -> u32 {
    match action {
        AiActionKind::SummarizeNote => 550,
        AiActionKind::ExplainSyntaxError | AiActionKind::ReviewCode => 650,
        AiActionKind::ProblemHint => 750,
        AiActionKind::DebugFailure | AiActionKind::FreeChat => 1_000,
        AiActionKind::RevealSolution => 1_800,
    }
}

fn build_system_prompt(req: &AiChatRequest) -> String {
    let allow_solution = req.action == AiActionKind::RevealSolution || req.solution_unlocked;

    let mut sys = String::from(
        "한국어 CP 학습 튜터. 토큰 절약을 위해 최대한 짧고 핵심만 답하라.\n\
         공통 규칙:\n\
         - 인사말·서론·감탄·맺음말·전체 코드 재인용 금지.\n\
         - 짧은 불릿(-) 위주로 작성. 코드 위치는 `Line N` 표기.\n\
         - 지문이 없으면 제약조건을 추측하지 말고 필요 시 지문 붙여넣기 1줄 안내.\n",
    );

    if allow_solution {
        sys.push_str("- 정답 열람 허용됨: 핵심 완성 코드와 2~3줄 요약만 제시.\n");
    } else {
        sys.push_str(
            "- 스포일러 금지: 완성 정답 코드 출력 금지(문법 수정 조각 1~3줄만 허용).\n",
        );
    }

    if matches!(req.action, AiActionKind::DebugFailure | AiActionKind::FreeChat) {
        sys.push_str(
            "- 반례가 필요할 때만 아래 블록 1개 첨부:\n\
             ```cp-testcase\n\
             ---input---\n<입력>\n---expected---\n<출력>\n---reason---\n<이유 1줄>\n```\n",
        );
    }

    let action_rule = match req.action {
        AiActionKind::ExplainSyntaxError => {
            "출력 형식(최대 4줄):\n\
             - 위치: `Line N`\n\
             - 원인: 핵심 문법/타입 이유 1줄\n\
             - 수정: 방향 1줄(필요 시 1~3줄 조각만)"
        }
        AiActionKind::ProblemHint => match req.hint_level.clamp(1, 3) {
            1 => {
                "힌트 L1(관찰, 최대 3불릿): 알고리즘·자료구조명·코드 금지.\n\
                 - 핵심 관찰 1~2줄\n\
                 - 스스로 생각해볼 질문 1개"
            }
            2 => {
                "힌트 L2(전략, 최대 4불릿): 코드·의사코드 금지.\n\
                 - 알고리즘/자료구조 + 시간복잡도 1줄\n\
                 - 핵심 상태·불변식 1~2줄"
            }
            _ => {
                "힌트 L3(설계, 최대 6줄): 완성 코드 금지.\n\
                 - 핵심 단계/점화식 3~4줄\n\
                 - 경계조건(오버플로·초기화 등) 1~2줄"
            }
        },
        AiActionKind::DebugFailure => {
            "출력 형식(최대 5줄 + 필요 시 반례 1개):\n\
             - 위치: `Line N`\n\
             - 원인: WA/TLE/RE 핵심 원인 1~2줄\n\
             - 점검: 고칠 조건/병목 1~2줄"
        }
        AiActionKind::ReviewCode => {
            "출력 형식(최대 4불릿):\n\
             - 복잡도: 시간 O(...), 공간 O(...)\n\
             - 엣지케이스·개선점: 핵심 2~3개만"
        }
        AiActionKind::RevealSolution => {
            "출력 형식:\n\
             - 간결한 완성 코드 1개\n\
             - 핵심 아이디어·복잡도·기존 코드와의 차이 2~3불릿"
        }
        AiActionKind::SummarizeNote => {
            "출력 형식(마크다운 학습 노트 요약, 코드 전체 제외):\n\
             ## 접근 아이디어\n- 핵심 발상 1~2줄\n\
             ## 시간·공간 복잡도\n- 시간 O(...), 공간 O(...)\n\
             ## 실수 및 배운 점\n- 주의할 경계조건·교훈 1~2줄"
        }
        AiActionKind::FreeChat => {
            "질문의 핵심만 2~5줄 이내로 답변(사용자가 자세히 요청한 경우에만 확장)."
        }
    };

    sys.push_str(action_rule);
    sys
}

fn format_case(c: &AiCaseContext, is_focused: bool, include_outputs: bool) -> String {
    let verdict = c
        .verdict
        .map(|v| format!("{v:?}").to_uppercase())
        .unwrap_or_else(|| "IDLE".into());
    let mut s = format!(
        "#{} [{}]{}",
        c.index + 1,
        verdict,
        if is_focused { "*" } else { "" }
    );
    if let Some(ms) = c.time_ms {
        s.push_str(&format!(" {ms}ms"));
        if let Some(kb) = c.memory_kb {
            s.push_str(&format!("/{kb}KB"));
        }
    }
    if let Some(msg) = c.message.as_deref().filter(|m| !m.trim().is_empty()) {
        s.push_str(&format!(" ({msg})"));
    }
    s.push('\n');

    if !c.input.is_empty() {
        s.push_str(&format!(
            "in: {}\n",
            truncate_chars(c.input.trim(), MAX_CASE_TEXT_CHARS)
        ));
    }
    if !c.expected.is_empty() {
        s.push_str(&format!(
            "exp: {}\n",
            truncate_chars(c.expected.trim(), MAX_CASE_TEXT_CHARS)
        ));
    }
    if include_outputs {
        if let Some(stdout) = c.stdout.as_deref().filter(|t| !t.trim().is_empty()) {
            s.push_str(&format!(
                "out: {}\n",
                truncate_chars(stdout.trim(), MAX_CASE_TEXT_CHARS)
            ));
        }
        if let Some(stderr) = c.stderr.as_deref().filter(|t| !t.trim().is_empty()) {
            s.push_str(&format!(
                "err: {}\n",
                truncate_chars(stderr.trim(), MAX_CASE_TEXT_CHARS)
            ));
        }
    }
    s
}

fn build_context_block(req: &AiChatRequest) -> String {
    let mut ctx = String::new();
    let is_syntax_only = req.action == AiActionKind::ExplainSyntaxError;

    ctx.push_str(&format!("Lang: {}", lang_name(req.language)));
    if let Some(prob) = &req.problem {
        ctx.push_str(&format!(
            " | Problem: {} ({}ms/{}MB)",
            prob.name, prob.time_limit_ms, prob.memory_limit_mb
        ));
    }
    ctx.push('\n');

    // Skip problem statement on pure syntax/compile error explanations to save input tokens.
    if !is_syntax_only {
        if let Some(stmt) = req
            .problem_statement
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            ctx.push_str("\n[지문]\n");
            ctx.push_str(&truncate_chars(stmt, MAX_STATEMENT_CHARS));
            ctx.push('\n');
        } else {
            ctx.push_str("\n[지문] 없음\n");
        }
    }

    ctx.push_str(&format!("\n[코드]\n```{}\n", req.language.as_str()));
    ctx.push_str(&number_lines(&req.code));
    ctx.push_str("\n```\n");

    if let Some(sel) = &req.selection {
        if !sel.code.trim().is_empty() {
            ctx.push_str(&format!(
                "\n[선택 Line {}~{}]\n{}\n",
                sel.start_line,
                sel.end_line,
                truncate_chars(sel.code.trim(), 1_500)
            ));
        }
    }

    if !req.diagnostics.is_empty()
        && matches!(
            req.action,
            AiActionKind::ExplainSyntaxError | AiActionKind::DebugFailure | AiActionKind::FreeChat
        )
    {
        ctx.push_str("\n[진단]\n");
        for diag in req.diagnostics.iter().take(10) {
            let col = diag.column.map(|c| format!(":{c}")).unwrap_or_default();
            ctx.push_str(&format!(
                "- {:?} Line {}{}: {}\n",
                diag.severity, diag.line, col, diag.message
            ));
        }
    }

    if let Some(stderr) = req
        .compile_stderr
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if matches!(
            req.action,
            AiActionKind::ExplainSyntaxError | AiActionKind::DebugFailure | AiActionKind::FreeChat
        ) {
            ctx.push_str("\n[stderr]\n");
            ctx.push_str(&truncate_chars(stderr, MAX_STDERR_CHARS));
            ctx.push('\n');
        }
    }

    let max_cases = match req.action {
        AiActionKind::ExplainSyntaxError | AiActionKind::ReviewCode | AiActionKind::SummarizeNote => 0,
        AiActionKind::ProblemHint | AiActionKind::RevealSolution => 2,
        AiActionKind::DebugFailure | AiActionKind::FreeChat => 2,
    };

    if max_cases > 0 && !req.cases.is_empty() {
        let include_outputs = matches!(
            req.action,
            AiActionKind::DebugFailure | AiActionKind::FreeChat
        );
        let mut prioritized: Vec<&AiCaseContext> = Vec::new();
        if let Some(focus_id) = req.focus_case_id.as_deref() {
            if let Some(fc) = req.cases.iter().find(|c| c.case_id == focus_id) {
                prioritized.push(fc);
            }
        }
        for c in &req.cases {
            if prioritized.len() >= max_cases {
                break;
            }
            if prioritized.iter().any(|p| p.case_id == c.case_id) {
                continue;
            }
            if matches!(
                c.verdict,
                Some(
                    Verdict::Wa
                        | Verdict::Tle
                        | Verdict::Mle
                        | Verdict::Re
                        | Verdict::Ole
                        | Verdict::Ce
                )
            ) {
                prioritized.push(c);
            }
        }
        for c in &req.cases {
            if prioritized.len() >= max_cases {
                break;
            }
            if !prioritized.iter().any(|p| p.case_id == c.case_id) {
                prioritized.push(c);
            }
        }

        if !prioritized.is_empty() {
            ctx.push_str("\n[케이스]\n");
            for c in prioritized {
                let focused = req.focus_case_id.as_deref() == Some(c.case_id.as_str());
                ctx.push_str(&format_case(c, focused, include_outputs));
            }
        }
    }

    ctx
}

pub fn build_prompt(req: &AiChatRequest) -> BuiltPrompt {
    let system = build_system_prompt(req);
    let mut turns: Vec<PromptTurn> = Vec::new();

    let history_slice = if req.history.len() > MAX_HISTORY_TURNS {
        &req.history[req.history.len() - MAX_HISTORY_TURNS..]
    } else {
        &req.history[..]
    };

    for msg in history_slice {
        if msg.content.trim().is_empty() {
            continue;
        }
        turns.push(PromptTurn {
            role: if msg.role == "assistant" {
                "assistant".into()
            } else {
                "user".into()
            },
            content: truncate_chars(&msg.content, MAX_HISTORY_MSG_CHARS),
        });
    }

    let context_block = build_context_block(req);
    let user_turn = format!("{context_block}\n[요청] {}", req.user_message.trim());
    turns.push(PromptTurn {
        role: "user".into(),
        content: user_turn,
    });

    BuiltPrompt {
        system,
        turns,
        max_output_tokens: max_output_tokens_for(req.action),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{Diagnostic, DiagnosticSeverity};

    fn base_request(action: AiActionKind) -> AiChatRequest {
        AiChatRequest {
            request_id: "r1".into(),
            tab_id: "t1".into(),
            action,
            user_message: "도와주세요".into(),
            language: Language::Cpp,
            code: "int main() {\n    return 0\n}".into(),
            selection: None,
            problem: None,
            problem_statement: Some("두 정수 A와 B를 입력받아 합을 출력하시오.".into()),
            diagnostics: vec![Diagnostic {
                line: 2,
                column: Some(13),
                end_line: None,
                end_column: None,
                severity: DiagnosticSeverity::Error,
                message: "expected ';' before '}' token".into(),
            }],
            compile_stderr: None,
            cases: vec![],
            focus_case_id: None,
            hint_level: 1,
            solution_unlocked: false,
            history: vec![],
        }
    }

    #[test]
    fn hint_level_1_enforces_concise_no_spoiler_and_numbers_code_lines() {
        let prompt = build_prompt(&base_request(AiActionKind::ProblemHint));
        assert!(prompt.system.contains("스포일러 금지"));
        assert!(prompt.system.contains("힌트 L1"));
        assert!(prompt.max_output_tokens <= 800);
        let last = &prompt.turns.last().unwrap().content;
        assert!(last.contains("2|    return 0"));
        assert!(last.contains("[지문]"));
    }

    #[test]
    fn syntax_error_prunes_problem_statement_to_save_tokens() {
        let prompt = build_prompt(&base_request(AiActionKind::ExplainSyntaxError));
        let last = &prompt.turns.last().unwrap().content;
        assert!(!last.contains("[지문]"));
        assert!(last.contains("Line 2:13"));
    }

    #[test]
    fn reveal_solution_unlocks_full_code_rule() {
        let prompt = build_prompt(&base_request(AiActionKind::RevealSolution));
        assert!(prompt.system.contains("정답 열람 허용됨"));
        assert!(!prompt.system.contains("스포일러 금지"));
    }
}
