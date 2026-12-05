//! Restarts the Steam client with or without debug mode (ADR 0013), so the user doesn't have to
//! exit Steam and type a command. JS passes only a bool: the executable comes from Steam's own
//! install record (Windows registry) or PATH (Linux), never from the webview, and the only
//! arguments are `-shutdown` and `-cef-enable-debugging`.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use tokio::time::{Instant, sleep};

use crate::steam_client;

const DEBUG_FLAG: &str = "-cef-enable-debugging";
const EXIT_TIMEOUT: Duration = Duration::from_secs(60);
const START_TIMEOUT: Duration = Duration::from_secs(120);
const POLL: Duration = Duration::from_millis(500);
/// Steam's helper processes linger briefly after the main process is gone.
const SETTLE: Duration = Duration::from_secs(2);

const NOT_FOUND: &str = "Couldn't find the Steam client on this computer.";

// --- Finding and watching Steam ---

/// The data of `name` in `reg query` output (`    SteamExe    REG_SZ    c:/...`).
pub fn parse_reg_value(output: &str, name: &str) -> Option<String> {
    output.lines().find_map(|line| {
        let rest = line.trim_start().strip_prefix(name)?;
        if !rest.starts_with(char::is_whitespace) {
            return None;
        }
        let rest = rest.trim_start();
        let rest = rest.strip_prefix("REG_SZ").or_else(|| rest.strip_prefix("REG_EXPAND_SZ"))?;
        let value = rest.trim();
        (!value.is_empty()).then(|| value.to_string())
    })
}

/// `tasklist /FO CSV /NH` lists a process as `"steam.exe","1234",...`; with none it prints an
/// info line in the system's language.
pub fn tasklist_has_steam(output: &str) -> bool {
    output.lines().any(|line| line.to_ascii_lowercase().starts_with("\"steam.exe\""))
}

/// Only an existing file called steam.exe counts.
pub fn is_steam_exe(path: &Path) -> bool {
    path.file_name().is_some_and(|n| n.eq_ignore_ascii_case("steam.exe")) && path.is_file()
}

#[cfg(windows)]
fn hidden_command(program: &str) -> Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut cmd = Command::new(program);
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

#[cfg(windows)]
fn steam_exe() -> Result<PathBuf, String> {
    let output = hidden_command("reg")
        .args(["query", r"HKCU\Software\Valve\Steam", "/v", "SteamExe"])
        .output()
        .map_err(|_| NOT_FOUND.to_string())?;
    let path = parse_reg_value(&String::from_utf8_lossy(&output.stdout), "SteamExe")
        .map(PathBuf::from)
        .ok_or(NOT_FOUND)?;
    if is_steam_exe(&path) { Ok(path) } else { Err(NOT_FOUND.to_string()) }
}

#[cfg(windows)]
fn steam_running() -> bool {
    hidden_command("tasklist")
        .args(["/FI", "IMAGENAME eq steam.exe", "/FO", "CSV", "/NH"])
        .output()
        .is_ok_and(|o| tasklist_has_steam(&String::from_utf8_lossy(&o.stdout)))
}

/// On Linux, `steam` from PATH (the distro package's launcher).
#[cfg(target_os = "linux")]
fn steam_exe() -> Result<PathBuf, String> {
    let path = std::env::var_os("PATH").ok_or(NOT_FOUND)?;
    std::env::split_paths(&path)
        .map(|dir| dir.join("steam"))
        .find(|p| p.is_file())
        .ok_or_else(|| NOT_FOUND.to_string())
}

#[cfg(target_os = "linux")]
fn steam_running() -> bool {
    std::fs::read_dir("/proc").is_ok_and(|entries| {
        entries
            .flatten()
            .any(|e| std::fs::read_to_string(e.path().join("comm")).is_ok_and(|comm| comm.trim() == "steam"))
    })
}

#[cfg(not(any(windows, target_os = "linux")))]
fn steam_exe() -> Result<PathBuf, String> {
    Err("Restarting Steam isn't supported on this system yet. Restart it yourself.".to_string())
}

#[cfg(not(any(windows, target_os = "linux")))]
fn steam_running() -> bool {
    false
}

/// Starts `exe` with `args`, detached from our stdio; a thread reaps it so it never lingers as a zombie.
fn launch(exe: &Path, args: &[&str]) -> Result<(), String> {
    #[cfg(windows)]
    let mut cmd = hidden_command(&exe.to_string_lossy());
    #[cfg(not(windows))]
    let mut cmd = Command::new(exe);
    let mut child = cmd
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Couldn't start the Steam client.".to_string())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

async fn running() -> bool {
    tauri::async_runtime::spawn_blocking(steam_running).await.unwrap_or(false)
}

// --- Command ---

/// Closes Steam if it's running (`-shutdown`, like Steam → Exit), waits until it's gone, then
/// starts it again, with `-cef-enable-debugging` if `debug`. With `debug`, it also waits until
/// the devtools answer; the client's stores can still be loading then, so callers check the status.
#[tauri::command]
pub async fn steam_client_restart(debug: bool) -> Result<(), String> {
    let exe = steam_exe()?;

    if running().await {
        launch(&exe, &["-shutdown"])?;
        let deadline = Instant::now() + EXIT_TIMEOUT;
        while running().await {
            if Instant::now() > deadline {
                return Err(
                    "Steam didn't close within a minute. A game or a dialog may be keeping it open: exit Steam yourself and try again."
                        .to_string(),
                );
            }
            sleep(POLL).await;
        }
        sleep(SETTLE).await;
    }

    launch(&exe, if debug { &[DEBUG_FLAG] } else { &[] })?;
    if !debug {
        return Ok(());
    }

    let deadline = Instant::now() + START_TIMEOUT;
    loop {
        if steam_client::target_url().await.ok().flatten().is_some() {
            return Ok(());
        }
        if Instant::now() > deadline {
            return Err("Steam started, but its debug mode didn't come up within two minutes. Is Steam waiting for a login or an update?".to_string());
        }
        sleep(Duration::from_secs(1)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_steam_path_from_reg_output() {
        let output = "\r\nHKEY_CURRENT_USER\\Software\\Valve\\Steam\r\n    SteamExe    REG_SZ    c:/program files (x86)/steam/steam.exe\r\n\r\n";
        assert_eq!(parse_reg_value(output, "SteamExe").as_deref(), Some("c:/program files (x86)/steam/steam.exe"));
        assert_eq!(parse_reg_value("    SteamExeOld    REG_SZ    x", "SteamExe"), None);
        assert_eq!(parse_reg_value("    SteamExe    REG_DWORD    0x1", "SteamExe"), None);
        assert_eq!(parse_reg_value("", "SteamExe"), None);
    }

    #[test]
    fn finds_steam_in_tasklist_output() {
        assert!(tasklist_has_steam("\"steam.exe\",\"7556\",\"Console\",\"1\",\"111.748 K\"\r\n"));
        assert!(tasklist_has_steam("\"Steam.exe\",\"7556\",\"Console\",\"1\",\"1 K\""));
        assert!(!tasklist_has_steam("INFO: No tasks are running which match the specified criteria.\r\n"));
        assert!(!tasklist_has_steam("\"steamwebhelper.exe\",\"1\",\"Console\",\"1\",\"1 K\""));
    }

    #[test]
    fn accepts_only_a_file_named_steam_exe() {
        assert!(!is_steam_exe(Path::new("C:/Windows/System32/cmd.exe")));
        assert!(!is_steam_exe(Path::new("C:/does/not/exist/steam.exe")));
    }
}
