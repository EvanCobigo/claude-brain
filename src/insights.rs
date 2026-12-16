//! File heat and test results, built from the same hook events as everything else.

use std::collections::HashMap;

use serde_json::Value;

use crate::event::{self, Event};

#[derive(Clone, Debug, Default)]
pub struct Heat {
    pub reads: usize,
    pub edits: usize,
    pub last_ts: f64,
}

impl Heat {
    pub fn touches(&self) -> usize {
        self.reads + self.edits
    }
}

#[derive(Clone, Debug)]
pub struct TestRun {
    pub cmd: String,
    /// None while the command is still running.
    pub ok: Option<bool>,
    pub passed: Option<usize>,
    pub failed: Option<usize>,
}

pub const KEEP_TESTS: usize = 10;

#[derive(Clone, Default)]
pub struct Insights {
    pub files: HashMap<String, Heat>,
    pub tests: Vec<TestRun>,
    pending: HashMap<String, usize>,
}

impl Insights {
    /// Files by heat: most touched first, ties by most recent.
    pub fn hottest(&self) -> Vec<(&String, &Heat)> {
        let mut v: Vec<_> = self.files.iter().collect();
        v.sort_by(|a, b| b.1.touches().cmp(&a.1.touches()).then(b.1.last_ts.total_cmp(&a.1.last_ts)).then(a.0.cmp(b.0)));
        v
    }

    pub fn apply(&mut self, ev: &Event, rel: &dyn Fn(&str) -> String) {
        match ev.kind() {
            "PreToolUse" => {
                let tool = ev.tool();
                if let Some(f) = event::file_of(tool, ev.input()) {
                    let h = self.files.entry(rel(&f)).or_default();
                    if matches!(tool, "Edit" | "Write" | "MultiEdit" | "NotebookEdit") {
                        h.edits += 1;
                    } else {
                        h.reads += 1;
                    }
                    h.last_ts = ev.ts;
                } else if tool == "Bash" {
                    let cmd = ev.input()["command"].as_str().unwrap_or("");
                    if is_test_command(cmd) {
                        self.tests.push(TestRun { cmd: event::one_line(cmd, 60), ok: None, passed: None, failed: None });
                        self.pending.insert(ev.tool_use_id(), self.tests.len() - 1);
                        if self.tests.len() > KEEP_TESTS {
                            self.tests.remove(0);
                            self.pending.retain(|_, i| {
                                *i = i.wrapping_sub(1);
                                *i < KEEP_TESTS
                            });
                        }
                    }
                }
            }
            "PostToolUse" | "PostToolUseFailure" => {
                if let Some(i) = self.pending.remove(&ev.tool_use_id()) {
                    let resp = &ev.data["tool_response"];
                    let (passed, failed) = counts(&response_text(resp));
                    let code = resp["exit_code"].as_i64().or(resp["exitCode"].as_i64());
                    let t = &mut self.tests[i];
                    t.passed = passed;
                    t.failed = failed;
                    t.ok = Some(ev.kind() == "PostToolUse" && code.unwrap_or(0) == 0 && failed.unwrap_or(0) == 0);
                }
            }
            _ => {}
        }
    }
}

pub fn is_test_command(cmd: &str) -> bool {
    let c = cmd.to_lowercase();
    ["cargo test", "cargo nextest", "npm test", "npm run test", "npm t ", "yarn test", "pnpm test", "bun test", "pytest", "unittest", "go test", "jest", "vitest", "mvn test", "gradle test", "dotnet test", "rspec", "phpunit", "ctest"]
        .iter()
        .any(|k| c.contains(k))
}

fn response_text(resp: &Value) -> String {
    match resp {
        Value::Object(o) => ["stdout", "stderr", "output", "error", "text", "content", "result"]
            .iter()
            .filter_map(|k| o.get(*k))
            .map(event::text_of)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n"),
        other => event::text_of(other),
    }
}

/// Sum the "N passed" and "N failed" figures in test output (cargo prints one
/// line per test binary; pytest and jest print one summary).
pub fn counts(text: &str) -> (Option<usize>, Option<usize>) {
    let (mut passed, mut failed, mut seen) = (0, 0, false);
    for line in text.lines() {
        if line.trim_start().starts_with("Test Suites") {
            continue;
        }
        let words: Vec<&str> = line.split_whitespace().collect();
        for w in words.windows(2) {
            let Ok(n) = w[0].trim_matches(|c: char| !c.is_ascii_digit()).parse::<usize>() else { continue };
            match w[1].trim_matches(|c: char| !c.is_alphabetic()) {
                "passed" => passed += n,
                "failed" => failed += n,
                _ => continue,
            }
            seen = true;
        }
    }
    if seen { (Some(passed), Some(failed)) } else { (None, None) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_and_counts() {
        assert!(is_test_command("cd x && cargo test --release"));
        assert!(!is_test_command("cargo build"));
        assert_eq!(counts("test result: FAILED. 13 passed; 1 failed; 0 ignored"), (Some(13), Some(1)));
        assert_eq!(counts("==== 1 failed, 5 passed in 0.3s ===="), (Some(5), Some(1)));
        assert_eq!(counts("Tests: 5 passed, 5 total"), (Some(5), Some(0)));
        assert_eq!(counts("ok"), (None, None));
    }
}
