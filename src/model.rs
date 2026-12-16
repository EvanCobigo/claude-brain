//! The state model: four reducers that consume the event stream.

use crate::agents::{Agents, Status};
use crate::alerts::Alerts;
use crate::signals::Signals;
use crate::usage::Usage;
use crate::brain::Brain;
use crate::event::{self, Event, MAIN};
use crate::goal::GoalState;
use crate::insights::Insights;
use crate::knowledge::{self, Knowledge};
use crate::layers::Layers;
use crate::talk::Talk;

#[derive(Clone)]
pub struct Model {
    pub root: Option<String>,
    pub agents: Agents,
    pub goal: GoalState,
    pub knowledge: Knowledge,
    pub brain: Brain,
    pub usage: Usage,
    pub alerts: Alerts,
    pub signals: Signals,
    pub insights: Insights,
    pub session: String,
    pub ended_at: Option<f64>,
    pub layers: Layers,
    /// Prompts, replies, the permission gate, interrupts and the wait for you.
    pub talk: Talk,
    /// Time of the newest event, for the fleet view's 10-minute drop-off.
    pub last_ts: f64,
    /// Since when Claude (the main agent) has been thinking: set by a prompt or a
    /// finished tool, cleared by the next tool call or Stop.
    pub thinking: Option<f64>,
    /// Branch, uncommitted files and open PR, from the latest `Git` event.
    pub git: Option<GitInfo>,
    /// The conversation for the side panel: your prompts and each block of Claude's text, oldest first.
    pub transcript: Vec<Msg>,
}

/// Messages the transcript panel keeps.
pub const MAX_MSGS: usize = 200;

#[derive(Clone, Debug)]
pub struct Msg {
    pub ts: f64,
    /// A prompt you sent (shown dimmer), not Claude's text.
    pub user: bool,
    pub text: String,
}

#[derive(Clone, Debug)]
pub struct GitInfo {
    pub branch: String,
    pub dirty: u64,
    pub pr: Option<u64>,
}

impl Model {
    pub fn new(root: Option<String>, seed: &[String]) -> Self {
        let mut brain = Brain::default();
        for f in seed {
            brain.seed(f);
        }
        Self {
            root,
            agents: Agents::new(),
            goal: GoalState::default(),
            knowledge: Knowledge::default(),
            brain,
            usage: Usage::default(),
            alerts: Alerts::default(),
            signals: Signals::default(),
            insights: Insights::default(),
            session: String::new(),
            ended_at: None,
            layers: Layers::default(),
            talk: Talk::default(),
            last_ts: 0.0,
            thinking: None,
            git: None,
            transcript: vec![],
        }
    }

    pub fn agent_label(&self, id: &str) -> String {
        if id == MAIN {
            return "main".into();
        }
        match self.agents.map.get(id) {
            Some(a) => format!("{} {}", a.kind, short_id(id)),
            None => short_id(id).to_string(),
        }
    }

