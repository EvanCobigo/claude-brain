//! Stuck detector and file-conflict warnings.

use std::collections::HashMap;

use crate::event::{self, Event, basename};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Stuck,
    Conflict,
    TurnLimit,
}

#[derive(Clone, Debug)]
pub struct Alert {
    pub ts: f64,
    pub agent: String,
    pub kind: Kind,
    pub msg: String,
    #[allow(dead_code)]
    pub file: Option<String>,
    pub count: usize,
}

/// How many repeats count as a loop.
pub const REPEATS: usize = 3;
/// Two agents editing one file within this many seconds is a conflict.
pub const CONFLICT_WINDOW: f64 = 180.0;

#[derive(Clone, Default)]
pub struct Alerts {
    pub list: Vec<Alert>,
    /// Recent tool-call signatures per agent.
    recent: HashMap<String, Vec<String>>,
    /// Reads of a file since its last edit, per agent.
    rereads: HashMap<(String, String), usize>,
    fail_streak: HashMap<String, usize>,
    index: HashMap<(String, String), usize>,
}

impl Alerts {
    fn raise(&mut self, ts: f64, agent: &str, kind: Kind, key: &str, msg: String, file: Option<String>, count: usize) {
        let k = (agent.to_string(), key.to_string());
        match self.index.get(&k) {
            Some(&i) => {
                let a = &mut self.list[i];
                a.ts = ts;
                a.msg = msg;
                a.count = count;
            }
            None => {
                self.list.push(Alert { ts, agent: agent.to_string(), kind, msg, file, count });
                self.index.insert(k, self.list.len() - 1);
            }
        }
    }

    /// Alerts for one agent raised in the last `secs` seconds.
    pub fn active_for(&self, agent: &str, now: f64, secs: f64) -> Option<&Alert> {
        self.list.iter().rev().find(|a| a.agent == agent && now - a.ts < secs && a.ts <= now)
    }

    pub fn conflict(&mut self, ts: f64, agent: &str, other: &str, file: &str, other_label: &str) {
        let msg = format!("{} edited by two agents (also {other_label})", basename(file));
        self.raise(ts, agent, Kind::Conflict, &format!("conflict:{file}:{other}"), msg, Some(file.to_string()), 2);
    }

    pub fn apply(&mut self, ev: &Event, rel: &dyn Fn(&str) -> String) {
        let agent = ev.agent();
        let ts = ev.ts;
        match ev.kind() {
            "PreToolUse" => {
                let tool = ev.tool();
                let input = ev.input();
                let sig = match tool {
                    "Bash" => format!("Bash {}", input["command"].as_str().unwrap_or("").trim()),
                    _ => match event::file_of(tool, input) {
                        Some(f) => format!("{tool} {}", rel(&f)),
                        None => format!("{tool} {}", input),
                    },
                };
                let recent = self.recent.entry(agent.clone()).or_default();
                recent.push(sig.clone());
                if recent.len() > 20 {
                    recent.remove(0);
                }
                let same = recent.iter().filter(|s| **s == sig).count();
                let consecutive = recent.iter().rev().take_while(|s| **s == sig).count();
                if tool == "Bash" && same >= REPEATS {
                    let cmd = event::one_line(input["command"].as_str().unwrap_or(""), 40);
                    self.raise(ts, &agent, Kind::Stuck, &sig, format!("ran `{cmd}` {same}× recently"), None, same);
                } else if consecutive >= REPEATS && tool != "Read" {
                    self.raise(ts, &agent, Kind::Stuck, &sig, format!("repeating {} {consecutive}×", event::tool_summary(tool, input)), None, consecutive);
                }
                if let Some(f) = event::file_of(tool, input) {
                    let f = rel(&f);
                    if tool == "Read" || tool == "NotebookRead" {
                        let n = self.rereads.entry((agent.clone(), f.clone())).or_insert(0);
                        *n += 1;
                        let n = *n;
                        if n >= REPEATS {
                            self.raise(ts, &agent, Kind::Stuck, &format!("reread:{f}"), format!("re-read {} {n}× without editing it", basename(&f)), Some(f), n);
                        }
                    } else {
                        self.rereads.remove(&(agent.clone(), f));
                    }
                }
            }
            "PostToolUse" => {
                self.fail_streak.insert(agent.clone(), 0);
                if event::is_agent_tool(ev.tool()) {
                    self.check_turn_limit(ts, &event::text_of(&ev.data["tool_response"]), ev);
                }
            }
            "PostToolUseFailure" => {
                let n = self.fail_streak.entry(agent.clone()).or_insert(0);
                *n += 1;
                let n = *n;
                if n >= REPEATS {
                    self.raise(ts, &agent, Kind::Stuck, "failstreak", format!("{n} tool calls failed in a row"), None, n);
                }
            }
            "SubagentStop" => {
                let msg = ev.str("last_assistant_message").unwrap_or("").to_string();
                self.check_turn_limit(ts, &msg, ev);
            }
            "StopFailure" => {
                self.raise(ts, &agent, Kind::TurnLimit, "stopfailure", "stopped with an error".into(), None, 1);
            }
            _ => {}
        }
    }

    fn check_turn_limit(&mut self, ts: f64, text: &str, ev: &Event) {
        let t = text.to_lowercase();
        if ["max turns", "maximum number of turns", "turn limit", "max_turns"].iter().any(|k| t.contains(k)) {
            let agent = ev.agent();
            self.raise(ts, &agent, Kind::TurnLimit, "turnlimit", "hit its turn limit".into(), None, 1);
        }
    }
}
