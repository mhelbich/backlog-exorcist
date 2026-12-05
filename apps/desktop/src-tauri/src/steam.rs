//! Proxy for Steam Web API requests (ADR 0007). The webview sends a key-less URL; this side
//! checks that it targets the Steam Web API, adds the key from the keychain and returns
//! `{ status, body }` like the TypeScript `HttpResponse`. Errors and logs never contain the URL.

use reqwest::Client;
use serde::Serialize;
use serde_json::Value;
use tauri::State;
use url::Url;

use crate::keychain;

const STEAM_HOST: &str = "api.steampowered.com";

#[derive(Serialize)]
pub struct HttpResponse {
    status: u16,
    body: Value,
}

/// Only plain `https://api.steampowered.com/...` URLs without a key of their own are allowed.
pub fn authorize(raw: &str, key: &str) -> Result<Url, String> {
    let mut url = Url::parse(raw).map_err(|_| "Invalid Steam Web API URL.".to_string())?;
    let allowed = url.scheme() == "https"
        && url.host_str() == Some(STEAM_HOST)
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none();
    if !allowed {
        return Err(format!("Only https://{STEAM_HOST} is allowed."));
    }
    if url.query_pairs().any(|(name, _)| name.eq_ignore_ascii_case("key")) {
        return Err("The URL must not contain a key; it is added from the keychain.".to_string());
    }
    url.query_pairs_mut().append_pair("key", key);
    Ok(url)
}

#[tauri::command]
pub async fn steam_get(http: State<'_, Client>, url: String) -> Result<HttpResponse, String> {
    let Some(key) = keychain::read()? else {
        // Same signal as Steam's own answer to a missing or wrong key.
        return Ok(HttpResponse { status: 401, body: Value::Null });
    };
    let url = authorize(&url, &key)?;
    // reqwest errors can include the URL (and with it the key), so they are never passed on.
    let res = http
        .get(url)
        .header("accept", "application/json")
        .send()
        .await
        .map_err(|_| "Network error while calling the Steam Web API.".to_string())?;
    let status = res.status().as_u16();
    let text = res
        .text()
        .await
        .map_err(|_| "Network error while reading the Steam Web API response.".to_string())?;
    let body = serde_json::from_str(&text).unwrap_or(Value::Null);
    Ok(HttpResponse { status, body })
}

#[cfg(test)]
mod tests {
    use super::authorize;

    const KEY: &str = "0123456789ABCDEF0123456789ABCDEF";

    #[test]
    fn adds_the_key_to_steam_urls() {
        let url = authorize(
            "https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?steamid=1",
            KEY,
        )
        .unwrap();
        let pairs: Vec<_> = url.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
        assert!(pairs.contains(&("steamid".into(), "1".into())));
        assert!(pairs.contains(&("key".into(), KEY.into())));
    }

    #[test]
    fn rejects_other_hosts_schemes_and_tricks() {
        for raw in [
            "http://api.steampowered.com/x",
            "https://example.com/x",
            "https://api.steampowered.com.evil.com/x",
            "https://user@api.steampowered.com/x",
            "https://api.steampowered.com:8443/x",
            "https://api.steampowered.com/x?key=other",
            "https://api.steampowered.com/x?KEY=other",
            "not a url",
        ] {
            let err = authorize(raw, KEY).unwrap_err();
            assert!(!err.contains(KEY), "error leaks the key for {raw}");
        }
    }
}
