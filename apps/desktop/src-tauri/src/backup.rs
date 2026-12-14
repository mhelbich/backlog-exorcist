//! Backups of the user's decisions (ADR 0027). Core builds and reads the JSON; this side only
//! moves it: to a file the user picks in the system's save dialog, from one they pick in the open
//! dialog, and into the app's own backups folder once a day. JS never names a path, and only
//! text that is a backup of this app is written.

use std::fs;
use std::path::{Path, PathBuf};

use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

use crate::storage;

const FORMAT: &str = "backlog-exorcist-backup";
const MAX_BYTES: usize = 10 * 1024 * 1024;
/// Automatic backups kept: one per day, the newest seven.
const KEEP: usize = 7;

/// Only text that parses as a backup of this app is written anywhere.
fn check_backup(contents: &str) -> Result<serde_json::Value, String> {
    if contents.len() > MAX_BYTES {
        return Err("The backup is too large.".into());
    }
    let value: serde_json::Value = serde_json::from_str(contents).map_err(|_| "The backup isn't valid JSON.".to_string())?;
    if value.get("format").and_then(|f| f.as_str()) != Some(FORMAT) {
        return Err("That isn't a Backlog Exorcist backup.".into());
    }
    Ok(value)
}

/// A file name for the save dialog: letters, digits, dots, dashes and underscores, ending in .json.
fn safe_file_name(name: &str) -> String {
    let cleaned: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')).take(80).collect();
    if cleaned.ends_with(".json") && cleaned.len() > 5 { cleaned } else { "backlog-exorcist-backup.json".into() }
}

/// Saves a backup where the user picks; false when they cancelled.
#[tauri::command]
pub async fn backup_save(app: AppHandle, contents: String, file_name: String) -> Result<bool, String> {
    check_backup(&contents)?;
    let Some(picked) = app
        .dialog()
        .file()
        .set_title("Save a backup")
        .set_file_name(safe_file_name(&file_name))
        .add_filter("Backup", &["json"])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = picked.into_path().map_err(|_| "That location can't be written.".to_string())?;
    fs::write(&path, contents).map_err(|e| format!("Could not write the backup: {e}"))?;
    Ok(true)
}

/// Reads a backup the user picks; None when they cancelled. Core checks the contents.
#[tauri::command]
pub async fn backup_open(app: AppHandle) -> Result<Option<String>, String> {
    let Some(picked) = app.dialog().file().set_title("Import a backup").add_filter("Backup", &["json"]).blocking_pick_file() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|_| "That file can't be read.".to_string())?;
    let size = fs::metadata(&path).map_err(|e| format!("Could not read the file: {e}"))?.len();
    if size > MAX_BYTES as u64 {
        return Err("The file is too large to be a backup of this app.".into());
    }
    fs::read_to_string(&path).map(Some).map_err(|e| format!("Could not read the file: {e}"))
}

fn auto_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(storage::data_dir(app)?.join("backups"))
}

/// The automatic backups, oldest first (their names sort by date).
fn auto_files(dir: &Path) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = fs::read_dir(dir)
        .map(|entries| {
            entries
                .filter_map(|e| e.ok().map(|e| e.path()))
                .filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(is_auto_name))
                .collect()
        })
        .unwrap_or_default();
    files.sort();
    files
}

fn is_auto_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    name.len() == "backup-2026-12-14.json".len()
        && name.starts_with("backup-")
        && name.ends_with(".json")
        && bytes[7..17].iter().enumerate().all(|(i, b)| if i == 4 || i == 7 { *b == b'-' } else { b.is_ascii_digit() })
}

/// Two backups with the same decisions: everything but the time they were made is equal.
fn same_decisions(a: &serde_json::Value, b: &serde_json::Value) -> bool {
    let strip = |v: &serde_json::Value| {
        let mut v = v.clone();
        if let Some(o) = v.as_object_mut() {
            o.remove("createdAt");
        }
        v
    };
    strip(a) == strip(b)
}

/// Today's automatic backup (`date` is YYYY-MM-DD), unless the newest one holds the same decisions.
/// Keeps the newest seven. Returns whether it wrote one.
#[tauri::command]
pub async fn backup_auto(app: AppHandle, contents: String, date: String) -> Result<bool, String> {
    let value = check_backup(&contents)?;
    let name = format!("backup-{date}.json");
    if !is_auto_name(&name) {
        return Err("Not a date.".into());
    }
    let dir = auto_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create the backups folder: {e}"))?;
    let files = auto_files(&dir);
    if let Some(newest) = files.last() {
        let previous = fs::read_to_string(newest).ok().and_then(|text| serde_json::from_str(&text).ok());
        if previous.is_some_and(|p| same_decisions(&p, &value)) {
            return Ok(false);
        }
    }
    fs::write(dir.join(&name), contents).map_err(|e| format!("Could not write the backup: {e}"))?;
    let files = auto_files(&dir);
    for old in files.iter().take(files.len().saturating_sub(KEEP)) {
        let _ = fs::remove_file(old);
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_backups_of_this_app() {
        assert!(check_backup(r#"{"format":"backlog-exorcist-backup","version":1}"#).is_ok());
        assert!(check_backup(r#"{"format":"other"}"#).is_err());
        assert!(check_backup("not json").is_err());
    }

    #[test]
    fn cleans_file_names() {
        assert_eq!(safe_file_name("backlog-exorcist-backup-2026-12-14.json"), "backlog-exorcist-backup-2026-12-14.json");
        assert_eq!(safe_file_name("..\\..\\evil.json"), "....evil.json");
        assert_eq!(safe_file_name("no-extension"), "backlog-exorcist-backup.json");
    }

    #[test]
    fn recognizes_automatic_backup_names() {
        assert!(is_auto_name("backup-2026-12-14.json"));
        assert!(!is_auto_name("backup-2026-1-14.json"));
        assert!(!is_auto_name("backup-../../x.json"));
        assert!(!is_auto_name("library.marks.v1.json"));
    }

    #[test]
    fn compares_decisions_without_the_time() {
        let a = serde_json::json!({ "format": FORMAT, "createdAt": "1", "data": { "x": "1" } });
        let b = serde_json::json!({ "format": FORMAT, "createdAt": "2", "data": { "x": "1" } });
        let c = serde_json::json!({ "format": FORMAT, "createdAt": "2", "data": { "x": "2" } });
        assert!(same_decisions(&a, &b));
        assert!(!same_decisions(&a, &c));
    }
}
