//! App state: the event store, the playback clock, and UI selection state.
//! Live events and replayed events go through the same store and model.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, Sender};
use std::time::Instant;

use ratatui::crossterm::event::{KeyCode, KeyEvent, KeyModifiers};

use crate::event::{Event, MAIN, now};
use crate::knowledge::Row;
use crate::model::{Model, rel_path};
use crate::layers::{LAYERS, Layer, MORE};
use crate::usage;
use crate::{reel, transcript};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Live,
    Replay,
    Demo,
    /// Cloud sessions through a relay.
    Relay,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Focus {
    Agents,
    Brain,
    Knowledge,
    Usage,
}

pub struct App {
    pub mode: Mode,
    pub events: Vec<Event>,
    pub applied: usize,
    pub clock: f64,
    pub playing: bool,
    pub speed: f64,
    /// Follow the newest events (live and demo) instead of a fixed clock.
    pub follow: bool,
    /// One model per Claude Code session; `sel` is the one on screen.
    pub sessions: Vec<Model>,
    pub sel: usize,
    seed: Vec<String>,
    root: Option<String>,
    rx: Option<Receiver<Event>>,
    backfilled: HashSet<String>,
    pub source: String,

    pub focus: Focus,
    pub zoom: bool,
    pub agent_sel: usize,
    pub filter: Option<String>,
    pub know_sel: usize,
    pub know_toggled: HashSet<String>,
    pub query: String,
    pub typing_query: bool,
    pub show_goals: bool,
    pub show_help: bool,
    pub show_all: bool,
    pub neuron_sel: Option<usize>,
    pub quit: bool,
    pub brain_aspect: f64,

    /// Fleet view (every live session as a small prism) instead of active mode.
    pub fleet: bool,
    /// The picked session was running when picked, so if it stops, follow the newest one.
    pick_live: bool,
    pub show_alerts: bool,
    /// Wall-clock moment the session diff map was switched on.
    pub diff_since: Option<Instant>,
    diff_auto_done: HashSet<String>,
    pub budget: Option<f64>,
    pub ctx_override: Option<u64>,
    tail_tx: Option<Sender<(String, PathBuf)>>,
    tailed: HashSet<String>,
    pub status: Option<(String, Instant)>,
    /// Tokens added recently, as (when, count): the "+N" that fades above the total.
    pub token_gains: Vec<(Instant, u64)>,
    last_tokens: Option<u64>,
    /// Dollars added recently, as (when, amount): the "+$0.03" that fades above the total.
    pub cost_gains: Vec<(Instant, f64)>,
    last_cost: Option<f64>,
    last_frame: Option<Instant>,
    git_tx: Option<Sender<(String, String)>>,
    /// Rotation of the prism, advanced from wall time; it holds still while the mouse is over it.
    spin_angle: f64,
    /// Mouse position (column, row) over the prism, if it moved there.
    pub hover: Option<(u16, u16)>,
    /// The prism node picked with the arrow keys: (layer, slot).
    pub node_sel: Option<(Layer, usize)>,
    /// Where the prism's nodes are on screen this frame, and the prism's canvas.
    pub node_cells: Vec<NodeCell>,
    pub prism_area: ratatui::layout::Rect,
    status_rx: Option<Receiver<String>>,
    /// The learned 5-hour ceiling (an estimate), and the latest "this ask may hit the limit" warning.
    pub ceiling: crate::ceiling::Ceiling,
    pub warn: Option<crate::ceiling::LimitWarn>,
    /// The session the "+N" and "+$" counters follow (they restart when you look at another one).
    gain_session: String,
    /// The conversation panel on the right: shown, how many lines it is scrolled up from the newest, where it is on screen.
    pub show_chat: bool,
    pub chat_scroll: usize,
    pub chat_area: ratatui::layout::Rect,
    /// The prism's replay of the day's busiest moments, while no session is running.
    pub ambient: Option<Ambient>,
}

/// Seconds a replayed moment lasts at most, how many of the day's busiest moments are replayed,
/// and the pause between them.
pub const AMBIENT_SPAN: f64 = 45.0;
const AMBIENT_MOMENTS: usize = 3;
const AMBIENT_GAP: f64 = 4.0;

/// The `n` busiest windows of `span` seconds among event times (most events first, none overlapping),
/// as (start, end). A window starts at an event.
pub fn busiest_windows(times: &[f64], span: f64, n: usize) -> Vec<(f64, f64)> {
    let mut t: Vec<f64> = times.to_vec();
    t.sort_by(f64::total_cmp);
    let count = |from: f64| t.partition_point(|&x| x < from + span) - t.partition_point(|&x| x < from);
    let mut order: Vec<usize> = (0..t.len()).collect();
    order.sort_by(|&a, &b| count(t[b]).cmp(&count(t[a])).then(t[a].total_cmp(&t[b])));
    let mut out: Vec<(f64, f64)> = vec![];
    for i in order {
        if out.len() == n {
            break;
        }
        if count(t[i]) >= 3 && out.iter().all(|&(a, b)| t[i] + span <= a || t[i] >= b) {
            out.push((t[i], t[i] + span));
        }
    }
    out
}

