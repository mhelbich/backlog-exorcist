//! Thin Rust side (ADR 0001): file storage (ADR 0011), the API key in the OS keychain,
//! and a proxy that adds the key to Steam Web API requests so JS never sees it (ADR 0007).

mod keychain;
mod steam;
mod storage;

use std::time::Duration;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent("backlog-exorcist")
        .build()
        .expect("failed to build the HTTP client");

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(http)
        .invoke_handler(tauri::generate_handler![
            storage::kv_get,
            storage::kv_set,
            storage::kv_delete,
            keychain::api_key_status,
            keychain::api_key_set,
            keychain::api_key_delete,
            steam::steam_get,
        ])
        .run(tauri::generate_context!())
        .expect("error while running the tauri application");
}
