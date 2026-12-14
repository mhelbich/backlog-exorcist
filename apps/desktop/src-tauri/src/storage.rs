//! Key-value storage as one JSON file per key in the app data folder (ADR 0011).
//! Same format as the Node file adapter, so data can be copied between CLI and desktop.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

pub fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("data"))
        .map_err(|_| "The app data folder is not available.".to_string())
}

fn file_for(dir: &Path, key: &str) -> Result<PathBuf, String> {
    let valid = !key.is_empty()
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        && !key.starts_with('.');
    if valid {
        Ok(dir.join(format!("{key}.json")))
    } else {
        Err(format!("Invalid storage key: {key}"))
    }
}

pub fn read(dir: &Path, key: &str) -> Result<Option<String>, String> {
    match fs::read_to_string(file_for(dir, key)?) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Could not read {key}: {e}")),
    }
}

/// Writes to a temp file first and renames it, so a crash never leaves half a file.
pub fn write(dir: &Path, key: &str, value: &str) -> Result<(), String> {
    let target = file_for(dir, key)?;
    fs::create_dir_all(dir).map_err(|e| format!("Could not create the data folder: {e}"))?;
    let temp = target.with_extension(format!("json.{}.tmp", std::process::id()));
    fs::write(&temp, value).map_err(|e| format!("Could not write {key}: {e}"))?;
    fs::rename(&temp, &target).map_err(|e| {
        let _ = fs::remove_file(&temp);
        format!("Could not save {key}: {e}")
    })
}

pub fn remove(dir: &Path, key: &str) -> Result<(), String> {
    match fs::remove_file(file_for(dir, key)?) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not delete {key}: {e}")),
    }
}

/// The value's UTF-8 bytes as a raw IPC response (an ArrayBuffer in JS). That skips JSON-encoding the
/// string on the way out, which took about 280 ms for 6 MB. Empty means no value: stored values are
/// JSON and never empty (kv_set refuses an empty value).
#[tauri::command]
pub async fn kv_get(app: AppHandle, key: String) -> Result<tauri::ipc::Response, String> {
    let value = read(&data_dir(&app)?, &key)?;
    Ok(tauri::ipc::Response::new(value.map(String::into_bytes).unwrap_or_default()))
}

#[tauri::command]
pub async fn kv_set(app: AppHandle, key: String, value: String) -> Result<(), String> {
    if value.is_empty() {
        return Err("An empty value can't be stored; delete the key instead.".to_string());
    }
    write(&data_dir(&app)?, &key, &value)
}

#[tauri::command]
pub async fn kv_delete(app: AppHandle, key: String) -> Result<(), String> {
    remove(&data_dir(&app)?, &key)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bx-storage-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn round_trips_overwrites_and_deletes() {
        let dir = temp_dir("roundtrip");
        assert_eq!(read(&dir, "a").unwrap(), None);
        write(&dir, "a", "1").unwrap();
        write(&dir, "a", "2").unwrap();
        assert_eq!(read(&dir, "a").unwrap().as_deref(), Some("2"));
        remove(&dir, "a").unwrap();
        remove(&dir, "a").unwrap();
        assert_eq!(read(&dir, "a").unwrap(), None);
        let leftovers: Vec<_> = fs::read_dir(&dir).unwrap().collect();
        assert!(leftovers.is_empty(), "temp files left behind");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_keys_that_could_escape_the_folder() {
        let dir = temp_dir("keys");
        for key in ["", "../evil", "a/b", "a\\b", ".hidden", "c:x"] {
            assert!(write(&dir, key, "x").is_err(), "accepted {key:?}");
        }
        assert!(file_for(&dir, "library.snapshot.v1").is_ok());
    }
}
