//! Demo mode: a scripted, looping fake session so the GUI can be tried
//! without Claude Code running.

use std::sync::mpsc::Sender;
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

use crate::event::{Event, now};

pub const ROOT: &str = "/demo/oauth-api";
/// Pretend 5-hour budget in USD, shown as "of $40" next to the total.
pub const BUDGET: f64 = 40.0;

pub const FILES: &[&str] = &[
    "src/main.rs", "src/lib.rs", "src/config.rs",
    "src/auth/mod.rs", "src/auth/token.rs", "src/auth/oauth.rs", "src/auth/session.rs",
    "src/routes/mod.rs", "src/routes/login.rs", "src/routes/users.rs", "src/routes/health.rs",
    "src/db/mod.rs", "src/db/schema.rs", "src/db/users.rs", "src/db/migrations.rs",
    "tests/auth_test.rs", "tests/routes_test.rs", "tests/common/mod.rs",
    "docs/auth.md", "docs/api.md", "Cargo.toml", "README.md",
    "web/src/App.tsx", "web/src/Login.tsx", "web/src/api.ts",
];

struct Sim {
    tx: Sender<Event>,
    rng: u64,
    n: u64,
    speed: f64,
    sid: String,
    /// Tokens in the main agent's context.
    ctx: u64,
    /// This session runs the 8-subagent swarm.
    many: bool,
    /// The next model call finds the prompt cache cold (a sudden cache drop).
    cold: bool,
    /// Stop sending after the first episode and end the session, so the prism's replay can be seen.
    idle_after: bool,
    /// The main agent's model; it switches part way through the first episode (a model-switch marker).
    model: &'static str,
}

/// The areas an ultracode swarm splits the work into: one subagent each.
const ULTRA_JOBS: &[(&str, &str, &str)] = &[
    ("Explore", "Map every route", "src/routes/mod.rs"),
    ("general-purpose", "Migrate the login route", "src/routes/login.rs"),
    ("general-purpose", "Migrate the users route", "src/routes/users.rs"),
    ("general-purpose", "Migrate the health route", "src/routes/health.rs"),
    ("general-purpose", "Move token checks into middleware", "src/auth/mod.rs"),
    ("general-purpose", "Update the session store", "src/auth/session.rs"),
    ("general-purpose", "Update the OAuth client", "src/auth/oauth.rs"),
    ("general-purpose", "Update the user queries", "src/db/users.rs"),
    ("general-purpose", "Add a schema migration", "src/db/migrations.rs"),
    ("test-runner", "Tests for the login route", "tests/auth_test.rs"),
    ("test-runner", "Tests for the other routes", "tests/routes_test.rs"),
    ("test-runner", "Shared test helpers", "tests/common/mod.rs"),
    ("general-purpose", "Update the web client", "web/src/api.ts"),
    ("doc-writer", "Document the API changes", "docs/api.md"),
    ("doc-writer", "Document the auth flow", "docs/auth.md"),
    ("code-reviewer", "Review the whole change", "src/lib.rs"),
];

impl Sim {
    fn rand(&mut self) -> f64 {
        self.rng ^= self.rng << 13;
        self.rng ^= self.rng >> 7;
        self.rng ^= self.rng << 17;
        (self.rng % 10_000) as f64 / 10_000.0
    }

    fn pause(&mut self, lo: f64, hi: f64) {
        let s = lo + (hi - lo) * self.rand();
        thread::sleep(Duration::from_secs_f64(s / self.speed));
    }

    fn send(&mut self, kind: &str, agent: Option<(&str, &str)>, extra: Value) -> bool {
        let mut e = json!({"hook_event_name": kind, "session_id": self.sid, "cwd": ROOT});
        if let Some((id, ty)) = agent {
            e["agent_id"] = json!(id);
            e["agent_type"] = json!(ty);
        }
        if let (Value::Object(m), Value::Object(x)) = (&mut e, extra) {
            m.extend(x);
        }
        self.tx.send(Event::new(now(), e)).is_ok()
    }

    /// Token usage for one model call, as the transcript would report it.
    fn usage(&mut self, agent: Option<(&str, &str)>) {
        let model = match agent.map(|a| a.1) {
            None => self.model,
            Some("Explore") => "claude-haiku-5-5",
            Some(_) => "claude-sonnet-5-5",
        };
        let out = 200 + (self.rand() * 1500.0) as u64;
        // Some steps think hard (the Claude node glows deeper), most only a little.
        let think = if self.rand() < 0.22 { 2500 + (self.rand() * 5000.0) as u64 } else { 60 + (self.rand() * 500.0) as u64 };
        let ctx = if agent.is_none() {
            self.ctx += 15_000 + (self.rand() * 15_000.0) as u64;
            if self.ctx > 940_000 {
                self.send("PreCompact", None, json!({}));
                self.ctx = 60_000;
            }
            self.ctx
        } else {
            40_000 + (self.rand() * 60_000.0) as u64
        };
        self.n += 1;
        let id = format!("msg_{}_{}", self.sid, self.n);
        // A cold cache: the prompt is written again instead of read, so the cache share collapses.
        let (write, read) = if std::mem::take(&mut self.cold) { (ctx, 2_000) } else { (3000, ctx) };
        self.send(
            "Usage",
            agent,
            json!({"model": model, "message_id": id, "input": 40, "output": out, "think": think.min(out + 4000), "cache_write_5m": write, "cache_write_1h": 0, "cache_read": read}),
        );
    }

