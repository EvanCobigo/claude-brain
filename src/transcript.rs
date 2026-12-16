//! Load past sessions: either a Claude Code transcript JSONL or the event log
//! the collector writes. Transcript lines are turned into hook-shaped events.

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use anyhow::{Context, Result};
use serde_json::{Value, json};

use crate::event::{self, Event};

pub fn load(path: &Path) -> Result<Vec<Event>> {
    let text = fs::read_to_string(path).with_context(|| format!("reading {}", path.display()))?;
    let first: Option<Value> = text.lines().find_map(|l| serde_json::from_str(l).ok());
    let is_log = first.is_some_and(|v| v.get("event").is_some() && v.get("ts").is_some());
    let mut events = if is_log { load_log(&text) } else { load_transcript(path, &text) };
    events.sort_by(|a, b| a.ts.total_cmp(&b.ts));
    Ok(events)
}

/// The collector's own log: one `{"ts": .., "event": {..}}` per line.
fn load_log(text: &str) -> Vec<Event> {
    text.lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .filter_map(|v| Some(Event::new(v["ts"].as_f64()?, v["event"].clone())))
        .collect()
}

pub fn parse_ts(v: &Value) -> Option<f64> {
    let s = v["timestamp"].as_str()?;
    let t = chrono::DateTime::parse_from_rfc3339(s).ok()?;
    Some(t.timestamp_millis() as f64 / 1000.0)
}

struct AgentSeen {
    kind: String,
    first: f64,
    last: f64,
    last_text: String,
    task: String,
}

#[derive(Default)]
struct Ctx {
    out: Vec<Event>,
    tools: HashMap<String, (String, Value)>,
    /// tool_use_id of an Agent call -> the subagent id it started.
    links: HashMap<String, String>,
    agents: HashMap<String, AgentSeen>,
    session: String,
    cwd: Option<String>,
    started: bool,
    /// Time of the newest main-agent line, and whether a prompt is still waiting for its Stop.
    last_main: f64,
    open: bool,
}

fn load_transcript(path: &Path, text: &str) -> Vec<Event> {
    let mut cx = Ctx::default();
    parse_lines(&mut cx, text, None);
    let main_last = cx.out.last().map(|e| e.ts);

    // Newer Claude Code versions keep subagent transcripts next to the main one.
    let sub_dir = path.with_extension("").join("subagents");
    if let Ok(rd) = fs::read_dir(&sub_dir) {
        let mut files: Vec<_> = rd.flatten().map(|e| e.path()).collect();
        files.sort();
        for f in files {
            if f.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            let stem = f.file_stem().and_then(|s| s.to_str()).unwrap_or("agent").to_string();
            let id = stem.strip_prefix("agent-").unwrap_or(&stem).to_string();
            let meta: Value = fs::read_to_string(f.with_extension("meta.json"))
                .ok()
                .and_then(|t| serde_json::from_str(&t).ok())
                .unwrap_or(Value::Null);
            let kind = meta["agentType"].as_str().unwrap_or("subagent").to_string();
            if let Ok(t) = fs::read_to_string(&f) {
                parse_lines(&mut cx, &t, Some((id, kind)));
            }
        }
    }

    // Synthesize start and stop events for every subagent we saw.
    let by_agent: HashMap<String, String> = cx.links.iter().map(|(t, a)| (a.clone(), t.clone())).collect();
    let mut extra = vec![];
    for (id, a) in &cx.agents {
        let mut start = json!({
            "hook_event_name": "SubagentStart",
            "session_id": cx.session,
            "agent_id": id,
            "agent_type": a.kind,
            "task": a.task,
        });
        if let Some(t) = by_agent.get(id) {
            start["parent_tool_use_id"] = json!(t);
        }
        extra.push(Event::new(a.first - 0.001, start));
        extra.push(Event::new(
            a.last + 0.001,
            json!({
                "hook_event_name": "SubagentStop",
                "session_id": cx.session,
                "agent_id": id,
                "agent_type": a.kind,
                "last_assistant_message": a.last_text,
            }),
        ));
    }
    cx.out.extend(extra);
    if let Some(t) = main_last {
        cx.out.push(Event::new(t + 0.002, json!({"hook_event_name": "Stop", "session_id": cx.session})));
    }
    cx.out
}

