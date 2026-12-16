//! Local collector: receives hook POSTs on localhost and logs them to JSONL.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::mpsc::Sender;
use std::thread;

use anyhow::{Result, anyhow};
use serde_json::{Value, json};

use crate::event::{Event, now};

pub fn spawn(port: u16, log_path: Option<PathBuf>, tx: Sender<Event>) -> Result<()> {
    let server = tiny_http::Server::http(("127.0.0.1", port))
        .map_err(|e| anyhow!("could not listen on 127.0.0.1:{port}: {e}"))?;
    let mut log = log_path.and_then(|p| {
        if let Some(dir) = p.parent() {
            let _ = fs::create_dir_all(dir);
        }
        OpenOptions::new().create(true).append(true).open(p).ok()
    });
    thread::spawn(move || {
        for mut req in server.incoming_requests() {
            let mut body = String::new();
            let _ = req.as_reader().read_to_string(&mut body);
            let reply = match serde_json::from_str::<Value>(&body) {
                Ok(v) if v.is_object() => {
                    let ev = Event::new(now(), v);
                    if let Some(f) = log.as_mut() {
                        let _ = writeln!(f, "{}", json!({"ts": ev.ts, "event": ev.data}));
                    }
                    let _ = tx.send(ev);
                    "{}"
                }
                _ => "{\"claude_brain\":\"ok\"}",
            };
            let header = tiny_http::Header::from_bytes("Content-Type", "application/json").unwrap();
            let _ = req.respond(tiny_http::Response::from_string(reply).with_header(header));
        }
    });
    Ok(())
}