    /// The git panel: a branch, a few uncommitted files, and (session 1 only) an open PR.
    fn git(&mut self, dirty: usize) {
        let mut e = json!({"branch": "claude/oauth-refresh", "dirty": dirty, "repo": "github.com/acme/shop"});
        if self.many {
            e["pr"] = json!(12);
        }
        self.send("Git", None, e);
    }

    /// A usage-limit message with a reset time 1 h 42 m ahead, in local time, as the transcript words it.
    fn limit(&mut self) {
        let at = chrono::Local::now() + chrono::Duration::minutes(102);
        let text = format!("5-hour limit reached ∙ resets {}", at.format("%-I:%M %p"));
        self.send("Limit", None, json!({"text": text}));
    }

    /// A tool call: PreToolUse, a pause, PostToolUse.
    fn tool(&mut self, agent: Option<(&str, &str)>, name: &str, input: Value, resp: Value) -> bool {
        self.tool_for(agent, name, input, resp, None)
    }

    /// A tool call that runs `secs` before its result: a slow call for the latency panel, or a quiet stretch. These seconds
    /// are real time, not sped up, because the viewer measures them against the clock (over 30 s, no event for 90 s).
    fn tool_for(&mut self, agent: Option<(&str, &str)>, name: &str, input: Value, resp: Value, secs: Option<f64>) -> bool {
        if agent.is_none() {
            // Claude thinks between a finished tool and the next call.
            self.pause(0.5, 2.2);
        }
        self.usage(agent);
        self.n += 1;
        let id = format!("toolu_demo_{}", self.n);
        let ok = self.send("PreToolUse", agent, json!({"tool_name": name, "tool_input": input, "tool_use_id": id}));
        match secs {
            Some(s) => thread::sleep(Duration::from_secs_f64(s)),
            None => self.pause(0.2, 0.7),
        }
        let kind = if resp["error"].is_null() { "PostToolUse" } else { "PostToolUseFailure" };
        ok && self.send(kind, agent, json!({"tool_name": name, "tool_input": input, "tool_use_id": id, "tool_response": resp}))
    }

    fn read(&mut self, agent: Option<(&str, &str)>, f: &str) -> bool {
        self.tool(agent, "Read", json!({"file_path": format!("{ROOT}/{f}")}), json!({}))
    }

    fn edit(&mut self, agent: Option<(&str, &str)>, f: &str) -> bool {
        // A few functions per edit, so the file's function satellites show what each edit changed.
        let names = ["rotate_token", "revoke_family", "verify_signature", "issue_pair", "hash_secret", "refresh", "expire_session"];
        let first = (self.rand() * names.len() as f64) as usize;
        let mut new = String::new();
        for k in 0..1 + (self.rand() * 2.0) as usize {
            new += &format!("fn {}() {{\n    // new\n}}\n", names[(first + k) % names.len()]);
        }
        self.tool(
            agent,
            "Edit",
            json!({"file_path": format!("{ROOT}/{f}"), "old_string": "fn old() {}\n", "new_string": new}),
            json!({}),
        )
    }

    fn grep(&mut self, agent: Option<(&str, &str)>, pat: &str, hits: &[&str]) -> bool {
        let files: Vec<String> = hits.iter().map(|f| format!("{ROOT}/{f}")).collect();
        self.tool(agent, "Grep", json!({"pattern": pat}), json!({"filenames": files}))
    }

    fn todos(&mut self, items: &[&str], done: usize) -> bool {
        let todos: Vec<Value> = items
            .iter()
            .enumerate()
            .map(|(i, t)| {
                let status = if i < done { "completed" } else if i == done { "in_progress" } else { "pending" };
                json!({"content": t, "activeForm": t, "status": status})
            })
            .collect();
        self.tool(None, "TodoWrite", json!({"todos": todos}), json!({}))
    }

    fn spawn(&mut self, kind: &str, desc: &str) -> String {
        self.n += 1;
        let id = format!("toolu_demo_{}", self.n);
        self.send(
            "PreToolUse",
            None,
            json!({"tool_name": "Agent", "tool_input": {"subagent_type": kind, "description": desc, "prompt": desc}, "tool_use_id": id}),
        );
        id
    }

    fn finish_spawn(&mut self, tuid: &str, kind: &str, desc: &str, msg: &str) {
        self.finish_spawn_as(tuid, kind, desc, msg, false);
    }

    fn finish_spawn_as(&mut self, tuid: &str, kind: &str, desc: &str, msg: &str, fail: bool) {
        self.send(
            if fail { "PostToolUseFailure" } else { "PostToolUse" },
            None,
            json!({"tool_name": "Agent", "tool_input": {"subagent_type": kind, "description": desc}, "tool_use_id": tuid, "tool_response": msg}),
        );
    }

    /// Claude's typed words, as the Stop-time transcript read would report them.
    fn typed(&mut self) {
        let words = 40 + (self.rand() * 220.0) as u64;
        self.typed_words(words);
    }

