//! The conversation between you and Claude, drawn on the prism's user layer.
//!
//!   prompt  -> split into phrase packets of 2 to 5 words; each travels from a random user node
//!              up to Claude as its own wave, a little after the last (the words are never shown)
//!   reply   -> one laser from Claude down to a random user node, brighter for longer replies
//!   gate    -> a permission request or notification waits on you: a pulse and an "approve?" timer
//!   snap    -> you stopped Claude mid-turn: the line between Claude and you breaks in red
//!   waiting -> Claude finished and you haven't answered: a dim "waiting on you" counter
//!
//! Built only from hook events (`UserPromptSubmit`, `Typed`, `Stop`, `PermissionRequest`,
//! `Notification`, `PostToolUseFailure.is_interrupt`) plus `Interrupt`, which the transcript
//! readers emit when they see Claude Code's "[Request interrupted by user]" line.
//! The same rules are written again in relay/src/viewer.html; keep them in step.

use crate::event::{Event, MAIN};
use crate::layers::USER_NODES;

pub const PACKET_SECONDS: f64 = 1.0;
pub const LASER_SECONDS: f64 = 1.1;
pub const SNAP_SECONDS: f64 = 1.4;
/// Most packets one prompt is split into, however long it is.
pub const MAX_PACKETS: usize = 12;
/// Interrupts closer together than this are one interrupt (the hook and the transcript both see it).
const SNAP_DEBOUNCE: f64 = 3.0;

#[derive(Clone, Debug)]
pub struct Packet {
    pub start: f64,
    pub node: usize,
}

#[derive(Clone, Debug)]
pub struct Laser {
    pub start: f64,
    pub node: usize,
    /// 0.3 for a one-liner up to 1.0 for a long answer.
    pub power: f64,
}

#[derive(Clone, Debug)]
pub struct Talk {
    pub packets: Vec<Packet>,
    pub lasers: Vec<Laser>,
    /// Since when Claude has waited for you to approve something.
    pub gate_at: Option<f64>,
    /// When you last stopped Claude mid-turn.
    pub snap_at: Option<f64>,
    /// Since when Claude has been done with its turn, with nothing from you yet.
    pub waiting_since: Option<f64>,
    /// When the last block of Claude's text landed, so a Stop right after one adds no second laser.
    last_typed: Option<f64>,
    rng: u64,
}

impl Default for Talk {
    fn default() -> Self {
        Self { packets: vec![], lasers: vec![], gate_at: None, snap_at: None, waiting_since: None, last_typed: None, rng: 0x2545_f491_4f6c_dd1d }
    }
}

/// Laser brightness for a reply of `words` words.
pub fn power(words: u64) -> f64 {
    0.3 + 0.7 * ((words as f64).ln_1p() / 250f64.ln_1p()).min(1.0)
}

/// "0:42" or "12:05".
pub fn mmss(secs: f64) -> String {
    let s = secs.max(0.0) as u64;
    format!("{}:{:02}", s / 60, s % 60)
}

/// "42s", "4m" or "1h05m": coarse, for a counter that sits there for a while.
pub fn since(secs: f64) -> String {
    let s = secs.max(0.0) as u64;
    match s {
        0..=59 => format!("{s}s"),
        60..=3599 => format!("{}m", s / 60),
        _ => format!("{}h{:02}m", s / 3600, (s / 60) % 60),
    }
}

impl Talk {
    fn rand(&mut self, salt: u64) -> u64 {
        self.rng ^= salt.wrapping_mul(0x9e37_79b9_7f4a_7c15);
        self.rng ^= self.rng << 13;
        self.rng ^= self.rng >> 7;
        self.rng ^= self.rng << 17;
        self.rng >> 8
    }

    /// Phrase lengths (2 to 5 words each) for a prompt of `words` words, at most MAX_PACKETS of them.
    /// A one-word prompt is one packet of one word.
    pub fn phrase_sizes(&mut self, words: usize, salt: u64) -> Vec<usize> {
        let mut out = vec![];
        let mut rem = words.max(1);
        while rem > 0 && out.len() < MAX_PACKETS {
            if rem <= 5 {
                out.push(rem);
                break;
            }
            let mut s = 2 + (self.rand(salt + out.len() as u64) % 4) as usize;
            // Never leave a single word behind.
            if rem - s == 1 {
                s = if s < 5 { s + 1 } else { s - 1 };
            }
            out.push(s);
            rem -= s;
        }
        out
    }