    pub fn apply(&mut self, ev: &Event) {
        if self.root.is_none() {
            if let Some(cwd) = ev.str("cwd") {
                self.root = Some(cwd.to_string());
            }
        }
        if self.session.is_empty() {
            if let Some(s) = ev.str("session_id") {
                self.session = s.to_string();
            }
        }
        self.last_ts = self.last_ts.max(ev.ts);
        match ev.kind() {
            "SessionEnd" => self.ended_at = Some(ev.ts),
            "SessionStart" | "UserPromptSubmit" => self.ended_at = None,
            _ => {}
        }
        if ev.agent() == MAIN {
            match ev.kind() {
                "UserPromptSubmit" | "PostToolUse" | "PostToolUseFailure" => self.thinking = Some(ev.ts),
                "PreToolUse" | "Stop" | "StopFailure" | "SessionEnd" | "Interrupt" => self.thinking = None,
                _ => {}
            }
        }
        self.usage.apply(ev);
        let said = match ev.kind() {
            "UserPromptSubmit" if ev.agent() == MAIN => ev.str("prompt").map(|t| (true, t)),
            "Typed" => ev.str("text").or(ev.str("preview")).map(|t| (false, t)),
            _ => None,
        };
        if let Some((user, text)) = said.filter(|(_, t)| !t.trim().is_empty()) {
            self.transcript.push(Msg { ts: ev.ts, user, text: text.trim().to_string() });
            if self.transcript.len() > MAX_MSGS {
                self.transcript.remove(0);
            }
        }
        match ev.kind() {
            "Git" => {
                self.git = Some(GitInfo {
                    branch: ev.str("branch").unwrap_or("").to_string(),
                    dirty: ev.data["dirty"].as_u64().unwrap_or(0),
                    pr: ev.data["pr"].as_u64(),
                });
                return;
            }
            "Effort" | "Limit" => return,
            // Claude's words only feed the laser and the side panel.
            "Typed" => {
                self.talk.apply(ev);
                return;
            }
            _ => {}
        }
        if ev.kind() == "Usage" {
            // Each model call is a thinking step.
            let agent = ev.agent();
            let color = self.agents.color(&agent);
            self.brain.think(&agent, color, ev.ts);
            return;
        }
        self.brain.tick(ev.ts);
        self.agents.apply(ev);
        self.goal.apply(ev);
        let label = self.agent_label(&ev.agent());
        let root = self.root.clone();
        let rel = move |p: &str| rel_path(root.as_deref(), p);
        self.knowledge.apply(ev, &label, &rel);
        self.alerts.apply(ev, &rel);
        let color = self.agents.color(&ev.agent());
        self.layers.finished = self.agents.map.values().filter(|a| matches!(a.status, Status::Done | Status::Failed)).map(|a| a.id.clone()).collect();
        self.layers.apply(ev, &rel, color);
        // Subagent clusters sit on their hexagon corner.
        for (k, sub) in self.layers.subs.iter().enumerate() {
            self.brain.set_cluster_pos(&sub.id, crate::layers::sub_pos(k));
        }
        self.signals.apply(ev, &rel);
        self.talk.apply(ev);
        self.insights.apply(ev, &rel);

        // Brain stimulus.
        let agent = ev.agent();
        let color = self.agents.color(&agent);
        match ev.kind() {
            "UserPromptSubmit" | "SubagentStart" => self.brain.think(&agent, color, ev.ts),
            "PreToolUse" => {
                let tool = ev.tool();
                if event::file_of(tool, ev.input()).is_none() {
                    self.brain.think(&agent, color, ev.ts);
                }
                if let Some(f) = event::file_of(tool, ev.input()) {
                    let edit = matches!(tool, "Edit" | "Write" | "MultiEdit" | "NotebookEdit");
                    let r = rel(&f);
                    if let Some(other) = self.brain.spike(&r, edit, &agent, color, ev.ts) {
                        let other_label = self.agent_label(&other);
                        self.alerts.conflict(ev.ts, &agent, &other, &r, &other_label);
                    }
                    if edit {
                        let input = ev.input();
                        let written = match tool {
                            "Write" => input["content"].as_str().unwrap_or("").to_string(),
                            "NotebookEdit" => input["new_source"].as_str().unwrap_or("").to_string(),
                            "MultiEdit" => input["edits"]
                                .as_array()
                                .map(|es| es.iter().filter_map(|e| e["new_string"].as_str()).collect::<Vec<_>>().join("\n"))
                                .unwrap_or_default(),
                            _ => input["new_string"].as_str().unwrap_or("").to_string(),
                        };
                        self.brain.write_letters(&r, &written);
                        let (p, m) = knowledge::diff_counts(tool, ev.input());
                        if let Some(&i) = self.brain.index.get(&r) {
                            self.brain.neurons[i].plus += p;
                            self.brain.neurons[i].minus += m;
                        }
                    }
                }
            }
            "PostToolUse" if matches!(ev.tool(), "Grep" | "Glob") => {
                for f in knowledge::result_files(&ev.data["tool_response"]).iter().take(20) {
                    let _ = self.brain.spike(&rel(f), false, &agent, color, ev.ts);
                }
            }
            "FileChanged" => {
                if let Some(f) = ev.str("file_path").or(ev.str("path")) {
                    let _ = self.brain.spike(&rel(f), true, &agent, color, ev.ts);
                }
            }
            _ => {}
        }
    }

