//! Token usage and its USD value, per agent, plus the context meter.
//! Usage comes from transcripts (hooks don't carry token counts).

use std::collections::HashMap;

use serde_json::{Value, json};

use crate::event::{self, Event};

/// USD per million tokens.
#[derive(Clone, Copy, Debug)]
pub struct Price {
    pub input: f64,
    pub output: f64,
    pub cache_read: f64,
}

/// Anthropic API list prices (first-party, standard speed). Most specific first.
/// Cache writes cost 1.25x input (5-minute) or 2x input (1-hour).
const PRICES: &[(&str, Price)] = &[
    ("fable-5-2", Price { input: 8.0, output: 40.0, cache_read: 0.20 }),
    ("mythos-5-2", Price { input: 8.0, output: 40.0, cache_read: 0.20 }),
    ("fable-5", Price { input: 10.0, output: 50.0, cache_read: 1.0 }),
    ("mythos-5", Price { input: 10.0, output: 50.0, cache_read: 1.0 }),
    ("opus-5-5", Price { input: 4.0, output: 20.0, cache_read: 0.20 }),
    ("opus-5", Price { input: 5.0, output: 25.0, cache_read: 0.50 }),
    ("opus-4-8", Price { input: 5.0, output: 25.0, cache_read: 0.50 }),
    ("opus-4-7", Price { input: 5.0, output: 25.0, cache_read: 0.50 }),
    ("opus-4-6", Price { input: 5.0, output: 25.0, cache_read: 0.50 }),
    ("opus-4-5", Price { input: 5.0, output: 25.0, cache_read: 0.50 }),
    ("opus-4", Price { input: 15.0, output: 75.0, cache_read: 1.50 }),
    ("sonnet-5-5", Price { input: 2.0, output: 10.0, cache_read: 0.10 }),
    ("sonnet-5", Price { input: 2.0, output: 10.0, cache_read: 0.20 }),
    ("sonnet", Price { input: 3.0, output: 15.0, cache_read: 0.30 }),
    ("haiku-5-5", Price { input: 0.10, output: 0.50, cache_read: 0.01 }),
    ("haiku-4-5", Price { input: 1.0, output: 5.0, cache_read: 0.10 }),
    ("haiku", Price { input: 0.80, output: 4.0, cache_read: 0.08 }),
];

const DEFAULT_PRICE: Price = Price { input: 4.0, output: 20.0, cache_read: 0.20 };

pub fn price(model: &str) -> Price {
    let m = model.to_lowercase();
    PRICES.iter().find(|(k, _)| m.contains(k)).map(|(_, p)| *p).unwrap_or(DEFAULT_PRICE)
}

/// Context window size assumed for a model id.
pub fn context_window(model: &str) -> u64 {
    let m = model.to_lowercase();
    if m.contains("[1m]") {
        return 1_000_000;
    }
    let small = ["haiku-4-5", "opus-4-5", "opus-4-1", "opus-4-0", "sonnet-4-5", "sonnet-4-0", "3-"];
    if m.contains("claude-") && small.iter().any(|s| m.contains(s)) || m.contains("claude-3") {
        200_000
    } else {
        1_000_000
    }
}

/// Build a hook-shaped `Usage` event out of a transcript line, if it carries usage.
pub fn usage_from_line(v: &Value) -> Option<Value> {
    if v["type"] != "assistant" {
        return None;
    }
    let msg = &v["message"];
    let u = &msg["usage"];
    if !u.is_object() {
        return None;
    }
    let n = |k: &str| u[k].as_u64().unwrap_or(0);
    let (w5, w1) = match u["cache_creation"].as_object() {
        Some(c) => (
            c.get("ephemeral_5m_input_tokens").and_then(Value::as_u64).unwrap_or(0),
            c.get("ephemeral_1h_input_tokens").and_then(Value::as_u64).unwrap_or(0),
        ),
        None => (n("cache_creation_input_tokens"), 0),
    };
    Some(json!({
        "hook_event_name": "Usage",
        "model": msg["model"].as_str().unwrap_or(""),
        "message_id": msg["id"].as_str().or(v["uuid"].as_str()).unwrap_or(""),
        "input": n("input_tokens"),
        "output": n("output_tokens"),
        "cache_write_5m": w5,
        "cache_write_1h": w1,
        "cache_read": n("cache_read_input_tokens"),
    }))
}

