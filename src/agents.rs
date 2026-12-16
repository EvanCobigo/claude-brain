//! Agent tree reducer: the main agent at the root, one node per subagent,
//! nested by who spawned whom.

use std::collections::HashMap;

use crate::event::{self, Event, MAIN};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Status {
    Working,
    Waiting,
    Done,
    Failed,
    Queued,
    Idle,
}

impl Status {
    pub fn glyph(self) -> &'static str {
        match self {
            Status::Working => "●",
            Status::Waiting => "◐",
            Status::Done => "✓",
            Status::Failed => "✗",
            Status::Queued => "○",
            Status::Idle => "·",
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Status::Working => "running",
            Status::Waiting => "running",
            Status::Done => "done",
            Status::Failed => "failed",
            Status::Queued => "queued",
            Status::Idle => "idle",
        }
    }
    pub fn active(self) -> bool {
        matches!(self, Status::Working | Status::Waiting)
    }
}

#[derive(Clone, Debug)]
pub struct Agent {
    pub id: String,
    pub kind: String,
    pub parent: Option<String>,
    pub children: Vec<String>,
    pub status: Status,
    pub task: String,
    pub started: f64,
    pub ended: Option<f64>,
    /// Tool name and call count, in order of first use.
    pub tools: Vec<(String, usize)>,
    pub inflight: Vec<(String, String)>,
    pub last_tool: String,
    pub last_message: String,
    pub color: usize,
    /// The `Agent` tool call that spawned this agent.
    pub spawn_tool_use_id: Option<String>,
}

#[derive(Clone)]
pub struct Agents {
    pub map: HashMap<String, Agent>,
    next_color: usize,
}

impl Agents {
    pub fn new() -> Self {
        let mut a = Self { map: HashMap::new(), next_color: 0 };
        a.create(MAIN, "main", None, "", 0.0, Status::Idle);
        a
    }

    pub fn color(&self, id: &str) -> usize {
        self.map.get(id).map(|a| a.color).unwrap_or(0)
    }

    fn create(&mut self, id: &str, kind: &str, parent: Option<&str>, task: &str, ts: f64, status: Status) {
        let color = self.next_color;
        self.next_color += 1;
        self.map.insert(
            id.to_string(),
            Agent {
                id: id.to_string(),
                kind: kind.to_string(),
                parent: parent.map(str::to_string),
                children: vec![],
                status,
                task: task.to_string(),
                started: ts,
                ended: None,
                tools: vec![],
                inflight: vec![],
                last_tool: String::new(),
                last_message: String::new(),
                color,
                spawn_tool_use_id: None,
            },
        );
        if let Some(p) = parent {
            if let Some(pa) = self.map.get_mut(p) {
                pa.children.push(id.to_string());
            }
        }
    }

    /// Make sure an agent we hear from exists, even if we missed its start.
    fn ensure(&mut self, id: &str, kind: Option<&str>, ts: f64) {
        if !self.map.contains_key(id) {
            self.create(id, kind.unwrap_or("subagent"), Some(MAIN), "", ts, Status::Working);
        }
    }