    fn typed_words(&mut self, words: u64) {
        self.say(words, "Done: refresh tokens now rotate on every use, and a reused token revokes the whole family.\n\nI changed `src/auth/token.rs` and added tests in `tests/auth_test.rs`; all 14 pass.");
    }

    /// One block of Claude's text, as the transcript would show it.
    fn say(&mut self, words: u64, text: &str) {
        self.send("Typed", None, json!({"words": words, "chars": text.len(), "preview": text, "text": text}));
    }

    /// One of everything: what Claude uses (services, files, shell) and what it hands to you.
    fn layers_round(&mut self, round: usize) {
        let big = "line of output\n".repeat(300);
        // A file Claude creates is a local file like any other, in the middle ring.
        self.tool(None, "Write", json!({"file_path": format!("{ROOT}/src/auth/rotate{round}.rs"), "content": "pub fn rotate() {}\n".repeat(9)}), json!({}));
        self.tool(None, "Bash", json!({"command": format!("cargo new demo-cli{round}")}), json!({"stdout": "Created binary package"}));
        self.browse(round);
        // GitHub, connectors, skills, the web.
        self.tool(None, "Bash", json!({"command": "git push origin main"}), json!({"stdout": "main -> main"}));
        self.tool(None, "Bash", json!({"command": "gh pr create --title 'Rotate refresh tokens'"}), json!({"stdout": "https://github.com/acme/oauth-api/pull/12"}));
        self.tool(None, "Bash", json!({"command": "gh pr view 12 --repo acme/oauth-api"}), json!({"stdout": big}));
        self.tool(None, "mcp__Gmail__search_threads", json!({"query": "oauth"}), json!({"stdout": big}));
        self.tool(None, "mcp__linear__list_issues", json!({}), json!({"stdout": big}));
        self.tool(None, "Skill", json!({"skill": "simplify"}), json!({}));
        // A web lookup that follows links: search, a page from its results, then a page that page links to.
        self.tool(None, "WebSearch", json!({"query": "rust jwt refresh rotation"}), json!({"results": [{"title": "jsonwebtoken", "url": "https://docs.rs/jsonwebtoken/latest"}, {"title": "RFC 9700", "url": "https://datatracker.ietf.org/doc/html/rfc9700"}]}));
        self.say(14, "Two good sources came back. I'll read the jsonwebtoken docs first.");
        self.tool(None, "WebFetch", json!({"url": "https://docs.rs/jsonwebtoken/latest"}), json!({"stdout": format!("{big} see https://github.com/Keats/jsonwebtoken for the source")}));
        self.tool(None, "WebFetch", json!({"url": "https://github.com/Keats/jsonwebtoken"}), json!({"stdout": "README ".repeat(80)}));
        // Connector calls that name a repo or a page: connector tool, then what it acted on.
        self.tool(None, "mcp__github__get_file_contents", json!({"owner": "acme", "repo": "oauth-api", "path": "src/auth/token.rs"}), json!({"stdout": big}));
        self.tool(None, "mcp__notion__fetch", json!({"url": "https://www.notion.so/acme/Auth-design-9f3"}), json!({"stdout": big}));
        self.tool(None, "Bash", json!({"command": "cargo test --all"}), json!({"stdout": big, "exit_code": 0}));
        // Search patterns: each Grep/Glob pattern becomes a satellite of its search tool (more than 8 show "+N");
        // the matches that have a node are joined to it.
        let hot = ["src/auth/token.rs", "src/routes/login.rs", "src/db/users.rs"];
        for pat in ["refresh_token", "fn rotate", "TODO|FIXME", "Session::new", "impl .* for Token", "oauth_client_id", "pub async fn login", "#[derive(Debug)]", "expires_at", "revoke_family"] {
            self.grep(None, pat, &hot);
        }
        self.tool(None, "Glob", json!({"pattern": "src/**/*.rs"}), json!({"filenames": hot.iter().map(|f| format!("{ROOT}/{f}")).collect::<Vec<_>>()}));
        // Read -> edit: the files read in the last two minutes are where this edit came from.
        self.read(None, "src/config.rs");
        self.read(None, "src/db/schema.rs");
        self.edit(None, "src/auth/session.rs");
        // Error -> fix: a command fails, Claude edits a file, runs it again and it passes (the red line flashes green).
        let build = json!({"command": "cargo build --release"});
        self.tool(None, "Bash", build.clone(), json!({"error": "error[E0382]: borrow of moved value: `token`\n  --> src/auth/token.rs:41:9", "exit_code": 101}));
        self.edit(None, "src/auth/token.rs");
        self.edit(None, "src/auth/oauth.rs");
        self.tool(None, "Bash", build, json!({"stdout": "Finished release", "exit_code": 0}));
        // Things of yours on the you layer: read CLAUDE.md, plan, tick todos, write the plan file.
        self.tool(None, "Read", json!({"file_path": format!("{ROOT}/CLAUDE.md")}), json!({"stdout": big}));
        self.tool(None, "Write", json!({"file_path": "/root/.claude/plans/rotate-tokens.md", "content": "# Plan\n1. rotate\n2. test\n"}), json!({}));
        self.tool(None, "ExitPlanMode", json!({"plan": "1. rotate\n2. test"}), json!({}));
        self.edit(None, "PLAN.md");
        self.cold = true;
        // Handed to you: a screenshot, an artifact, a file, a message.
        self.tool(None, "mcp__playwright__browser_take_screenshot", json!({"filename": "login.png"}), json!({}));
        self.tool(None, "mcp__playwright__browser_take_screenshot", json!({"filename": "login-error.png"}), json!({}));
        self.tool(None, "mcp__claude-artifacts__publish_version", json!({"title": "Auth flow"}), json!({"stdout": "published"}));
        self.tool(None, "SendUserFile", json!({"files": [format!("{ROOT}/docs/auth.md")]}), json!({}));
        self.tool(None, "PushNotification", json!({"message": "tests pass"}), json!({}));
        self.typed();
    }


