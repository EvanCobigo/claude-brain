//! Adds (or removes) the HTTP hooks that feed the collector to a settings.json.

use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use serde_json::{Value, json};

pub const EVENTS: [&str; 16] = [
    "SessionStart",
    "SessionEnd",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "SubagentStart",
    "SubagentStop",
    "TaskCreated",
    "TaskCompleted",
    "Stop",
    "PreCompact",
    "PostCompact",
    "Notification",
    "PermissionRequest",
    "PermissionDenied",
];

pub fn settings_path(project: &Path, user: bool) -> Result<PathBuf> {
    if user {
        let home = std::env::var_os("USERPROFILE")
            .or_else(|| std::env::var_os("HOME"))
            .context("no home folder found")?;
        Ok(PathBuf::from(home).join(".claude").join("settings.json"))
    } else {
        Ok(project.join(".claude").join("settings.json"))
    }
}

pub fn url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/event")
}

pub fn run(path: &Path, port: u16, uninstall: bool) -> Result<()> {
    let mut settings: Value = match fs::read_to_string(path) {
        Ok(t) if !t.trim().is_empty() => {
            serde_json::from_str(&t).with_context(|| format!("{} is not valid JSON", path.display()))?
        }
        _ => json!({}),
    };
    if !settings.is_object() {
        bail!("{} is not a JSON object", path.display());
    }
    let changed = if uninstall { remove(&mut settings, port) } else { add(&mut settings, port) };
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(path, serde_json::to_string_pretty(&settings)? + "\n")?;
    let verb = if uninstall { "Removed" } else { "Added" };
    println!("{verb} claude-brain hooks for {changed} events in {}", path.display());
    Ok(())
}

pub fn add(settings: &mut Value, port: u16) -> usize {
    let u = url(port);
    if !settings["hooks"].is_object() {
        settings["hooks"] = json!({});
    }
    let mut n = 0;
    for ev in EVENTS {
        let groups = &mut settings["hooks"][ev];
        if !groups.is_array() {
            *groups = json!([]);
        }
        let present = groups.as_array().unwrap().iter().any(|g| {
            g["hooks"].as_array().is_some_and(|hs| hs.iter().any(|h| h["url"] == u.as_str()))
        });
        if !present {
            groups
                .as_array_mut()
                .unwrap()
                .push(json!({"hooks": [{"type": "http", "url": u, "timeout": 2}]}));
            n += 1;
        }
    }
    n
}