/// A dimmed replay of one busy moment at a time, in its own model.
pub struct Ambient {
    pub model: Model,
    windows: Vec<(f64, f64)>,
    which: usize,
    /// Replay time (the original timestamps) and how far into the events it is.
    pub clock: f64,
    next: usize,
    /// Pause before the next moment starts.
    gap: f64,
}

impl App {
    pub fn new(mode: Mode, root: Option<String>, seed: Vec<String>, events: Vec<Event>, rx: Option<Receiver<Event>>, source: String) -> Self {
        let clock = match mode {
            Mode::Replay => events.first().map(|e| e.ts).unwrap_or(0.0),
            _ => now(),
        };
        Self {
            mode,
            events,
            applied: 0,
            clock,
            playing: true,
            speed: if mode == Mode::Replay { 10.0 } else { 1.0 },
            follow: mode != Mode::Replay,
            sessions: vec![Model::new(root.clone(), &seed)],
            sel: 0,
            seed,
            root,
            rx,
            backfilled: HashSet::new(),
            source,
            focus: Focus::Agents,
            zoom: false,
            agent_sel: 0,
            filter: None,
            know_sel: 0,
            know_toggled: HashSet::new(),
            query: String::new(),
            typing_query: false,
            show_goals: false,
            show_help: false,
            show_all: false,
            neuron_sel: None,
            quit: false,
            brain_aspect: 2.0,
            fleet: false,
            pick_live: false,
            show_alerts: false,
            diff_since: None,
            diff_auto_done: HashSet::new(),
            budget: None,
            ctx_override: None,
            tail_tx: None,
            tailed: HashSet::new(),
            status: None,
            token_gains: Vec::new(),
            last_tokens: None,
            cost_gains: Vec::new(),
            last_cost: None,
            last_frame: None,
            git_tx: None,
            spin_angle: 0.0,
            hover: None,
            node_sel: None,
            node_cells: Vec::new(),
            prism_area: Default::default(),
            status_rx: None,
            ceiling: if mode == Mode::Demo { crate::ceiling::Ceiling::demo() } else { crate::ceiling::Ceiling::load() },
            warn: None,
            gain_session: String::new(),
            show_chat: true,
            chat_scroll: 0,
            chat_area: Default::default(),
            ambient: None,
        }
    }

    pub fn spin(&self) -> f64 {
        self.spin_angle
    }

    pub fn with_git(mut self, tx: Sender<(String, String)>) -> Self {
        self.git_tx = Some(tx);
        self
    }

    /// Ask for a fresh git probe of the session's folder (throttled by the receiver).
    fn git_poke(&self, ev: &Event) {
        if let (Some(tx), Some(sid), Some(cwd)) = (&self.git_tx, ev.str("session_id"), ev.str("cwd")) {
            if matches!(ev.kind(), "SessionStart" | "UserPromptSubmit" | "PostToolUse" | "Stop") {
                let _ = tx.send((sid.to_string(), cwd.to_string()));
            }
        }
    }

    /// The prism node under the mouse, or the one picked with the keys.
    pub fn picked_node(&self) -> Option<(Layer, usize)> {
        if self.node_sel.is_some() {
            return self.node_sel;
        }
        let (hc, hr) = self.hover?;
        self.node_cells
            .iter()
            .map(|c| (((c.col as i32 - hc as i32) as f64 / 2.0).powi(2) + (c.row as i32 - hr as i32).pow(2) as f64, c))
            .filter(|(d, _)| *d <= 2.5)
            .min_by(|a, b| a.0.total_cmp(&b.0))
            .map(|(_, c)| (c.layer, c.slot))
    }

    pub fn on_mouse_move(&mut self, col: u16, row: u16) {
        let a = self.prism_area;
        let inside = col >= a.x && col < a.x + a.width && row >= a.y && row < a.y + a.height;
        self.hover = inside.then_some((col, row));
    }

    /// Every node of the session on screen, top layer first, in slot order.
    fn prism_nodes(&self) -> Vec<(Layer, usize)> {
        let ly = &self.prism().0.layers;
        let mut out = vec![];
        for l in LAYERS {
            let set = ly.set(l);
            out.extend((0..set.nodes.len()).map(|i| (l, i)));
            if set.folded() > 0 {
                out.push((l, MORE));
            }
        }
        out
    }

    pub fn m(&self) -> &Model {
        &self.sessions[self.sel]
    }

    pub fn with_status(mut self, rx: Receiver<String>) -> Self {
        self.status_rx = Some(rx);
        self
    }

    pub fn with_tailer(mut self, tx: Sender<(String, PathBuf)>) -> Self {
        self.tail_tx = Some(tx);
        self
    }

    fn session_index(&mut self, ev: &Event) -> usize {
        let sid = ev.str("session_id").unwrap_or("default");
        if let Some(i) = self.sessions.iter().position(|m| m.session == sid) {
            return i;
        }
        if let Some(i) = self.sessions.iter().position(|m| m.session.is_empty()) {
            self.sessions[i].session = sid.to_string();
            return i;
        }
        // A new session: seed it with the repo scan only if it runs in our folder.
        let cwd = ev.str("cwd").map(str::to_string);
        let same_root = match (&cwd, &self.root) {
            (Some(c), Some(r)) => rel_path(None, c).eq_ignore_ascii_case(&rel_path(None, r)),
            _ => true,
        };
        let seed = if same_root { self.seed.clone() } else { vec![] };
        let mut m = Model::new(cwd.or(self.root.clone()), &seed);
        m.session = sid.to_string();
        self.sessions.push(m);
        self.sessions.len() - 1
    }

