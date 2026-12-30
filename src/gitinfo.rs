//! The session's git state for the git panel: branch, uncommitted files and the open PR.
//! Hooks sent over HTTP can't run commands, so the app asks git (and `gh`, if it is
//! installed) itself, in the session's folder, at most every few seconds.

use std::collections::hash_map::DefaultHasher;
use std::collections::{BTreeMap, HashMap};
use std::hash::{Hash, Hasher};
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

/// How long an answer about a folder holds: a remote can be added or renamed later.
const ASK_AGAIN: Duration = Duration::from_secs(600);
type Whose = (Option<String>, Option<String>); // repository, checkout

/// What is known about a folder. Asked again after a while; a question that brings nothing takes nothing away.
fn whose_is(known: &mut HashMap<String, (Instant, Whose)>, cwd: &str, now: Instant, ask: impl FnOnce(&str) -> Whose) -> Whose {
    let old = known.get(cwd);
    if let Some((_, w)) = old.filter(|(at, _)| now.duration_since(*at) < ASK_AGAIN) {
        return w.clone();
    }
    let (was_repo, was_top) = old.map(|o| o.1.clone()).unwrap_or_default();
    let (repo, top) = ask(cwd);
    let w = (repo.or(was_repo), top.or(was_top));
    known.insert(cwd.to_string(), (now, w.clone()));
    w
}

const WORK_FILES: usize = 300;
const WORK_CHARS: usize = 20_000;
const WORK_TIPS: usize = 40;

/// What a session's checkout looked like before: per branch the head first seen there, the branches it was on, and the last answer.
#[derive(Default)]
struct Work {
    from: HashMap<String, String>,
    been: Vec<String>,
    is: String,
    sent: Option<Instant>,
}