    pub fn apply(&mut self, ev: &Event) {
        let aid = ev.agent();
        let ts = ev.ts;
        match ev.kind() {
            "UserPromptSubmit" => {
                let m = self.map.get_mut(MAIN).unwrap();
                m.status = Status::Working;
                if m.started == 0.0 {
                    m.started = ts;
                }
                m.task = event::one_line(ev.str("prompt").unwrap_or(""), 60);
            }
            "PreToolUse" => {
                self.ensure(&aid, ev.str("agent_type"), ts);
                let tool = ev.tool().to_string();
                let tuid = ev.tool_use_id();
                {
                    let a = self.map.get_mut(&aid).unwrap();
                    a.status = Status::Waiting;
                    a.inflight.push((tuid.clone(), tool.clone()));
                    a.last_tool = event::tool_summary(&tool, ev.input());
                    match a.tools.iter_mut().find(|(n, _)| *n == tool) {
                        Some((_, c)) => *c += 1,
                        None => a.tools.push((tool.clone(), 1)),
                    }
                    if a.started == 0.0 {
                        a.started = ts;
                    }
                }
                if event::is_agent_tool(&tool) {
                    let input = ev.input();
                    let kind = input["subagent_type"].as_str().unwrap_or("general-purpose");
                    let desc = input["description"].as_str().unwrap_or("");
                    let qid = format!("q:{tuid}");
                    self.create(&qid, kind, Some(&aid), desc, ts, Status::Queued);
                    self.map.get_mut(&qid).unwrap().spawn_tool_use_id = Some(tuid);
                }
            }
            "PostToolUse" | "PostToolUseFailure" => {
                self.ensure(&aid, ev.str("agent_type"), ts);
                let tuid = ev.tool_use_id();
                let failed = ev.kind() == "PostToolUseFailure";
                {
                    let a = self.map.get_mut(&aid).unwrap();
                    if let Some(i) = a.inflight.iter().position(|(t, _)| *t == tuid) {
                        a.inflight.remove(i);
                    } else if !a.inflight.is_empty() && tuid.is_empty() {
                        a.inflight.remove(0);
                    }
                    if a.inflight.is_empty() && a.status == Status::Waiting {
                        a.status = Status::Working;
                    }
                }
                if event::is_agent_tool(ev.tool()) {
                    // The subagent's own Stop may be missing (e.g. an old transcript).
                    let msg = event::text_of(&ev.data["tool_response"]);
                    let child = self
                        .map
                        .values()
                        .find(|c| c.spawn_tool_use_id.as_deref() == Some(tuid.as_str()))
                        .map(|c| c.id.clone());
                    if let Some(cid) = child {
                        let c = self.map.get_mut(&cid).unwrap();
                        if c.status != Status::Done && c.status != Status::Failed {
                            c.status = if failed { Status::Failed } else { Status::Done };
                            c.ended = Some(ts);
                        }
                        if c.last_message.is_empty() {
                            c.last_message = msg;
                        }
                    }
                }
            }
            "SubagentStart" => {
                let kind = ev.str("agent_type").unwrap_or("subagent").to_string();
                if self.map.get(&aid).is_some_and(|a| a.status != Status::Queued) && aid != MAIN {
                    return;
                }
                let want_tuid = ev.str("parent_tool_use_id").map(str::to_string);
                // Find the queued spawn this start belongs to.
                let mut queued: Vec<&Agent> =
                    self.map.values().filter(|a| a.status == Status::Queued).collect();
                queued.sort_by(|a, b| a.started.total_cmp(&b.started));
                let pick = queued
                    .iter()
                    .find(|a| want_tuid.is_some() && a.spawn_tool_use_id == want_tuid)
                    .or_else(|| queued.iter().find(|a| a.kind == kind))
                    .or_else(|| queued.first())
                    .map(|a| a.id.clone());
                match pick {
                    Some(qid) => self.rename(&qid, &aid),
                    None => self.create(&aid, &kind, Some(MAIN), "", ts, Status::Working),
                }
                let a = self.map.get_mut(&aid).unwrap();
                a.kind = kind;
                a.status = Status::Working;
                a.started = ts;
                if a.task.is_empty() {
                    a.task = event::one_line(ev.str("task").unwrap_or(""), 60);
                }
            }
            "SubagentStop" => {
                self.ensure(&aid, ev.str("agent_type"), ts);
                let a = self.map.get_mut(&aid).unwrap();
                a.status = Status::Done;
                a.ended = Some(ts);
                a.inflight.clear();
                for k in ["last_assistant_message", "message", "result"] {
                    if let Some(m) = ev.str(k) {
                        a.last_message = m.to_string();
                        break;
                    }
                }
            }
            "Stop" | "Interrupt" => {
                let m = self.map.get_mut(MAIN).unwrap();
                m.status = Status::Idle;
                m.inflight.clear();
            }
            "StopFailure" => self.map.get_mut(MAIN).unwrap().status = Status::Failed,
            "SessionEnd" => {
                for a in self.map.values_mut() {
                    if a.status.active() || a.status == Status::Queued {
                        a.status = Status::Done;
                    }
                }
            }
            _ => {}
        }
    }

    fn rename(&mut self, from: &str, to: &str) {
        if from == to {
            return;
        }
        let Some(mut a) = self.map.remove(from) else { return };
        a.id = to.to_string();
        if let Some(p) = &a.parent {
            if let Some(pa) = self.map.get_mut(p) {
                for c in pa.children.iter_mut() {
                    if c == from {
                        *c = to.to_string();
                    }
                }
            }
        }
        self.map.insert(to.to_string(), a);
    }

    /// Depth-first rows for the tree view: (depth, agent id, prefix).
    pub fn rows(&self) -> Vec<(usize, String, String)> {
        let mut out = vec![];
        self.walk(MAIN, 0, String::new(), true, &mut out);
        out
    }

    fn walk(&self, id: &str, depth: usize, indent: String, last: bool, out: &mut Vec<(usize, String, String)>) {
        let Some(a) = self.map.get(id) else { return };
        let prefix = if depth == 0 {
            String::new()
        } else {
            format!("{indent}{}", if last { "└─" } else { "├─" })
        };
        out.push((depth, id.to_string(), prefix));
        let child_indent = if depth == 0 {
            String::new()
        } else {
            format!("{indent}{}", if last { "  " } else { "│ " })
        };
        let mut kids = a.children.clone();
        kids.sort_by(|x, y| {
            let sx = self.map.get(x).map(|a| a.started).unwrap_or(0.0);
            let sy = self.map.get(y).map(|a| a.started).unwrap_or(0.0);
            sx.total_cmp(&sy)
        });
        for (i, k) in kids.iter().enumerate() {
            self.walk(k, depth + 1, child_indent.clone(), i + 1 == kids.len(), out);
        }
    }

    /// The task of the most recently started active subagent.
    pub fn active_task(&self) -> Option<String> {
        self.map
            .values()
            .filter(|a| a.id != MAIN && a.status.active())
            .max_by(|a, b| a.started.total_cmp(&b.started))
            .map(|a| format!("{}: {}", a.kind, a.task))
    }
}
