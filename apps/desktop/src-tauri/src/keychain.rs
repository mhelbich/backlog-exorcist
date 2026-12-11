//! The Steam Web API key in the OS keychain (ADR 0007). JS can save, delete and check
//! the key, but there is deliberately no command that returns it.
//! Error messages never contain the key.

use keyring::{Entry, Error};

const SERVICE: &str = "de.mhelbich.backlog-exorcist";
const ACCOUNT: &str = "steam-web-api-key";

fn entry() -> Result<Entry, String> {
    Entry::new(SERVICE, ACCOUNT).map_err(|_| "The OS keychain is not available.".to_string())
}

/// For use on the Rust side only (the Steam proxy).
pub fn read() -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(Error::NoEntry) => Ok(None),
        Err(_) => Err("Could not read the API key from the OS keychain.".to_string()),
    }
}

pub fn validate(key: &str) -> Result<(), String> {
    if key.len() == 32 && key.chars().all(|c| c.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err("A Steam Web API key is 32 hexadecimal characters.".to_string())
    }
}

#[tauri::command]
pub async fn api_key_status() -> Result<bool, String> {
    Ok(read()?.is_some())
}

#[tauri::command]
pub async fn api_key_set(key: String) -> Result<(), String> {
    let key = key.trim();
    validate(key)?;
    entry()?
        .set_password(key)
        .map_err(|_| "Could not save the API key to the OS keychain.".to_string())
}

#[tauri::command]
pub async fn api_key_delete() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(_) => Err("Could not remove the API key from the OS keychain.".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::validate;

    #[test]
    fn accepts_only_32_hex_characters() {
        assert!(validate("0123456789ABCDEF0123456789abcdef").is_ok());
        for bad in ["", "short", "0123456789ABCDEF0123456789ABCDEG", "0123456789ABCDEF0123456789ABCDEF0"] {
            // A fixed message: never echoes what was typed.
            assert_eq!(validate(bad).unwrap_err(), "A Steam Web API key is 32 hexadecimal characters.");
        }
    }
}