#[derive(Clone, Default, Debug)]
pub struct AgentUsage {
    pub input: u64,
    pub output: u64,
    pub cache_write: u64,
    pub cache_read: u64,
    pub cost: f64,
    pub calls: usize,
    pub model: String,
}

impl AgentUsage {
    pub fn tokens(&self) -> u64 {
        self.input + self.output + self.cache_write + self.cache_read
    }
}

#[derive(Clone, Default)]
pub struct Usage {
    pub per_agent: HashMap<String, AgentUsage>,
    /// (ts, cost, tokens) for every model call, for burn rate and the 5-hour window.
    pub samples: Vec<(f64, f64, u64)>,
    /// (ts, tokens in context) for the main agent.
    pub context: Vec<(f64, u64)>,
    pub compactions: Vec<f64>,
    pub main_model: String,
    /// Effort level, when the transcript shows one (`/effort high`).
    pub effort: Option<String>,
    /// A usage-limit message: when it arrived and, if it could be read, when the limit resets.
    pub limit: Option<Limit>,
    /// The prompts the user sent, with what each cost until the next one.
    pub prompts: Vec<PromptCost>,
    seen: std::collections::HashSet<String>,
}

#[derive(Clone, Debug)]
pub struct Limit {
    pub ts: f64,
    pub reset: Option<f64>,
}

#[derive(Clone, Debug)]
pub struct PromptCost {
    pub ts: f64,
    pub text: String,
    pub tokens: u64,
    pub cost: f64,
    /// Context compactions that happened while this prompt was running.
    pub compactions: u32,
    /// When Claude's final reply came (Stop), or when you interrupted it.
    pub done: Option<f64>,
    pub interrupted: bool,
}

impl PromptCost {
    /// Seconds from the prompt to the final reply (or the interrupt); still counting while it runs.
    pub fn round_trip(&self, now: f64) -> f64 {
        (self.done.unwrap_or(now) - self.ts).max(0.0)
    }
}

impl Limit {
    /// Still in force at `now`: the reset time hasn't passed (a limit with no readable
    /// reset time shows for six hours), and Claude hasn't answered since.
    pub fn active(&self, now: f64) -> bool {
        now >= self.ts && now - self.ts < 6.0 * 3600.0 && self.reset.is_none_or(|r| now < r)
    }
}

impl Usage {
    pub fn total_cost(&self) -> f64 {
        self.per_agent.values().map(|a| a.cost).sum::<f64>() + 0.0 // + 0.0 turns -0.0 (empty sum) into 0.0
    }
    pub fn total_tokens(&self) -> u64 {
        self.per_agent.values().map(|a| a.tokens()).sum()
    }