    fn route(&mut self, ev: &Event) {
        let i = self.session_index(ev);
        self.sessions[i].apply(ev);
        // Only things that just happened teach or warn; replays and rebuilds apply old events again.
        let fresh = matches!(self.mode, Mode::Live | Mode::Demo | Mode::Relay) && now() - ev.ts < 120.0;
        if !fresh {
            return;
        }
        match ev.kind() {
            // A limit was hit: remember how many tokens the window held at that moment.
            "Limit" => {
                let (total, _) = self.window_tokens_at(ev.ts);
                self.ceiling.record(ev.ts, total);
            }
            // A prompt was sent: would it push the window past the ceiling?
            "UserPromptSubmit" if ev.agent() == crate::event::MAIN => {
                let Some(ceiling) = self.ceiling.estimate() else { return };
                let u = &self.sessions[i].usage;
                // The prompt just added is last, with nothing counted yet.
                let hist: Vec<u64> = u.prompts.iter().rev().skip(1).rev().map(|p| p.tokens).collect();
                let Some(est) = crate::ceiling::estimate_prompt(&hist, ev.str("prompt").unwrap_or("")) else { return };
                let (used, _) = self.window_tokens_at(ev.ts);
                self.warn = crate::ceiling::check(used, est, ceiling, ev.ts);
            }
            _ => {}
        }
    }

    fn window_tokens_at(&self, t: f64) -> (u64, Vec<u64>) {
        let samples: Vec<(f64, f64, u64)> = self.sessions.iter().flat_map(|m| m.usage.samples.iter().copied()).collect();
        usage::window_tokens(&samples, t)
    }

    /// Tokens of every session seen in the last rolling 5 hours, and the same by 15-minute bucket.
    pub fn window_tokens(&self) -> (u64, Vec<u64>) {
        let samples: Vec<(f64, f64, u64)> = self.sessions.iter().flat_map(|m| m.usage.samples.iter().copied()).collect();
        usage::window_tokens(&samples, self.clock)
    }

    pub fn context_window(&self) -> u64 {
        let u = &self.m().usage;
        let seen = u.context.iter().map(|c| c.1).max().unwrap_or(0);
        let mut w = self.ctx_override.unwrap_or_else(|| usage::context_window(&u.main_model));
        // The transcript's model id doesn't always carry `[1m]`: a session that has already held more
        // than 200k tokens is on the 1M window.
        if self.ctx_override.is_none() && w == 200_000 && seen > w {
            w = 1_000_000;
        }
        w.max(seen)
    }

    /// Events of the session on screen.
    pub fn session_events(&self) -> impl Iterator<Item = &Event> {
        let sid = self.m().session.clone();
        self.events[..self.applied]
            .iter()
            .filter(move |e| sid.is_empty() || e.str("session_id").unwrap_or("default") == sid)
    }

    pub fn set_status(&mut self, s: impl Into<String>) {
        self.status = Some((s.into(), Instant::now()));
    }

    fn export_reel(&mut self) {
        let sid = self.m().session.clone();
        let events: Vec<Event> = self
            .events
            .iter()
            .filter(|e| sid.is_empty() || e.str("session_id").unwrap_or("default") == sid)
            .cloned()
            .collect();
        if events.is_empty() {
            self.set_status("nothing to export yet");
            return;
        }
        let name = format!("claude-brain-reel-{}.gif", chrono::Local::now().format("%Y%m%d-%H%M%S"));
        let root = self.m().root.clone();
        let (tx, rx) = mpsc::channel();
        self.status_rx = Some(rx);
        self.set_status(format!("rendering {name}…"));
        std::thread::spawn(move || {
            let opts = reel::Options::default();
            let msg = match reel::render(&events, root, Path::new(&name), &opts) {
                Ok(()) => format!("saved {name}"),
                Err(e) => format!("reel failed: {e}"),
            };
            let _ = tx.send(msg);
        });
    }

    pub fn start_ts(&self) -> f64 {
        self.events.first().map(|e| e.ts).unwrap_or(self.clock)
    }

    pub fn end_ts(&self) -> f64 {
        match self.mode {
            Mode::Replay => self.events.last().map(|e| e.ts + 2.0).unwrap_or(self.clock),
            Mode::Relay => now() - 4.0,
            _ => now(),
        }
    }

    fn ingest(&mut self) {
        let Some(rx) = &self.rx else { return };
        let incoming: Vec<Event> = rx.try_iter().collect();
        // Any live event ends the replay at once.
        if !incoming.is_empty() {
            self.ambient = None;
        }
        for mut ev in incoming {
            if self.mode == Mode::Live {
                self.backfill(&ev);
                self.tail(&ev);
                self.git_poke(&ev);
            }
            if matches!(ev.kind(), "Usage" | "Typed" | "Effort" | "Limit" | "Interrupt") || self.mode == Mode::Relay {
                // Usage and Claude's text arrive from the transcript, and relayed hooks run in
                // the background; keep their real time.
                let pos = self.events.partition_point(|e| e.ts <= ev.ts);
                if pos < self.applied {
                    self.route(&ev);
                    self.applied += 1;
                }
                self.events.insert(pos, ev);
                continue;
            }
            if let Some(last) = self.events.last() {
                if ev.ts < last.ts {
                    ev.ts = last.ts;
                }
            }
            self.events.push(ev);
        }
    }