    pub fn apply(&mut self, ev: &Event) {
        let ts = ev.ts;
        match ev.kind() {
            "UserPromptSubmit" if ev.agent() == MAIN => {
                self.waiting_since = None;
                self.gate_at = None;
                let words = ev.str("prompt").unwrap_or("").split_whitespace().count();
                let salt = ts.to_bits();
                let mut at = ts;
                for (k, _) in self.phrase_sizes(words, salt).into_iter().enumerate() {
                    let node = (self.rand(salt ^ k as u64) % USER_NODES as u64) as usize;
                    self.packets.push(Packet { start: at, node });
                    // Staggered a little, so the prompt arrives as a short burst.
                    at += 0.1 + 0.08 * (self.rand(salt.rotate_left(7) ^ k as u64) % 100) as f64 / 100.0;
                }
                if self.packets.len() > 60 {
                    self.packets.drain(..self.packets.len() - 60);
                }
            }
            // Each block of text Claude writes, at the moment it lands in the transcript.
            "Typed" => {
                self.last_typed = Some(ts);
                self.laser(ts, power(ev.data["words"].as_u64().unwrap_or(0)));
            }
            "Stop" if ev.agent() == MAIN => {
                self.waiting_since = Some(ts);
                self.gate_at = None;
                // Claude finished its reply: always a laser to you. Its words follow as `Typed` when
                // the transcript shows them; if none landed in the last 2 s, this is a faint one.
                if self.last_typed.is_none_or(|t| ts - t > 2.0) {
                    self.laser(ts, power(0));
                }
            }
            "PermissionRequest" => {
                self.gate_at.get_or_insert(ts);
            }
            "Notification" => {
                // "idle_prompt" just says Claude has been waiting a while: that's the waiting counter, not a gate.
                let kind = ev.str("notification_type").unwrap_or("");
                let ask = matches!(kind, "permission_prompt" | "elicitation_dialog")
                    || (kind.is_empty() && ev.str("message").unwrap_or("").to_lowercase().contains("permission"));
                if ask {
                    self.gate_at.get_or_insert(ts);
                }
            }
            "Interrupt" => self.snap(ts),
            "PostToolUseFailure" => {
                self.gate_at = None;
                if ev.data["is_interrupt"].as_bool() == Some(true) {
                    self.snap(ts);
                }
            }
            // You answered (or the tool ran anyway): the gate is over.
            "PreToolUse" | "PostToolUse" => self.gate_at = None,
            "SessionEnd" => *self = Self::default(),
            _ => {}
        }
    }

    fn laser(&mut self, ts: f64, power: f64) {
        let node = (self.rand(ts.to_bits()) % USER_NODES as u64) as usize;
        self.lasers.push(Laser { start: ts, node, power });
        if self.lasers.len() > 20 {
            self.lasers.remove(0);
        }
    }

    fn snap(&mut self, ts: f64) {
        self.gate_at = None;
        if self.snap_at.is_none_or(|t| ts - t > SNAP_DEBOUNCE) {
            self.snap_at = Some(ts);
        }
    }

    pub fn tick(&mut self, now: f64) {
        self.packets.retain(|p| now - p.start < PACKET_SECONDS + 0.2 && p.start - now < 10.0);
        self.lasers.retain(|l| now - l.start < LASER_SECONDS + 0.2 && l.start - now < 10.0);
    }

    /// 1.0 at the break, fading to 0 over SNAP_SECONDS.
    pub fn snap_level(&self, now: f64) -> f64 {
        self.snap_at.filter(|&t| now >= t).map_or(0.0, |t| (1.0 - (now - t) / SNAP_SECONDS).clamp(0.0, 1.0))
    }

    /// Seconds the gate has been open, if it is.
    pub fn gate_secs(&self, now: f64) -> Option<f64> {
        self.gate_at.filter(|&t| now >= t).map(|t| now - t)
    }