    pub fn tick(&mut self, now: f64) {
        self.brain.tick(now);
        self.layers.tick(now);
        self.talk.tick(now);
    }

    /// Still running: no SessionEnd and an event within the last 10 minutes.
    pub fn is_live(&self, now: f64) -> bool {
        self.last_ts > 0.0 && self.ended_at.is_none() && now - self.last_ts < LIVE_SECONDS
    }
}

pub const LIVE_SECONDS: f64 = 600.0;

pub fn short_id(id: &str) -> &str {
    let id = id.strip_prefix("q:").unwrap_or(id);
    let id = id.strip_prefix("agent-").unwrap_or(id);
    // The tail is what tells similar ids apart.
    let n = id.chars().count();
    let start = id.char_indices().nth(n.saturating_sub(6)).map(|(i, _)| i).unwrap_or(0);
    &id[start..]
}

pub fn rel_path(root: Option<&str>, path: &str) -> String {
    let p = path.replace('\\', "/");
    if let Some(root) = root {
        let r = root.replace('\\', "/");
        let r = r.trim_end_matches('/');
        if !r.is_empty() && p.len() > r.len() && p[..r.len()].eq_ignore_ascii_case(r) && p.as_bytes()[r.len()] == b'/' {
            return p[r.len() + 1..].to_string();
        }
    }
    p.trim_start_matches("./").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_panel_keeps_the_conversation_per_session() {
        let ev = |ts: f64, sid: &str, data: serde_json::Value| {
            let mut d = data;
            d["session_id"] = sid.into();
            Event::new(ts, d)
        };
        let mut a = Model::new(None, &[]);
        let mut b = Model::new(None, &[]);
        a.apply(&ev(1.0, "a", serde_json::json!({"hook_event_name": "UserPromptSubmit", "prompt": "fix the bug"})));
        a.apply(&ev(2.0, "a", serde_json::json!({"hook_event_name": "Typed", "words": 3, "text": "Fixed it.\n\nSee token.rs."})));
        b.apply(&ev(2.5, "b", serde_json::json!({"hook_event_name": "Typed", "words": 1, "text": "Other session."})));
        assert_eq!(a.transcript.iter().map(|m| (m.user, m.text.as_str())).collect::<Vec<_>>(), [(true, "fix the bug"), (false, "Fixed it.\n\nSee token.rs.")]);
        assert_eq!(b.transcript.len(), 1);
        assert_eq!(a.talk.lasers.len(), 1);
        for i in 0..250 {
            a.apply(&ev(10.0 + i as f64, "a", serde_json::json!({"hook_event_name": "Typed", "words": 1, "text": format!("m{i}")})));
        }
        assert_eq!(a.transcript.len(), MAX_MSGS);
        assert_eq!(a.transcript.last().unwrap().text, "m249");
    }

    #[test]
    fn rel_paths() {
        assert_eq!(rel_path(Some("/home/u/proj"), "/home/u/proj/src/a.rs"), "src/a.rs");
        assert_eq!(rel_path(Some("D:\\Code\\proj"), "d:\\code\\proj\\src\\a.rs"), "src/a.rs");
        assert_eq!(rel_path(Some("/home/u/proj"), "/etc/hosts"), "/etc/hosts");
        assert_eq!(rel_path(None, "./x.rs"), "x.rs");
    }
}
