//! The session's git state for the git panel: branch, uncommitted files and the open PR.
//! Hooks sent over HTTP can't run commands, so the app asks git (and `gh`, if it is
//! installed) itself, in the session's folder, at most every few seconds.

use std::collections::HashMap;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::event::{Event, now};

fn run(cwd: &str, prog: &str, args: &[&str]) -> Option<String> {
    let mut c = Command::new(prog);
    c.args(args).current_dir(Path::new(cwd)).env("GH_PROMPT_DISABLED", "1").env("GIT_OPTIONAL_LOCKS", "0");
    c.stdin(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // no console window
    }
    let out = c.output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Branch and uncommitted file count; None when `cwd` isn't in a git repo (or git is missing).
pub fn branch_and_dirty(cwd: &str) -> Option<(String, usize)> {
    let mut branch = run(cwd, "git", &["rev-parse", "--abbrev-ref", "HEAD"])?;
    if branch == "HEAD" {
        branch = run(cwd, "git", &["rev-parse", "--short", "HEAD"]).map(|s| format!("detached {s}")).unwrap_or(branch);
    }
    let dirty = run(cwd, "git", &["status", "--porcelain"]).map(|s| s.lines().count()).unwrap_or(0);
    Some((branch, dirty))
}

/// The open PR for the checked-out branch. None if `gh` isn't installed or finds none.
pub fn open_pr(cwd: &str) -> Option<u64> {
    run(cwd, "gh", &["pr", "view", "--json", "number,state", "-q", "select(.state==\"OPEN\") | .number"])?.parse().ok()
}

/// Follows (session, folder) pokes and sends a `Git` event per session, throttled.
pub fn spawn(pokes: Receiver<(String, String)>, tx: Sender<Event>) {
    thread::spawn(move || {
        // folder -> (last probe, last PR lookup, PR found then)
        let mut seen: HashMap<String, (Instant, Option<Instant>, Option<u64>)> = HashMap::new();
        loop {
            let (sid, cwd) = match pokes.recv_timeout(Duration::from_secs(3600)) {
                Ok(p) => p,
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => return,
            };
            // Skip bursts: one probe per folder every 8 s.
            if seen.get(&cwd).is_some_and(|s| s.0.elapsed() < Duration::from_secs(8)) {
                continue;
            }
            let Some((branch, dirty)) = branch_and_dirty(&cwd) else { continue };
            let entry = seen.entry(cwd.clone()).or_insert((Instant::now(), None, None));
            entry.0 = Instant::now();
            if entry.1.is_none_or(|t| t.elapsed() > Duration::from_secs(60)) {
                entry.1 = Some(Instant::now());
                entry.2 = open_pr(&cwd);
            }
            let ev = git_event(&sid, &branch, dirty, entry.2);
            if tx.send(Event::new(now(), ev)).is_err() {
                return;
            }
        }
    });
}

pub fn git_event(sid: &str, branch: &str, dirty: usize, pr: Option<u64>) -> Value {
    let mut e = json!({"hook_event_name": "Git", "session_id": sid, "branch": branch, "dirty": dirty});
    if let Some(n) = pr {
        e["pr"] = json!(n);
    }
    e
}
