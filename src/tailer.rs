//! Live usage: hooks carry no token counts, so follow each session's
//! transcript (and its subagent transcripts) and emit `Usage` events.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, Sender};
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

use crate::event::{Event, now};
use crate::transcript::parse_ts;
use crate::usage::{effort_from_line, limit_from_line, usage_from_line};

pub fn spawn(paths: Receiver<(String, PathBuf)>, tx: Sender<Event>) {
    thread::spawn(move || {
        let mut sessions: HashMap<PathBuf, String> = HashMap::new();
        let mut offsets: HashMap<PathBuf, u64> = HashMap::new();
        loop {
            // Sleep until the app pokes us after a tool call (or a second passes), then
            // read at once; read again shortly after in case the transcript lags the hook.
            let mut rounds = 1;
            match paths.recv_timeout(Duration::from_millis(1000)) {
                Ok((sid, p)) => {
                    sessions.insert(p, sid);
                    rounds = 2;
                }
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return,
                Err(_) => {}
            }
            for (sid, p) in paths.try_iter() {
                sessions.insert(p, sid);
            }
            for round in 0..rounds {
                if round > 0 {
                    thread::sleep(Duration::from_millis(250));
                }
                for (main, sid) in &sessions {
                    let mut files = vec![(main.clone(), None)];
                    if let Ok(rd) = std::fs::read_dir(main.with_extension("").join("subagents")) {
                        for e in rd.flatten() {
                            let p = e.path();
                            if p.extension().and_then(|x| x.to_str()) == Some("jsonl") {
                                let stem = p
                                    .file_stem()
                                    .and_then(|s| s.to_str())
                                    .unwrap_or("")
                                    .to_string();
                                let id = stem.strip_prefix("agent-").unwrap_or(&stem).to_string();
                                files.push((p, Some(id)));
                            }
                        }
                    }
                    for (f, forced) in files {
                        // What was already in the file when we first looked is history (the backfill reads it).
                        let history = !offsets.contains_key(&f);
                        let off = offsets.entry(f.clone()).or_insert(0);
                        for line in read_new_lines(&f, off) {
                            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                                continue;
                            };
                            // Beside token usage: limit messages and /effort changes in the main transcript.
                            let ts = parse_ts(&v).unwrap_or_else(now);
                            if forced.is_none() {
                                // You pressed Esc while Claude was writing: only news if it just happened.
                                if crate::transcript::is_interrupt_line(&v) && now() - ts < 30.0 {
                                    let e = json!({"hook_event_name": "Interrupt", "session_id": sid});
                                    if tx.send(Event::new(ts, e)).is_err() {
                                        return;
                                    }
                                }
                                // Each block of text Claude writes, the moment it lands in the transcript.
                                if !history && now() - ts < 120.0 {
                                    for mut t in crate::transcript::typed_blocks(&v) {
                                        t["hook_event_name"] = json!("Typed");
                                        t["session_id"] = json!(sid);
                                        if tx.send(Event::new(ts, t)).is_err() {
                                            return;
                                        }
                                    }
                                }
                                for mut extra in [limit_from_line(&v), effort_from_line(&v)].into_iter().flatten() {
                                    // Old limit messages (a transcript opened long after) are not news.
                                    if extra["hook_event_name"] == "Limit" && now() - ts > 6.0 * 3600.0 {
                                        continue;
                                    }
                                    extra["session_id"] = json!(sid);
                                    if tx.send(Event::new(ts, extra)).is_err() {
                                        return;
                                    }
                                }
                            }
                            let Some(mut u) = usage_from_line(&v) else {
                                continue;
                            };
                            let agent = forced.clone().or_else(|| {
                                (v["isSidechain"].as_bool() == Some(true))
                                    .then(|| v["agentId"].as_str().map(str::to_string))
                                    .flatten()
                            });
                            u["session_id"] = json!(sid);
                            if let Some(a) = agent {
                                u["agent_id"] = json!(a);
                            }
                            if tx.send(Event::new(ts, u)).is_err() {
                                return;
                            }
                        }
                    }
                }
            }
        }
    });
}