    /// Seconds Claude has waited on you since its turn ended.
    pub fn waiting_secs(&self, now: f64) -> Option<f64> {
        self.waiting_since.filter(|&t| now >= t).map(|t| now - t)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ev(ts: f64, data: serde_json::Value) -> Event {
        Event::new(ts, data)
    }

    #[test]
    fn phrases_are_two_to_five_words() {
        let mut t = Talk::default();
        for words in [2, 3, 6, 11, 40, 400] {
            let sizes = t.phrase_sizes(words, words as u64);
            assert!(sizes.iter().all(|&s| (2..=5).contains(&s)), "{words}: {sizes:?}");
            assert!(sizes.len() <= MAX_PACKETS);
            if words <= 60 {
                assert_eq!(sizes.iter().sum::<usize>(), words, "{sizes:?}");
            }
        }
        assert_eq!(t.phrase_sizes(1, 1), vec![1]);
        // Longer prompts make more waves.
        assert!(t.phrase_sizes(60, 3).len() > t.phrase_sizes(6, 3).len());
    }

    #[test]
    fn prompt_makes_a_staggered_burst_and_reply_a_laser() {
        let mut t = Talk::default();
        t.apply(&ev(10.0, json!({"hook_event_name": "UserPromptSubmit", "prompt": "add oauth login to the api with token refresh and tests please"})));
        assert!(t.packets.len() >= 2);
        assert!(t.packets.windows(2).all(|w| w[1].start > w[0].start));
        assert!(t.packets.iter().all(|p| p.node < USER_NODES));
        t.apply(&ev(20.0, json!({"hook_event_name": "Typed", "words": 5})));
        t.apply(&ev(21.0, json!({"hook_event_name": "Typed", "words": 400})));
        assert!(t.lasers[1].power > t.lasers[0].power && t.lasers[1].power <= 1.0);
    }

    #[test]
    fn a_finished_reply_always_lands_a_laser_on_a_you_node() {
        let mut t = Talk::default();
        // Stop with no text seen: a faint laser to one of the user ring's nodes (the "you" layer).
        t.apply(&ev(5.0, json!({"hook_event_name": "Stop"})));
        assert_eq!(t.lasers.len(), 1);
        assert!(t.lasers[0].node < USER_NODES && t.lasers[0].power < 0.35);
        let (x, y, z) = crate::layers::user_pos(t.lasers[0].node);
        assert!((y - crate::layers::layer_y(crate::layers::Layer::Bot)).abs() <= crate::layers::HEIGHT_SPREAD + 1e-9);
        assert!((x * x + z * z).sqrt() > 0.0);
        // Text between tool calls fires its own laser when it lands; a Stop right after adds none.
        t.apply(&ev(10.0, json!({"hook_event_name": "Typed", "words": 200, "text": "…"})));
        t.apply(&ev(10.5, json!({"hook_event_name": "Stop"})));
        assert_eq!(t.lasers.len(), 2);
        assert!(t.lasers[1].power > 0.8);
        // A subagent's Stop is not Claude's reply.
        t.apply(&ev(30.0, json!({"hook_event_name": "Stop", "agent_id": "a1"})));
        assert_eq!(t.lasers.len(), 2);
        // The laser is alive while it is drawn, then gone.
        t.tick(10.5);
        assert_eq!(t.lasers.len(), 1);
        t.tick(30.0);
        assert!(t.lasers.is_empty());
    }

    #[test]
    fn gate_waiting_and_snap() {
        let mut t = Talk::default();
        t.apply(&ev(1.0, json!({"hook_event_name": "Stop"})));
        assert_eq!(since(t.waiting_secs(250.0).unwrap()), "4m");
        t.apply(&ev(300.0, json!({"hook_event_name": "UserPromptSubmit", "prompt": "go"})));
        assert!(t.waiting_secs(301.0).is_none());
        // An idle notification is not a gate; a permission request is, and its timer keeps the first start.
        t.apply(&ev(310.0, json!({"hook_event_name": "Notification", "notification_type": "idle_prompt", "message": "Claude is waiting for your input"})));
        assert!(t.gate_at.is_none());
        t.apply(&ev(311.0, json!({"hook_event_name": "PermissionRequest", "tool_name": "Bash"})));
        t.apply(&ev(311.1, json!({"hook_event_name": "Notification", "notification_type": "permission_prompt"})));
        assert_eq!(mmss(t.gate_secs(353.0).unwrap()), "0:42");
        t.apply(&ev(360.0, json!({"hook_event_name": "PostToolUse", "tool_name": "Bash"})));
        assert!(t.gate_at.is_none());
        // An interrupt seen by the hook and by the transcript is one snap.
        t.apply(&ev(400.0, json!({"hook_event_name": "PostToolUseFailure", "is_interrupt": true})));
        t.apply(&ev(401.0, json!({"hook_event_name": "Interrupt"})));
        assert_eq!(t.snap_at, Some(400.0));
        assert!(t.snap_level(400.5) > 0.5 && t.snap_level(402.0) == 0.0);
    }
}