    /// Follow the session's transcript for token usage.
    fn tail(&mut self, ev: &Event) {
        let (Some(tx), Some(sid), Some(path)) = (&self.tail_tx, ev.str("session_id"), ev.str("transcript_path")) else {
            return;
        };
        // The first event starts the tailer; every finished tool call pokes it, so token
        // counts follow each call instead of waiting for the next poll or Stop.
        let poke = matches!(ev.kind(), "PostToolUse" | "PostToolUseFailure" | "Stop" | "SubagentStop");
        if self.tailed.insert(sid.to_string()) || poke {
            let _ = tx.send((sid.to_string(), PathBuf::from(path)));
        }
    }

    /// Started mid-session? Load what happened before from the transcript.
    fn backfill(&mut self, ev: &Event) {
        let Some(sid) = ev.str("session_id").map(str::to_string) else { return };
        if !self.backfilled.insert(sid.clone()) {
            return;
        }
        if self.events.iter().any(|e| e.str("session_id") == Some(sid.as_str())) {
            return;
        }
        let Some(path) = ev.str("transcript_path") else { return };
        let Ok(old) = transcript::load(Path::new(path)) else { return };
        // Usage comes from the transcript tailer instead.
        let old: Vec<Event> = old.into_iter().filter(|e| e.ts < ev.ts - 0.5 && !matches!(e.kind(), "Usage" | "Effort" | "Limit" | "Interrupt")).collect();
        if old.is_empty() {
            return;
        }
        self.events.extend(old);
        self.events.sort_by(|a, b| a.ts.total_cmp(&b.ts));
        self.rebuild();
    }

    fn rebuild(&mut self) {
        let order: Vec<String> = self.sessions.iter().map(|m| m.session.clone()).collect();
        self.sessions = order
            .iter()
            .map(|sid| {
                let mut m = Model::new(self.root.clone(), &self.seed);
                m.session = sid.clone();
                m
            })
            .collect();
        self.applied = 0;
    }

    fn advance_to(&mut self, t: f64) {
        while self.applied < self.events.len() && self.events[self.applied].ts <= t {
            let ev = self.events[self.applied].clone();
            self.route(&ev);
            self.applied += 1;
        }
        for m in &mut self.sessions {
            m.tick(t);
        }
    }

    pub fn update(&mut self, dt: f64) {
        self.ingest();
        if self.follow {
            // Relayed events can arrive a few seconds late: stay a little behind.
            self.clock = if self.mode == Mode::Relay { now() - 4.0 } else { now() };
        } else if self.playing {
            self.clock = (self.clock + dt * self.speed).min(self.end_ts());
        }
        self.advance_to(self.clock);
        self.follow_pick();
        let aspect = self.brain_aspect;
        for i in 0..self.sessions.len() {
            let visible = self.visible_in(i);
            self.sessions[i].brain.relax(&visible, aspect);
        }
        // Token gains and money flow, in wall-clock time so they stay smooth.
        let wall = self.last_frame.map(|t| t.elapsed().as_secs_f64()).unwrap_or(0.0).min(0.5);
        self.last_frame = Some(Instant::now());
        // The counters follow the session on screen: another one starts them afresh.
        if self.gain_session != self.m().session {
            self.gain_session = self.m().session.clone();
            self.last_tokens = None;
            self.last_cost = None;
            self.token_gains.clear();
            self.cost_gains.clear();
        }
        let toks = self.m().usage.total_tokens();
        match self.last_tokens {
            Some(prev) if toks > prev => {
                // Merge bursts that land within a moment of each other.
                match self.token_gains.last_mut() {
                    Some((t, n)) if t.elapsed().as_secs_f64() < 0.3 => *n += toks - prev,
                    _ => self.token_gains.push((Instant::now(), toks - prev)),
                }
            }
            Some(prev) if toks < prev => self.token_gains.clear(),
            _ => {}
        }
        self.last_tokens = Some(toks);
        self.token_gains.retain(|(t, _)| t.elapsed().as_secs_f64() < 1.0);
        let cost = self.m().usage.total_cost();
        match self.last_cost {
            Some(prev) if cost > prev + 1e-12 => match self.cost_gains.last_mut() {
                Some((t, c)) if t.elapsed().as_secs_f64() < 0.3 => *c += cost - prev,
                _ => self.cost_gains.push((Instant::now(), cost - prev)),
            },
            Some(prev) if cost < prev => self.cost_gains.clear(),
            _ => {}
        }
        self.last_cost = Some(cost);
        self.cost_gains.retain(|(t, _)| t.elapsed().as_secs_f64() < 1.0);
        if self.hover.is_none() {
            self.spin_angle += wall * 0.175;
        }
        self.step_ambient(wall);
        if let Some(rx) = &self.status_rx {
            if let Some(msg) = rx.try_iter().last() {
                self.set_status(msg);
            }
        }
        // Session diff map: switch on once when the session on screen ends.
        let ended = self.m().ended_at.is_some()
            || (self.mode == Mode::Replay && !self.events.is_empty() && self.clock >= self.end_ts() - 0.01);
        let sid = self.m().session.clone();
        if ended && self.diff_since.is_none() && self.diff_auto_done.insert(sid) {
            self.diff_since = Some(Instant::now());
        }
    }