    /// Claude asks you something and waits: the question node stays lit until you answer.
    fn question(&mut self) {
        self.pause(0.5, 1.0);
        self.usage(None);
        self.n += 1;
        let id = format!("toolu_demo_{}", self.n);
        let input = json!({"questions": [{"question": "Rotate the refresh token on every use, or only on refresh?", "header": "Rotation", "options": []}]});
        self.send("PreToolUse", None, json!({"tool_name": "AskUserQuestion", "tool_input": input, "tool_use_id": id}));
        // You take a while to answer.
        self.pause(6.0, 7.0);
        self.send("PostToolUse", None, json!({"tool_name": "AskUserQuestion", "tool_input": input, "tool_use_id": id, "tool_response": {"answers": {"Rotation": "On every use"}}}));
    }

    /// A permission prompt you answer: allowed (the tool runs) or denied (the PermissionDenied hook, then the tool fails).
    fn approval(&mut self, tool: &str, input: Value, allow: bool) {
        self.pause(0.5, 1.0);
        self.usage(None);
        self.n += 1;
        let id = format!("toolu_demo_{}", self.n);
        self.send("PreToolUse", None, json!({"tool_name": tool, "tool_input": input, "tool_use_id": id}));
        self.send("PermissionRequest", None, json!({"tool_name": tool, "tool_input": input, "tool_use_id": id}));
        self.send("Notification", None, json!({"message": format!("Claude needs your permission to use {tool}"), "notification_type": "permission_prompt"}));
        self.pause(3.0, 4.0);
        if allow {
            self.send("PostToolUse", None, json!({"tool_name": tool, "tool_input": input, "tool_use_id": id, "tool_response": {"stdout": "ok"}}));
        } else {
            self.send("PermissionDenied", None, json!({"tool_name": tool, "tool_use_id": id}));
            self.send("PostToolUseFailure", None, json!({"tool_name": tool, "tool_input": input, "tool_use_id": id, "tool_response": {"error": "The user doesn't want to proceed with this tool use."}}));
        }
    }

    /// Flags, packages, local servers, test cases, git branches and commits, a question and approvals.
    fn work_round(&mut self, round: usize) {
        // Flags: each flag of a command is a small satellite around it; `python -abc x.py` goes Claude, python, -abc, x.py.
        self.tool(None, "Bash", json!({"command": "python -abc scripts/check.py"}), json!({"stdout": "checked 12 files"}));
        self.tool(None, "Bash", json!({"command": "rg -n --no-heading rotate src/routes/login.rs"}), json!({"stdout": "fn rotate()"}));
        // Packages and local servers.
        self.tool(None, "Bash", json!({"command": "npm install lodash express@4"}), json!({"stdout": "added 57 packages"}));
        self.tool(None, "Bash", json!({"command": "cargo add serde tokio"}), json!({"stdout": "Adding serde"}));
        self.tool(None, "Bash", json!({"command": "npm run dev -- --port 5173"}), json!({"stdout": "ready in 310 ms"}));
        self.tool(None, "Bash", json!({"command": "curl -s localhost:3000/health"}), json!({"stdout": "{\"ok\":true}"}));
        // Test cases in a test file: green for a pass, red for a fail.
        let tests = "#[test]\nfn refresh_rotates() {}\n\n#[test]\nfn reuse_revokes_family() {}\n\n#[test]\nfn expired_token_is_rejected() {}\n";
        self.tool(None, "Write", json!({"file_path": format!("{ROOT}/tests/auth_test.rs"), "content": tests}), json!({}));
        let run = json!({"command": "cargo test --test auth_test"});
        self.tool(None, "Bash", run.clone(), json!({"error": "test refresh_rotates ... ok\ntest reuse_revokes_family ... FAILED\ntest expired_token_is_rejected ... ok\n\ntest result: FAILED. 2 passed; 1 failed", "exit_code": 101}));
        self.edit(None, "src/auth/token.rs");
        self.tool(None, "Bash", run, json!({"stdout": "test refresh_rotates ... ok\ntest reuse_revokes_family ... ok\ntest expired_token_is_rejected ... ok\n\ntest result: ok. 3 passed", "exit_code": 0}));
        // Git: a branch, then commits (each a satellite of the branch, with faint lines to the files it included).
        self.tool(None, "Bash", json!({"command": "git checkout -b claude/oauth-refresh"}), json!({"stdout": "Switched to a new branch 'claude/oauth-refresh'"}));
        self.edit(None, "src/auth/oauth.rs");
        self.tool(None, "Bash", json!({"command": "git add src/auth/token.rs src/auth/oauth.rs"}), json!({}));
        let h1 = format!("{:07x}", 0xa1b2c3d + round as u64 * 4099);
        self.tool(None, "Bash", json!({"command": "git commit -m 'Rotate refresh tokens on every use'"}), json!({"stdout": format!("[claude/oauth-refresh {h1}] Rotate refresh tokens on every use\n 2 files changed, 41 insertions(+)")}));
        self.edit(None, "docs/api.md");
        let h2 = format!("{:07x}", 0xd4e5f60 + round as u64 * 4099);
        self.tool(None, "Bash", json!({"command": "git commit -am 'Document token rotation'"}), json!({"stdout": format!("[claude/oauth-refresh {h2}] Document token rotation\n 1 file changed, 9 insertions(+)")}));
        // A question, then one permission you allow and one you deny.
        self.question();
        self.approval("Bash", json!({"command": "cargo publish --dry-run"}), true);
        self.approval("Write", json!({"file_path": format!("{ROOT}/.env"), "content": "SECRET=1\n"}), false);
    }

