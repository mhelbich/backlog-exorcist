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
/// Batches of 25 that may each wait 4 s for details stay well within TIMEOUT.
const MAX_OWNERSHIP: usize = 50;

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum Status {
    Ready,
    Unavailable,
    /// Devtools answer, but the client hasn't loaded the collections from cloud storage yet.
    Loading,
    ApiChanged { missing: Vec<String> },
}

#[derive(Deserialize)]
struct Check {
    loading: bool,
    missing: Vec<String>,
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

/// An app overview, reduced to what core uses. Times are Unix seconds.
#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ClientApp {
    app_id: u32,
    name: String,
    app_type: u32,
    parent_app_id: Option<u32>,
    in_library: bool,
    playtime_minutes: u64,
    last_played_at: Option<u64>,
    purchased_at: Option<u64>,
    review_percent: Option<u32>,
    metacritic_score: Option<u32>,
    size_on_disk: Option<u64>,
    owner_account_id: Option<u32>,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct ClientState {
    hidden: Vec<u32>,
    collections: Vec<Collection>,
    apps: Vec<ClientApp>,
    /// The store country Steam prices for (`GetIPCountry`); core checks the format.
    #[serde(default)]
    country: Option<String>,
}

/// A game's license flags (`eAppOwnershipFlags`) and whether it's free to play.
#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Ownership {
    app_id: u32,
    flags: u32,
    free_app: bool,
}

/// A game's library logo as the client loads it with the game's details. Core checks the file name
/// and builds the URL; null fields are unknown.
#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AppLogo {
    file: String,
    asset_time: Option<u64>,
    pinned: Option<String>,
    width_pct: Option<f64>,
    height_pct: Option<f64>,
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

// Never read `collectionStore.userCollections`: it's a keep-alive MobX computed over a plain field
// (no tracked dependencies), so one read before the collections have loaded caches the TypeError
// until Steam restarts. `collectionsFromStorage` is a plain getter over that field.
const CHECK_JS: &str = r#"(() => {
  const cs = globalThis.collectionStore, as = globalThis.appStore, missing = [];
  for (const m of ['SetAppsAsHidden', 'GetCollection', 'GetUserCollectionsByName', 'NewUnsavedCollection'])
    if (!cs || typeof cs[m] !== 'function') missing.push('collectionStore.' + m);
  if (!cs || !('collectionsFromStorage' in cs)) missing.push('collectionStore.collectionsFromStorage');
  if (!as || typeof as.GetAppOverviewByAppID !== 'function') missing.push('appStore.GetAppOverviewByAppID');
  if (!as || !('allApps' in as)) missing.push('appStore.allApps');
  if (missing.length > 0) return { loading: false, missing };
  const stored = cs.collectionsFromStorage;
  if (stored === undefined || stored === null) return { loading: true, missing };
  if (typeof stored.values !== 'function') missing.push('collectionStore.collectionsFromStorage.values');
  else if (!Array.isArray(as.allApps)) missing.push('appStore.allApps');
  return { loading: false, missing };
})()"#;

/// The user's collections and Favorites, read from storage (see CHECK_JS for why not `userCollections`).
const USER_COLLECTIONS_JS: &str = r#"const userCollections = () => {
  const stored = collectionStore.collectionsFromStorage;
  if (!stored) throw new Error('Steam is still loading your collections. Try again in a moment.');
  return Array.from(stored.values()).filter((c) => c && (String(c.id).startsWith('uc-') || c.id === 'favorite'));
};"#;

/// Hidden set, collections and every listed app, plus overviews for `extra` IDs the library doesn't
/// list (ended playtests). Numbers Steam leaves at 0 or unset come back as null.
pub fn read_state_js(extra: &[u32]) -> String {
    format!(
        r#"(async () => {{
  {USER_COLLECTIONS_JS}
  // The store country Steam prices for; cosmetic, so a failure leaves it unknown.
  let country = null;
  try {{ const c = await SteamClient.User.GetIPCountry(); if (/^[A-Z]{{2}}$/.test(c)) country = c; }} catch {{}}
  const ids = (c) => (c && c.allApps ? c.allApps : []).map((a) => a.appid).filter(Number.isInteger);
  const num = (v) => {{ const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.floor(n) : null; }};
  const app = (a, inLibrary) => ({{
    appId: a.appid, name: String(a.display_name ?? ''), appType: num(a.app_type) ?? 0,
    parentAppId: num(a.optional_parent_app_id), inLibrary,
    playtimeMinutes: num(a.minutes_playtime_forever) ?? 0, lastPlayedAt: num(a.rt_last_time_played),
    purchasedAt: num(a.rt_purchased_time),
    reviewPercent: num(a.review_percentage_without_bombs) ?? num(a.review_percentage_with_bombs),
    metacriticScore: num(a.metacritic_score), sizeOnDisk: num(a.size_on_disk), ownerAccountId: num(a.owner_account_id),
  }});
  const listed = appStore.allApps;
  const seen = new Set(listed.map((a) => a.appid));
  const unlisted = {extra}.filter((id) => !seen.has(id)).map((id) => appStore.GetAppOverviewByAppID(id)).filter(Boolean);
  return {{
    hidden: ids(collectionStore.GetCollection('hidden')),
    collections: userCollections().map((c) => ({{
      id: String(c.id), name: String(c.displayName), dynamic: !!c.bIsDynamic,
      editable: !!c.bAllowsDragAndDrop, appIds: ids(c),
    }})),
    apps: [...listed.map((a) => app(a, true)), ...unlisted.map((a) => app(a, false))]
      .filter((a) => Number.isInteger(a.appId) && a.appId > 0),
    country,
  }};
}})()"#,
        extra = json!(extra)
    )
}