    pub fn apply(&mut self, ev: &Event) {
        match ev.kind() {
            "Usage" => {
                let d = &ev.data;
                let id = d["message_id"].as_str().unwrap_or("");
                if !id.is_empty() && !self.seen.insert(id.to_string()) {
                    return;
                }
                let n = |k: &str| d[k].as_u64().unwrap_or(0);
                let model = d["model"].as_str().unwrap_or("").to_string();
                if model == "<synthetic>" {
                    return;
                }
                let p = price(&model);
                let (inp, out, w5, w1, rd) = (n("input"), n("output"), n("cache_write_5m"), n("cache_write_1h"), n("cache_read"));
                let cost = (inp as f64 * p.input
                    + out as f64 * p.output
                    + w5 as f64 * p.input * 1.25
                    + w1 as f64 * p.input * 2.0
                    + rd as f64 * p.cache_read)
                    / 1e6;
                let agent = ev.agent();
                let a = self.per_agent.entry(agent.clone()).or_default();
                a.input += inp;
                a.output += out;
                a.cache_write += w5 + w1;
                a.cache_read += rd;
                a.cost += cost;
                a.calls += 1;
                if !model.is_empty() {
                    a.model = model.clone();
                }
                let toks = inp + out + w5 + w1 + rd;
                self.samples.push((ev.ts, cost, toks));
                if let Some(p) = self.prompts.iter_mut().rev().find(|p| p.ts <= ev.ts) {
                    p.tokens += toks;
                    p.cost += cost;
                }
                // Claude answered again, so the limit is over.
                if self.limit.as_ref().is_some_and(|l| ev.ts > l.ts + 1.0) {
                    self.limit = None;
                }
                if agent == crate::event::MAIN {
                    if !model.is_empty() {
                        self.main_model = model;
                    }
                    self.context.push((ev.ts, inp + w5 + w1 + rd));
                }
            }
            "PreCompact" | "PostCompact" => {
                if ev.kind() == "PreCompact" || self.compactions.last().is_none_or(|t| ev.ts - t > 30.0) {
                    self.compactions.push(ev.ts);
                    if let Some(p) = self.prompts.iter_mut().rev().find(|p| p.ts <= ev.ts) {
                        p.compactions += 1;
                    }
                }
            }
            "UserPromptSubmit" if ev.agent() == crate::event::MAIN => {
                let text = ev.str("prompt").unwrap_or("").trim();
                if !text.is_empty() {
                    self.prompts.push(PromptCost { ts: ev.ts, text: text.to_string(), tokens: 0, cost: 0.0, compactions: 0, done: None, interrupted: false });
                    if self.prompts.len() > 50 {
                        self.prompts.remove(0);
                    }
                }
            }
            "Stop" | "Interrupt" if ev.agent() == crate::event::MAIN => {
                if let Some(p) = self.prompts.iter_mut().rev().find(|p| p.ts <= ev.ts && p.done.is_none()) {
                    p.done = Some(ev.ts);
                    p.interrupted = ev.kind() == "Interrupt";
                }
            }
            "PostToolUseFailure" if ev.data["is_interrupt"].as_bool() == Some(true) => {
                if let Some(p) = self.prompts.iter_mut().rev().find(|p| p.ts <= ev.ts && p.done.is_none()) {
                    p.done = Some(ev.ts);
                    p.interrupted = true;
                }
            }
            "Effort" => self.effort = ev.str("effort").map(str::to_string),
            "Limit" => {
                let reset = ev.data["reset"].as_f64().or_else(|| parse_reset(ev.str("text").unwrap_or(""), ev.ts));
                self.limit = Some(Limit { ts: ev.ts, reset });
            }
            _ => {}
        }
    }

    pub fn context_now(&self) -> u64 {
        // After a compaction the meter starts again; the next model call shows the new size.
        match (self.context.last(), self.compactions.last()) {
            (Some(c), Some(k)) if k > &c.0 => 0,
            (Some(c), _) => c.1,
            _ => 0,
        }
    }
}

/// Roughly where Claude Code compacts, as a share of the context window (an estimate).
pub const COMPACT_AT: f64 = 0.95;

pub const WINDOW: f64 = 5.0 * 3600.0;
pub const BUCKETS: usize = 20;

/// Tokens in the rolling 5 hours before `now`, and the same split into 15-minute
/// buckets (oldest first) for the small bar.
pub fn window_tokens(samples: &[(f64, f64, u64)], now: f64) -> (u64, Vec<u64>) {
    let mut buckets = vec![0u64; BUCKETS];
    let mut total = 0;
    for &(t, _, n) in samples {
        if t > now - WINDOW && t <= now {
            total += n;
            let i = (((t - (now - WINDOW)) / WINDOW) * BUCKETS as f64) as usize;
            buckets[i.min(BUCKETS - 1)] += n;
        }
    }
    (total, buckets)
}

/// "claude-opus-5-5-20260101" -> "opus-5-5".
pub fn short_model(m: &str) -> String {
    let m = m.strip_prefix("claude-").unwrap_or(m);
    match m.rsplit_once('-') {
        Some((head, tail)) if tail.len() == 8 && tail.bytes().all(|b| b.is_ascii_digit()) => head.to_string(),
        _ => m.to_string(),
    }
}

/// Text of an assistant line.
fn assistant_text(v: &Value) -> String {
    match &v["message"]["content"] {
        Value::String(s) => s.clone(),
        Value::Array(bs) => bs.iter().filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    }
}

/// A usage-limit message ("5-hour limit reached ∙ resets 4:20 PM"): Claude Code writes these
/// into the transcript as synthetic assistant messages, so ordinary text can't trigger it.
pub fn limit_from_line(v: &Value) -> Option<Value> {
    if v["type"] != "assistant" || v["isSidechain"].as_bool() == Some(true) {
        return None;
    }
    let synthetic = v["isApiErrorMessage"].as_bool() == Some(true) || v["message"]["model"] == "<synthetic>";
    let text = assistant_text(v);
    let low = text.to_lowercase();
    if !synthetic || !low.contains("limit") || !(low.contains("reached") || low.contains("hit") || low.contains("resets")) {
        return None;
    }
    Some(json!({"hook_event_name": "Limit", "text": event::one_line(&text, 200)}))
}