/// Complete lines appended since `offset`; advances `offset` past them.
fn read_new_lines(path: &PathBuf, offset: &mut u64) -> Vec<String> {
    let Ok(mut f) = File::open(path) else {
        return vec![];
    };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    if len < *offset {
        *offset = 0; // truncated or replaced
    }
    if len == *offset || f.seek(SeekFrom::Start(*offset)).is_err() {
        return vec![];
    }
    let mut buf = Vec::new();
    if f.take(len - *offset).read_to_end(&mut buf).is_err() {
        return vec![];
    }
    let Some(end) = buf.iter().rposition(|&b| b == b'\n') else {
        return vec![];
    };
    *offset += end as u64 + 1;
    String::from_utf8_lossy(&buf[..end])
        .lines()
        .map(str::to_string)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::sync::mpsc;

    fn line(id: &str) -> String {
        format!(
            "{{\"type\":\"assistant\",\"timestamp\":\"2026-01-01T00:00:00Z\",\"message\":{{\"id\":\"{id}\",\"model\":\"claude-opus-5-5\",\"usage\":{{\"input_tokens\":5,\"output_tokens\":7,\"cache_read_input_tokens\":100}}}}}}\n"
        )
    }

    /// A poke after a tool call reads the transcript at once, well inside the 1 s poll.
    #[test]
    fn poke_reads_usage_without_waiting_for_the_poll() {
        let path = std::env::temp_dir().join(format!("cb-tail-{}.jsonl", std::process::id()));
        std::fs::write(&path, line("m1")).unwrap();
        let (ptx, prx) = mpsc::channel();
        let (etx, erx) = mpsc::channel();
        spawn(prx, etx);
        ptx.send(("s1".into(), path.clone())).unwrap();
        let first = erx.recv_timeout(Duration::from_millis(600)).expect("first usage");
        assert_eq!(first.data["message_id"], "m1");
        // A new model call lands in the transcript, then the tool-call hook pokes.
        std::fs::OpenOptions::new().append(true).open(&path).unwrap().write_all(line("m2").as_bytes()).unwrap();
        ptx.send(("s1".into(), path.clone())).unwrap();
        let second = erx.recv_timeout(Duration::from_millis(600)).expect("second usage, long before the next poll");
        assert_eq!(second.data["message_id"], "m2");
        let _ = std::fs::remove_file(path);
    }

    /// Claude's text reaches the screen the moment it lands in the transcript, not at Stop.
    #[test]
    fn text_blocks_become_typed_events_as_they_land() {
        let path = std::env::temp_dir().join(format!("cb-typed-{}.jsonl", std::process::id()));
        let ts = chrono::Utc::now().to_rfc3339();
        let text = |t: &str, id: &str| {
            format!("{{\"type\":\"assistant\",\"timestamp\":\"{ts}\",\"message\":{{\"id\":\"{id}\",\"model\":\"claude-opus-5-5\",\"content\":[{{\"type\":\"text\",\"text\":\"{t}\"}}],\"usage\":{{\"input_tokens\":5,\"output_tokens\":7}}}}}}\n")
        };
        // Already there when the tailer first looks: history, not news.
        std::fs::write(&path, text("old words", "m0")).unwrap();
        let (ptx, prx) = mpsc::channel();
        let (etx, erx) = mpsc::channel();
        spawn(prx, etx);
        ptx.send(("s1".into(), path.clone())).unwrap();
        let first = erx.recv_timeout(Duration::from_millis(600)).expect("usage of the old line");
        assert_eq!(first.kind(), "Usage");
        std::fs::OpenOptions::new().append(true).open(&path).unwrap().write_all(text("Fixed it. All tests pass.", "m1").as_bytes()).unwrap();
        ptx.send(("s1".into(), path.clone())).unwrap();
        let mut typed = None;
        while let Ok(e) = erx.recv_timeout(Duration::from_millis(600)) {
            if e.kind() == "Typed" {
                typed = Some(e);
                break;
            }
        }
        let typed = typed.expect("a Typed event for the new text");
        assert_eq!((typed.str("text"), typed.str("session_id"), typed.data["words"].as_u64()), (Some("Fixed it. All tests pass."), Some("s1"), Some(5)));
        let _ = std::fs::remove_file(path);
    }
}
