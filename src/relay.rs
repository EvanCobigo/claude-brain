//! Read events from a claude-brain relay (for cloud sessions).

use std::sync::mpsc::Sender;
use std::thread;
use std::time::Duration;

use serde_json::Value;

use crate::event::Event;

pub fn spawn(url: String, key: String, tx: Sender<Event>, status: Sender<String>) {
    thread::spawn(move || {
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(20))
            .try_proxy_from_env(!bypass_proxy(&url))
            .build();
        let base = url.trim_end_matches('/').to_string();
        let mut since: u64 = 0;
        let mut last_err = String::new();
        loop {
            let res = agent
                .get(&format!("{base}/events"))
                .query("since", &since.to_string())
                .query("limit", "2000")
                .set("Authorization", &format!("Bearer {key}"))
                .call();
            let mut more = false;
            match res.map_err(|e| e.to_string()).and_then(|r| r.into_json::<Value>().map_err(|e| e.to_string())) {
                Ok(v) => {
                    if !last_err.is_empty() {
                        last_err.clear();
                        let _ = status.send("relay connected".into());
                    }
                    for e in v["events"].as_array().cloned().unwrap_or_default() {
                        let (Some(ts), Some(ev)) = (e["ts"].as_f64(), e.get("event")) else { continue };
                        if tx.send(Event::new(ts, ev.clone())).is_err() {
                            return;
                        }
                    }
                    since = v["next"].as_u64().unwrap_or(since);
                    more = v["more"].as_bool().unwrap_or(false);
                }
                Err(e) => {
                    let msg = if e.contains("401") { "relay: wrong read key".to_string() } else { format!("relay: {e}") };
                    if msg != last_err {
                        let _ = status.send(msg.clone());
                        last_err = msg;
                    }
                }
            }
            if !more {
                thread::sleep(Duration::from_secs(2));
            }
        }
    });
}

/// ureq ignores NO_PROXY, so skip the proxy for localhost and NO_PROXY hosts ourselves.
fn bypass_proxy(url: &str) -> bool {
    let host = url
        .split("://")
        .nth(1)
        .unwrap_or(url)
        .split(['/', ':'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if host == "localhost" || host == "127.0.0.1" || host == "[" {
        return true;
    }
    let list = std::env::var("NO_PROXY").or_else(|_| std::env::var("no_proxy")).unwrap_or_default();
    list.split(',').map(|h| h.trim().trim_start_matches('.').to_ascii_lowercase()).any(|h| {
        !h.is_empty() && (h == "*" || host == h || host.ends_with(&format!(".{h}")))
    })
}

/// Post events to a relay in small batches until the channel closes.
pub fn feed(url: &str, key: &str, rx: std::sync::mpsc::Receiver<Event>) -> anyhow::Result<()> {
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(20)).try_proxy_from_env(!bypass_proxy(url)).build();
    let endpoint = format!("{}/event", url.trim_end_matches('/'));
    let mut sent = 0usize;
    loop {
        let first = match rx.recv() {
            Ok(e) => e,
            Err(_) => break,
        };
        thread::sleep(Duration::from_millis(300));
        let batch: Vec<Value> = std::iter::once(first)
            .chain(rx.try_iter())
            .map(|e| serde_json::json!({"ts": e.ts, "event": e.data}))
            .collect();
        sent += batch.len();
        agent
            .post(&endpoint)
            .set("Authorization", &format!("Bearer {key}"))
            .send_json(Value::Array(batch))
            .map_err(|e| anyhow::anyhow!("posting to {endpoint}: {e}"))?;
        eprint!("\rsent {sent} events");
    }
    eprintln!();
    Ok(())
}
