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
use crate::usage::usage_from_line;

pub fn spawn(paths: Receiver<(String, PathBuf)>, tx: Sender<Event>) {
    thread::spawn(move || {
        let mut sessions: HashMap<PathBuf, String> = HashMap::new();
        let mut offsets: HashMap<PathBuf, u64> = HashMap::new();
        loop {
            for (sid, p) in paths.try_iter() {
                sessions.insert(p, sid);
            }
            for (main, sid) in &sessions {
                let mut files = vec![(main.clone(), None)];
                if let Ok(rd) = std::fs::read_dir(main.with_extension("").join("subagents")) {
                    for e in rd.flatten() {
                        let p = e.path();
                        if p.extension().and_then(|x| x.to_str()) == Some("jsonl") {
                            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string();
                            let id = stem.strip_prefix("agent-").unwrap_or(&stem).to_string();
                            files.push((p, Some(id)));
                        }
                    }
                }
                for (f, forced) in files {
                    let off = offsets.entry(f.clone()).or_insert(0);
                    for line in read_new_lines(&f, off) {
                        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
                        let Some(mut u) = usage_from_line(&v) else { continue };
                        let agent = forced.clone().or_else(|| {
                            (v["isSidechain"].as_bool() == Some(true))
                                .then(|| v["agentId"].as_str().map(str::to_string))
                                .flatten()
                        });
                        u["session_id"] = json!(sid);
                        if let Some(a) = agent {
                            u["agent_id"] = json!(a);
                        }
                        let ts = parse_ts(&v).unwrap_or_else(now);
                        if tx.send(Event::new(ts, u)).is_err() {
                            return;
                        }
                    }
                }
            }
            thread::sleep(Duration::from_millis(1000));
        }
    });
}

/// Complete lines appended since `offset`; advances `offset` past them.
fn read_new_lines(path: &PathBuf, offset: &mut u64) -> Vec<String> {
    let Ok(mut f) = File::open(path) else { return vec![] };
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
    let Some(end) = buf.iter().rposition(|&b| b == b'\n') else { return vec![] };
    *offset += end as u64 + 1;
    String::from_utf8_lossy(&buf[..end]).lines().map(str::to_string).collect()
}