    /// Start, advance or end the replay of the day's busiest moments. It runs only when nothing is
    /// running (live, demo and relay modes) and there is a day to replay.
    fn step_ambient(&mut self, dt: f64) {
        if self.mode == Mode::Replay || !self.live_sessions().is_empty() {
            self.ambient = None;
            return;
        }
        if self.ambient.is_none() {
            let sid = self.m().session.clone();
            let day = now() - 86_400.0;
            let times: Vec<f64> = self.events.iter().filter(|e| e.ts > day && (sid.is_empty() || e.str("session_id").unwrap_or("default") == sid)).map(|e| e.ts).collect();
            let windows = busiest_windows(&times, AMBIENT_SPAN, AMBIENT_MOMENTS);
            let Some(&(from, _)) = windows.first() else { return };
            self.ambient = Some(Ambient { model: Model::new(self.root.clone(), &[]), windows, which: 0, clock: from - 1.0, next: 0, gap: 0.0 });
        }
        let sid = self.m().session.clone();
        let Some(a) = &mut self.ambient else { return };
        if a.gap > 0.0 {
            a.gap -= dt;
            if a.gap <= 0.0 {
                // The next moment, on a fresh prism.
                a.which = (a.which + 1) % a.windows.len();
                a.clock = a.windows[a.which].0 - 1.0;
                a.next = 0;
                a.model = Model::new(self.root.clone(), &[]);
            }
            return;
        }
        a.clock += dt;
        let (from, to) = a.windows[a.which];
        let mine = |e: &&Event| e.ts >= from && e.ts < to && (sid.is_empty() || e.str("session_id").unwrap_or("default") == sid);
        let evs: Vec<&Event> = self.events.iter().filter(mine).collect();
        while a.next < evs.len() && evs[a.next].ts <= a.clock {
            a.model.apply(evs[a.next]);
            a.next += 1;
        }
        a.model.tick(a.clock);
        if a.clock > to + 3.0 {
            a.gap = AMBIENT_GAP;
        }
    }

    /// The model the prism draws: the replay while it runs, otherwise the session on screen.
    pub fn prism(&self) -> (&Model, f64) {
        match &self.ambient {
            Some(a) => (&a.model, a.clock),
            None => (self.m(), self.clock),
        }
    }

    pub fn toggle_chat(&mut self) {
        self.show_chat = !self.show_chat;
        self.chat_scroll = 0;
    }

    /// Mouse wheel: over the conversation panel it scrolls that, elsewhere it moves the selection.
    pub fn on_scroll(&mut self, col: u16, row: u16, up: bool) {
        let a = self.chat_area;
        if self.show_chat && col >= a.x && col < a.x + a.width && row >= a.y && row < a.y + a.height {
            self.scroll_chat(if up { 3 } else { -3 });
        } else {
            self.move_sel(if up { -1 } else { 1 });
        }
    }

    pub fn scroll_chat(&mut self, lines: i64) {
        self.chat_scroll = (self.chat_scroll as i64 + lines).max(0) as usize;
    }

    pub fn scrub(&mut self, delta: f64) {
        self.follow = false;
        let target = (self.clock + delta).clamp(self.start_ts(), self.end_ts());
        if target < self.clock {
            self.rebuild();
        }
        self.clock = target;
        self.advance_to(target);
    }

    pub fn visible_neurons(&self) -> Vec<usize> {
        self.visible_in(self.sel)
    }

    /// Seconds since the diff map was switched on, if it is on.
    pub fn diff_age(&self) -> Option<f64> {
        self.diff_since.map(|t| t.elapsed().as_secs_f64())
    }

    pub fn visible_in(&self, s: usize) -> Vec<usize> {
        let b = &self.sessions[s].brain;
        let on_screen = s == self.sel;
        // The diff map fades everything but edited files out over 2.5 s.
        let diff_only = on_screen && self.diff_age().is_some_and(|a| a > 2.5);
        (0..b.neurons.len())
            .filter(|&i| {
                let n = &b.neurons[i];
                if diff_only {
                    return n.edited;
                }
                match (&self.filter, on_screen) {
                    (Some(a), true) => n.touched_by(a),
                    _ => n.touched || (self.show_all && on_screen),
                }
            })
            .collect()
    }

    pub fn agent_rows(&self) -> Vec<(usize, String, String)> {
        self.sessions[self.sel].agents.rows()
    }

    pub fn know_rows(&self) -> Vec<Row> {
        self.sessions[self.sel].knowledge.rows(self.filter.as_deref(), &self.query, &self.know_toggled)
    }

