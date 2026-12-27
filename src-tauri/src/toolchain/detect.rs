use crate::models::{DetectedToolchains, Language, LanguageProfile};
use std::collections::HashMap;

fn find_candidates(names: &[&str]) -> Vec<String> {
    let mut found = Vec::new();
    for name in names {
        if let Ok(path) = which::which(name) {
            let s = path.to_string_lossy().to_string();
            if !found.contains(&s) {
                found.push(s);
            }
        }
    }
    found
}

pub fn detect_toolchains() -> DetectedToolchains {
    let cpp = find_candidates(&["g++-14", "g++-13", "g++", "clang++"]);
    let python = find_candidates(&["python3", "pypy3", "python"]);
    let javac = find_candidates(&["javac"]);
    let java = find_candidates(&["java"]);

    let mut recommended = HashMap::new();

    recommended.insert(
        Language::Cpp,
        LanguageProfile {
            label: "C++20 (O2)".to_string(),
            compiler_path: cpp
                .first()
                .cloned()
                .unwrap_or_else(|| "g++".to_string()),
            runtime_path: None,
            compile_flags: vec![
                "-std=c++20".into(),
                "-O2".into(),
                "-Wall".into(),
                "-Wextra".into(),
                "-DLOCAL".into(),
            ],
            run_flags: vec![],
        },
    );

    let py_bin = python
        .first()
        .cloned()
        .unwrap_or_else(|| "python3".to_string());
    recommended.insert(
        Language::Python,
        LanguageProfile {
            label: "Python 3".to_string(),
            compiler_path: py_bin.clone(),
            runtime_path: Some(py_bin),
            compile_flags: vec![],
            run_flags: vec!["-u".into()],
        },
    );

    recommended.insert(
        Language::Java,
        LanguageProfile {
            label: "Java (javac / java)".to_string(),
            compiler_path: javac
                .first()
                .cloned()
                .unwrap_or_else(|| "javac".to_string()),
            runtime_path: Some(
                java.first()
                    .cloned()
                    .unwrap_or_else(|| "java".to_string()),
            ),
            compile_flags: vec!["-encoding".into(), "UTF-8".into()],
            run_flags: vec![],
        },
    );

    DetectedToolchains {
        cpp,
        python,
        javac,
        java,
        recommended,
    }
}
