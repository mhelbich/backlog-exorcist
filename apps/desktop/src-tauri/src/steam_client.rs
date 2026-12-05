//! Bridge to the running Steam client through its devtools (ADR 0004).
//!
//! Steam started with `-cef-enable-debugging` serves Chrome devtools on 127.0.0.1:8080. The
//! client's main JS context is the target titled `SharedJSContext`; we evaluate small, fixed
//! scripts there. The webview never sends JS: every command takes plain data (app IDs, a
//! collection name), which is validated here and embedded as JSON literals.
//! Verified calls and their traps are in docs/steam-integration.md.

use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::time::timeout;
use tokio_tungstenite::{connect_async, tungstenite::Message};

const DEVTOOLS: &str = "http://127.0.0.1:8080";
const TARGET_PREFIX: &str = "ws://127.0.0.1:8080/devtools/page/";
const TARGET_TITLE: &str = "SharedJSContext";
const TIMEOUT: Duration = Duration::from_secs(20);
const MAX_APPS: usize = 10_000;
const MAX_NAME: usize = 100;

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum Status {
    Ready,
    Unavailable,
    ApiChanged { missing: Vec<String> },
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    id: String,
    name: String,
    dynamic: bool,
    editable: bool,
    app_ids: Vec<u32>,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct ClientState {
    hidden: Vec<u32>,
    collections: Vec<Collection>,
}

#[derive(Deserialize)]
pub struct Target {
    title: String,
    #[serde(rename = "webSocketDebuggerUrl")]
    ws_url: Option<String>,
}

/// The main JS context, and only if its URL points back at the local devtools.
pub fn pick_target(targets: &[Target]) -> Option<&str> {
    targets
        .iter()
        .filter(|t| t.title == TARGET_TITLE)
        .filter_map(|t| t.ws_url.as_deref())
        .find(|url| url.starts_with(TARGET_PREFIX))
}

// --- Scripts. Keep them small; they run inside the logged-in client. ---

const CHECK_JS: &str = r#"(() => {
  const cs = globalThis.collectionStore, as = globalThis.appStore, missing = [];
  for (const m of ['SetAppsAsHidden', 'GetCollection', 'GetUserCollectionsByName', 'NewUnsavedCollection'])
    if (!cs || typeof cs[m] !== 'function') missing.push('collectionStore.' + m);
  if (!cs || !Array.isArray(cs.userCollections)) missing.push('collectionStore.userCollections');
  if (!as || typeof as.GetAppOverviewByAppID !== 'function') missing.push('appStore.GetAppOverviewByAppID');
  return missing;
})()"#;

const READ_JS: &str = r#"(() => {
  const ids = (c) => (c && c.allApps ? c.allApps : []).map((a) => a.appid).filter(Number.isInteger);
  return {
    hidden: ids(collectionStore.GetCollection('hidden')),
    collections: collectionStore.userCollections.map((c) => ({
      id: String(c.id), name: String(c.displayName), dynamic: !!c.bIsDynamic,
      editable: !!c.bAllowsDragAndDrop, appIds: ids(c),
    })),
  };
})()"#;

pub fn set_hidden_js(app_ids: &[u32], hidden: bool) -> String {
    format!(
        "(async () => {{ await collectionStore.SetAppsAsHidden({}, {hidden}); return true; }})()",
        json!(app_ids)
    )
}

/// Adds to the first static user collection with this name, or creates one.
/// `AddApps` needs app overview objects: bare app IDs are silently ignored.
pub fn add_to_collection_js(name: &str, app_ids: &[u32]) -> String {
    format!(
        r#"(async () => {{
  const name = {name}, ids = {ids};
  const writable = () => collectionStore.GetUserCollectionsByName(name)
    .find((c) => String(c.id).startsWith('uc-') && !c.bIsDynamic && c.bAllowsDragAndDrop);
  let c = writable();
  if (!c) {{
    if (collectionStore.GetUserCollectionsByName(name).length > 0) throw new Error('"' + name + '" is not a collection games can be added to');
    await collectionStore.NewUnsavedCollection(name, undefined, []).Save();
    c = writable();
    if (!c) throw new Error('Steam did not create the collection');
  }}
  const overviews = ids.map((id) => appStore.GetAppOverviewByAppID(id)).filter(Boolean);
  c.AsDragDropCollection().AddApps(overviews);
  await c.Save();
  return true;
}})()"#,
        name = json!(name),
        ids = json!(app_ids)
    )
}