    /// Lots of small uses: many files, shell commands, web domains and connector tools, with
    /// commands that touch a file (co-use lines) and a test run tied to the file just edited.
    fn browse(&mut self, round: usize) {
        for f in FILES.iter().cycle().skip(round * 5).take(9) {
            self.read(None, f);
        }
        self.tool(None, "Bash", json!({"command": "cat src/auth/token.rs | head -40"}), json!({"stdout": "pub fn token() {}"}));
        self.tool(None, "Bash", json!({"command": "rg rotate src/routes/login.rs"}), json!({"stdout": "fn rotate()"}));
        self.tool(None, "Bash", json!({"command": "ls -la src && wc -l src/db/schema.rs"}), json!({"stdout": "ok"}));
        self.edit(None, "src/auth/token.rs");
        self.tool(None, "Bash", json!({"command": "cargo test"}), json!({"stdout": "test result: ok. 14 passed; 0 failed", "exit_code": 0}));
        self.tool(None, "Bash", json!({"command": "cargo test --test auth_test tests/auth_test.rs"}), json!({"stdout": "test result: ok. 6 passed; 0 failed", "exit_code": 0}));
        self.tool(None, "Bash", json!({"command": "git status && git diff src/auth/token.rs"}), json!({"stdout": "M src/auth/token.rs"}));
        for url in ["https://oauth.net/2/", "https://datatracker.ietf.org/doc/html/rfc6749", "https://crates.io/crates/jsonwebtoken", "https://github.com/rust-lang/rust"] {
            self.tool(None, "WebFetch", json!({"url": url}), json!({"stdout": "page text ".repeat(120)}));
        }
        for t in ["mcp__github__list_pull_requests", "mcp__github__get_file_contents", "mcp__Gmail__get_thread", "mcp__linear__get_issue", "mcp__Google_Drive__search_files"] {
            self.tool(None, t, json!({}), json!({"stdout": "result ".repeat(60)}));
        }
    }

    /// Eight subagents at once: the hexagon grows to a second ring.
    fn swarm(&mut self, round: usize) {
        let kinds = ["Explore", "Plan", "general-purpose", "test-runner", "code-reviewer", "Explore", "security-review", "doc-writer"];
        let mut team: Vec<(String, String, &str, String)> = vec![];
        for (i, kind) in kinds.iter().enumerate() {
            let desc = format!("{kind} job {}", i + 1);
            let tuid = self.spawn(kind, &desc);
            let id = format!("{}sw{round}x{i}", self.sid);
            self.pause(0.1, 0.2);
            self.send("SubagentStart", Some((id.as_str(), kind)), json!({"parent_tool_use_id": tuid}));
            self.pause(0.5, 0.8);
            team.push((id, tuid, kind, desc));
        }
        let big = "result text ".repeat(400);
        for pass in 0..3 {
            for (i, (id, _, kind, _)) in team.clone().iter().enumerate() {
                let a = Some((id.as_str(), *kind));
                match (pass, i % 4) {
                    (0, 0) => { self.read(a, "src/auth/oauth.rs"); }
                    (0, 1) => { self.grep(a, "rotate", &["src/auth/token.rs", "src/routes/login.rs"]); }
                    (0, 2) => { self.read(a, "src/db/schema.rs"); }
                    (0, _) => { self.read(a, "tests/routes_test.rs"); }
                    (1, 0) => { self.tool(a, "WebFetch", json!({"url": "https://oauth.net/2/"}), json!({"stdout": big})); }
                    (1, 1) => { self.tool(a, "mcp__github__list_pull_requests", json!({}), json!({"stdout": big})); }
                    (1, 2) => { self.tool(a, "Bash", json!({"command": "gh issue list --repo acme/oauth-api"}), json!({"stdout": big})); }
                    (1, _) => { self.tool(a, "Skill", json!({"skill": "security-review"}), json!({})); }
                    (_, 0) => { self.tool(a, "Bash", json!({"command": "cargo clippy"}), json!({"stdout": big})); }
                    (_, 1) => { self.edit(a, "docs/api.md"); }
                    (_, 2) => { self.read(a, "Cargo.toml"); }
                    _ => { self.tool(a, "Bash", json!({"command": "cargo test auth"}), json!({"stdout": "ok"})); }
                }
            }
        }
        for (i, (id, tuid, kind, desc)) in team.iter().enumerate() {
            let fail = i == 4;
            let msg = if fail { "Could not finish: review timed out." } else { "Done." };
            self.send("SubagentStop", Some((id.as_str(), *kind)), json!({"last_assistant_message": msg}));
            self.finish_spawn_as(tuid, kind, desc, msg, fail);
            self.pause(0.3, 0.8);
        }
    }

