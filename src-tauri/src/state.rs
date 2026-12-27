use crate::companion::CompanionServer;
use crate::models::AppSettings;
use crate::runner::RunManager;
use crate::storage::StorageService;
use std::sync::RwLock;
use tokio::sync::Mutex as AsyncMutex;

pub struct AppState {
    pub settings: RwLock<AppSettings>,
    pub storage: StorageService,
    pub runner: RunManager,
    pub companion: AsyncMutex<CompanionServer>,
}