pub fn validate_app_ids(app_ids: &[u32]) -> Result<(), String> {
    if app_ids.is_empty() || app_ids.len() > MAX_APPS {
        return Err(format!("Expected 1 to {MAX_APPS} app IDs."));
    }
    if app_ids.contains(&0) {
        return Err("0 is not a Steam app ID.".to_string());
    }
    Ok(())
}

pub fn validate_name(name: &str) -> Result<(), String> {
    let ok = !name.trim().is_empty()
        && name.chars().count() <= MAX_NAME
        && !name.chars().any(char::is_control);
    if ok {
        Ok(())
    } else {
        Err(format!("A collection name needs 1 to {MAX_NAME} characters and no control characters."))
    }
}

// --- Devtools protocol ---

const NOT_RUNNING: &str =
    "Steam isn't reachable in debug mode. Start Steam with -cef-enable-debugging and try again.";

async fn target_url() -> Result<Option<String>, String> {
    let http = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|_| "Could not create the HTTP client.".to_string())?;
    let Ok(res) = http.get(format!("{DEVTOOLS}/json")).send().await else {
        return Ok(None);
    };
    let targets: Vec<Target> = res
        .json()
        .await
        .map_err(|_| "Unexpected answer from Steam's devtools.".to_string())?;
    Ok(pick_target(&targets).map(str::to_owned))
}

/// Reads the value of a `Runtime.evaluate` answer, or the script's exception as an error.
pub fn evaluation_value(answer: &Value) -> Result<Value, String> {
    if let Some(err) = answer.get("error") {
        let message = err.get("message").and_then(Value::as_str).unwrap_or("unknown error");
        return Err(format!("Steam's devtools refused the request: {message}"));
    }
    let result = answer.get("result").ok_or("Unexpected answer from Steam's devtools.")?;
    if let Some(details) = result.get("exceptionDetails") {
        let text = details
            .pointer("/exception/description")
            .or_else(|| details.get("text"))
            .and_then(Value::as_str)
            .unwrap_or("unknown error");
        let first_line: String = text.lines().next().unwrap_or_default().chars().take(200).collect();
        return Err(format!("The Steam client rejected the request: {first_line}"));
    }
    Ok(result.pointer("/result/value").cloned().unwrap_or(Value::Null))
}

async fn evaluate_at(url: &str, expression: &str) -> Result<Value, String> {
    let work = async {
        let (mut ws, _) = connect_async(url).await.map_err(|_| NOT_RUNNING.to_string())?;
        let request = json!({
            "id": 1,
            "method": "Runtime.evaluate",
            "params": { "expression": expression, "awaitPromise": true, "returnByValue": true },
        });
        ws.send(Message::text(request.to_string()))
            .await
            .map_err(|_| "Lost the connection to Steam.".to_string())?;
        while let Some(message) = ws.next().await {
            let message = message.map_err(|_| "Lost the connection to Steam.".to_string())?;
            let Message::Text(text) = message else { continue };
            let answer: Value = serde_json::from_str(text.as_str())
                .map_err(|_| "Unexpected answer from Steam's devtools.".to_string())?;
            if answer.get("id") == Some(&json!(1)) {
                let _ = ws.close(None).await;
                return evaluation_value(&answer);
            }
        }
        Err("Steam closed the connection.".to_string())
    };
    timeout(TIMEOUT, work)
        .await
        .map_err(|_| "Steam didn't answer in time.".to_string())?
}

async fn evaluate(expression: &str) -> Result<Value, String> {
    let url = target_url().await?.ok_or(NOT_RUNNING)?;
    evaluate_at(&url, expression).await
}

// --- Commands ---