/// The effort level from a `/effort` command or its reply in the transcript, if any.
pub fn effort_from_line(v: &Value) -> Option<Value> {
    if v["type"] != "user" {
        return None;
    }
    let text = match &v["message"]["content"] {
        Value::String(s) => s.clone(),
        Value::Array(bs) => bs.iter().filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("\n"),
        _ => return None,
    };
    let t = text.trim_start();
    if !(t.starts_with("<command-name>") || t.starts_with("<local-command-stdout>")) {
        return None;
    }
    let low = text.to_lowercase();
    let at = low.find("effort")?;
    let tail: String = low[at..].chars().take(120).collect();
    ["xhigh", "medium", "high", "low", "max", "auto"]
        .iter()
        .filter_map(|l| tail.find(l).map(|p| (p, *l)))
        .min()
        .map(|(_, l)| json!({"hook_event_name": "Effort", "effort": l}))
}

/// When a limit message says the limit resets, as unix time. Handles an epoch after a
/// `|`, "resets 4:20 PM", "resets 4pm", "resets at 16:20" (in the machine's local
/// time, a zone name in brackets is ignored) and "resets in 1h 42m". `ts` is when
/// the message was written.
pub fn parse_reset(text: &str, ts: f64) -> Option<f64> {
    use chrono::{Local, TimeZone};
    if let Some((_, tail)) = text.rsplit_once('|') {
        let digits: String = tail.trim().chars().take_while(char::is_ascii_digit).collect();
        if digits.len() == 10 {
            return digits.parse().ok();
        }
    }
    let low = text.to_lowercase();
    let after = low[low.find("resets")? + 6..].trim_start();
    let after = after.strip_prefix("at ").unwrap_or(after).trim_start();
    if let Some(rel) = after.strip_prefix("in ") {
        let (mut secs, mut num, mut any) = (0.0, String::new(), false);
        for c in rel.chars().take(30) {
            if c.is_ascii_digit() {
                num.push(c);
            } else if c.is_alphabetic() && !num.is_empty() {
                let n: f64 = num.parse().ok()?;
                match c {
                    'h' => secs += n * 3600.0,
                    'm' => secs += n * 60.0,
                    's' => secs += n,
                    _ => {}
                }
                any = true;
                num.clear();
            } else if c == '(' {
                break;
            }
        }
        return any.then_some(ts + secs);
    }
    let mut it = after.chars().peekable();
    let mut h = String::new();
    while let Some(c) = it.peek().copied().filter(char::is_ascii_digit) {
        h.push(c);
        it.next();
    }
    let hour: u32 = h.parse().ok().filter(|_| h.len() <= 2)?;
    let mut min = 0;
    if it.peek() == Some(&':') {
        it.next();
        let m: String = std::iter::from_fn(|| it.next_if(char::is_ascii_digit)).collect();
        min = m.parse().ok().filter(|m| *m < 60)?;
    }
    let rest: String = it.collect::<String>().trim_start().to_string();
    let hour = if rest.starts_with("pm") {
        (hour % 12) + 12
    } else if rest.starts_with("am") {
        hour % 12
    } else {
        hour
    };
    if hour > 23 {
        return None;
    }
    let base = Local.timestamp_opt(ts as i64, 0).single()?;
    let mut at = Local.from_local_datetime(&base.date_naive().and_hms_opt(hour, min, 0)?).earliest()?;
    if at.timestamp() as f64 <= ts {
        at = Local.from_local_datetime(&base.date_naive().succ_opt()?.and_hms_opt(hour, min, 0)?).earliest()?;
    }
    Some(at.timestamp() as f64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prices_pick_most_specific() {
        assert_eq!(price("claude-opus-5-5").input, 4.0);
        assert_eq!(price("claude-opus-4-1-20250805").input, 15.0);
        assert_eq!(price("claude-sonnet-4-6").input, 3.0);
        assert_eq!(price("claude-haiku-4-5-20251001").input, 1.0);
    }

    #[test]
    fn usage_dedupes_by_message_id_and_costs() {
        let mut u = Usage::default();
        let line = json!({"type": "assistant", "message": {"id": "m1", "model": "claude-opus-5-5",
            "usage": {"input_tokens": 1_000_000, "output_tokens": 1_000_000, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0}}});
        let ev = Event::new(1.0, usage_from_line(&line).unwrap());
        u.apply(&ev);
        u.apply(&ev);
        assert!((u.total_cost() - 24.0).abs() < 1e-9);
    }

    #[test]
    fn rolling_window_counts_last_five_hours() {
        let s = vec![(0.0, 0.0, 100), (10_000.0, 0.0, 50), (18_000.0, 0.0, 25)];
        let (total, b) = window_tokens(&s, 18_000.0);
        assert_eq!(total, 75); // the first sample is exactly 5 h old: out
        assert_eq!(b.iter().sum::<u64>(), 75);
    }

    #[test]
    fn reset_times() {
        use chrono::{Local, TimeZone, Timelike};
        let ts = Local.with_ymd_and_hms(2026, 1, 5, 14, 38, 0).unwrap().timestamp() as f64;
        let at = |t: f64| Local.timestamp_opt(t as i64, 0).unwrap();
        let r = at(parse_reset("5-hour limit reached ∙ resets 4:20 PM", ts).unwrap());
        assert_eq!((r.hour(), r.minute()), (16, 20));
        assert_eq!(r.date_naive(), at(ts).date_naive());
        let r = at(parse_reset("limit reached, resets 2pm (America/New_York)", ts).unwrap());
        assert_eq!(r.hour(), 14);
        assert!(r.timestamp() as f64 > ts + 3600.0 * 23.0, "2 pm already passed: tomorrow");
        assert_eq!(at(parse_reset("resets at 16:20", ts).unwrap()).hour(), 16);
        assert_eq!(parse_reset("resets in 1h 42m", ts), Some(ts + 6120.0));
        assert_eq!(parse_reset("Claude AI usage limit reached|1760000000", ts), Some(1_760_000_000.0));
        assert_eq!(parse_reset("limit reached", ts), None);
        assert_eq!(parse_reset("resets soon", ts), None);
    }

    #[test]
    fn prompt_round_trip_ends_at_stop_or_interrupt() {
        let mut u = Usage::default();
        let ev = |ts: f64, kind: &str| Event::new(ts, json!({"hook_event_name": kind, "prompt": "do the thing"}));
        u.apply(&ev(10.0, "UserPromptSubmit"));
        assert_eq!(u.prompts[0].round_trip(25.0), 15.0); // still running: counts up
        u.apply(&ev(70.0, "Stop"));
        u.apply(&ev(90.0, "Stop")); // a later Stop doesn't move it
        assert_eq!((u.prompts[0].round_trip(500.0), u.prompts[0].interrupted), (60.0, false));
        u.apply(&ev(100.0, "UserPromptSubmit"));
        u.apply(&Event::new(104.0, json!({"hook_event_name": "PostToolUseFailure", "is_interrupt": true})));
        assert_eq!((u.prompts[1].round_trip(500.0), u.prompts[1].interrupted), (4.0, true));
    }

    #[test]
    fn limit_and_effort_lines() {
        let l = json!({"type": "assistant", "isApiErrorMessage": true, "message": {"model": "<synthetic>", "content": [{"type": "text", "text": "Limit reached ∙ resets 4:20 PM"}]}});
        assert_eq!(limit_from_line(&l).unwrap()["text"], "Limit reached ∙ resets 4:20 PM");
        let plain = json!({"type": "assistant", "message": {"model": "claude-opus-5-5", "content": [{"type": "text", "text": "the rate limit reached 3"}]}});
        assert!(limit_from_line(&plain).is_none());
        let e = json!({"type": "user", "message": {"content": "<command-name>/effort</command-name>\n<command-args>xhigh</command-args>"}});
        assert_eq!(effort_from_line(&e).unwrap()["effort"], "xhigh");
        let said = json!({"type": "user", "message": {"content": "raise the effort to high"}});
        assert!(effort_from_line(&said).is_none());
        assert_eq!(short_model("claude-haiku-4-5-20251001"), "haiku-4-5");
    }
}
