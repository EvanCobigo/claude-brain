//! Demo mode: a scripted, looping fake session so the GUI can be tried
//! without Claude Code running.

use std::sync::mpsc::Sender;
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

use crate::event::{Event, now};

pub const ROOT: &str = "/demo/oauth-api";
/// Pretend 5-hour budget in USD so the demo shows a forecast.
pub const BUDGET: f64 = 150.0;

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
}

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
            None => "claude-opus-5-5",
            Some("Explore") => "claude-haiku-5-5",
            Some(_) => "claude-sonnet-5-5",
        };
        let out = 200 + (self.rand() * 1500.0) as u64;
        let ctx = if agent.is_none() {
            self.ctx += 15_000 + (self.rand() * 15_000.0) as u64;
            if self.ctx > 800_000 {
                self.send("PreCompact", None, json!({}));
                self.ctx = 60_000;
            }
            self.ctx
        } else {
            40_000 + (self.rand() * 60_000.0) as u64
        };
        self.n += 1;
        let id = format!("msg_{}_{}", self.sid, self.n);
        self.send(
            "Usage",
            agent,
            json!({"model": model, "message_id": id, "input": 40, "output": out, "cache_write_5m": 3000, "cache_write_1h": 0, "cache_read": ctx}),
        );
    }

    /// A tool call: PreToolUse, a pause, PostToolUse.
    fn tool(&mut self, agent: Option<(&str, &str)>, name: &str, input: Value, resp: Value) -> bool {
        self.usage(agent);
        self.n += 1;
        let id = format!("toolu_demo_{}", self.n);
        let ok = self.send("PreToolUse", agent, json!({"tool_name": name, "tool_input": input, "tool_use_id": id}));
        self.pause(0.2, 0.7);
        let kind = if resp["error"].is_null() { "PostToolUse" } else { "PostToolUseFailure" };
        ok && self.send(kind, agent, json!({"tool_name": name, "tool_input": input, "tool_use_id": id, "tool_response": resp}))
    }

    fn read(&mut self, agent: Option<(&str, &str)>, f: &str) -> bool {
        self.tool(agent, "Read", json!({"file_path": format!("{ROOT}/{f}")}), json!({}))
    }

    fn edit(&mut self, agent: Option<(&str, &str)>, f: &str) -> bool {
        let new = "fn refresh() {\n    // new\n}\n".repeat(1 + (self.rand() * 3.0) as usize);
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
        self.send(
            "PostToolUse",
            None,
            json!({"tool_name": "Agent", "tool_input": {"subagent_type": kind, "description": desc}, "tool_use_id": tuid, "tool_response": msg}),
        );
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
        self.pause(3.0, 3.5);
        self.send("Notification", None, json!({"message": "Claude needs your permission to use Bash", "notification_type": "permission_prompt"}));
        self.pause(3.0, 3.5);
        self.todos(&plan, 3);

        // A test runner.
        let tr = format!("{}tr{round}", self.sid);
        let tr_a = Some((tr.as_str(), "test-runner"));
        let t4 = self.spawn("test-runner", "Write and run refresh tests");
        self.pause(0.2, 0.4);
        self.send("SubagentStart", tr_a, json!({}));
        self.read(tr_a, "tests/common/mod.rs");
        self.edit(tr_a, "tests/auth_test.rs");
        self.tool(tr_a, "Bash", json!({"command": "cargo test auth"}), json!({"error": "1 test failed", "exit_code": 101}));
        self.read(tr_a, "src/auth/token.rs");
        self.tool(tr_a, "Bash", json!({"command": "cargo test auth"}), json!({"error": "1 test failed", "exit_code": 101}));
        self.read(tr_a, "src/auth/token.rs");
        self.tool(tr_a, "Bash", json!({"command": "cargo test auth"}), json!({"error": "1 test failed", "exit_code": 101}));
        self.read(tr_a, "src/auth/token.rs");
        self.edit(tr_a, "src/auth/token.rs");
        self.tool(tr_a, "Bash", json!({"command": "cargo test auth"}), json!({"stdout": "ok", "exit_code": 0}));
        self.send("SubagentStop", tr_a, json!({"last_assistant_message": "All 14 auth tests pass."}));
        self.finish_spawn(&t4, "test-runner", "Write and run refresh tests", "All tests pass.");
        self.todos(&plan, 4);
        self.read(None, "docs/auth.md");
        self.edit(None, "docs/auth.md");
        self.todos(&plan, 5);
        self.tool(None, "Bash", json!({"command": "cargo clippy -- -D warnings"}), json!({"exit_code": 0}));
        self.send("Stop", None, json!({}));
        self.pause(3.0, 4.0);
        true
    }
}

pub fn spawn(tx: Sender<Event>, speed: f64, k: usize) {
    thread::spawn(move || {
        let sid = format!("demo{}", k + 1);
        let mut sim = Sim { tx, rng: 0x9e3779b97f4a7c15 ^ (k as u64 * 0x51ed27), n: 0, speed, sid, ctx: 30_000 };
        // Stagger the sessions so they don't move in lockstep.
        thread::sleep(Duration::from_secs_f64(k as f64 * 2.5 / speed));
        sim.send("SessionStart", None, json!({}));
        let mut round = 0;
        while sim.episode(round) {
            round += 1;
        }
    });
}