#[tauri::command]
pub async fn steam_client_status() -> Result<Status, String> {
    let Some(url) = target_url().await? else {
        return Ok(Status::Unavailable);
    };
    let missing: Vec<String> = serde_json::from_value(evaluate_at(&url, CHECK_JS).await?)
        .map_err(|_| "Unexpected answer from the Steam client.".to_string())?;
    Ok(if missing.is_empty() { Status::Ready } else { Status::ApiChanged { missing } })
}

#[tauri::command]
pub async fn steam_client_state() -> Result<ClientState, String> {
    serde_json::from_value(evaluate(READ_JS).await?)
        .map_err(|_| "The Steam client sent library data in an unexpected shape.".to_string())
}

#[tauri::command]
pub async fn steam_client_set_hidden(app_ids: Vec<u32>, hidden: bool) -> Result<(), String> {
    validate_app_ids(&app_ids)?;
    evaluate(&set_hidden_js(&app_ids, hidden)).await.map(|_| ())
}

#[tauri::command]
pub async fn steam_client_add_to_collection(name: String, app_ids: Vec<u32>) -> Result<(), String> {
    validate_name(&name)?;
    validate_app_ids(&app_ids)?;
    evaluate(&add_to_collection_js(&name, &app_ids)).await.map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(title: &str, url: &str) -> Target {
        Target { title: title.into(), ws_url: Some(url.into()) }
    }

    #[test]
    fn picks_the_shared_js_context_on_localhost_only() {
        let targets = [
            target("Steam", "ws://127.0.0.1:8080/devtools/page/AAA"),
            target("SharedJSContext", "ws://evil.example/devtools/page/BBB"),
            target("SharedJSContext", "ws://127.0.0.1:8080/devtools/page/CCC"),
        ];
        assert_eq!(pick_target(&targets), Some("ws://127.0.0.1:8080/devtools/page/CCC"));
        assert_eq!(pick_target(&targets[..2]), None);
    }

    #[test]
    fn embeds_names_as_json_literals() {
        let js = add_to_collection_js(r#"x'); alert(1); ("\"#, &[400, 220]);
        assert!(js.contains(r#"const name = "x'); alert(1); (\"\\", ids = [400,220];"#));
        assert_eq!(
            set_hidden_js(&[1, 2], true),
            "(async () => { await collectionStore.SetAppsAsHidden([1,2], true); return true; })()"
        );
    }

    #[test]
    fn validates_input() {
        assert!(validate_app_ids(&[]).is_err());
        assert!(validate_app_ids(&[0]).is_err());
        assert!(validate_app_ids(&vec![1; MAX_APPS + 1]).is_err());
        assert!(validate_app_ids(&[400]).is_ok());
        assert!(validate_name("Play next").is_ok());
        for bad in ["", "   ", "a\nb", &"x".repeat(MAX_NAME + 1)] {
            assert!(validate_name(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn reads_values_and_exceptions() {
        let ok = json!({ "id": 1, "result": { "result": { "type": "boolean", "value": true } } });
        assert_eq!(evaluation_value(&ok), Ok(json!(true)));
        let thrown = json!({ "id": 1, "result": {
            "result": { "type": "object" },
            "exceptionDetails": { "text": "Uncaught", "exception": { "description": "TypeError: x is not a function\n    at <anonymous>:1:1" } },
        }});
        assert_eq!(
            evaluation_value(&thrown),
            Err("The Steam client rejected the request: TypeError: x is not a function".to_string())
        );
        let refused = json!({ "id": 1, "error": { "code": -32000, "message": "nope" } });
        assert!(evaluation_value(&refused).unwrap_err().contains("nope"));
    }

    /// Reads (never writes) from a Steam client running in debug mode:
    /// `cargo test steam_client -- --ignored --nocapture`
    #[test]
    #[ignore = "needs Steam running with -cef-enable-debugging"]
    fn live_read_only() {
        tauri::async_runtime::block_on(async {
            assert_eq!(steam_client_status().await, Ok(Status::Ready));
            let state = steam_client_state().await.expect("state");
            println!("hidden: {}, collections: {}", state.hidden.len(), state.collections.len());
            assert!(state.collections.iter().any(|c| c.id == "favorite"));
        });
    }
}
