//! Current goal reducer: the latest prompt, the todo list and goal history.

use serde_json::Value;

use crate::event::{Event, MAIN};

#[derive(Clone, Debug)]
pub struct Goal {
    pub prompt: String,
    pub start: f64,
    pub compactions: usize,
    pub todos_done: usize,
    pub todos_total: usize,
}

#[derive(Clone, Debug)]
pub struct Todo {
    pub id: String,
    pub content: String,
    pub active_form: String,
    pub status: String,
}

#[derive(Clone, Default)]
pub struct GoalState {
    pub history: Vec<Goal>,
    pub todos: Vec<Todo>,
    pub stopped_at: Option<f64>,
}

impl GoalState {
    pub fn current(&self) -> Option<&Goal> {
        self.history.last()
    }

    pub fn progress(&self) -> (usize, usize) {
        let todos: Vec<_> = self.todos.iter().filter(|t| t.status != "deleted").collect();
        (todos.iter().filter(|t| t.status == "completed").count(), todos.len())
    }

    /// The todo marked in progress, if any.
    pub fn step(&self) -> Option<String> {
        self.todos.iter().find(|t| t.status == "in_progress").map(|t| {
            if t.active_form.is_empty() { t.content.clone() } else { t.active_form.clone() }
        })
    }

    fn sync_progress(&mut self) {
        let (d, t) = self.progress();
        if let Some(g) = self.history.last_mut() {
            g.todos_done = d;
            g.todos_total = t;
        }
    }

    pub fn apply(&mut self, ev: &Event) {
        match ev.kind() {
            "UserPromptSubmit" => {
                let p = ev.str("prompt").unwrap_or("").trim();
                if !p.is_empty() {
                    self.history.push(Goal {
                        prompt: p.to_string(),
                        start: ev.ts,
                        compactions: 0,
                        todos_done: 0,
                        todos_total: 0,
                    });
                    self.stopped_at = None;
                }
            }
            "Stop" => self.stopped_at = Some(ev.ts),
            "PreCompact" => {
                if let Some(g) = self.history.last_mut() {
                    g.compactions += 1;
                }
            }
            "PreToolUse" if ev.agent() == MAIN => {
                let input = ev.input();
                match ev.tool() {
                    "TodoWrite" => {
                        if let Some(items) = input["todos"].as_array() {
                            self.todos = items
                                .iter()
                                .enumerate()
                                .map(|(i, t)| Todo {
                                    id: t["id"].as_str().map(str::to_string).unwrap_or((i + 1).to_string()),
                                    content: s(t, "content"),
                                    active_form: s(t, "activeForm"),
                                    status: t["status"].as_str().unwrap_or("pending").to_string(),
                                })
                                .collect();
                        }
                    }
                    "TaskCreate" => {
                        let id = (self.todos.len() + 1).to_string();
                        self.todos.push(Todo {
                            id,
                            content: s(input, "subject"),
                            active_form: s(input, "activeForm"),
                            status: "pending".into(),
                        });
                    }
                    "TaskUpdate" => {
                        let id = input["taskId"]
                            .as_str()
                            .map(str::to_string)
                            .or_else(|| input["taskId"].as_u64().map(|n| n.to_string()))
                            .unwrap_or_default();
                        if let Some(t) = self.todos.iter_mut().find(|t| t.id == id) {
                            if let Some(st) = input["status"].as_str() {
                                t.status = st.to_string();
                            }
                            if let Some(sub) = input["subject"].as_str() {
                                t.content = sub.to_string();
                            }
                            if let Some(af) = input["activeForm"].as_str() {
                                t.active_form = af.to_string();
                            }
                        }
                    }
                    _ => {}
                }
                self.sync_progress();
            }
            "TaskCreated" => {
                let id = ev.str("task_id").unwrap_or("").to_string();
                if !id.is_empty() && !self.todos.iter().any(|t| t.id == id) {
                    let subject = ev.str("task_subject").or(ev.str("subject")).unwrap_or("task");
                    self.todos.push(Todo {
                        id,
                        content: subject.to_string(),
                        active_form: String::new(),
                        status: "pending".into(),
                    });
                    self.sync_progress();
                }
            }
            "TaskCompleted" => {
                let id = ev.str("task_id").unwrap_or("");
                if let Some(t) = self.todos.iter_mut().find(|t| t.id == id) {
                    t.status = "completed".into();
                }
                self.sync_progress();
            }
            _ => {}
        }
    }
}

fn s(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or("").to_string()
}
