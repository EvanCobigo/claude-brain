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

/// A remote's address as one short name, the same for every way to write it: host/owner/name (`repo_name` in
/// cloud/claude_brain_relay.py does the same). Never a user name, a password, a token, a port, or what follows ? or #.
pub fn repo_name(url: &str) -> Option<String> {
    let url = url.trim().replace('\\', "/");
    let url = url.split(['?', '#']).next().unwrap_or("");
    let (scheme, rest) = match url.split_once("://") {
        Some((s, r)) => (s.to_lowercase(), r),
        None => (String::new(), url),
    };
    let tail = |s: &str| s.rsplit('@').next().unwrap_or("").to_string();
    let (mut host, mut path) = if !scheme.is_empty() && scheme != "file" {
        let (mut h, mut p) = rest.split_once('/').unwrap_or((rest, ""));
        while p.split('/').next().is_some_and(|x| x.contains('@')) {
            (h, p) = p.split_once('/').unwrap_or((p, "")); // a password with a slash in it
        }
        let h = tail(h);
        let bare = h.split_once(':').filter(|(_, n)| n.chars().all(|c| c.is_ascii_digit())).map(|(h, _)| h.to_string());
        (bare.unwrap_or(h), p.to_string())
    } else if scheme.is_empty() && rest.split('/').next().is_some_and(|x| x.find(':').is_some_and(|i| i > 1)) {
        let r = tail(rest); // user@host:owner/name
        let (h, p) = r.split_once(':').unwrap_or((&r, ""));
        (h.to_string(), p.to_string())
    } else {
        ("file".into(), rest.to_string()) // a folder on this computer
    };
    path = path.split('/').filter(|x| !x.is_empty()).collect::<Vec<_>>().join("/");
    path = path.strip_suffix(".git").unwrap_or(&path).trim_end_matches('/').to_string();
    if host == "127.0.0.1" || host == "localhost" {
        // Claude Code on the web reaches GitHub through a door on its own machine
        if let Some(p) = path.strip_prefix("git/").filter(|p| p.split('/').count() == 2).map(str::to_string) {
            (host, path) = ("github.com".into(), p);
        }
    }
    if host.is_empty() || path.is_empty() || host.contains(['@', ':']) {
        return None;
    }
    Some(format!("{}/{path}", host.to_lowercase()).chars().take(200).collect())
}

/// Which repository a folder belongs to (its remote, or its first commit if it has none) and the top folder of this checkout.
pub fn repo_and_top(cwd: &str) -> (Option<String>, Option<String>) {
    let urls = run(cwd, "git", &["config", "--get-regexp", r"^remote\..*\.url$"]).unwrap_or_default();
    let urls: Vec<_> = urls.lines().filter_map(|l| l.split_once(' ')).collect();
    let url = urls.iter().find(|u| u.0 == "remote.origin.url").or(urls.first()).map(|u| u.1);
    let repo = url.and_then(repo_name).or_else(|| {
        let roots = run(cwd, "git", &["rev-list", "--max-parents=0", "HEAD"])?;
        roots.split_whitespace().min().map(|r| format!("root:{r}"))
    });
    (repo, run(cwd, "git", &["rev-parse", "--show-toplevel"]))
}

/// Follows (session, folder) pokes and sends a `Git` event per session, throttled.
pub fn spawn(pokes: Receiver<(String, String)>, tx: Sender<Event>) {
    thread::spawn(move || {
        // folder -> (last probe, last PR lookup, PR found then)
        let mut seen: HashMap<String, (Instant, Option<Instant>, Option<u64>)> = HashMap::new();
        let mut whose: HashMap<String, (Option<String>, Option<String>)> = HashMap::new(); // folder -> repository, checkout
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
            let ev = {
                let (repo, top) = whose.entry(cwd.clone()).or_insert_with(|| repo_and_top(&cwd));
                let mut e = git_event(&sid, &branch, dirty, entry.2);
                for (k, v) in [("repo", &*repo), ("top", &*top)] {
                    if let Some(v) = v {
                        e[k] = json!(v);
                    }
                }
                e
            };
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

#[cfg(test)]
mod tests {
    use super::repo_name;

    #[test]
    fn one_name_for_every_way_to_write_it_and_no_secret() {
        for url in [
            "https://github.com/o/r",
            "https://GitHub.com/o/r.git/",
            "git@github.com:o/r.git",
            "ssh://git@github.com:22/o/r.git",
            "http://local_proxy@127.0.0.1:41234/git/o/r",
            "https://ann:SECRET@github.com/o/r.git",
            "https://SECRET@github.com/o/r",
            "https://ann:SEC@RET@github.com/o/r",
            "https://ann:SEC/RET@github.com/o/r",
            "https://github.com/o/r.git?token=SECRET",
            "https://github.com/o/r#SECRET",
            "SECRET@github.com:o/r.git",
        ] {
            assert_eq!(repo_name(url).as_deref(), Some("github.com/o/r"), "{url}");
        }
        assert_eq!(repo_name("/srv/git/r.git").as_deref(), Some("file/srv/git/r"));
        assert_eq!(repo_name("C:\\git\\r").as_deref(), Some("file/C:/git/r"));
        assert_eq!(repo_name(""), None);
    }
}
