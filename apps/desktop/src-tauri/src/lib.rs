//! Thin Rust side (ADR 0001): file storage (ADR 0011), the API key in the OS keychain,
//! a proxy that adds the key to Steam Web API requests so JS never sees it (ADR 0007),
//! opening a game in the Steam client by app ID and the app's own data folder, and the bridge to the running Steam
//! client's devtools for hiding games and filling collections (ADR 0004), and restarting
//! Steam with or without debug mode (ADR 0013). Updates come from GitHub Releases through
//! the updater plugin, checked and installed only when the user asks (ADR 0022).

mod keychain;
mod launch;
mod steam;
mod steam_client;
mod steam_restart;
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
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(http)
        .invoke_handler(tauri::generate_handler![
            storage::kv_get,
            storage::kv_set,
            storage::kv_delete,
            keychain::api_key_status,
            keychain::api_key_set,
            keychain::api_key_delete,
            steam::steam_get,
            launch::open_in_steam,
            launch::open_data_folder,
            steam_client::steam_client_status,
            steam_client::steam_client_state,
            steam_client::steam_client_app_logo,
            steam_client::steam_client_ownership,
            steam_client::steam_client_set_hidden,
            steam_client::steam_client_add_to_collection,
            steam_client::steam_client_remove_from_collection,
            steam_client::steam_client_create_collection,
            steam_client::steam_client_rename_collection,
            steam_client::steam_client_delete_collection,
            steam_restart::steam_client_restart,
        ])
        .run(tauri::generate_context!())
        .expect("error while running the tauri application");
}