/// The output of git as it is; None when it failed.
fn git(cwd: &str, args: &[&str]) -> Option<String> {
    let mut c = Command::new("git");
    c.args(args).current_dir(Path::new(cwd)).env("GIT_OPTIONAL_LOCKS", "0").stdin(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // no console window
    }
    let out = c.output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// path -> how it differs (A, M, D ...) from a commit
fn differ(cwd: &str, from: &str) -> Option<BTreeMap<String, String>> {
    let out = git(cwd, &["-c", "diff.relative=false", "diff", "--name-status", "-z", "--no-renames", "--ignore-submodules", "--no-ext-diff", from])?;
    let l: Vec<&str> = out.split('\0').collect();
    Some(l.chunks_exact(2).map(|x| (x[1].to_string(), x[0].to_string())).collect())
}

/// What git says of the work on this branch, so that the relay can tell when a change is merged or gone. `git_work` in
/// cloud/claude_brain_relay.py does the same and says what is in it. Paths, branch names and commit ids only.
fn git_work(cwd: &str, branch: &str, last: &mut Work) -> Option<Value> {
    let short = |s: &str| s.chars().take(12).collect::<String>();
    let refs = |args: &[&str]| -> Vec<Vec<String>> {
        let out = git(cwd, &[&["for-each-ref"], args].concat()).unwrap_or_default();
        out.lines().map(|l| l.split_whitespace().map(String::from).collect::<Vec<_>>()).filter(|l| !l.is_empty()).collect()
    };
    let count = format!("--count={WORK_TIPS}");
    let tips = |of: &str| -> Vec<String> {
        refs(&["--merged", of, "--sort=-committerdate", &count, "--format=%(objectname:short=12)", "refs/heads", "refs/remotes"]).into_iter().map(|x| x[0].clone()).collect()
    };
    let at = now();
    let head = git(cwd, &["rev-parse", "HEAD"])?.trim().to_string();
    let known = refs(&["--format=%(refname) %(symref)", "refs/remotes/origin/HEAD", "refs/remotes/origin/main", "refs/remotes/origin/master", "refs/heads/main", "refs/heads/master"]);
    let main = known.iter().find(|x| x[0] == "refs/remotes/origin/HEAD").and_then(|x| x.get(1)?.strip_prefix("refs/remotes/origin/").map(String::from));
    let main = main.or_else(|| ["main", "master"].into_iter().find(|n| known.iter().any(|x| x[0].ends_with(&format!("/{n}")))).map(String::from));
    let mut ends: Vec<String> = vec![];
    if let Some(m) = &main {
        for r in [format!("refs/remotes/origin/{m}"), format!("refs/heads/{m}")] {
            for x in refs(&["--format=%(objectname)", &r]) {
                if !ends.contains(&x[0]) {
                    ends.push(x[0].clone());
                }
            }
        }
    }
    let fork = ends.first().filter(|_| main.as_deref() != Some(branch)).and_then(|e| git(cwd, &["merge-base", "HEAD", e])).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let own = fork.is_none();
    let mut start = fork.unwrap_or_else(|| last.from.entry(branch.to_string()).or_insert_with(|| head.clone()).clone());
    let mut diff = differ(cwd, &start);
    if diff.is_none() && own && start != head {
        start = head.clone(); // the history was rewritten and cleaned up: begin again
        last.from.insert(branch.to_string(), head.clone());
        diff = differ(cwd, &start);
    }
    let base = if own { format!("@{}", short(&start)) } else { main.clone().unwrap_or_default() };
    let (diff, open) = (diff?, differ(cwd, "HEAD")?);
    let new = git(cwd, &["ls-files", "--others", "--exclude-standard", "-z", "--full-name", ":/"])?;
    let new: Vec<&str> = new.split('\0').filter(|p| !p.is_empty()).collect();
    let mut same: Vec<String> = vec![];
    if !own {
        for e in &ends {
            let d = differ(cwd, e)?;
            same.extend(diff.keys().filter(|p| !d.contains_key(*p)).cloned());
        }
    }
    let mut marks: Vec<String> = diff
        .iter()
        .map(|(p, s)| {
            let gone = s == "D" && !new.contains(&p.as_str());
            format!("{}{p}", if same.contains(p) { "=" } else if gone { "-" } else if open.contains_key(p) { "*" } else { " " })
        })
        .collect();
    marks.extend(new.iter().filter(|p| !diff.contains_key(**p)).map(|p| format!("*{p}")));
    marks.sort_by_key(|m| m.starts_with('='));
    let (mut size, all) = (0, marks.len());
    let files: Vec<String> = marks
        .into_iter()
        .take(WORK_FILES)
        .take_while(|m| {
            size += m.chars().count() + 4;
            size <= WORK_CHARS
        })
        .collect();
    let mut been: Vec<String> = last.been.iter().filter(|b| *b != branch).cloned().collect();
    let there: Vec<String> = refs(&["--format=%(refname)", "refs/heads", "refs/remotes"])
        .iter()
        .map(|x| x[0].splitn(if x[0].starts_with("refs/heads/") { 3 } else { 4 }, '/').last().unwrap_or("").to_string())
        .collect();
    let lost: Vec<String> = been.iter().filter(|b| !there.contains(b)).cloned().collect();
    been.push(branch.to_string());
    last.been = been.split_off(been.len().saturating_sub(20));
    let mut into: Vec<String> = vec![];
    for t in ends.iter().flat_map(|e| tips(e)) {
        if !into.contains(&t) {
            into.push(t);
        }
    }
    let mut work = json!({"head": short(&head), "base": base, "has": tips("HEAD"), "into": into, "files": files});
    if files.len() < all {
        work["more"] = json!(true);
    }
    if !lost.is_empty() {
        work["lost"] = json!(lost);
    }
    let mut h = DefaultHasher::new();
    work.to_string().hash(&mut h);
    let is = format!("{:x}", h.finish());
    if is == last.is && last.sent.is_some_and(|t| t.elapsed() < ASK_AGAIN) {
        return Some(json!({"at": at, "is": is})); // nothing new: the short word for it
    }
    work["is"] = json!(is);
    work["at"] = json!(at);
    (last.is, last.sent) = (is, Some(Instant::now()));
    Some(work)
}

/// Follows (session, folder) pokes and sends a `Git` event per session, throttled.
pub fn spawn(pokes: Receiver<(String, String)>, tx: Sender<Event>) {
    thread::spawn(move || {
        // folder -> (last probe, last PR lookup, PR found then)
        let mut seen: HashMap<String, (Instant, Option<Instant>, Option<u64>)> = HashMap::new();
        let mut whose: HashMap<String, (Instant, Whose)> = HashMap::new(); // folder -> when asked, what was said
        let mut works: HashMap<(String, String), Work> = HashMap::new(); // session and folder -> its checkout before
        let mut slow: HashMap<String, (Instant, Duration)> = HashMap::new(); // folder -> when asked for the work, how long it took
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
                let (repo, top) = whose_is(&mut whose, &cwd, Instant::now(), repo_and_top);
                let mut e = git_event(&sid, &branch, dirty, entry.2);
                for (k, v) in [("repo", repo), ("top", top)] {
                    if let Some(v) = v {
                        e[k] = json!(v);
                    }
                }
                // in a very large checkout that takes long: then not so often
                if !branch.starts_with("detached") && slow.get(&cwd).is_none_or(|(t, d)| d.as_secs_f64() < 1.0 || t.elapsed() > *d * 30) {
                    let t0 = Instant::now();
                    if let Some(w) = git_work(&cwd, &branch, works.entry((sid.clone(), cwd.clone())).or_default()) {
                        e["work"] = w;
                    }
                    slow.insert(cwd.clone(), (Instant::now(), t0.elapsed()));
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
    use super::{git_work, repo_name, whose_is, Work, ASK_AGAIN};
    use serde_json::json;
    use std::collections::HashMap;
    use std::time::{Duration, Instant};

    #[test]
    fn a_folder_is_asked_again_after_a_while_and_a_failed_question_takes_nothing_away() {
        let (mut known, t0) = (HashMap::new(), Instant::now());
        let say = |repo: Option<&str>| (repo.map(String::from), Some("/r".to_string()));
        let mut at = |s: u64, repo| whose_is(&mut known, "/r", t0 + Duration::from_secs(s), |_| say(repo)).0;
        let again = ASK_AGAIN.as_secs();
        assert_eq!(at(0, Some("root:1")).as_deref(), Some("root:1"));
        assert_eq!(at(again - 1, Some("github.com/o/r")).as_deref(), Some("root:1"), "not at every event");
        assert_eq!(at(again, Some("github.com/o/r")).as_deref(), Some("github.com/o/r"), "a first remote");
        assert_eq!(at(2 * again, Some("github.com/o/new")).as_deref(), Some("github.com/o/new"), "a renamed one");
        assert_eq!(at(3 * again, None).as_deref(), Some("github.com/o/new"));
    }

    #[test]
    fn the_work_on_a_branch_is_told_by_git() {
        let dir = std::env::temp_dir().join(format!("cb-work-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        let cwd = dir.to_str().unwrap().to_string();
        let sub = dir.join("sub").to_str().unwrap().to_string();
        let git = |args: &[&str]| assert!(super::run(&cwd, "git", &[&["-c", "user.name=a", "-c", "user.email=a@b", "-c", "commit.gpgsign=false"], args].concat()).is_some(), "{args:?}");
        let put = |p: &str, s: &str| std::fs::write(dir.join(p), s).unwrap();
        git(&["init", "-q", "-b", "main"]);
        put("a.txt", "1\n");
        put("sub/b.txt", "1\n");
        git(&["add", "."]);
        git(&["commit", "-qm", "one"]);
        let mut last = Work::default();
        let mut ask = |branch: &str| git_work(&sub, branch, &mut last).unwrap();
        assert_eq!(ask("main")["files"], json!([]));
        assert!(ask("main").get("files").is_none(), "nothing new is said in short");
        git(&["checkout", "-qb", "feat"]);
        put("a.txt", "2\n");
        put("sub/new.txt", "x\n");
        let w = ask("feat");
        assert_eq!((w["base"].as_str(), &w["files"]), (Some("main"), &json!(["*a.txt", "*sub/new.txt"])));
        git(&["commit", "-qam", "two"]);
        std::fs::remove_file(dir.join("sub/b.txt")).unwrap();
        let w = ask("feat");
        assert_eq!(w["files"], json!([" a.txt", "-sub/b.txt", "*sub/new.txt"]));
        git(&["checkout", "-q", "--", "."]);
        git(&["checkout", "-q", "main"]);
        git(&["merge", "-q", "--squash", "feat"]);
        git(&["commit", "-qm", "three"]);
        git(&["checkout", "-q", "feat"]);
        assert_eq!(ask("feat")["files"], json!(["*sub/new.txt", "=a.txt"]));
        git(&["checkout", "-q", "main"]);
        git(&["branch", "-qD", "feat"]);
        let w = ask("main");
        assert_eq!((&w["lost"], w["base"].as_str().unwrap().len()), (&json!(["feat"]), 13));
        let _ = std::fs::remove_dir_all(&dir);
    }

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
