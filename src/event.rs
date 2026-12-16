//! A single hook event. Live hook POSTs, replayed transcripts and the demo all
//! produce the same hook-shaped JSON, so every reducer only has to understand
//! one format.

use serde_json::Value;

#[derive(Clone, Debug)]
pub struct Event {
    /// Unix time in seconds.
    pub ts: f64,
    pub data: Value,
}

pub const MAIN: &str = "main";

impl Event {
    pub fn new(ts: f64, data: Value) -> Self {
        Self { ts, data }
    }

    pub fn kind(&self) -> &str {
        self.data["hook_event_name"].as_str().unwrap_or("Unknown")
    }

    pub fn str(&self, key: &str) -> Option<&str> {
        self.data.get(key).and_then(Value::as_str)
    }

    /// The agent the event ran in. Events without an `agent_id` belong to the main agent.
    pub fn agent(&self) -> String {
        match self.str("agent_id") {
            Some(id) if !id.is_empty() => id.to_string(),
            _ => MAIN.to_string(),
        }
    }

    pub fn tool(&self) -> &str {
        self.str("tool_name").unwrap_or("")
    }

    pub fn input(&self) -> &Value {
        &self.data["tool_input"]
    }

    pub fn tool_use_id(&self) -> String {
        self.str("tool_use_id").unwrap_or("").to_string()
    }
}

pub fn now() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

pub fn is_agent_tool(tool: &str) -> bool {
    tool == "Agent" || tool == "Task"
}

/// The file a tool call is about, if any.
pub fn file_of(tool: &str, input: &Value) -> Option<String> {
    let key = match tool {
        "Read" | "Edit" | "Write" | "MultiEdit" => "file_path",
        "NotebookEdit" | "NotebookRead" => "notebook_path",
        _ => return None,
    };
    input
        .get(key)
        .or_else(|| input.get("file_path"))
        .and_then(Value::as_str)
        .map(str::to_string)
}

/// One-line human summary of a tool call, used in the ticker and the agent tree.
pub fn tool_summary(tool: &str, input: &Value) -> String {
    let s = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let detail = if let Some(f) = file_of(tool, input) {
        basename(&f).to_string()
    } else {
        match tool {
            "Bash" => s("command"),
            "Grep" | "Glob" => s("pattern"),
            "WebSearch" => s("query"),
            "WebFetch" => s("url"),
            "Agent" | "Task" => {
                let d = s("description");
                if d.is_empty() { s("subagent_type") } else { d }
            }
            "TaskCreate" => s("subject"),
            "TodoWrite" => "update todos".into(),
            _ => String::new(),
        }
    };
    let detail = one_line(&detail, 48);
    if detail.is_empty() {
        tool.to_string()
    } else {
        format!("{tool} {detail}")
    }
}

pub fn basename(p: &str) -> &str {
    p.rsplit(['/', '\\']).next().unwrap_or(p)
}

/// Collapse whitespace and cut to `max` characters.
pub fn one_line(s: &str, max: usize) -> String {
    let flat: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        flat
    } else {
        let mut out: String = flat.chars().take(max.saturating_sub(1)).collect();
        out.push('…');
        out
    }
}

/// Text out of a tool response or message content, which can be a string,
/// an array of `{type: "text", text}` blocks, or an object with a text field.
pub fn text_of(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Array(items) => items
            .iter()
            .map(text_of)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n"),
        Value::Object(o) => {
            for k in ["text", "content", "result", "message", "output", "stdout"] {
                if let Some(x) = o.get(k) {
                    let t = text_of(x);
                    if !t.is_empty() {
                        return t;
                    }
                }
            }
            String::new()
        }
        _ => String::new(),
    }
}