/// The game's logo and placement. `RequestAppDetails` is what the client's game page uses: it
/// loads the details once (also for games never opened there) and unsubscribes. A game whose
/// details don't arrive in time throws, so that isn't stored as "no logo".
pub fn app_logo_js(app_id: u32) -> String {
    format!(
        r#"(async () => {{
  const id = {app_id};
  const details = await Promise.race([
    appDetailsStore.RequestAppDetails(id),
    new Promise((_, reject) => setTimeout(() => reject(new Error('The game details did not load in time')), 8000)),
  ]);
  const a = details && details.libraryAssets;
  if (!a || typeof a.strLogoImage !== 'string' || a.strLogoImage === '') return null;
  const p = a.logoPosition || {{}}, o = appStore.GetAppOverviewByAppID(id);
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {{
    file: a.strLogoImage,
    assetTime: (o && num(o.rt_store_asset_mtime)) || null,
    pinned: typeof p.pinnedPosition === 'string' ? p.pinnedPosition : null,
    widthPct: num(p.nWidthPct),
    heightPct: num(p.nHeightPct),
  }};
}})()"#
    )
}

/// License flags per game, from the details the game page loads. Up to MAX_OWNERSHIP apps per call,
/// 25 at a time; a game whose details don't arrive in 4 s is left out.
pub fn ownership_js(app_ids: &[u32]) -> String {
    format!(
        r#"(async () => {{
  const ids = {ids};
  const one = (id) => Promise.race([appDetailsStore.RequestAppDetails(id), new Promise((r) => setTimeout(() => r(null), 4000))]);
  const out = [];
  for (let i = 0; i < ids.length; i += 25) {{
    const batch = ids.slice(i, i + 25);
    const details = await Promise.all(batch.map(one));
    batch.forEach((id, j) => {{
      const d = details[j];
      if (d && Number.isInteger(d.eAppOwnershipFlags) && d.eAppOwnershipFlags >= 0)
        out.push({{ appId: id, flags: d.eAppOwnershipFlags, freeApp: d.bIsFreeApp === true }});
    }});
  }}
  return out;
}})()"#,
        ids = json!(app_ids)
    )
}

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

/// Takes apps out of the static user collection with this name. No such collection: nothing to do.
/// Like AddApps, RemoveApps silently ignores bare IDs and needs overviews.
pub fn remove_from_collection_js(name: &str, app_ids: &[u32]) -> String {
    format!(
        r#"(async () => {{
  const name = {name}, ids = {ids};
  const c = collectionStore.GetUserCollectionsByName(name)
    .find((c) => String(c.id).startsWith('uc-') && !c.bIsDynamic && c.bAllowsDragAndDrop);
  if (!c) return true;
  const overviews = ids.map((id) => appStore.GetAppOverviewByAppID(id)).filter(Boolean);
  c.AsDragDropCollection().RemoveApps(overviews);
  await c.Save();
  return true;
}})()"#,
        name = json!(name),
        ids = json!(app_ids)
    )
}

/// Creates an empty static collection, unless a writable one with this name exists already.
pub fn create_collection_js(name: &str) -> String {
    format!(
        r#"(async () => {{
  const name = {name};
  const same = collectionStore.GetUserCollectionsByName(name);
  if (same.some((c) => String(c.id).startsWith('uc-') && !c.bIsDynamic && c.bAllowsDragAndDrop)) return true;
  if (same.length > 0) throw new Error('"' + name + '" is taken by a collection the app can not use');
  await collectionStore.NewUnsavedCollection(name, undefined, []).Save();
  return true;
}})()"#,
        name = json!(name)
    )
}

