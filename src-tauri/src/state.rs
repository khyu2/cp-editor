use crate::ai::AiService;
use crate::companion::CompanionServer;
use crate::compiler::CompilerService;
use crate::db::ProblemDbService;
use crate::lsp::LspService;
use crate::models::AppSettings;
use crate::runner::RunManager;
use crate::storage::StorageService;
use std::sync::RwLock;
use tokio::sync::Mutex as AsyncMutex;

pub struct AppState {
    pub settings: RwLock<AppSettings>,
    pub storage: StorageService,
    pub db: ProblemDbService,
    pub compiler: CompilerService,
    pub runner: RunManager,
    pub lsp: LspService,
    pub ai: AiService,
    pub companion: AsyncMutex<CompanionServer>,
}
