//! The learned 5-hour ceiling, and the pre-prompt limit warning.
//!
//! Anthropic doesn't publish plan limits as a token figure, so claude-brain learns one: each
//! time a session hits the usage limit, it records how many tokens it had counted in the rolling
//! 5-hour window at that moment. The median of those records is the estimated ceiling. It is an
//! estimate (claude-brain only counts what it saw) and is kept in claude-brain's own data folder
//! so it survives restarts: `~/.claude-brain/limits.json` (`CLAUDE_BRAIN_HOME` overrides the folder).

use std::path::PathBuf;

use serde_json::{Value, json};

#[derive(Clone, Debug, Default)]
pub struct Ceiling {
    /// (time of the limit message, tokens counted in the 5-hour window then).
    pub hits: Vec<(f64, u64)>,
    path: Option<PathBuf>,
}

fn data_dir() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("CLAUDE_BRAIN_HOME") {
        return Some(PathBuf::from(d));
    }
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
    Some(PathBuf::from(home).join(".claude-brain"))
}

impl Ceiling {
    #[cfg(test)]
    pub fn memory() -> Self {
        Self::default()
    }

    /// The demo: not stored, and pretending three earlier limit hits were learned.
    pub fn demo() -> Self {
        Self { hits: vec![(1.0, 140_000_000), (2.0, 160_000_000), (3.0, 180_000_000)], path: None }
    }

    /// Read the stored records, if any; later records are written back to the same file.
    pub fn load() -> Self {
        let path = data_dir().map(|d| d.join("limits.json"));
        let mut hits = vec![];
        if let Some(v) = path.as_ref().and_then(|p| std::fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
            for h in v["limit_hits"].as_array().into_iter().flatten() {
                if let (Some(ts), Some(tokens)) = (h["ts"].as_f64(), h["tokens"].as_u64()) {
                    hits.push((ts, tokens));
                }
            }
        }
        Self { hits, path }
    }

    /// Record a limit hit. Returns false when this limit message was already recorded.
    pub fn record(&mut self, ts: f64, tokens: u64) -> bool {
        if tokens == 0 || self.hits.iter().any(|h| (h.0 - ts).abs() < 60.0) {
            return false;
        }
        self.hits.push((ts, tokens));
        if self.hits.len() > 50 {
            self.hits.remove(0);
        }
        self.save();
        true
    }

    fn save(&self) {
        let Some(p) = &self.path else { return };
        if let Some(d) = p.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let v = json!({"limit_hits": self.hits.iter().map(|h| json!({"ts": h.0, "tokens": h.1})).collect::<Vec<_>>()});
        let _ = std::fs::write(p, v.to_string());
    }

    /// The estimated ceiling: the median of the recorded values. None until a limit has been hit.
    pub fn estimate(&self) -> Option<u64> {
        median(self.hits.iter().map(|h| h.1).collect())
    }
}

pub fn median(mut v: Vec<u64>) -> Option<u64> {
    if v.is_empty() {
        return None;
    }
    v.sort_unstable();
    let m = v.len() / 2;
    Some(if v.len() % 2 == 1 { v[m] } else { (v[m - 1] + v[m]) / 2 })
}

/// How much more a prompt may cost than the usual one: longer prompts and broad asks
/// ("all", "every", "whole repo") weigh more. 1.0 up to 2.25.
pub fn prompt_weight(text: &str) -> f64 {
    let len = (text.chars().count().saturating_sub(200) as f64 / 1000.0).min(1.0) * 0.5;
    let broad = text
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .any(|w| matches!(w, "all" | "every" | "everything" | "whole" | "entire" | "each" | "across" | "throughout" | "codebase"));
    (1.0 + len) * if broad { 1.5 } else { 1.0 }
}

/// Estimated token cost of a prompt: the median of the last 10 prompts' costs, times its weight.
/// None when there is no history yet.
pub fn estimate_prompt(history: &[u64], text: &str) -> Option<u64> {
    let last: Vec<u64> = history.iter().rev().filter(|&&t| t > 0).take(10).copied().collect();
    median(last).map(|m| (m as f64 * prompt_weight(text)) as u64)
}

#[derive(Clone, Debug)]
pub struct LimitWarn {
    pub ts: f64,
    pub from_pct: u64,
    pub to_pct: u64,
}

impl LimitWarn {
    pub fn text(&self) -> String {
        format!("this ask may hit the 5-hour limit (~{}% → ~{}%)", self.from_pct, self.to_pct)
    }
}

/// A warning when the window's tokens plus this prompt's estimated cost would pass the ceiling.
pub fn check(used: u64, est: u64, ceiling: u64, ts: f64) -> Option<LimitWarn> {
    if ceiling == 0 || used + est <= ceiling {
        return None;
    }
    let pct = |n: u64| (n as f64 / ceiling as f64 * 100.0).round() as u64;
    Some(LimitWarn { ts, from_pct: pct(used), to_pct: pct(used + est) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn median_ceiling_and_unlearned() {
        let mut c = Ceiling::memory();
        assert_eq!(c.estimate(), None);
        assert!(c.record(1000.0, 9_000_000));
        assert!(c.record(90_000.0, 5_000_000));
        assert!(!c.record(1010.0, 1), "same limit message twice");
        assert!(c.record(200_000.0, 7_000_000));
        assert_eq!(c.estimate(), Some(7_000_000));
    }

    #[test]
    fn saved_between_runs() {
        let dir = std::env::temp_dir().join(format!("cb-ceiling-{}", std::process::id()));
        let c = Ceiling { hits: vec![], path: Some(dir.join("limits.json")) };
        let mut c = c;
        c.record(5.0, 123);
        let back = Ceiling { hits: vec![], path: None };
        assert!(back.hits.is_empty());
        let text = std::fs::read_to_string(dir.join("limits.json")).unwrap();
        assert!(text.contains("123"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn prompt_estimate_and_warning() {
        let hist = [100, 200, 300, 400, 500];
        assert_eq!(estimate_prompt(&hist, "fix it"), Some(300));
        assert_eq!(estimate_prompt(&hist, "fix every test in the whole repo"), Some(450));
        assert!(estimate_prompt(&hist, &"x ".repeat(600)).unwrap() > 300);
        assert_eq!(estimate_prompt(&[], "go"), None);
        assert!(check(80, 20, 100, 0.0).is_none());
        let w = check(85, 25, 100, 0.0).unwrap();
        assert_eq!(w.text(), "this ask may hit the 5-hour limit (~85% → ~110%)");
    }
}