    /// An ultracode run: Claude plans, then a coordinator runs sixteen subagents in parallel and merges their work.
    fn ultracode_episode(&mut self, round: usize) -> bool {
        let prompts = [
            "ultracode: move every API route to the new auth middleware, with tests and docs",
            "ultracode: add request tracing to every route and test it",
        ];
        if !self.send("UserPromptSubmit", None, json!({"prompt": prompts[round % prompts.len()]})) {
            return false;
        }
        self.git(3);
        let plan = ["Plan the split", "Run the swarm", "Merge and test", "Summarise"];
        self.todos(&plan, 0);
        self.read(None, "README.md");
        self.grep(None, "fn handler", &["src/routes/login.rs", "src/routes/users.rs", "src/routes/health.rs"]);
        self.tool(None, "Write", json!({"file_path": format!("{ROOT}/.claude/plans/ultracode-{round}.md"), "content": "1. split by area\n".repeat(16)}), json!({}));
        self.todos(&plan, 1);
        // The coordinator launches the swarm: sixteen at once.
        let mut team: Vec<(String, String, &str, &str, &str)> = vec![];
        for (i, (kind, desc, file)) in ULTRA_JOBS.iter().enumerate() {
            let tuid = self.spawn(kind, desc);
            let id = format!("{}uc{round}x{i}", self.sid);
            self.pause(0.05, 0.15);
            self.send("SubagentStart", Some((id.as_str(), kind)), json!({"parent_tool_use_id": tuid}));
            team.push((id, tuid, kind, desc, file));
        }
        // They work side by side, in a different order each pass; some finish early.
        let mut live: Vec<usize> = (0..team.len()).collect();
        for pass in 0..6 {
            let mut order = live.clone();
            for k in (1..order.len()).rev() {
                let j = (self.rand() * (k + 1) as f64) as usize;
                order.swap(k, j.min(k));
            }
            for &i in &order {
                let (id, _, kind, _, file) = team[i].clone();
                let a = Some((id.as_str(), kind));
                match (pass + i) % 4 {
                    0 => { self.read(a, file); }
                    1 => { self.edit(a, file); }
                    2 => { self.grep(a, "authorize", &[file, "src/auth/mod.rs"]); }
                    _ => { self.tool(a, "Bash", json!({"command": "cargo test --quiet"}), json!({"stdout": "test result: ok"})); }
                }
            }
            if pass >= 2 {
                let done: Vec<usize> = live.iter().copied().filter(|i| (i + pass) % 4 == 0 || pass == 5).collect();
                for i in done {
                    let (id, tuid, kind, desc, _) = team[i].clone();
                    let fail = i == 8 && pass < 5;
                    let msg = if fail { "Could not finish: a migration conflict." } else { "Done." };
                    self.send("SubagentStop", Some((id.as_str(), kind)), json!({"last_assistant_message": msg}));
                    self.finish_spawn_as(&tuid, kind, desc, msg, fail);
                    live.retain(|x| *x != i);
                }
            }
        }
        self.todos(&plan, 2);
        self.tool(None, "Bash", json!({"command": "cargo test"}), json!({"stdout": "test result: ok. 48 passed; 0 failed", "exit_code": 0}));
        self.todos(&plan, 3);
        self.say(40, "Done: all routes use the new auth middleware. Sixteen subagents split the work; one hit a migration conflict, which I fixed when merging. 48 tests pass.");
        self.send("Stop", None, json!({}));
        self.pause(8.0, 10.0);
        true
    }