    pub fn on_key(&mut self, k: KeyEvent) {
        if self.typing_query {
            match k.code {
                KeyCode::Esc => {
                    self.typing_query = false;
                    self.query.clear();
                }
                KeyCode::Enter => self.typing_query = false,
                KeyCode::Backspace => {
                    self.query.pop();
                }
                KeyCode::Char(c) => self.query.push(c),
                _ => {}
            }
            self.know_sel = 0;
            return;
        }
        if self.show_goals || self.show_help || self.show_alerts {
            self.show_goals = false;
            self.show_help = false;
            self.show_alerts = false;
            if k.code != KeyCode::Char('q') {
                return;
            }
        }
        let shift = k.modifiers.contains(KeyModifiers::SHIFT);
        match k.code {
            KeyCode::Char('q') => self.quit = true,
            KeyCode::Char('c') if k.modifiers.contains(KeyModifiers::CONTROL) => self.quit = true,
            KeyCode::Tab => {
                self.focus = match self.focus {
                    Focus::Agents => Focus::Brain,
                    Focus::Brain => Focus::Knowledge,
                    Focus::Knowledge => Focus::Usage,
                    Focus::Usage => Focus::Agents,
                }
            }
            KeyCode::BackTab => {
                self.focus = match self.focus {
                    Focus::Agents => Focus::Usage,
                    Focus::Usage => Focus::Knowledge,
                    Focus::Brain => Focus::Agents,
                    Focus::Knowledge => Focus::Brain,
                }
            }
            KeyCode::Char('1') => self.focus = Focus::Agents,
            KeyCode::Char('2') => self.focus = Focus::Brain,
            KeyCode::Char('3') => self.focus = Focus::Knowledge,
            KeyCode::Char('4') => self.focus = Focus::Usage,
            KeyCode::Char('z') => self.zoom = !self.zoom,
            KeyCode::Char('g') => self.show_goals = true,
            KeyCode::Char('?') => self.show_help = true,
            KeyCode::Char('h') => self.show_all = !self.show_all,
            KeyCode::Char('a') => self.show_alerts = true,
            KeyCode::Char('t') | KeyCode::Char('T') => self.toggle_chat(),
            KeyCode::Char('[') => self.scroll_chat(5),
            KeyCode::Char(']') => self.scroll_chat(-5),
            KeyCode::Char('m') | KeyCode::Char('f') => self.fleet = !self.fleet,
            KeyCode::Char('s') | KeyCode::Char('S') => {
                // Pick among the running sessions (all of them if none runs).
                let mut list = self.live_sessions();
                if list.is_empty() {
                    list = (0..self.sessions.len()).collect();
                }
                let at = list.iter().position(|&i| i == self.sel);
                let next = match (at, k.code == KeyCode::Char('s')) {
                    (Some(p), true) => list[(p + 1) % list.len()],
                    (Some(p), false) => list[(p + list.len() - 1) % list.len()],
                    (None, _) => list[0],
                };
                self.select(next);
            }
            KeyCode::Enter if self.fleet => self.fleet = false,
            KeyCode::Char('d') => {
                self.diff_since = if self.diff_since.is_some() { None } else { Some(Instant::now()) };
            }
            KeyCode::Char('R') => self.export_reel(),
            KeyCode::Char('/') => {
                self.focus = Focus::Knowledge;
                self.typing_query = true;
                self.query.clear();
            }
            KeyCode::Esc => {
                self.filter = None;
                self.query.clear();
                self.neuron_sel = None;
                self.node_sel = None;
            }
            KeyCode::Char(' ') => {
                if self.playing || self.follow {
                    self.playing = false;
                    self.follow = false;
                } else {
                    self.playing = true;
                    if self.mode != Mode::Replay && self.speed == 1.0 {
                        self.follow = true;
                    }
                }
            }
            KeyCode::Left => self.scrub(if shift { -60.0 } else { -5.0 }),
            KeyCode::Right => self.scrub(if shift { 60.0 } else { 5.0 }),
            KeyCode::Home => {
                let d = self.start_ts() - self.clock;
                self.scrub(d);
            }
            KeyCode::End | KeyCode::Char('L') => {
                if self.mode == Mode::Replay {
                    let d = self.end_ts() - self.clock;
                    self.scrub(d);
                } else {
                    self.follow = true;
                    self.playing = true;
                    self.speed = 1.0;
                }
            }
            KeyCode::Char('+') | KeyCode::Char('=') => {
                self.speed = (self.speed * 2.0).min(64.0);
                self.follow = false;
            }
            KeyCode::Char('-') => {
                self.speed = (self.speed / 2.0).max(0.25);
                self.follow = false;
            }
            KeyCode::Up | KeyCode::Char('k') => self.move_sel(-1),
            KeyCode::Down | KeyCode::Char('j') => self.move_sel(1),
            KeyCode::PageUp => self.move_sel(-10),
            KeyCode::PageDown => self.move_sel(10),
            KeyCode::Enter => self.activate(),
            _ => {}
        }
    }

    /// Show another session, and remember whether it was running when picked.
    fn select(&mut self, i: usize) {
        self.sel = i;
        self.pick_live = self.sessions[i].is_live(self.clock);
        self.agent_sel = 0;
        self.know_sel = 0;
        self.filter = None;
        self.neuron_sel = None;
        self.node_sel = None;
        self.diff_since = None;
    }

