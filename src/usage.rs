//! Token usage and its USD value, per agent, plus the context meter.
//! Usage comes from transcripts (hooks don't carry token counts).

use std::collections::HashMap;

use serde_json::{Value, json};

use crate::event::Event;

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
    /// (ts, cost) of recent calls, for the money-flow pipes.
    pub recent: Vec<(f64, f64)>,
}

impl AgentUsage {
    /// USD per minute over the last two minutes before `now`.
    pub fn rate_per_min(&self, now: f64) -> f64 {
        let span = 120.0;
        self.recent.iter().filter(|(t, _)| *t <= now && now - t < span).map(|(_, c)| c).sum::<f64>() / (span / 60.0)
    }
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
    seen: std::collections::HashSet<String>,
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
                a.recent.push((ev.ts, cost));
                if a.recent.len() > 300 {
                    a.recent.drain(..100);
                }
                if !model.is_empty() {
                    a.model = model.clone();
                }
                self.samples.push((ev.ts, cost, inp + out + w5 + w1 + rd));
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
                }
            }
            _ => {}
        }
    }

    pub fn context_now(&self) -> u64 {
        // After a compaction, the next model call shows the new size.
        self.context.last().map(|c| c.1).unwrap_or(0)
    }
}

/// Burn rate and 5-hour limit forecast across one or more sessions.
#[derive(Debug, Default)]
pub struct Forecast {
    pub rate_per_hour: f64,
    pub tokens_per_min: f64,
    pub window_start: Option<f64>,
    pub window_used: f64,
    pub resets_at: Option<f64>,
    /// When the budget runs out at the current pace (None: not before the reset, or no budget).
    pub hit_at: Option<f64>,
    pub budget: Option<f64>,
    /// Burn over the last two minutes, USD per hour.
    pub recent_rate_per_hour: f64,
}

impl Forecast {
    /// Spending has sped up: the last two minutes burn faster than the last fifteen.
    pub fn accelerating(&self) -> bool {
        self.recent_rate_per_hour > 0.0 && self.recent_rate_per_hour > self.rate_per_hour * 1.3
    }
}

pub const WINDOW: f64 = 5.0 * 3600.0;
const RATE_SPAN: f64 = 15.0 * 60.0;

pub fn forecast(samples: &mut Vec<(f64, f64, u64)>, now: f64, budget: Option<f64>) -> Forecast {
    samples.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut f = Forecast { budget, ..Default::default() };
    // The 5-hour window opens with the first call after the previous one expired.
    let mut start: Option<f64> = None;
    for s in samples.iter().filter(|s| s.0 <= now) {
        if start.is_none_or(|w| s.0 >= w + WINDOW) {
            start = Some(s.0);
        }
    }
    if let Some(w) = start {
        if now >= w + WINDOW {
            start = None;
        }
    }
    f.window_start = start;
    f.resets_at = start.map(|w| w + WINDOW);
    f.window_used = start
        .map(|w| samples.iter().filter(|s| s.0 >= w && s.0 <= now).map(|s| s.1).sum())
        .unwrap_or(0.0);
    let recent: Vec<_> = samples.iter().filter(|s| s.0 > now - RATE_SPAN && s.0 <= now).collect();
    if let Some(first) = recent.first() {
        let span = (now - first.0).max(60.0);
        let cost: f64 = recent.iter().map(|s| s.1).sum();
        let toks: u64 = recent.iter().map(|s| s.2).sum();
        f.rate_per_hour = cost / span * 3600.0;
        f.tokens_per_min = toks as f64 / span * 60.0;
    }
    let short: f64 = samples.iter().filter(|s| s.0 > now - 120.0 && s.0 <= now).map(|s| s.1).sum();
    f.recent_rate_per_hour = short / 120.0 * 3600.0;
    if let (Some(b), Some(reset)) = (budget, f.resets_at) {
        if f.window_used >= b {
            f.hit_at = Some(now);
        } else if f.rate_per_hour > 0.0 {
            let t = now + (b - f.window_used) / f.rate_per_hour * 3600.0;
            if t < reset {
                f.hit_at = Some(t);
            }
        }
    }
    f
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
    fn forecast_window_and_hit() {
        let mut s = vec![(0.0, 10.0, 0), (1800.0, 10.0, 0)];
        let f = forecast(&mut s, 1800.0, Some(40.0));
        assert_eq!(f.window_start, Some(0.0));
        assert!((f.window_used - 20.0).abs() < 1e-9);
        assert!(f.hit_at.is_some());
    }
}