    fn episode(&mut self, round: usize) -> bool {
        let goals = [
            "Add OAuth login to the API, with token refresh and tests",
            "Fix the session expiry bug users hit after an hour",
            "Add a /users endpoint with pagination and document it",
        ];
        let k = self.sid.len() + self.sid.bytes().last().unwrap_or(0) as usize;
        let goal = goals[(round + k) % goals.len()];
        let plan = ["Explore the auth module", "Design token refresh", "Implement OAuth flow", "Write tests for token refresh", "Update docs"];
        if !self.send("UserPromptSubmit", None, json!({"prompt": goal})) {
            return false;
        }
        self.model = "claude-opus-5-5";
        self.git(2 + round * 3 % 7);
        self.pause(0.5, 1.0);
        self.todos(&plan, 0);
        self.read(None, "README.md");
        self.read(None, "Cargo.toml");

        // One explorer.
        let ex = format!("{}ex{round}", self.sid);
        let ex_a = Some((ex.as_str(), "Explore"));
        let t1 = self.spawn("Explore", "Map the auth module");
        self.pause(0.3, 0.6);
        self.send("SubagentStart", ex_a, json!({}));
        self.grep(ex_a, "refresh_token", &["src/auth/token.rs", "src/auth/session.rs", "src/routes/login.rs"]);
        for f in ["src/auth/mod.rs", "src/auth/token.rs", "src/auth/session.rs", "src/db/users.rs"] {
            self.read(ex_a, f);
        }
        self.tool(ex_a, "Glob", json!({"pattern": "src/**/*.rs"}), json!({"filenames": FILES.iter().filter(|f| f.ends_with(".rs")).take(8).map(|f| format!("{ROOT}/{f}")).collect::<Vec<_>>()}));
        let msg = "Auth lives in src/auth; tokens are minted in token.rs and stored via db/users.rs.";
        self.send("SubagentStop", ex_a, json!({"last_assistant_message": msg}));
        self.finish_spawn(&t1, "Explore", "Map the auth module", msg);
        self.todos(&plan, 1);

        // Two in parallel: a planner and a researcher.
        let (pl, rs) = (format!("{}pl{round}", self.sid), format!("{}rs{round}", self.sid));
        let pl_a = Some((pl.as_str(), "Plan"));
        let rs_a = Some((rs.as_str(), "general-purpose"));
        let t2 = self.spawn("Plan", "Design token refresh");
        let t3 = self.spawn("general-purpose", "Research OAuth best practice");
        self.pause(0.2, 0.4);
        self.send("SubagentStart", pl_a, json!({}));
        self.send("SubagentStart", rs_a, json!({}));
        self.tool(rs_a, "WebSearch", json!({"query": "OAuth 2.1 refresh token rotation"}), json!({}));
        self.read(pl_a, "src/auth/token.rs");
        self.tool(rs_a, "WebFetch", json!({"url": "https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1"}), json!({}));
        self.read(pl_a, "src/auth/oauth.rs");
        self.read(pl_a, "src/config.rs");
        self.tool(rs_a, "WebFetch", json!({"url": "https://oauth.net/2/refresh-tokens/"}), json!({}));
        self.read(pl_a, "src/routes/login.rs");
        self.send("SubagentStop", rs_a, json!({"last_assistant_message": "Rotate refresh tokens on every use and detect reuse."}));
        self.finish_spawn(&t3, "general-purpose", "Research OAuth best practice", "Rotate refresh tokens.");
        self.send("SubagentStop", pl_a, json!({"last_assistant_message": "Plan: add rotate() in token.rs, wire it into login.rs, persist in db/users.rs."}));
        self.finish_spawn(&t2, "Plan", "Design token refresh", "Plan ready.");
        self.todos(&plan, 2);
        if self.many {
            // The main agent switches model part way through (a marker around the Claude node).
            self.model = "claude-sonnet-5-5";
        }
        self.say(17, "The plan is clear: rotate the refresh token on every use, then wire it into the login route.");

        // Main agent edits.
        for f in ["src/auth/token.rs", "src/auth/oauth.rs", "src/routes/login.rs", "src/db/users.rs", "src/auth/token.rs"] {
            self.read(None, f);
            if !self.edit(None, f) {
                return false;
            }
        }
        // The main agent keeps rewriting one file, then asks permission.
        for _ in 0..5 {
            self.edit(None, "src/auth/token.rs");
        }
        self.send("PermissionRequest", None, json!({"tool_name": "Bash", "tool_input": {"command": "cargo test"}}));
        self.pause(0.1, 0.2);
        self.send("Notification", None, json!({"message": "Claude needs your permission to use Bash", "notification_type": "permission_prompt"}));
        // You take a while to answer: the approve? timer runs on the user layer.
        self.pause(9.0, 10.0);
        self.todos(&plan, 3);

        // A test runner.
        let tr = format!("{}tr{round}", self.sid);
        let tr_a = Some((tr.as_str(), "test-runner"));
        let t4 = self.spawn("test-runner", "Write and run refresh tests");
        self.pause(0.2, 0.4);
        self.send("SubagentStart", tr_a, json!({}));
        self.read(tr_a, "tests/common/mod.rs");
        self.edit(tr_a, "tests/auth_test.rs");
        self.tool(tr_a, "Bash", json!({"command": "cargo test auth"}), json!({"error": "test result: FAILED. 13 passed; 1 failed; 0 ignored", "exit_code": 101}));
        self.read(tr_a, "src/auth/token.rs");
        self.tool(tr_a, "Bash", json!({"command": "cargo test auth"}), json!({"error": "test result: FAILED. 13 passed; 1 failed; 0 ignored", "exit_code": 101}));
        self.read(tr_a, "src/auth/token.rs");
        self.tool(tr_a, "Bash", json!({"command": "cargo test auth"}), json!({"error": "1 test failed", "exit_code": 101}));
        self.read(tr_a, "src/auth/token.rs");
        self.edit(tr_a, "src/auth/token.rs");
        self.tool(tr_a, "Bash", json!({"command": "cargo test auth"}), json!({"stdout": "test result: ok. 14 passed; 0 failed; 0 ignored", "exit_code": 0}));
        // A subagent's command that names a file: Claude, its corner, the command, the file.
        self.tool(tr_a, "Bash", json!({"command": "cargo test --test auth_test tests/auth_test.rs"}), json!({"stdout": "test result: ok. 6 passed; 0 failed", "exit_code": 0}));
        self.send("SubagentStop", tr_a, json!({"last_assistant_message": "All 14 auth tests pass."}));
        self.finish_spawn(&t4, "test-runner", "Write and run refresh tests", "All tests pass.");
        self.todos(&plan, 4);
        self.layers_round(round);
        self.work_round(round);
        // The context fills up and Claude compacts it (session 1 every round).
        if self.many {
            self.send("PreCompact", None, json!({}));
            self.ctx = 60_000;
        }
        if self.many {
            self.swarm(round);
        }
        self.read(None, "docs/auth.md");
        self.edit(None, "docs/auth.md");
        self.todos(&plan, 5);
        self.tool(None, "Bash", json!({"command": "gh pr merge 12 --squash --repo acme/oauth-api"}), json!({"stdout": "Squashed and merged pull request acme/oauth-api#12"}));
        self.typed_words(6);
        self.send("Stop", None, json!({}));
        // You think of something else, send it, and press Esc while Claude works on it.
        self.pause(2.0, 2.5);
        self.send("UserPromptSubmit", None, json!({"prompt": "Also add rate limiting to the login route, five tries a minute per IP address, and update every test and each doc across the whole repo to match"}));
        self.read(None, "src/routes/login.rs");
        self.edit(None, "src/routes/login.rs");
        self.pause(0.4, 0.6);
        self.send("Interrupt", None, json!({}));
        self.pause(3.0, 3.5);
        self.send("UserPromptSubmit", None, json!({"prompt": "Never mind, just run the checks"}));
        self.tool(None, "Bash", json!({"command": "cargo clippy -- -D warnings"}), json!({"exit_code": 0}));
        self.tool(None, "Bash", json!({"command": "npm test"}), json!({"stdout": "Tests: 6 passed, 6 total", "exit_code": 0}));
        // Once, in the first episode: a slow release build (over 30 s: flagged in the latency panel), then a long test run
        // that sends nothing for 95 s mid-turn, so the viewer's faint STALLED? tag shows.
        if round == 0 {
            self.tool_for(None, "Bash", json!({"command": "cargo build --release"}), json!({"stdout": "Finished `release` profile", "exit_code": 0}), Some(34.0));
            self.tool_for(None, "Bash", json!({"command": "cargo test --release -- --include-ignored"}), json!({"stdout": "test result: ok. 31 passed; 0 failed", "exit_code": 0}), Some(95.0));
        }
        self.typed_words(180);
        self.send("Stop", None, json!({}));
        if !self.many {
            // The second session compacts, then hits its usage limit and waits for the reset.
            self.send("PreCompact", None, json!({}));
            self.ctx = 60_000;
            self.limit();
            self.pause(40.0, 40.0);
        }
        // Claude is done: "waiting on you" counts up on the user layer.
        self.pause(12.0, 14.0);
        true
    }
}