    /// Sessions with an event in the last 10 minutes and no SessionEnd.
    pub fn live_sessions(&self) -> Vec<usize> {
        (0..self.sessions.len()).filter(|&i| self.sessions[i].is_live(self.clock)).collect()
    }

    /// Active mode follows the picked session; when it stops, jump to the
    /// most recently active running one.
    fn follow_pick(&mut self) {
        if self.sessions[self.sel].is_live(self.clock) {
            self.pick_live = true;
            return;
        }
        if !self.pick_live {
            return;
        }
        let best = self.live_sessions().into_iter().max_by(|&a, &b| self.sessions[a].last_ts.total_cmp(&self.sessions[b].last_ts));
        match best {
            Some(i) => self.select(i),
            None => self.pick_live = false,
        }
    }

    fn move_node(&mut self, d: i64) {
        let nodes = self.prism_nodes();
        if nodes.is_empty() {
            return;
        }
        let at = self.node_sel.and_then(|s| nodes.iter().position(|&n| n == s));
        let next = match at {
            None => 0,
            Some(p) => (p as i64 + d).clamp(0, nodes.len() as i64 - 1) as usize,
        };
        self.node_sel = Some(nodes[next]);
    }

    fn move_sel(&mut self, d: i64) {
        let step = |cur: usize, len: usize| -> usize {
            if len == 0 { 0 } else { (cur as i64 + d).clamp(0, len as i64 - 1) as usize }
        };
        match self.focus {
            Focus::Agents => self.agent_sel = step(self.agent_sel, self.agent_rows().len()),
            Focus::Knowledge => self.know_sel = step(self.know_sel, self.know_rows().len()),
            Focus::Usage => {}
            Focus::Brain if self.diff_age().is_none() => self.move_node(d.signum()),
            Focus::Brain => {
                // Cycle through visible neurons, most active first.
                let mut vis = self.visible_neurons();
                let b = &self.sessions[self.sel].brain;
                vis.sort_by(|&a, &c| {
                    b.neurons[c].activation.total_cmp(&b.neurons[a].activation).then(b.neurons[a].path.cmp(&b.neurons[c].path))
                });
                if vis.is_empty() {
                    return;
                }
                let cur = self.neuron_sel.and_then(|n| vis.iter().position(|&v| v == n));
                let next = match cur {
                    None => 0,
                    Some(c) => step(c, vis.len()),
                };
                self.neuron_sel = Some(vis[next]);
            }
        }
    }

    fn activate(&mut self) {
        match self.focus {
            Focus::Agents => {
                let rows = self.agent_rows();
                if let Some((_, id, _)) = rows.get(self.agent_sel) {
                    if id == MAIN || self.filter.as_deref() == Some(id.as_str()) {
                        self.filter = None;
                    } else {
                        self.filter = Some(id.clone());
                    }
                    self.know_sel = 0;
                }
            }
            Focus::Knowledge => {
                let rows = self.know_rows();
                let Some(r) = rows.get(self.know_sel) else { return };
                if r.has_children || r.leaf.is_none() {
                    if !self.know_toggled.remove(&r.key) {
                        self.know_toggled.insert(r.key.clone());
                    }
                } else if let Some(file) = r.leaf.and_then(|i| self.sessions[self.sel].knowledge.entries[i].file.clone()) {
                    // Jump to the file's neuron.
                    if let Some(&n) = self.sessions[self.sel].brain.index.get(&file) {
                        self.neuron_sel = Some(n);
                        self.focus = Focus::Brain;
                    }
                }
            }
            Focus::Brain => {
                self.neuron_sel = None;
                self.node_sel = None;
            }
            Focus::Usage => {}
        }
    }
}

/// A prism node's place on screen, for hovering.
#[derive(Clone, Copy)]
pub struct NodeCell {
    pub col: u16,
    pub row: u16,
    pub layer: Layer,
    pub slot: usize,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn usage(ts: f64, sid: &str, id: &str, read: u64) -> Event {
        Event::new(ts, json!({"hook_event_name": "Usage", "session_id": sid, "model": "claude-opus-5-5", "message_id": id, "input": 10, "output": 90, "cache_read": read}))
    }