fn parse_lines(cx: &mut Ctx, text: &str, forced: Option<(String, String)>) {
    let mut ts = 0.0;
    for line in text.lines() {
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        if let Some(t) = parse_ts(&v) {
            ts = t;
        }
        if ts == 0.0 {
            continue;
        }
        if let Some(s) = v["sessionId"].as_str() {
            cx.session = s.to_string();
        }
        if cx.cwd.is_none() {
            if let Some(c) = v["cwd"].as_str() {
                cx.cwd = Some(c.to_string());
            }
        }
        // Which agent this line belongs to.
        let agent: Option<(String, String)> = match &forced {
            Some(f) => Some(f.clone()),
            None if v["isSidechain"].as_bool() == Some(true) => v["agentId"]
                .as_str()
                .map(|id| (id.to_string(), "subagent".to_string())),
            None => None,
        };
        if agent.is_none() && !cx.started {
            cx.started = true;
            let mut e = json!({"hook_event_name": "SessionStart", "session_id": cx.session});
            if let Some(c) = &cx.cwd {
                e["cwd"] = json!(c);
            }
            cx.out.push(Event::new(ts - 0.01, e));
        }
        let mut base = json!({"session_id": cx.session});
        if let Some(c) = &cx.cwd {
            base["cwd"] = json!(c);
        }
        if let Some((id, kind)) = &agent {
            base["agent_id"] = json!(id);
            base["agent_type"] = json!(kind);
            let a = cx.agents.entry(id.clone()).or_insert(AgentSeen {
                kind: kind.clone(),
                first: ts,
                last: ts,
                last_text: String::new(),
                task: String::new(),
            });
            a.last = ts;
        }
        let mk = |kind: &str, extra: Value| {
            let mut e = base.clone();
            e["hook_event_name"] = json!(kind);
            if let (Value::Object(m), Value::Object(x)) = (&mut e, extra) {
                m.extend(x);
            }
            e
        };
        let content = &v["message"]["content"];
        let prev_main = cx.last_main;
        if agent.is_none() {
            cx.last_main = ts;
        }
        match v["type"].as_str() {
            Some("user") => {
                if let Some(Value::Object(e)) = crate::usage::effort_from_line(&v) {
                    cx.out.push(Event::new(ts, mk("Effort", Value::Object(e))));
                }
                let is_meta = v["isMeta"].as_bool() == Some(true);
                let prompt = match content {
                    Value::String(s) => Some(s.clone()),
                    Value::Array(blocks) if !blocks.iter().any(|b| b["type"] == "tool_result") => Some(
                        blocks
                            .iter()
                            .filter(|b| b["type"] == "text")
                            .filter_map(|b| b["text"].as_str())
                            .collect::<Vec<_>>()
                            .join("\n"),
                    ),
                    _ => None,
                };
                if agent.is_none() && is_interrupt_line(&v) {
                    cx.out.push(Event::new(ts, mk("Interrupt", json!({}))));
                } else if let Some(p) = prompt {
                    let p = p.trim().to_string();
                    let looks_internal = p.starts_with('<') || p.is_empty();
                    match &agent {
                        None if !is_meta && !looks_internal => {
                            // The turn before this prompt ended where the last main line was.
                            if cx.open {
                                cx.out.push(Event::new(prev_main + 0.002, json!({"hook_event_name": "Stop", "session_id": cx.session})));
                            }
                            cx.open = true;
                            cx.out.push(Event::new(ts, mk("UserPromptSubmit", json!({"prompt": p}))));
                        }
                        Some((id, _)) => {
                            if let Some(a) = cx.agents.get_mut(id) {
                                if a.task.is_empty() {
                                    a.task = event::one_line(&p, 80);
                                }
                            }
                        }
                        _ => {}
                    }
                }
                if let Value::Array(blocks) = content {
                    for b in blocks.iter().filter(|b| b["type"] == "tool_result") {
                        let tuid = b["tool_use_id"].as_str().unwrap_or("").to_string();
                        let (name, input) = cx.tools.get(&tuid).cloned().unwrap_or_default();
                        let failed = b["is_error"].as_bool() == Some(true);
                        let resp = if v["toolUseResult"].is_null() { b["content"].clone() } else { v["toolUseResult"].clone() };
                        if event::is_agent_tool(&name) {
                            if let Some(aid) = resp["agentId"].as_str() {
                                cx.links.insert(tuid.clone(), aid.to_string());
                            }
                        }
                        let kind = if failed { "PostToolUseFailure" } else { "PostToolUse" };
                        cx.out.push(Event::new(
                            ts,
                            mk(kind, json!({"tool_name": name, "tool_input": input, "tool_use_id": tuid, "tool_response": resp})),
                        ));
                    }
                }
            }
            Some("assistant") => {
                if let Some(Value::Object(u)) = crate::usage::usage_from_line(&v) {
                    cx.out.push(Event::new(ts, mk("Usage", Value::Object(u))));
                }
                if let Some(Value::Object(l)) = crate::usage::limit_from_line(&v) {
                    cx.out.push(Event::new(ts, mk("Limit", Value::Object(l))));
                }
                if let Value::Array(blocks) = content {
                    for b in blocks {
                        match b["type"].as_str() {
                            Some("tool_use") => {
                                let tuid = b["id"].as_str().unwrap_or("").to_string();
                                let name = b["name"].as_str().unwrap_or("").to_string();
                                let input = b["input"].clone();
                                cx.tools.insert(tuid.clone(), (name.clone(), input.clone()));
                                cx.out.push(Event::new(
                                    ts,
                                    mk("PreToolUse", json!({"tool_name": name, "tool_input": input, "tool_use_id": tuid})),
                                ));
                            }
                            Some("text") => {
                                if agent.is_none() {
                                    let t = b["text"].as_str().unwrap_or("");
                                    if !t.trim().is_empty() {
                                        cx.out.push(Event::new(ts, mk("Typed", typed(t))));
                                    }
                                }
                                if let Some((id, _)) = &agent {
                                    if let Some(a) = cx.agents.get_mut(id) {
                                        a.last_text = b["text"].as_str().unwrap_or("").to_string();
                                    }
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
            Some("system") if v["subtype"] == "compact_boundary" => {
                let pre = v["compactMetadata"]["preTokens"].clone();
                cx.out.push(Event::new(ts, mk("PreCompact", json!({"pre_tokens": pre}))));
            }
            _ => {}
        }
    }
}

/// The newest transcript for a project directory, under ~/.claude/projects.
pub fn latest_for(project: &Path) -> Option<std::path::PathBuf> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    let abs = fs::canonicalize(project).ok()?;
    let mut s = abs.to_string_lossy().to_string();
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        s = rest.to_string();
    }
    let slug: String = s.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let dir = Path::new(&home).join(".claude").join("projects").join(slug);
    fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("jsonl"))
        .max_by_key(|p| fs::metadata(p).and_then(|m| m.modified()).ok())
}

/// Claude Code writes a user line "[Request interrupted by user]" (or "... for tool use")
/// when you press Esc mid-turn. Hooks have no event for an interrupt that lands while
/// Claude is writing, so the transcript is where it shows.
pub fn is_interrupt_line(v: &Value) -> bool {
    if v["type"] != "user" || v["isSidechain"].as_bool() == Some(true) {
        return false;
    }
    let starts = |t: &str| t.trim_start().starts_with("[Request interrupted by user");
    match &v["message"]["content"] {
        Value::String(s) => starts(s),
        Value::Array(bs) => bs.iter().any(|b| b["type"] == "text" && starts(b["text"].as_str().unwrap_or(""))),
        _ => false,
    }
}

/// The payload of a `Typed` event: how much Claude wrote in one text block.
pub fn typed(text: &str) -> Value {
    json!({"words": text.split_whitespace().count(), "chars": text.chars().count(), "preview": event::one_line(text, 60)})
}

/// What Claude typed in the turn that just ended, read from the transcript's
/// tail at Stop (hooks don't carry it). None if nothing was written.
pub fn typed_this_turn(path: &Path) -> Option<Value> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    let start = len.saturating_sub(600_000);
    f.seek(SeekFrom::Start(start)).ok()?;
    let mut buf = String::new();
    let mut raw = vec![];
    f.read_to_end(&mut raw).ok()?;
    buf.push_str(&String::from_utf8_lossy(&raw));
    let mut texts = vec![];
    for line in buf.lines().rev() {
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        if v["isSidechain"].as_bool() == Some(true) {
            continue;
        }
        match v["type"].as_str() {
            Some("assistant") => {
                if let Value::Array(blocks) = &v["message"]["content"] {
                    for b in blocks.iter().filter(|b| b["type"] == "text") {
                        texts.push(b["text"].as_str().unwrap_or("").to_string());
                    }
                }
            }
            // A real prompt (not a tool result) starts the turn.
            Some("user") => {
                let c = &v["message"]["content"];
                let tool_result = matches!(c, Value::Array(bs) if bs.iter().any(|b| b["type"] == "tool_result"));
                if !tool_result && v["isMeta"].as_bool() != Some(true) {
                    break;
                }
            }
            _ => {}
        }
    }
    let all = texts.into_iter().rev().collect::<Vec<_>>().join("\n");
    (!all.trim().is_empty()).then(|| typed(&all))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn esc_in_the_transcript_is_an_interrupt_not_a_prompt() {
        let esc = |c: Value| json!({"type": "user", "message": {"content": c}});
        assert!(is_interrupt_line(&esc(json!([{"type": "text", "text": "[Request interrupted by user]"}]))));
        assert!(is_interrupt_line(&esc(json!("[Request interrupted by user for tool use]"))));
        assert!(!is_interrupt_line(&esc(json!("please stop"))));
        assert!(!is_interrupt_line(&json!({"type": "user", "isSidechain": true, "message": {"content": "[Request interrupted by user]"}})));
        // A replay turns it into an Interrupt event, and each turn gets its own Stop.
        let line = |ts: &str, v: Value| {
            let mut v = v;
            v["timestamp"] = json!(ts);
            v.to_string()
        };
        let text = [
            line("2026-01-01T00:00:00Z", esc(json!("first prompt here"))),
            line("2026-01-01T00:00:05Z", json!({"type": "assistant", "message": {"content": [{"type": "text", "text": "done"}]}})),
            line("2026-01-01T00:01:00Z", esc(json!("second prompt here"))),
            line("2026-01-01T00:01:03Z", esc(json!([{"type": "text", "text": "[Request interrupted by user]"}]))),
        ]
        .join("\n");
        let mut cx = Ctx::default();
        parse_lines(&mut cx, &text, None);
        let kinds: Vec<&str> = cx.out.iter().map(|e| e.kind()).filter(|k| *k != "SessionStart").collect();
        assert_eq!(kinds, ["UserPromptSubmit", "Typed", "Stop", "UserPromptSubmit", "Interrupt"]);
    }
}