/// Renames the static user collection with this ID. The ID stays the same (verified 2026-12-05).
pub fn rename_collection_js(id: &str, name: &str) -> String {
    format!(
        r#"(async () => {{
  {USER_COLLECTIONS_JS}
  const id = {id}, name = {name};
  const c = userCollections().find((c) => c.id === id);
  if (!c) throw new Error('The collection no longer exists');
  if (c.bIsDynamic || !c.bAllowsDragAndDrop) throw new Error('Dynamic collections are left alone');
  c.AsEditableCollection().displayName = name;
  await c.Save();
  return true;
}})()"#,
        id = json!(id),
        name = json!(name)
    )
}

/// Deletes the static user collection with this ID; the games stay in the library. Gone already: nothing to do.
pub fn delete_collection_js(id: &str) -> String {
    format!(
        r#"(async () => {{
  {USER_COLLECTIONS_JS}
  const id = {id};
  const c = userCollections().find((c) => c.id === id);
  if (!c) return true;
  if (c.bIsDynamic || !c.bAllowsDragAndDrop) throw new Error('Dynamic collections are left alone');
  await c.Delete();
  return true;
}})()"#,
        id = json!(id)
    )
}

/// User collection IDs look like `uc-<random>`, where the random part uses Base64-like characters
/// (seen: letters, digits, `*` and `+`); system ones (favorite, hidden, type-*) are refused.
pub fn validate_collection_id(id: &str) -> Result<(), String> {
    let rest = id.strip_prefix("uc-").unwrap_or_default();
    let ok = !rest.is_empty() && rest.len() <= 60 && rest.chars().all(|c| c.is_ascii_graphic() && c != '"' && c != '\\');
    if ok { Ok(()) } else { Err("Not the ID of a user collection.".to_string()) }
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

pub(crate) async fn target_url() -> Result<Option<String>, String> {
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
    let check: Check = serde_json::from_value(evaluate_at(&url, CHECK_JS).await?)
        .map_err(|_| "Unexpected answer from the Steam client.".to_string())?;
    Ok(status_of(check))
}

fn status_of(Check { loading, missing }: Check) -> Status {
    if !missing.is_empty() {
        Status::ApiChanged { missing }
    } else if loading {
        Status::Loading
    } else {
        Status::Ready
    }
}

#[tauri::command]
pub async fn steam_client_state(extra_app_ids: Option<Vec<u32>>) -> Result<ClientState, String> {
    let extra = extra_app_ids.unwrap_or_default();
    if !extra.is_empty() {
        validate_app_ids(&extra)?;
    }
    serde_json::from_value(evaluate(&read_state_js(&extra)).await?)
        .map_err(|_| "The Steam client sent library data in an unexpected shape.".to_string())
}

#[tauri::command]
pub async fn steam_client_app_logo(app_id: u32) -> Result<Option<AppLogo>, String> {
    validate_app_ids(&[app_id])?;
    serde_json::from_value(evaluate(&app_logo_js(app_id)).await?)
        .map_err(|_| "The Steam client sent the logo in an unexpected shape.".to_string())
}

#[tauri::command]
pub async fn steam_client_ownership(app_ids: Vec<u32>) -> Result<Vec<Ownership>, String> {
    validate_app_ids(&app_ids)?;
    if app_ids.len() > MAX_OWNERSHIP {
        return Err(format!("At most {MAX_OWNERSHIP} apps per call."));
    }
    serde_json::from_value(evaluate(&ownership_js(&app_ids)).await?)
        .map_err(|_| "The Steam client sent license data in an unexpected shape.".to_string())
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

#[tauri::command]
pub async fn steam_client_remove_from_collection(name: String, app_ids: Vec<u32>) -> Result<(), String> {
    validate_name(&name)?;
    validate_app_ids(&app_ids)?;
    evaluate(&remove_from_collection_js(&name, &app_ids)).await.map(|_| ())
}

#[tauri::command]
pub async fn steam_client_create_collection(name: String) -> Result<(), String> {
    validate_name(&name)?;
    evaluate(&create_collection_js(&name)).await.map(|_| ())
}

#[tauri::command]
pub async fn steam_client_rename_collection(id: String, name: String) -> Result<(), String> {
    validate_collection_id(&id)?;
    validate_name(&name)?;
    evaluate(&rename_collection_js(&id, &name)).await.map(|_| ())
}

#[tauri::command]
pub async fn steam_client_delete_collection(id: String) -> Result<(), String> {
    validate_collection_id(&id)?;
    evaluate(&delete_collection_js(&id)).await.map(|_| ())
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
        let js = remove_from_collection_js(r#"x'); alert(1); ("\"#, &[400]);
        assert!(js.contains(r#"const name = "x'); alert(1); (\"\\", ids = [400];"#));
        assert!(js.contains("RemoveApps(overviews)"));
        assert_eq!(
            set_hidden_js(&[1, 2], true),
            "(async () => { await collectionStore.SetAppsAsHidden([1,2], true); return true; })()"
        );
    }

    #[test]
    fn embeds_ownership_app_ids_as_a_json_array() {
        let js = ownership_js(&[230_410, 1_942_280]);
        assert!(js.contains("const ids = [230410,1942280];"));
        assert!(js.contains("d.eAppOwnershipFlags"));
    }

    #[test]
    fn embeds_the_app_id_as_a_number() {
        let js = app_logo_js(230_410);
        assert!(js.contains("const id = 230410;"));
        assert!(js.contains("appDetailsStore.RequestAppDetails(id)"));
    }

    #[test]
    fn embeds_collection_edits_as_json_literals() {
        assert!(create_collection_js(r#"x"); evil(""#).contains(r#"const name = "x\"); evil(\"";"#));
        let js = rename_collection_js("uc-abc", r#"a"b"#);
        assert!(js.contains(r#"const id = "uc-abc", name = "a\"b";"#));
        assert!(js.contains("AsEditableCollection().displayName = name"));
        assert!(delete_collection_js("uc-abc").contains(r#"const id = "uc-abc";"#));
    }

    #[test]
    fn accepts_only_user_collection_ids() {
        for ok in ["uc-1a2B3c", "uc-a_b-c", "uc-J*+StnrgTpMgs", "uc-a/b="] {
            assert!(validate_collection_id(ok).is_ok(), "{ok}");
        }
        for bad in ["", "uc-", "favorite", "hidden", "type-music", "uc-a\"b", "uc-a\\b", "uc-a b", "uc-ä", &format!("uc-{}", "x".repeat(61))] {
            assert!(validate_collection_id(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn never_reads_the_user_collections_computed() {
        // One early read caches a TypeError in Steam until it restarts (see CHECK_JS).
        let scripts = [
            CHECK_JS.to_string(),
            read_state_js(&[400]),
            rename_collection_js("uc-abc", "x"),
            delete_collection_js("uc-abc"),
            add_to_collection_js("x", &[400]),
            remove_from_collection_js("x", &[400]),
            create_collection_js("x"),
        ];
        for js in &scripts {
            assert!(!js.contains(".userCollections"), "{js}");
        }
        assert!(read_state_js(&[]).contains("collections: userCollections().map"));
        assert!(rename_collection_js("uc-abc", "x").contains("userCollections().find"));
    }

    #[test]
    fn reports_loading_until_the_collections_are_there() {
        let check = |loading, missing: &[&str]| Check { loading, missing: missing.iter().map(|s| s.to_string()).collect() };
        assert_eq!(status_of(check(true, &[])), Status::Loading);
        assert_eq!(status_of(check(false, &[])), Status::Ready);
        assert_eq!(
            status_of(check(false, &["appStore.allApps"])),
            Status::ApiChanged { missing: vec!["appStore.allApps".to_string()] }
        );
        assert_eq!(serde_json::to_value(Status::Loading).unwrap(), json!({ "kind": "loading" }));
    }

    #[test]
    fn embeds_extra_app_ids_as_a_json_array() {
        assert!(read_state_js(&[4731550, 400]).contains("const unlisted = [4731550,400].filter"));
        assert!(read_state_js(&[]).contains("const unlisted = [].filter"));
    }

    #[test]
    fn parses_client_apps_with_missing_numbers() {
        let state: ClientState = serde_json::from_value(json!({
            "hidden": [400],
            "collections": [],
            "apps": [{ "appId": 2708401921u32, "name": "Soulframe", "appType": 1073741824, "parentAppId": null,
                       "inLibrary": true, "playtimeMinutes": 0, "lastPlayedAt": null, "purchasedAt": 1600000000,
                       "reviewPercent": null, "metacriticScore": 82, "sizeOnDisk": null, "ownerAccountId": null }],
        }))
        .unwrap();
        assert_eq!(state.apps[0].app_id, 2_708_401_921);
        assert_eq!(state.apps[0].metacritic_score, Some(82));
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
            // 4731550: an ended playtest on the developer account; unknown IDs are simply skipped.
            let state = steam_client_state(Some(vec![4_731_550])).await.expect("state");
            let unlisted: Vec<_> = state.apps.iter().filter(|a| !a.in_library).map(|a| (&a.name, a.app_type)).collect();
            println!("unlisted: {unlisted:?}");
            println!(
                "hidden: {}, collections: {}, apps: {}",
                state.hidden.len(),
                state.collections.len(),
                state.apps.len()
            );
            assert!(state.collections.iter().any(|c| c.id == "favorite"));
            // 230410 Warframe: has a hashed logo with a placement.
            let logo = steam_client_app_logo(230_410).await.expect("logo");
            println!("logo: {logo:?}");
            assert!(logo.is_some_and(|l| l.file.ends_with(".png")));
            println!("country: {:?}", state.country);
            let owned = steam_client_ownership(vec![230_410, 1_942_280]).await.expect("ownership");
            println!("ownership: {owned:?}");
            assert_eq!(owned.len(), 2);
        });
    }
}