/// A session that runs at `/effort ultracode`: each round a coordinator runs a swarm of sixteen subagents.
pub fn spawn_ultracode(tx: Sender<Event>, speed: f64, k: usize) {
    thread::spawn(move || {
        let sid = format!("ultra{}", k + 1);
        let mut sim = Sim { tx, rng: 0x2545f4914f6cdd1d ^ (k as u64 * 0x9e37), n: 0, speed, sid, ctx: 30_000, many: false, cold: false, idle_after: false, model: "claude-opus-5-5" };
        sim.send("SessionStart", None, json!({}));
        sim.send("Effort", None, json!({"effort": "ultracode"}));
        let mut round = 0;
        while sim.ultracode_episode(round) {
            round += 1;
        }
    });
}

pub fn spawn(tx: Sender<Event>, speed: f64, k: usize) {
    spawn_with(tx, speed, k, false);
}

/// `idle`: end the session after its first episode and go quiet (to see the prism replay the day).
pub fn spawn_with(tx: Sender<Event>, speed: f64, k: usize, idle: bool) {
    thread::spawn(move || {
        let sid = format!("demo{}", k + 1);
        let mut sim = Sim { tx, rng: 0x9e3779b97f4a7c15 ^ (k as u64 * 0x51ed27), n: 0, speed, sid, ctx: 30_000, many: k == 0, cold: false, idle_after: idle, model: "claude-opus-5-5" };
        // Stagger the sessions so they don't move in lockstep.
        thread::sleep(Duration::from_secs_f64(k as f64 * 2.5 / speed));
        sim.send("SessionStart", None, json!({}));
        // Session 1 runs at high effort; the other shows the model alone.
        if sim.many {
            sim.send("Effort", None, json!({"effort": "high"}));
        }
        let mut round = 0;
        while sim.episode(round) {
            round += 1;
            if sim.idle_after {
                sim.send("SessionEnd", None, json!({}));
                return;
            }
        }
    });
}