pub fn remove(settings: &mut Value, port: u16) -> usize {
    let u = url(port);
    let mut n = 0;
    let Some(hooks) = settings["hooks"].as_object_mut() else { return 0 };
    for (_, groups) in hooks.iter_mut() {
        let Some(gs) = groups.as_array_mut() else { continue };
        for g in gs.iter_mut() {
            if let Some(hs) = g["hooks"].as_array_mut() {
                let before = hs.len();
                hs.retain(|h| h["url"] != u.as_str());
                n += before - hs.len();
            }
        }
        gs.retain(|g| g["hooks"].as_array().is_none_or(|h| !h.is_empty()));
    }
    hooks.retain(|_, g| g.as_array().is_none_or(|a| !a.is_empty()));
    n
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn add_is_idempotent_and_remove_keeps_other_hooks() {
        let mut s = json!({"hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "x"}]}]}});
        assert_eq!(add(&mut s, 7878), EVENTS.len());
        assert_eq!(add(&mut s, 7878), 0);
        assert_eq!(remove(&mut s, 7878), EVENTS.len());
        assert_eq!(s["hooks"]["PreToolUse"][0]["hooks"][0]["command"], "x");
        assert!(s["hooks"].get("Stop").is_none());
    }

    #[test]
    fn cloud_hooks_replace_themselves() {
        let mut s = json!({});
        add_cloud(&mut s, "https://a.example");
        add_cloud(&mut s, "https://b.example");
        let hs = s["hooks"]["PreToolUse"].as_array().unwrap();
        assert_eq!(hs.len(), 1);
        assert!(hs[0]["hooks"][0]["command"].as_str().unwrap().contains("https://b.example"));
        assert_eq!(hs[0]["hooks"][0]["async"], true);
        assert_eq!(remove_cloud(&mut s), EVENTS.len());
    }
}

/// The hook script for cloud sessions, written into the repo by `install-cloud`.
pub const CLOUD_SCRIPT: &str = include_str!("../cloud/claude_brain_relay.py");
const CLOUD_SCRIPT_PATH: &str = ".claude/hooks/claude_brain_relay.py";

pub fn cloud_command(url: &str) -> String {
    format!("python3 \"$CLAUDE_PROJECT_DIR/{CLOUD_SCRIPT_PATH}\" {url} 2>/dev/null || true")
}

/// Add background command hooks that forward every event to a relay.
pub fn add_cloud(settings: &mut Value, url: &str) -> usize {
    remove_cloud(settings);
    if !settings["hooks"].is_object() {
        settings["hooks"] = json!({});
    }
    let cmd = cloud_command(url);
    for ev in EVENTS {
        let groups = &mut settings["hooks"][ev];
        if !groups.is_array() {
            *groups = json!([]);
        }
        groups
            .as_array_mut()
            .unwrap()
            .push(json!({"hooks": [{"type": "command", "command": cmd, "async": true, "timeout": 15}]}));
    }
    EVENTS.len()
}

pub fn remove_cloud(settings: &mut Value) -> usize {
    let mut n = 0;
    let Some(hooks) = settings["hooks"].as_object_mut() else { return 0 };
    for (_, groups) in hooks.iter_mut() {
        let Some(gs) = groups.as_array_mut() else { continue };
        for g in gs.iter_mut() {
            if let Some(hs) = g["hooks"].as_array_mut() {
                let before = hs.len();
                hs.retain(|h| !h["command"].as_str().is_some_and(|c| c.contains("claude_brain_relay.py")));
                n += before - hs.len();
            }
        }
        gs.retain(|g| g["hooks"].as_array().is_none_or(|h| !h.is_empty()));
    }
    hooks.retain(|_, g| g.as_array().is_none_or(|a| !a.is_empty()));
    n
}

pub fn cloud(repo: &Path, url: &str) -> Result<()> {
    if !url.starts_with("https://") {
        bail!("the relay URL should start with https://");
    }
    let url = url.trim_end_matches('/');
    let script = repo.join(CLOUD_SCRIPT_PATH);
    fs::create_dir_all(script.parent().unwrap())?;
    fs::write(&script, CLOUD_SCRIPT)?;
    let path = repo.join(".claude").join("settings.json");
    let mut settings: Value = match fs::read_to_string(&path) {
        Ok(t) if !t.trim().is_empty() => serde_json::from_str(&t).with_context(|| format!("{} is not valid JSON", path.display()))?,
        _ => json!({}),
    };
    let n = add_cloud(&mut settings, url);
    fs::write(&path, serde_json::to_string_pretty(&settings)? + "\n")?;
    println!("Wrote {}", script.display());
    println!("Added relay hooks for {n} events to {}", path.display());
    println!("Commit both files and push. Cloud sessions started on that branch will send events to {url}.");
    Ok(())
}

/// Undo `cloud`: drop the relay hooks and the script.
pub fn uncloud(repo: &Path) -> Result<()> {
    let path = repo.join(".claude").join("settings.json");
    if let Ok(t) = fs::read_to_string(&path) {
        if !t.trim().is_empty() {
            let mut settings: Value = serde_json::from_str(&t).with_context(|| format!("{} is not valid JSON", path.display()))?;
            let n = remove_cloud(&mut settings);
            fs::write(&path, serde_json::to_string_pretty(&settings)? + "\n")?;
            println!("Removed {n} relay hooks from {}", path.display());
        }
    }
    let script = repo.join(CLOUD_SCRIPT_PATH);
    if fs::remove_file(&script).is_ok() {
        println!("Deleted {}", script.display());
    }
    Ok(())
}
