pub mod detect;
pub mod diagnostics;

use crate::ai::types::AiSettings;
use crate::models::{AppSettings, Language, ThemeMode};
use std::collections::HashMap;

pub fn default_templates() -> HashMap<Language, String> {
    let mut map = HashMap::new();
    map.insert(
        Language::Cpp,
        concat!(
            "#include <iostream>\n",
            "#include <vector>\n",
            "#include <algorithm>\n\n",
            "using namespace std;\n\n",
            "int main() {\n",
            "    ios::sync_with_stdio(false);\n",
            "    cin.tie(nullptr);\n\n",
            "    return 0;\n",
            "}\n"
        )
        .to_string(),
    );
    map.insert(
        Language::Python,
        concat!(
            "import sys\n\n",
            "input = sys.stdin.readline\n\n",
            "def solve() -> None:\n",
            "    pass\n\n",
            "if __name__ == \"__main__\":\n",
            "    solve()\n"
        )
        .to_string(),
    );
    map.insert(
        Language::Java,
        concat!(
            "import java.io.*;\n",
            "import java.util.*;\n\n",
            "public class Main {\n",
            "    public static void main(String[] args) throws Exception {\n",
            "        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));\n",
            "        StringBuilder sb = new StringBuilder();\n\n",
            "        System.out.print(sb);\n",
            "    }\n",
            "}\n"
        )
        .to_string(),
    );
    map
}

pub fn default_settings() -> AppSettings {
    let detected = detect::detect_toolchains();
    let default_concurrency = std::thread::available_parallelism()
        .map(|n| (n.get() / 2).max(1))
        .unwrap_or(2);

    AppSettings {
        theme: ThemeMode::Dark,
        companion_port: 10043,
        default_time_limit_ms: 2000,
        default_memory_limit_mb: 512,
        ole_limit_kb: 16384,
        max_concurrency: default_concurrency,
        font_size: 13,
        font_family: "Cascadia Mono".to_string(),
        vim_mode: false,
        binary_cache_enabled: true,
        cpp_pch_enabled: true,
        cpp_lsp_enabled: true,
        clangd_path: None,
        format_on_save: false,
        strip_local_on_copy: true,
        java_force_main_on_copy: true,
        profiles: detected.recommended,
        templates: default_templates(),
        ai: AiSettings::default(),
    }
}