    #[test]
    fn two_sessions_sending_tokens_at_once_stay_apart() {
        let mut evs = vec![];
        // Interleaved, to the same second.
        for i in 0..5 {
            evs.push(usage(1.0 + i as f64, "a", &format!("a{i}"), 900));
            evs.push(usage(1.0 + i as f64, "b", &format!("b{i}"), 9_900));
        }
        evs.push(Event::new(0.5, json!({"hook_event_name": "UserPromptSubmit", "session_id": "a", "prompt": "first"})));
        evs.push(Event::new(0.5, json!({"hook_event_name": "UserPromptSubmit", "session_id": "b", "prompt": "second"})));
        evs.sort_by(|x, y| x.ts.total_cmp(&y.ts));
        let mut app = App::new(Mode::Replay, None, vec![], evs, None, String::new());
        app.clock = 100.0;
        app.update(0.0);
        assert_eq!(app.sessions.len(), 2);
        let tok = |app: &App, sid: &str| app.sessions.iter().find(|m| m.session == sid).unwrap().usage.total_tokens();
        assert_eq!((tok(&app, "a"), tok(&app, "b")), (5 * 1_000, 5 * 10_000));
        // What is on screen is only the session being viewed: tokens, dollars, prompts, context.
        let viewed = app.m().session.clone();
        let other = if viewed == "a" { "b" } else { "a" };
        assert_eq!(app.m().usage.total_tokens(), tok(&app, &viewed));
        assert_eq!(app.m().usage.prompts.len(), 1);
        assert_eq!(app.m().usage.prompts[0].text, if viewed == "a" { "first" } else { "second" });
        assert_eq!(app.m().usage.context_now() < 11_000, viewed == "a");
        // The all-sessions sum only lives in the 5-hour gauge (and the fleet header).
        assert_eq!(app.window_tokens().0, 5 * 1_000 + 5 * 10_000);
        // Looking at the other session switches every number, and no "+N" appears from the switch.
        app.update(0.0);
        let before = app.token_gains.len();
        let i = app.sessions.iter().position(|m| m.session == other).unwrap();
        app.select(i);
        app.update(0.0);
        assert_eq!(app.m().usage.total_tokens(), tok(&app, other));
        assert!(before == 0 && app.token_gains.is_empty() && app.cost_gains.is_empty());
        assert_ne!(tok(&app, other), tok(&app, &viewed));
    }

    #[test]
    fn the_busiest_moments_of_the_day_are_found() {
        // A quiet stretch, a burst of 20 events at 1000, a smaller one of 8 at 5000, and one loose event.
        let mut t: Vec<f64> = (0..5).map(|i| 100.0 + 60.0 * i as f64).collect();
        t.extend((0..20).map(|i| 1000.0 + i as f64));
        t.extend((0..8).map(|i| 5000.0 + 2.0 * i as f64));
        t.push(9000.0);
        let w = busiest_windows(&t, AMBIENT_SPAN, 3);
        assert_eq!(w[0].0, 1000.0);
        assert_eq!(w[1].0, 5000.0);
        // Nothing overlaps, and a lone event is not a moment.
        assert!(w.windows(2).all(|p| p[0].1 <= p[1].0 || p[1].1 <= p[0].0));
        assert!(w.iter().all(|x| x.0 != 9000.0));
        assert!(busiest_windows(&[1.0, 500.0], AMBIENT_SPAN, 3).is_empty());
    }

    #[test]
    fn the_replay_runs_while_idle_and_any_live_event_ends_it() {
        let mut evs: Vec<Event> = (0..12).map(|i| Event::new(now() - 3000.0 + i as f64, json!({"hook_event_name": "PreToolUse", "session_id": "a", "tool_name": "Read", "tool_input": {"file_path": format!("/p/f{i}.rs")}}))).collect();
        evs.push(Event::new(now() - 2900.0, json!({"hook_event_name": "SessionEnd", "session_id": "a"})));
        let (tx, rx) = mpsc::channel();
        let mut app = App::new(Mode::Live, None, vec![], evs, Some(rx), String::new());
        app.advance_to(now());
        app.update(0.0);
        assert!(app.ambient.is_some());
        for _ in 0..30 {
            app.step_ambient(1.0);
        }
        let (m, _) = app.prism();
        assert!(!m.layers.set(Layer::Mid).nodes.is_empty());
        tx.send(Event::new(now(), json!({"hook_event_name": "UserPromptSubmit", "session_id": "a", "prompt": "hi"}))).unwrap();
        app.update(0.0);
        assert!(app.ambient.is_none());
    }

    /// Against a real Claude Code transcript: `CLAUDE_BRAIN_REAL_TRANSCRIPT=/path/to/session.jsonl cargo test real_transcript -- --nocapture`.
    /// Skipped when the variable is not set.
    #[test]
    fn real_transcript() {
        let Ok(path) = std::env::var("CLAUDE_BRAIN_REAL_TRANSCRIPT") else { return };
        let events = crate::transcript::load(Path::new(&path)).unwrap();
        let typed = events.iter().filter(|e| e.kind() == "Typed").count();
        let mut app = App::new(Mode::Replay, None, vec![], events, None, String::new());
        app.clock = f64::MAX / 2.0;
        app.update(0.0);
        let m = app.m();
        let (used, win) = (m.usage.context_now(), app.context_window());
        println!("typed blocks {typed}, panel messages {}, prompts {}", m.transcript.len(), m.usage.prompts.len());
        println!("context {used}/{win} = {:.0}%, tokens {}, cache {:?}", 100.0 * used as f64 / win as f64, m.usage.total_tokens(), m.usage.cache_now(f64::MAX / 2.0));
        println!("thinking tokens (main, last 5): {:?}", m.usage.thinking.iter().rev().take(5).map(|t| t.1).collect::<Vec<_>>());
        println!("mid nodes {} you-layer nodes {:?}", m.layers.set(Layer::Mid).nodes.len(), m.layers.set(Layer::Bot).nodes.iter().map(|n| n.label.clone()).collect::<Vec<_>>());
        assert_eq!(m.transcript.iter().filter(|t| !t.user).count(), typed);
        assert!(used > 1_000 && used < win);
    }
}
