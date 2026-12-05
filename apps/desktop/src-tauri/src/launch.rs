//! Opens a game in the local Steam client. JS passes only a numeric app ID; the
//! `steam://` URL is built here, so the webview can't open arbitrary `steam://` links
//! (the opener plugin's JS scope stays limited to http(s), mailto and tel).

use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

/// The game's page in the Steam library (works for owned games; Steam must be installed).
pub fn library_url(app_id: u32) -> String {
    format!("steam://nav/games/details/{app_id}")
}

#[tauri::command]
pub async fn open_in_steam(app: AppHandle, app_id: u32) -> Result<(), String> {
    app.opener()
        .open_url(library_url(app_id), None::<&str>)
        .map_err(|_| "Could not open Steam. Is the Steam client installed?".to_string())
}

#[cfg(test)]
mod tests {
    use super::library_url;

    #[test]
    fn builds_library_urls_from_app_ids() {
        assert_eq!(library_url(230410), "steam://nav/games/details/230410");
    }
}
