pub mod checker;
pub mod commands;
pub mod companion;
pub mod compiler;
pub mod error;
pub mod models;
pub mod runner;
pub mod state;
pub mod storage;
pub mod toolchain;

use crate::companion::CompanionServer;
use crate::runner::RunManager;
use crate::state::AppState;
use crate::storage::StorageService;
use std::sync::{Arc, RwLock};
use tauri::{Emitter, Manager};
use tokio::sync::Mutex as AsyncMutex;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| StorageService::default_app_data_dir());
            let storage = StorageService::new(data_dir)?;
            let settings = storage.load_settings()?;
            let initial_port = settings.companion_port;

            let state = AppState {
                settings: RwLock::new(settings),
                storage,
                runner: RunManager::new(),
                companion: AsyncMutex::new(CompanionServer::new(initial_port)),
            };

            app.manage(state);

            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let state = handle.state::<AppState>();
                let mut companion = state.companion.lock().await;
                let emit_handle = handle.clone();
                let status = companion
                    .start(
                        initial_port,
                        Arc::new(move |payload| {
                            let _ = emit_handle.emit("companion:problem", payload);
                        }),
                    )
                    .await;
                let _ = handle.emit("companion:status", status);
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::save_settings,
            commands::detect_toolchains_cmd,
            commands::load_session,
            commands::save_session,
            commands::start_run,
            commands::cancel_run,
            commands::save_source_file,
            commands::load_source_file,
            commands::get_companion_status,
            commands::restart_companion,
        ])
        .run(tauri::generate_context!())
        .expect("error while running CP Editor");
}
