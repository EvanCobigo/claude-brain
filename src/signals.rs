//! Live signals for the brain view: what Claude is doing right now, the last
//! tool error, a pending "waiting on you" prompt, and a loop warning.

use crate::event::{self, Event, basename, one_line};

/// Consecutive edits to one file that count as a loop.
pub const EDIT_LOOP: usize = 5;
/// Consecutive failures of one command that count as a loop.
pub const FAIL_LOOP: usize = 3;

#[derive(Clone, Default)]
pub struct Signals {
    /// "editing src/ui.rs", from the latest hook event.
    pub doing: String,
    /// When the last tool call failed.
    pub error_at: Option<f64>,
    /// When a Notification / permission request arrived and nothing has happened since.
    pub waiting_at: Option<f64>,
    /// When the context was last compacted (PreCompact).
    pub compact_at: Option<f64>,
    /// Set while a loop is detected.
    pub loop_msg: Option<String>,
    edit: (String, usize),
    fail: (String, usize),
}

/// "editing src/ui.rs", "running cargo test", ...
pub fn doing(tool: &str, input: &serde_json::Value, rel: &dyn Fn(&str) -> String) -> String {
    let s = |k: &str| input.get(k).and_then(|v| v.as_str()).unwrap_or("");
    let file = event::file_of(tool, input).map(|f| rel(&f)).unwrap_or_default();
    match tool {
        "Edit" | "MultiEdit" | "NotebookEdit" => format!("editing {file}"),
        "Write" => format!("writing {file}"),
        "Read" | "NotebookRead" => format!("reading {file}"),
        "Bash" => format!("running {}", one_line(s("command"), 200)),
        "Grep" | "Glob" => format!("searching {}", s("pattern")),
        "WebSearch" => format!("searching web: {}", s("query")),
        "WebFetch" => format!("fetching {}", s("url")),
        "Agent" | "Task" => format!("delegating: {}", one_line(s("description"), 100)),
        "TodoWrite" | "TaskCreate" | "TaskUpdate" => "updating todos".into(),
        t => format!("using {t}"),
    }
}

impl Signals {
    pub fn apply(&mut self, ev: &Event, rel: &dyn Fn(&str) -> String) {
        match ev.kind() {
            "Notification" | "PermissionRequest" => {
                self.waiting_at = Some(ev.ts);
                return;
            }
            "PreCompact" => {
                self.compact_at = Some(ev.ts);
                return;
            }
            "SessionEnd" => {
                *self = Self::default();
                return;
            }
            "UserPromptSubmit" => {
                self.doing = "thinking".into();
                self.loop_msg = None;
                self.edit = Default::default();
                self.fail = Default::default();
            }
            "Stop" => {
                self.doing = "idle".into();
                return;
            }
            "PreToolUse" => {
                let (tool, input) = (ev.tool(), ev.input());
                self.doing = doing(tool, input, rel);
                let sig = signature(tool, input, rel);
                let is_edit = matches!(tool, "Edit" | "Write" | "MultiEdit" | "NotebookEdit");
                if is_edit {
                    let f = sig.unwrap_or_default();
                    self.edit = if self.edit.0 == f { (f, self.edit.1 + 1) } else { (f, 1) };
                    self.loop_msg = (self.edit.1 >= EDIT_LOOP).then(|| format!("{} edited {}×", basename(&self.edit.0), self.edit.1));
                } else if tool == "Bash" {
                    // Running a different command than the one that keeps failing ends the loop.
                    if sig.as_deref() != Some(self.fail.0.as_str()) {
                        self.fail = Default::default();
                        self.loop_msg = None;
                    }
                }
            }
            "PostToolUse" => {
                if ev.tool() == "Bash" && self.fail.1 > 0 {
                    self.fail = Default::default();
                    self.loop_msg = None;
                }
            }
            "PostToolUseFailure" => {
                self.error_at = Some(ev.ts);
                if ev.tool() == "Bash" {
                    let cmd = ev.input()["command"].as_str().unwrap_or("").trim().to_string();
                    self.fail = if self.fail.0 == cmd { (cmd, self.fail.1 + 1) } else { (cmd, 1) };
                    if self.fail.1 >= FAIL_LOOP {
                        self.loop_msg = Some(format!("`{}` failed {}×", one_line(&self.fail.0, 30), self.fail.1));
                    }
                }
            }
            _ => return,
        }
        // Any tool or prompt activity means the user answered.
        self.waiting_at = None;
    }

    /// 1.0 right at a compaction, fading to 0 over 1.6 s: the prism flash.
    pub fn compact_level(&self, now: f64) -> f64 {
        self.compact_at.map_or(0.0, |t| (1.0 - (now - t) / 1.6).clamp(0.0, 1.0))
    }

    /// 1.0 right at the failure, fading to 0 after a second.
    pub fn error_level(&self, now: f64) -> f64 {
        self.error_at.map_or(0.0, |t| (1.0 - (now - t)).clamp(0.0, 1.0))
    }
}

fn signature(tool: &str, input: &serde_json::Value, rel: &dyn Fn(&str) -> String) -> Option<String> {
    match tool {
        "Bash" => Some(input["command"].as_str().unwrap_or("").trim().to_string()),
        _ => event::file_of(tool, input).map(|f| rel(&f)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ev(ts: f64, kind: &str, tool: &str, input: serde_json::Value) -> Event {
        Event::new(ts, json!({"hook_event_name": kind, "tool_name": tool, "tool_input": input}))
    }

    #[test]
    fn edit_loop_and_clear() {
        let mut s = Signals::default();
        let rel = |p: &str| p.to_string();
        for i in 0..5 {
            s.apply(&ev(i as f64, "PreToolUse", "Edit", json!({"file_path": "a.rs"})), &rel);
        }
        assert!(s.loop_msg.is_some());
        s.apply(&ev(6.0, "PreToolUse", "Edit", json!({"file_path": "b.rs"})), &rel);
        assert!(s.loop_msg.is_none());
    }

    #[test]
    fn fail_loop_and_wait() {
        let mut s = Signals::default();
        let rel = |p: &str| p.to_string();
        for i in 0..3 {
            s.apply(&ev(i as f64, "PreToolUse", "Bash", json!({"command": "cargo test"})), &rel);
            s.apply(&ev(i as f64, "PostToolUseFailure", "Bash", json!({"command": "cargo test"})), &rel);
        }
        assert!(s.loop_msg.is_some() && s.error_level(2.5) > 0.0);
        s.apply(&ev(4.0, "Notification", "", json!({})), &rel);
        assert!(s.waiting_at.is_some());
        s.apply(&ev(5.0, "PreToolUse", "Read", json!({"file_path": "x"})), &rel);
        assert!(s.waiting_at.is_none());
    }
}
