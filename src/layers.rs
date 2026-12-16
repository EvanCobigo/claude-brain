//! The three layers of the prism, built only from what the hooks send.
//!
//!   top    Claude's own mind: the neuron cluster, the thinking pulse, the subagent hexagon (no nodes)
//!   middle everything Claude uses: GitHub repos, connectors, skills, web lookups, local files
//!          (including files it creates) and shell commands
//!   bottom the user: a ring of user nodes around "you", plus small nodes for what is handed over
//!          (artifacts, screenshots, files sent to you). Prompts and replies travel there: see talk.rs
//!
//! Nodes merge repeat uses: one node per file, per shell command name, per web domain and
//! per connector tool. The middle layer holds up to CAP_MID of them and folds the rest into
//! a "+N" node; the user layer holds CAP_BOT. Middle-layer nodes are not on a ring: they are
//! scattered across the layer's band and drift (see `Layers::step`). Subagents become the
//! corners of a hexagon on the top face.
//!
//! A tool call that really passed through an intermediate node travels hop by hop along it:
//! a command and the file it names, a connector tool and the repo or page it acted on, a
//! subagent's command, a web page reached from a search result or from another page (see
//! `build_paths`). Anything else stays a single line.
//!
//! Lines between nodes that show where something came from (all drawn only between nodes that are
//! on screen, only for something that really happened, and fading with the nodes):
//!   screenshot node -> "you"   a faint line while the screenshot node is visible; lit when it lands
//!   read -> edit               each file read in the 2 minutes before an edit, to the edited file
//!   error -> fix               a failed command to each file edited before it ran again; red until
//!                              the re-run passes, then it flashes green and fades
//!   search patterns            each Grep/Glob pattern is a small satellite of its search tool's node
//!
//! The same classification is written again in relay/src/viewer.html; keep them in step.

use std::collections::HashSet;

use serde_json::Value;

use crate::event::{self, Event, MAIN, basename, one_line};
use crate::knowledge;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash)]
pub enum Layer {
    Top = 0,
    Mid = 1,
    Bot = 2,
}

pub const LAYERS: [Layer; 3] = [Layer::Top, Layer::Mid, Layer::Bot];
/// Real nodes the user layer holds; its ring has SLOTS slots and the last is the "+N" node.
pub const CAP_BOT: usize = 11;
pub const SLOTS: usize = 12;
/// Real nodes the middle layer holds before the rest fold into "+N".
pub const CAP_MID: usize = 40;
/// Slot number of the "+N" node, on any layer.
pub const MORE: usize = 99;

pub fn cap(l: Layer) -> usize {
    match l {
        Layer::Top => 0,
        Layer::Mid => CAP_MID,
        Layer::Bot => CAP_BOT,
    }
}

/// The middle layer's band, as distance from the axis through Claude: nodes never come
/// closer to Claude than BAND_MIN and never leave the band at BAND_MAX.
pub const BAND_MIN: f64 = 0.34;
pub const BAND_MAX: f64 = 0.80;
/// Nodes softly keep this far apart, and never closer than SEP_HARD.
const SEP: f64 = 0.11;
const SEP_HARD: f64 = 0.075;
/// Half-life in seconds of a node's pull toward Claude once it stops being used.
const IDLE_HALF: f64 = 240.0;
/// Half-life in seconds of a co-use line.
pub const LINK_HALF: f64 = 150.0;
pub const PULSE_SECONDS: f64 = 1.1;
const ACT_HALF_LIFE: f64 = 3.0;

#[derive(Clone, Debug, Default)]
pub struct Node {
    pub key: String,
    pub label: String,
    pub count: usize,
    pub last: String,
    pub last_ts: f64,
    level: f64,
    lt: f64,
    pub color: usize,
    /// Who last used it: the line this node hangs on, and where its waves run.
    pub via: Option<Ref>,
    /// Its last HIST actions, oldest first, as (time, what).
    pub hist: Vec<(f64, String)>,
    /// A failed command or edit: when, and the first line of the error. Fades over SCAR_SECONDS.
    pub scar: Option<(f64, String)>,
    /// Middle layer: position in the layer's plane (x, z) and the velocity it drifts at.
    pub pos: (f64, f64),
    vel: (f64, f64),
    placed: bool,
}

pub const HIST: usize = 5;
/// How long an error scar takes to fade out.
pub const SCAR_SECONDS: f64 = 600.0;

impl Node {
    /// Activation right now: jumps on use, halves every 3 s.
    pub fn act(&self, now: f64) -> f64 {
        self.level * 0.5f64.powf((now - self.lt).max(0.0) / ACT_HALF_LIFE)
    }
    fn fire(&mut self, ts: f64, amount: f64) {
        self.level = (self.act(ts) + amount).min(1.0);
        self.lt = ts;
        self.last_ts = ts;
        self.count += 1;
    }
    /// A light passing through: lights the node without counting as a use.
    fn pass(&mut self, ts: f64) {
        self.level = (self.act(ts) + 0.5).min(1.0);
        self.lt = ts;
    }
    /// How strong the error scar is, 1 just failed .. 0 gone (fades in a straight line).
    pub fn scar_level(&self, now: f64) -> f64 {
        self.scar.as_ref().map_or(0.0, |(t, _)| (1.0 - (now - t).max(0.0) / SCAR_SECONDS).clamp(0.0, 1.0))
    }
    fn note(&mut self, ts: f64, what: &str) {
        self.hist.push((ts, what.to_string()));
        if self.hist.len() > HIST {
            self.hist.remove(0);
        }
    }
    /// 0 just used .. 1 long idle: how stale the node is (drives the slow outward drift and a slight dimming).
    pub fn stale(&self, now: f64) -> f64 {
        1.0 - 0.5f64.powf((now - self.last_ts).max(0.0) / IDLE_HALF)
    }
    /// Steady glow: heavier use burns brighter, idle time fades it (never fully out).
    pub fn glow(&self, now: f64) -> f64 {
        let heavy = ((self.count as f64).ln_1p() / 21f64.ln()).min(1.0);
        let idle = 0.5f64.powf((now - self.last_ts).max(0.0) / 90.0);
        (0.12 + 0.55 * heavy * idle + 0.2 * idle).min(1.0)
    }
}

#[derive(Clone, Debug, Default)]
pub struct LayerSet {
    pub nodes: Vec<Node>,
    folded: HashSet<String>,
    /// The "+N" node: uses of everything folded away.
    pub more: Node,
}

impl LayerSet {
    pub fn folded(&self) -> usize {
        self.folded.len()
    }

    /// Fire the node for `key`. Returns its index, or None when it was folded into "+N".
    fn touch(&mut self, key: &str, label: &str, last: String, ts: f64, color: usize, via: &Ref, cap: usize) -> Option<usize> {
        if let Some(i) = self.nodes.iter().position(|n| n.key == key) {
            let n = &mut self.nodes[i];
            n.fire(ts, 0.8);
            n.note(ts, &last);
            n.label = label.to_string();
            n.last = last;
            n.color = color;
            n.via = Some(via.clone());
            return Some(i);
        }
        let mut fresh = Node { key: key.into(), label: label.into(), last, color, last_ts: ts, via: Some(via.clone()), ..Default::default() };
        if self.folded.contains(key) {
            self.more.fire(ts, 0.8);
            self.more.via = Some(via.clone());
            self.more.last = format!("{} {}", fresh.label, fresh.last);
            let what = self.more.last.clone();
            self.more.note(ts, &what);
            return None;
        }
        fresh.fire(ts, 0.8);
        fresh.note(ts, &fresh.last.clone());
        if self.nodes.len() < cap {
            self.nodes.push(fresh);
            return Some(self.nodes.len() - 1);
        }
        // Full: fold the least used, oldest node away and take its slot.
        let victim = (0..self.nodes.len())
            .min_by(|&a, &b| {
                let (x, y) = (&self.nodes[a], &self.nodes[b]);
                x.count.cmp(&y.count).then(x.last_ts.total_cmp(&y.last_ts))
            })
            .unwrap_or(0);
        let old = std::mem::replace(&mut self.nodes[victim], fresh);
        self.more.count += old.count;
        self.more.last_ts = self.more.last_ts.max(old.last_ts);
        self.folded.insert(old.key);
        Some(victim)
    }
}

/// One end of a firing line.
#[derive(Clone, Debug, PartialEq)]
pub enum Ref {
    Claude,
    Sub(String),
    Node(Layer, usize),
    More(Layer),
    /// The central "you" node of the bottom layer.
    You,
    /// One of the USER_NODES ring nodes around it.
    User(usize),
    /// A search pattern's satellite, by its key (`tool|pattern`).
    Sat(String),
}

#[derive(Clone, Debug)]
pub struct Pulse {
    pub from: Ref,
    pub to: Ref,
    /// Nodes it passes through between `from` and `to`, in order. Empty: one straight line.
    pub via: Vec<Ref>,
    pub start: f64,
    pub tag: String,
    pub color: usize,
    /// A laser (Claude writing to a node) instead of a wave of dots.
    pub laser: bool,
    /// How many of the nodes on the way (`via` and `to`) it has reached and lit.
    reached: usize,
}

/// Seconds a multi-hop light spends on each hop, and the share of that it moves (the rest it pauses at the node).
pub const HOP_SECONDS: f64 = 0.7;
const TRAVEL: f64 = 0.72;

/// Where a pulse's light is: on the line from `from` to `to`, `t` of the way (0..1), after `dwell` (0..1) of a pause at `to`.
pub struct Leg<'a> {
    pub from: &'a Ref,
    pub to: &'a Ref,
    pub t: f64,
    pub dwell: f64,
    /// A hop of a multi-step path, drawn along a curve.
    pub curved: bool,
}

impl Pulse {
    pub fn direct(from: Ref, to: Ref, start: f64, tag: impl Into<String>, color: usize) -> Self {
        Self { from, to, via: vec![], start, tag: tag.into(), color, laser: false, reached: 0 }
    }

    /// A light along `path` (at least two nodes): the first is where it starts, the last where it ends.
    pub fn along(mut path: Vec<Ref>, start: f64, tag: impl Into<String>, color: usize) -> Self {
        let to = path.pop().unwrap_or(Ref::Claude);
        let from = if path.is_empty() { Ref::Claude } else { path.remove(0) };
        Self { from, to, via: path, start, tag: tag.into(), color, laser: false, reached: 0 }
    }

    pub fn laser(mut self) -> Self {
        self.laser = true;
        self
    }

    /// Every node on the way, in order.
    pub fn nodes(&self) -> Vec<&Ref> {
        std::iter::once(&self.from).chain(self.via.iter()).chain(std::iter::once(&self.to)).collect()
    }

    pub fn hops(&self) -> usize {
        self.via.len() + 1
    }

    pub fn seconds(&self) -> f64 {
        if self.via.is_empty() { PULSE_SECONDS } else { self.hops() as f64 * HOP_SECONDS }
    }

    fn node(&self, k: usize) -> &Ref {
        // 0 is `from`, 1..=via.len() the stops on the way, the last is `to`.
        match k {
            0 => &self.from,
            k if k <= self.via.len() => &self.via[k - 1],
            _ => &self.to,
        }
    }

    pub fn leg(&self, now: f64) -> Option<Leg<'_>> {
        let age = now - self.start;
        if age < 0.0 || age >= self.seconds() {
            return None;
        }
        if self.via.is_empty() {
            return Some(Leg { from: &self.from, to: &self.to, t: (age / PULSE_SECONDS).clamp(0.0, 1.0), dwell: 0.0, curved: false });
        }
        let hop = ((age / HOP_SECONDS) as usize).min(self.hops() - 1);
        let local = age / HOP_SECONDS - hop as f64;
        Some(Leg {
            from: self.node(hop),
            to: self.node(hop + 1),
            t: (local / TRAVEL).min(1.0),
            dwell: ((local - TRAVEL) / (1.0 - TRAVEL)).clamp(0.0, 1.0),
            curved: true,
        })
    }
}

#[derive(Clone, Debug)]
pub struct Sub {
    pub id: String,
    pub kind: String,
    pub started: f64,
}

#[derive(Clone, Default)]
pub struct Layers {
    pub sets: [LayerSet; 3],
    pub subs: Vec<Sub>,
    pub pulses: Vec<Pulse>,
    /// Subagents that have stopped, so their corners can be reused.
    pub finished: HashSet<String>,
    /// Faint lines between two uses nodes touched by the same action.
    pub links: Vec<Link>,
    /// The file Claude edited last (node key, time), so a test run can be tied to it.
    recent_edit: Option<(String, f64)>,
    stepped: Option<f64>,
    /// Pages a web lookup led to: the page's address and the web nodes (by key) it was reached through.
    leads: Vec<(String, Vec<String>)>,
    /// Web domains in the order they were fetched (node keys), for the search trail.
    pub trail: Vec<String>,
    /// Read -> edit and error -> fix lines.
    pub traces: Vec<Trace>,
    /// Files read recently (node key, time), for read -> edit.
    reads: Vec<(String, f64)>,
    /// Commands that failed and haven't run again: (the command, its node key, when).
    open_fail: Vec<(String, String, f64)>,
    /// Re-runs in flight: tool call id -> the command.
    reruns: std::collections::HashMap<String, String>,
    /// Search pattern satellites.
    pub sats: Vec<Sat>,
}

/// A co-use line between two middle-layer nodes (by key, so it outlives folding and slot changes).
#[derive(Clone, Debug)]
pub struct Link {
    pub a: String,
    pub b: String,
    level: f64,
    lt: f64,
}

impl Link {
    /// Brightness right now: a bit more with every joint use, halving every LINK_HALF seconds.
    pub fn strength(&self, now: f64) -> f64 {
        self.level * 0.5f64.powf((now - self.lt).max(0.0) / LINK_HALF)
    }
}

/// How long a light along a trace takes (slower than the 1.1 s of a tool path), and how long a
/// read -> edit trace stays.
pub const TRACE_TRAVEL: f64 = 4.0;
pub const TRACE_SECONDS: f64 = 24.0;
/// Files read this long before an edit count as where the edit came from.
pub const READ_WINDOW: f64 = 120.0;
/// An error -> fix line stays red this long if the command is never run again; once it passes it flashes green and fades.
pub const FIX_OPEN_SECONDS: f64 = 300.0;
const FIX_GREEN: f64 = 1.5;
const FIX_FADE: f64 = 4.0;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum TraceKind {
    ReadEdit,
    Fix,
}

/// A line between two nodes (by key, so it outlives folding and slot changes) that says where a change came from.
#[derive(Clone, Debug)]
pub struct Trace {
    pub kind: TraceKind,
    pub from: String,
    pub to: String,
    pub start: f64,
    /// Error -> fix: when the command passed on its re-run.
    pub resolved: Option<f64>,
    cmd: String,
}

impl Trace {
    /// How bright the line is, 1 new .. 0 gone.
    pub fn strength(&self, now: f64) -> f64 {
        let age = (now - self.start).max(0.0);
        match (self.kind, self.resolved) {
            (TraceKind::ReadEdit, _) => (1.0 - age / TRACE_SECONDS).clamp(0.0, 1.0),
            (TraceKind::Fix, None) => (1.0 - age / FIX_OPEN_SECONDS).clamp(0.0, 1.0),
            (TraceKind::Fix, Some(t)) => (1.0 - (now - t).max(0.0) / FIX_FADE).clamp(0.0, 1.0),
        }
    }
    /// A passed fix flashes green: 1 at the pass, 0 after 1.5 s.
    pub fn green(&self, now: f64) -> f64 {
        self.resolved.map_or(0.0, |t| (1.0 - (now - t).max(0.0) / FIX_GREEN).clamp(0.0, 1.0))
    }
    /// The slow light travelling from `from` to `to` once, as 0..1 of the way (None before and after).
    pub fn light(&self, now: f64) -> Option<f64> {
        let u = (now - self.start) / TRACE_TRAVEL;
        (0.0..1.0).contains(&u).then_some(u)
    }
}

/// Satellites shown around one search tool, and how long one stays after its pattern was last used.
pub const SAT_MAX: usize = 8;
pub const SAT_SECONDS: f64 = 60.0;
/// Distance of a satellite from its tool's node, in prism units.
pub const SAT_R: f64 = 0.085;

/// One Grep or Glob pattern, a small node clustered around its search tool's node. It exists only
/// once the pattern has been used, and goes after SAT_SECONDS without use.
#[derive(Clone, Debug)]
pub struct Sat {
    /// The search tool's node key (`find:Grep`).
    pub tool: String,
    pub pattern: String,
    /// The pattern shortened to about 16 characters.
    pub label: String,
    pub count: usize,
    pub last_ts: f64,
    level: f64,
    lt: f64,
    /// Which of the SAT_MAX spots around the tool it sits on; None while the tool already has SAT_MAX (counted in "+N").
    pub slot: Option<usize>,
    /// Matched files (node keys) from its latest result.
    pub files: Vec<String>,
}

impl Sat {
    pub fn key(&self) -> String {
        format!("{}|{}", self.tool, self.pattern)
    }
    pub fn act(&self, now: f64) -> f64 {
        self.level * 0.5f64.powf((now - self.lt).max(0.0) / ACT_HALF_LIFE)
    }
    /// 1 for the first 40 s after use, then it fades out over the last 20 of the minute.
    pub fn fade(&self, now: f64) -> f64 {
        ((SAT_SECONDS - (now - self.last_ts)) / 20.0).clamp(0.0, 1.0)
    }
}

/// What one tool call touches.
struct Act {
    layer: Layer,
    key: String,
    label: String,
    last: String,
    tag: String,
    /// Data flows from the node to the agent (reads, fetches) instead of out to it.
    inbound: bool,
    /// A test run: tied to the file Claude edited last when no file is named.
    test: bool,
    /// The act (an index into the same call's acts) this one was reached through: the command
    /// that names a file, the connector tool that acted on a repo or page.
    after: Option<usize>,
    /// Claude writes to it (an edit, a ticked todo): drawn as a laser down to the node, not a wave.
    laser: bool,
    /// A search tool's pattern: it becomes a satellite of the tool's node.
    pattern: Option<String>,
}

fn act(layer: Layer, key: impl Into<String>, label: impl Into<String>, last: impl Into<String>, tag: impl Into<String>, inbound: bool) -> Act {
    Act { layer, key: key.into(), label: label.into(), last: last.into(), tag: tag.into(), inbound, test: false, after: None, laser: false, pattern: None }
}

pub fn host_of(url: &str) -> String {
    let rest = url.split("://").nth(1).unwrap_or(url);
    let h = rest.split(['/', '?', '#']).next().unwrap_or(rest);
    h.trim_start_matches("www.").to_string()
}

/// "owner/name" from a command segment, or the folder the session runs in.
fn repo_of(tokens: &[&str], cwd: &str) -> String {
    for (i, t) in tokens.iter().enumerate() {
        if (*t == "--repo" || *t == "-R") && i + 1 < tokens.len() {
            return tokens[i + 1].to_string();
        }
        if let Some(p) = t.find("github.com") {
            let tail = t[p + "github.com".len()..].trim_start_matches([':', '/']);
            let mut it = tail.split('/');
            if let (Some(o), Some(n)) = (it.next(), it.next()) {
                return format!("{o}/{}", n.trim_end_matches(".git"));
            }
        }
    }
    let name = basename(cwd.trim_end_matches(['/', '\\']));
    if name.is_empty() { "repo".into() } else { name.to_string() }
}

/// The things that carry what you want, kept on the "you" layer instead of among what Claude uses:
/// CLAUDE.md, DESIGN.md, PLAN.md and the plan file written in plan mode. (key, label)
fn intent_of(path: &str) -> Option<(String, String)> {
    let p = path.replace('\\', "/");
    let name = basename(&p).to_string();
    if p.contains("/.claude/plans/") || p.starts_with(".claude/plans/") {
        return Some((format!("intent:plan:{name}"), name));
    }
    match name.to_lowercase().as_str() {
        "claude.md" => Some(("intent:CLAUDE.md".into(), "CLAUDE.md".into())),
        "design.md" => Some(("intent:DESIGN.md".into(), "DESIGN.md".into())),
        "plan.md" => Some(("intent:PLAN.md".into(), "PLAN.md".into())),
        _ => None,
    }
}

/// The act for a local file Claude read or wrote: a node among what it uses, or on the "you"
/// layer when the file carries your intent. Writes to it are lasers.
fn file_act(path: &str, what: &str, tag: String, inbound: bool, write: bool) -> Act {
    let name = basename(path).to_string();
    match intent_of(path) {
        Some((key, label)) => {
            let mut a = act(Layer::Bot, key, label, what, tag, inbound);
            a.laser = write;
            a
        }
        None => act(Layer::Mid, format!("f:{path}"), name, what, tag, inbound),
    }
}

/// Done and total todos of a TodoWrite input.
fn todo_progress(input: &Value) -> (usize, usize) {
    let all: Vec<&Value> = input["todos"].as_array().map(|a| a.iter().filter(|t| t["status"] != "deleted").collect()).unwrap_or_default();
    (all.iter().filter(|t| t["status"] == "completed").count(), all.len())
}

/// A command-line word that names a source or text file.
fn file_arg(t: &str) -> Option<String> {
    const EXT: [&str; 26] = ["rs", "py", "js", "ts", "tsx", "jsx", "json", "toml", "md", "html", "css", "go", "sh", "yml", "yaml", "txt", "c", "h", "cpp", "java", "rb", "php", "sql", "lock", "cs", "swift"];
    let t = t.trim_matches(['"', '\'', '`', ',']);
    if t.is_empty() || t.starts_with('-') || t.contains("://") || t.contains('=') || t.contains('*') || t.contains('$') {
        return None;
    }
    let ext = t.rsplit_once('.')?.1;
    (EXT.contains(&ext) && !t.ends_with('.')).then(|| t.to_string())
}

/// Commands that run tests.
fn is_test_cmd(prog: &str, args: &[&str]) -> bool {
    matches!(prog, "pytest" | "jest" | "vitest" | "ctest" | "rspec" | "phpunit") || args.iter().take(2).any(|a| matches!(*a, "test" | "nextest" | "t"))
}

fn bash_acts(cmd: &str, cwd: &str, rel: &dyn Fn(&str) -> String) -> Vec<Act> {
    // A heredoc's body is data, not commands: keep only the line that starts it.
    let cmd = match cmd.find("<<") {
        Some(i) => &cmd[..i + cmd[i..].find('\n').unwrap_or(cmd.len() - i)],
        None => cmd,
    };
    let mut out = vec![];
    let mut shell_seen = HashSet::new();
    let flat = cmd.replace("&&", "\n").replace("||", "\n").replace([';', '|'], "\n");
    for seg in flat.lines().map(str::trim).filter(|s| !s.is_empty()).take(6) {
        let mut toks: Vec<&str> = seg.split_whitespace().collect();
        while toks.first().is_some_and(|t| t.contains('=') && !t.starts_with('-')) || toks.first().is_some_and(|t| *t == "sudo" || *t == "time") {
            toks.remove(0);
        }
        let Some(&prog) = toks.first() else { continue };
        if prog == "cd" || prog == "echo" || prog == "export" {
            continue;
        }
        // Skip `git -C dir`.
        let mut rest: Vec<&str> = toks[1..].to_vec();
        if prog == "git" && rest.first() == Some(&"-C") && rest.len() > 2 {
            rest.drain(..2);
        }
        let args: Vec<&str> = rest.iter().copied().filter(|t| !t.starts_with('-')).collect();
        let sub = args.first().copied().unwrap_or("");
        if prog == "git" && matches!(sub, "push" | "pull" | "fetch" | "clone" | "ls-remote") {
            let repo = repo_of(&toks, cwd);
            let last = match (sub, args.get(2)) {
                ("push", Some(b)) => format!("push {b}"),
                (s, _) => s.to_string(),
            };
            let tag = if sub == "push" { args.get(2).copied().unwrap_or("push").to_string() } else { sub.to_string() };
            out.push(act(Layer::Mid, format!("gh:{repo}"), repo.rsplit('/').next().unwrap_or(&repo).to_string(), last, tag, sub != "push"));
            continue;
        }
        if prog == "gh" {
            let repo = repo_of(&toks, cwd);
            let last = format!("gh {}", args.iter().take(2).copied().collect::<Vec<_>>().join(" "));
            let inbound = matches!(args.get(1).copied(), Some("list" | "view" | "status" | "diff" | "checks"));
            out.push(act(Layer::Mid, format!("gh:{repo}"), repo.rsplit('/').next().unwrap_or(&repo).to_string(), last.clone(), last.trim_start_matches("gh ").to_string(), inbound));
            continue;
        }
        // One node per command name (git, cargo, npm ...); the full command is what it last did.
        if shell_seen.insert(prog.to_string()) {
            let mut a = act(Layer::Mid, format!("sh:{prog}"), format!("$ {prog}"), one_line(seg, 40), one_line(&format!("{prog} {sub}"), 14), false);
            a.test = is_test_cmd(prog, &args);
            out.push(a);
        }
        // A file named on the command line is its own node, used by this command.
        let reads = matches!(prog, "cat" | "head" | "tail" | "less" | "bat" | "grep" | "rg" | "wc" | "sed" | "awk" | "diff" | "nl");
        let carrier = out.iter().position(|a| a.key == format!("sh:{prog}"));
        for t in toks.iter().skip(1).filter_map(|t| file_arg(t)).take(3) {
            let path = rel(&t);
            let name = basename(&path).to_string();
            let mut a = file_act(&path, &format!("{prog} {name}"), name, reads, false);
            a.after = carrier;
            out.push(a);
        }
    }
    if cmd.to_lowercase().contains("screenshot") {
        out.push(act(Layer::Bot, "screenshot", "screenshots", "screenshot", "png", false));
    }
    out
}

/// A command with its whitespace collapsed, to tell whether the same command ran again.
fn cmd_sig(input: &Value) -> String {
    input.get("command").and_then(Value::as_str).unwrap_or("").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A node that is a file: a local file, or one of the files that carry your intent.
fn is_file_key(k: &str) -> bool {
    k.starts_with("f:") || (k.starts_with("intent:") && k != "intent:todo" && k != "intent:plan")
}

/// The repo and the page a connector call names in its input (and nothing it merely might touch).
fn mcp_targets(input: &Value, tool: &str) -> Vec<Act> {
    let s = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or("");
    let mut out = vec![];
    let repo = match (s("owner"), s("repo")) {
        (o, r) if !o.is_empty() && !r.is_empty() && !r.contains('/') => format!("{o}/{r}"),
        _ => ["repo", "repository", "full_name"].iter().map(|k| s(k)).find(|r| r.matches('/').count() == 1 && !r.contains(' ')).unwrap_or("").to_string(),
    };
    if !repo.is_empty() {
        let short = repo.rsplit('/').next().unwrap_or(&repo).to_string();
        out.push(act(Layer::Mid, format!("gh:{repo}"), short, one_line(tool, 22), one_line(tool, 14), false));
    }
    if let Some(url) = ["url", "uri", "page_url", "link"].iter().map(|k| s(k)).find(|u| u.starts_with("http://") || u.starts_with("https://")) {
        let h = host_of(url);
        out.push(act(Layer::Mid, format!("web:{h}"), h.clone(), one_line(tool, 22), h, false));
    }
    out
}

/// A step on the way of a light: Claude, a subagent's corner, one of the call's acts, or a
/// node known only by its key (a page the search led through).
#[derive(Clone, Debug, PartialEq)]
pub enum Step {
    Claude,
    Sub(String),
    Act(usize),
    Key(String),
}

/// Most nodes a path shows.
pub const MAX_STEPS: usize = 4;

/// The hops each result of one tool call really took, as (index of the act it ends on, path).
///
/// A path is only longer than "who → node" when the call passed through something:
///  * a command and the file it names: Claude → command → file
///  * a connector tool and the repo or page named in its input: Claude → tool → repo
///  * a page that a search result or an earlier page linked to (`lead`: the web nodes that led
///    to it): Claude → search → page → page
/// A subagent's path starts at Claude and goes through its corner, but only when it is longer
/// than one hop: a subagent just reading a file stays corner → file. Paths are cut to
/// MAX_STEPS nodes, dropping the oldest intermediate ones first.
fn build_paths(agent: &str, acts: &[Act], lead: &[String]) -> Vec<(usize, Vec<Step>)> {
    let carriers: HashSet<usize> = acts.iter().filter_map(|a| a.after).collect();
    let sub = agent != MAIN;
    let mut out = vec![];
    for (i, a) in acts.iter().enumerate() {
        // A command that carries a file, or a tool that carries a repo, is a stop on that path.
        if carriers.contains(&i) {
            continue;
        }
        let mut mid: Vec<Step> = vec![];
        if let Some(c) = a.after {
            mid.push(Step::Act(c));
        }
        if a.key.starts_with("web:") && a.key != "web:search" {
            mid.extend(lead.iter().filter(|k| **k != a.key).cloned().map(Step::Key));
        }
        let mut path = if mid.is_empty() {
            vec![if sub { Step::Sub(agent.to_string()) } else { Step::Claude }]
        } else if sub {
            vec![Step::Claude, Step::Sub(agent.to_string())]
        } else {
            vec![Step::Claude]
        };
        let head = path.len();
        path.extend(mid);
        path.push(Step::Act(i));
        while path.len() > MAX_STEPS && path.len() > head + 1 {
            path.remove(head);
        }
        out.push((i, path));
    }
    out
}

/// Web addresses in a tool response (any strings, at any depth), without trailing punctuation.
fn urls_in(v: &Value, out: &mut Vec<String>) {
    match v {
        Value::String(s) => {
            for w in s.split(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '(' | ')' | '[' | ']')) {
                if w.starts_with("http://") || w.starts_with("https://") {
                    out.push(w.trim_end_matches(['.', ',', ';', ':', '!', '?']).to_string());
                }
            }
        }
        Value::Array(a) => a.iter().for_each(|x| urls_in(x, out)),
        Value::Object(o) => o.values().for_each(|x| urls_in(x, out)),
        _ => {}
    }
}

/// An address as a key: without a fragment or trailing slash.
fn norm_url(u: &str) -> &str {
    u.split('#').next().unwrap_or(u).trim_end_matches('/')
}

/// Classify one tool call from the hook data alone: what Claude uses (middle) and
/// what it hands to the user (bottom).
fn classify(tool: &str, input: &Value, cwd: &str, rel: &dyn Fn(&str) -> String) -> Vec<Act> {
    let s = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or("");
    let mut out = vec![];
    match tool {
        "Read" | "NotebookRead" | "Edit" | "MultiEdit" | "NotebookEdit" | "Write" => {
            let Some(f) = event::file_of(tool, input) else { return out };
            let path = rel(&f);
            let name = basename(&path).to_string();
            if matches!(tool, "Read" | "NotebookRead") {
                out.push(file_act(&path, "read", name, true, false));
            } else {
                // Files Claude creates are local files like any other: one node.
                let (p, m) = knowledge::diff_counts(tool, input);
                let last = if tool == "Write" { format!("write +{p}") } else { format!("edit +{p} −{m}") };
                out.push(file_act(&path, &last, format!("+{p} −{m}"), false, true));
            }
        }
        // The todo list is yours too: ticking an item writes to it.
        "TodoWrite" => {
            let (done, total) = todo_progress(input);
            let mut a = act(Layer::Bot, "intent:todo", format!("todo {done}/{total}"), format!("todo {done}/{total}"), format!("{done}/{total}"), false);
            a.laser = true;
            out.push(a);
        }
        "ExitPlanMode" => {
            let mut a = act(Layer::Bot, "intent:plan", "plan", "plan submitted", "plan", false);
            a.laser = true;
            out.push(a);
        }
        "Grep" | "Glob" => {
            let mut a = act(Layer::Mid, format!("find:{tool}"), tool.to_lowercase(), format!("{} {}", tool.to_lowercase(), one_line(s("pattern"), 20)), one_line(s("pattern"), 14), true);
            a.pattern = Some(s("pattern").trim().to_string()).filter(|p| !p.is_empty());
            out.push(a);
        }
        "Bash" => out = bash_acts(s("command"), cwd, rel),
        "WebFetch" => {
            let h = host_of(s("url"));
            out.push(act(Layer::Mid, format!("web:{h}"), h.clone(), format!("fetch {h}"), h, true));
        }
        "WebSearch" => out.push(act(Layer::Mid, "web:search", "search", format!("search “{}”", one_line(s("query"), 24)), one_line(s("query"), 14), true)),
        "Skill" => {
            let n = if s("skill").is_empty() { s("name") } else { s("skill") };
            out.push(act(Layer::Mid, format!("skill:{n}"), n.to_string(), "load", n.to_string(), true));
        }
        "SendUserFile" => {
            let files: Vec<&str> = input["files"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
            for f in files.iter().take(3) {
                let n = basename(f).to_string();
                out.push(act(Layer::Bot, format!("send:{n}"), n.clone(), "file sent to you", n, false));
            }
            if files.is_empty() {
                out.push(act(Layer::Bot, "send:file", "file", "file sent to you", "file", false));
            }
        }
        "PushNotification" | "AskUserQuestion" => {
            let last = if tool == "AskUserQuestion" { "asked you" } else { "notified you" };
            out.push(act(Layer::Bot, "send:msg", "to you", last, "msg", false));
        }
        t if t.starts_with("Artifact") => out.push(act(Layer::Bot, "artifact", "artifacts", "artifact", "artifact", false)),
        t if t.starts_with("mcp__") => {
            let mut parts = t.splitn(3, "__").skip(1);
            let server = parts.next().unwrap_or("mcp");
            let name = parts.next().unwrap_or("");
            // One node per connector tool, not per connector.
            out.push(act(Layer::Mid, format!("mcp:{server}:{name}"), one_line(name, 18), server.to_string(), one_line(name, 14), false));
            let tool_at = out.len() - 1;
            // What the call acted on, only when its input names it: a repo, or a page by its address.
            for mut target in mcp_targets(input, name) {
                target.after = Some(tool_at);
                out.push(target);
            }
            if t.to_lowercase().contains("screenshot") {
                out.push(act(Layer::Bot, "screenshot", "screenshots", "screenshot", "png", false));
            }
            if server.contains("artifact") && matches!(name, "publish_version" | "publish_files" | "edit_version" | "create_from_type") {
                let title = if s("title").is_empty() { "artifact" } else { s("title") };
                out.push(act(Layer::Bot, format!("artifact:{title}"), one_line(title, 14), "published", one_line(title, 14), false));
            }
        }
        _ => {}
    }
    if tool.to_lowercase().contains("screenshot") && !tool.starts_with("mcp__") {
        out.push(act(Layer::Bot, "screenshot", "screenshots", "screenshot", "png", false));
    }
    out
}

impl Layers {
    pub fn set(&self, l: Layer) -> &LayerSet {
        &self.sets[l as usize]
    }

    fn origin(&mut self, agent: &str, kind: Option<&str>, ts: f64) -> Ref {
        if agent == MAIN {
            return Ref::Claude;
        }
        self.sub(agent, kind, ts);
        Ref::Sub(agent.to_string())
    }

    /// The subagent's corner, registering it on first sight.
    fn sub(&mut self, id: &str, kind: Option<&str>, ts: f64) -> usize {
        if let Some(i) = self.subs.iter().position(|s| s.id == id) {
            return i;
        }
        let fresh = Sub { id: id.into(), kind: kind.unwrap_or("subagent").into(), started: ts };
        // Both hexagons full: the new subagent takes the corner of the oldest finished one.
        if self.subs.len() >= 12 {
            let spot = (0..12).filter(|&i| self.finished.contains(&self.subs[i].id)).min_by(|&a, &b| self.subs[a].started.total_cmp(&self.subs[b].started));
            if let Some(i) = spot {
                self.subs[i] = fresh;
                return i;
            }
        }
        self.subs.push(fresh);
        self.subs.len() - 1
    }

    pub fn tick(&mut self, now: f64) {
        // A light that reaches a node on a multi-hop path makes it pulse.
        for i in 0..self.pulses.len() {
            loop {
                let p = &self.pulses[i];
                let k = p.reached;
                if p.via.is_empty() || k >= p.hops() || now < p.start + (k as f64 + TRAVEL) * HOP_SECONDS {
                    break;
                }
                let at = p.node(k + 1).clone();
                self.pulses[i].reached += 1;
                self.pass(&at, now);
            }
        }
        self.pulses.retain(|p| now - p.start < p.seconds() && now >= p.start);
        self.links.retain(|l| l.strength(now) > 0.02 || now < l.lt);
        self.traces.retain(|t| t.strength(now) > 0.01 || now < t.start);
        self.sats.retain(|s| now - s.last_ts < SAT_SECONDS || now < s.last_ts);
        let dt = match self.stepped {
            Some(t) if now >= t => (now - t).min(0.5),
            _ => 0.0,
        };
        self.stepped = Some(now);
        if dt > 0.0 {
            self.sets[1].step(dt, now);
        }
    }

    fn pass(&mut self, at: &Ref, ts: f64) {
        match at {
            Ref::Node(l, i) => {
                if let Some(n) = self.sets[*l as usize].nodes.get_mut(*i) {
                    n.pass(ts);
                }
            }
            Ref::More(l) => self.sets[*l as usize].more.pass(ts),
            Ref::Sat(k) => {
                if let Some(s) = self.sats.iter_mut().find(|s| s.key() == *k) {
                    s.level = (s.act(ts) + 0.5).min(1.0);
                    s.lt = ts;
                }
            }
            _ => {}
        }
    }

    /// The web nodes that led to the page about to be fetched, if its address was in an earlier result.
    fn lead_for(&self, tool: &str, input: &Value) -> Vec<String> {
        let Some(url) = input.get("url").and_then(Value::as_str).filter(|_| tool == "WebFetch") else { return vec![] };
        self.leads.iter().rev().find(|(u, _)| u == norm_url(url)).map(|(_, c)| c.clone()).unwrap_or_default()
    }

    /// A finished search or fetch: every address in its result was reached through the nodes so far.
    fn learn_leads(&mut self, ev: &Event) {
        let input = ev.input();
        let (mut chain, own) = match ev.tool() {
            "WebSearch" => (vec!["web:search".to_string()], String::new()),
            "WebFetch" => {
                let url = input.get("url").and_then(Value::as_str).unwrap_or("");
                let mut c = self.lead_for("WebFetch", input);
                let h = host_of(url);
                c.push(format!("web:{h}"));
                (c, h)
            }
            _ => return,
        };
        // Keep the last three: a path shows at most four nodes with Claude.
        let skip = chain.len().saturating_sub(3);
        chain.drain(..skip);
        let mut urls = vec![];
        urls_in(&ev.data["tool_response"], &mut urls);
        for u in urls.iter().filter(|u| host_of(u) != own).take(12) {
            let u = norm_url(u).to_string();
            self.leads.retain(|(x, _)| *x != u);
            self.leads.push((u, chain.clone()));
        }
        if self.leads.len() > 80 {
            self.leads.drain(..self.leads.len() - 80);
        }
    }

    /// A failed command or edit leaves a scar on its node: the command, not the files it named.
    fn scar(&mut self, ev: &Event, rel: &dyn Fn(&str) -> String) {
        if ev.data["is_interrupt"].as_bool() == Some(true) {
            return;
        }
        let text = ev.str("error").map(str::to_string).or_else(|| ev.data["tool_response"]["error"].as_str().map(str::to_string)).unwrap_or_else(|| event::text_of(&ev.data["tool_response"]));
        let first = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("failed");
        let first = one_line(first, 80);
        let cwd = ev.str("cwd").unwrap_or("");
        for a in classify(ev.tool(), ev.input(), cwd, rel).iter().filter(|a| a.layer == Layer::Mid && a.after.is_none()) {
            if let Some(n) = self.sets[1].nodes.iter_mut().find(|n| n.key == a.key) {
                n.scar = Some((ev.ts, first.clone()));
            }
        }
        // A failed command waits for the edit that fixes it.
        self.reruns.remove(&ev.tool_use_id());
        if ev.tool() == "Bash" {
            let cmd = cmd_sig(ev.input());
            let node = classify(ev.tool(), ev.input(), cwd, rel).into_iter().find(|a| a.layer == Layer::Mid && a.after.is_none()).map(|a| a.key);
            if let (false, Some(node)) = (cmd.is_empty(), node) {
                self.open_fail.retain(|f| f.0 != cmd);
                self.open_fail.push((cmd, node, ev.ts));
                if self.open_fail.len() > 8 {
                    self.open_fail.remove(0);
                }
            }
        }
    }

    /// A file was edited: draw a line from each file read in the last READ_WINDOW seconds, and from each
    /// command that failed and hasn't run again, to it.
    fn on_edit(&mut self, key: &str, ts: f64) {
        self.reads.retain(|(_, t)| ts - t <= READ_WINDOW);
        let from: Vec<String> = self.reads.iter().rev().filter(|(k, t)| k != key && *t <= ts).take(6).map(|(k, _)| k.clone()).collect();
        for f in from {
            self.add_trace(TraceKind::ReadEdit, f, key, String::new(), ts);
        }
        for (cmd, node, _) in self.open_fail.clone() {
            self.add_trace(TraceKind::Fix, node, key, cmd, ts);
        }
    }

    fn note_read(&mut self, key: &str, ts: f64) {
        self.reads.retain(|(k, _)| k != key);
        self.reads.push((key.to_string(), ts));
        if self.reads.len() > 40 {
            self.reads.remove(0);
        }
    }

    fn add_trace(&mut self, kind: TraceKind, from: String, to: &str, cmd: String, ts: f64) {
        if from == to {
            return;
        }
        match self.traces.iter_mut().find(|t| t.kind == kind && t.from == from && t.to == to && t.cmd == cmd && t.resolved.is_none()) {
            Some(t) => t.start = ts,
            None => {
                self.traces.push(Trace { kind, from, to: to.to_string(), start: ts, resolved: None, cmd });
                if self.traces.len() > 120 {
                    self.traces.remove(0);
                }
            }
        }
    }

    /// A pattern was used: its satellite appears (hidden until used) or is refreshed. Returns its key.
    fn touch_sat(&mut self, tool: &str, pattern: &str, ts: f64) -> String {
        self.sats.retain(|s| ts - s.last_ts < SAT_SECONDS);
        let key = format!("{tool}|{pattern}");
        let used: Vec<usize> = self.sats.iter().filter(|s| s.tool == tool).filter_map(|s| s.slot).collect();
        let free = (0..SAT_MAX).find(|k| !used.contains(k));
        match self.sats.iter_mut().find(|s| s.key() == key) {
            Some(s) => {
                s.count += 1;
                s.last_ts = ts;
                s.level = (s.act(ts) + 0.8).min(1.0);
                s.lt = ts;
                if s.slot.is_none() {
                    s.slot = free;
                }
            }
            None => {
                let sat = Sat { tool: tool.into(), pattern: pattern.into(), label: one_line(pattern, 16), count: 1, last_ts: ts, level: 0.8, lt: ts, slot: free, files: vec![] };
                self.sats.push(sat);
                if self.sats.len() > 60 {
                    self.sats.remove(0);
                }
            }
        }
        key
    }

    /// Satellites of a search tool that are over the SAT_MAX it shows: the "+N".
    pub fn sat_more(&self, tool: &str, now: f64) -> usize {
        self.sats.iter().filter(|s| s.tool == tool && s.slot.is_none() && now - s.last_ts < SAT_SECONDS).count()
    }

    /// Where a satellite sits: on its own spot around its tool's node (the tool's node itself if it has none).
    pub fn sat_point(&self, key: &str) -> (f64, f64, f64) {
        let Some(s) = self.sats.iter().find(|s| s.key() == key) else { return (0.0, layer_y(Layer::Mid), 0.0) };
        let Some(i) = self.sets[1].nodes.iter().position(|n| n.key == s.tool) else { return (0.0, layer_y(Layer::Mid), 0.0) };
        let (x, y, z) = self.node_point(Layer::Mid, i);
        let Some(slot) = s.slot else { return (x, y, z) };
        let a = std::f64::consts::TAU * (slot as f64 / SAT_MAX as f64 + unit(fnv(&s.tool), 9));
        (x + SAT_R * a.cos(), y + height_offset(&s.pattern) * 0.3, z + SAT_R * a.sin())
    }

    /// Two nodes were touched by one action: draw (or brighten) a faint line between them.
    fn colink(&mut self, a: &str, b: &str, ts: f64) {
        if a == b {
            return;
        }
        let (a, b) = if a < b { (a, b) } else { (b, a) };
        match self.links.iter_mut().find(|l| l.a == a && l.b == b) {
            Some(l) => {
                l.level = (l.strength(ts) + 0.15).min(1.0);
                l.lt = ts;
            }
            None => {
                self.links.push(Link { a: a.into(), b: b.into(), level: 0.3, lt: ts });
                if self.links.len() > 150 {
                    self.links.remove(0);
                }
            }
        }
    }

    fn push(&mut self, p: Pulse) {
        self.pulses.push(p);
        if self.pulses.len() > 160 {
            self.pulses.drain(..self.pulses.len() - 160);
        }
    }

    pub fn apply(&mut self, ev: &Event, rel: &dyn Fn(&str) -> String, color: usize) {
        let agent = ev.agent();
        let ts = ev.ts;
        let kind = ev.str("agent_type");
        match ev.kind() {
            "SubagentStart" => {
                let i = self.sub(&agent, kind, ts);
                if let Some(k) = kind {
                    self.subs[i].kind = k.to_string();
                }
                // A line leaves Claude and draws the new corner.
                let tag = one_line(&self.subs[i].kind.clone(), 12);
                self.push(Pulse::direct(Ref::Claude, Ref::Sub(agent.clone()), ts, tag, color));
            }
            k @ ("PreToolUse" | "PostToolUse") => {
                let post = k == "PostToolUse";
                if ev.tool() == "Bash" {
                    let sig = cmd_sig(ev.input());
                    if post {
                        // The re-run of a failed command passed: its fix lines flash green and fade.
                        if let Some(c) = self.reruns.remove(&ev.tool_use_id()) {
                            for t in self.traces.iter_mut().filter(|t| t.kind == TraceKind::Fix && t.cmd == c && t.resolved.is_none()) {
                                t.resolved = Some(ev.ts);
                            }
                        }
                    } else if let Some(p) = self.open_fail.iter().position(|f| f.0 == sig) {
                        self.open_fail.remove(p);
                        self.reruns.insert(ev.tool_use_id(), sig);
                    }
                }
                let cwd = ev.str("cwd").unwrap_or("").to_string();
                let acts = classify(ev.tool(), ev.input(), &cwd, rel);
                if acts.is_empty() {
                    return;
                }
                let origin = self.origin(&agent, kind, ts);
                // Roughly four characters a token.
                let toks = event::text_of(&ev.data["tool_response"]).len() / 4;
                let lead = self.lead_for(ev.tool(), ev.input());
                // Nodes this one action touches in the middle layer, to tie together.
                let mut together: Vec<String> = vec![];
                let mut test_run = false;
                // The node each act landed on (None: not on screen).
                let mut at: Vec<Option<Ref>> = vec![];
                for a in &acts {
                    if post {
                        at.push(self.sets[a.layer as usize].nodes.iter().position(|n| n.key == a.key).map(|i| Ref::Node(a.layer, i)));
                        continue;
                    }
                    let idx = self.sets[a.layer as usize].touch(&a.key, &a.label, a.last.clone(), ts, color, &origin, cap(a.layer));
                    if a.layer == Layer::Mid {
                        together.push(a.key.clone());
                        test_run |= a.test;
                        if a.key.starts_with("f:") && !a.inbound && (a.last.starts_with("edit") || a.last.starts_with("write")) {
                            self.recent_edit = Some((a.key.clone(), ts));
                        }
                        if let Some(i) = idx {
                            self.sets[1].seed(i);
                        }
                        // The search trail: web pages in the order they were visited.
                        if a.key.starts_with("web:") && a.key != "web:search" && self.trail.last() != Some(&a.key) {
                            self.trail.push(a.key.clone());
                            if self.trail.len() > 40 {
                                self.trail.remove(0);
                            }
                        }
                    }
                    let me = idx.map(|i| Ref::Node(a.layer, i)).unwrap_or(Ref::More(a.layer));
                    // A screenshot lands: the faint line from its node to "you" lights up.
                    if a.key == "screenshot" && idx.is_some() {
                        self.push(Pulse::direct(me.clone(), Ref::You, ts, "", color));
                    }
                    if let Some(pat) = &a.pattern {
                        self.touch_sat(&a.key, pat, ts);
                    }
                    at.push(Some(me));
                }
                // Search patterns: Claude -> search tool -> pattern, then (once the result is in) on to each matched file that has a node.
                for (i, a) in acts.iter().enumerate() {
                    let (Some(pat), Some(tool_ref)) = (&a.pattern, at[i].clone()) else { continue };
                    let sat = Ref::Sat(format!("{}|{pat}", a.key));
                    if !self.sats.iter().any(|s| s.key() == format!("{}|{pat}", a.key)) {
                        continue;
                    }
                    let head = if agent == MAIN { Ref::Claude } else { Ref::Sub(agent.clone()) };
                    if !post {
                        self.push(Pulse::along(vec![head, tool_ref, sat], ts, one_line(pat, 14), color));
                        continue;
                    }
                    let mut hit = vec![];
                    for f in knowledge::result_files(&ev.data["tool_response"]).iter().take(40) {
                        let key = format!("f:{}", rel(f));
                        if let Some(j) = self.sets[1].nodes.iter().position(|n| n.key == key) {
                            if !hit.iter().any(|(k, _)| *k == key) {
                                hit.push((key, j));
                            }
                        }
                    }
                    for (key, j) in hit.iter().take(8) {
                        let name = basename(key.trim_start_matches("f:")).to_string();
                        self.push(Pulse::along(vec![head.clone(), tool_ref.clone(), sat.clone(), Ref::Node(Layer::Mid, *j)], ts, name, color));
                    }
                    if let Some(s) = self.sats.iter_mut().find(|s| s.key() == format!("{}|{pat}", a.key)) {
                        s.files = hit.into_iter().map(|(k, _)| k).collect();
                    }
                }
                for (i, steps) in build_paths(&agent, &acts, &lead) {
                    let a = &acts[i];
                    // A search pattern's path was drawn above.
                    if !post && a.pattern.is_some() {
                        continue;
                    }
                    let mut path: Vec<Ref> = vec![];
                    for st in &steps {
                        match st {
                            Step::Claude => path.push(Ref::Claude),
                            Step::Sub(id) => path.push(Ref::Sub(id.clone())),
                            Step::Act(j) => path.extend(at[*j].clone()),
                            Step::Key(k) => path.extend(self.sets[1].nodes.iter().position(|n| n.key == *k).map(|i| Ref::Node(Layer::Mid, i))),
                        }
                    }
                    if path.len() < 2 || at[i].is_none() {
                        continue;
                    }
                    if post {
                        // What came back: a token count flowing in to the agent, the way it went out.
                        if toks < 25 || !a.inbound && a.layer == Layer::Bot {
                            continue;
                        }
                        let tag = if toks >= 1000 { format!("~{:.1}k tok", toks as f64 / 1000.0) } else { format!("~{toks} tok") };
                        path.reverse();
                        self.push(Pulse::along(path, ts, tag, color));
                    } else {
                        if a.inbound {
                            path.reverse();
                        }
                        let p = Pulse::along(path, ts, a.tag.clone(), color);
                        self.push(if a.laser { p.laser() } else { p });
                    }
                }
                if post {
                    self.learn_leads(ev);
                }
                if !post {
                    // Lines that say where a change came from: read -> edit, and error -> fix.
                    for a in &acts {
                        let wrote = is_file_key(&a.key) && (a.laser || (a.key.starts_with("f:") && !a.inbound && (a.last.starts_with("edit") || a.last.starts_with("write"))));
                        if wrote {
                            self.on_edit(&a.key, ts);
                        }
                    }
                    for a in acts.iter().filter(|a| a.inbound && is_file_key(&a.key)) {
                        self.note_read(&a.key, ts);
                    }
                    // A test run with no file named belongs to the file Claude edited just before.
                    if test_run && !together.iter().any(|k| k.starts_with("f:")) {
                        if let Some((k, t)) = &self.recent_edit {
                            if ts - t < 180.0 {
                                together.push(k.clone());
                            }
                        }
                    }
                    together.dedup();
                    for i in 0..together.len() {
                        for j in i + 1..together.len() {
                            self.colink(&together[i], &together[j], ts);
                        }
                    }
                }
            }
            "PostToolUseFailure" => self.scar(ev, rel),
            _ => {}
        }
    }
}

fn fnv(s: &str) -> u64 {
    let mut h = 0xcbf29ce484222325u64;
    for b in s.bytes() {
        h = (h ^ b as u64).wrapping_mul(0x100000001b3);
    }
    h
}

/// 0..1 from a hash and a salt.
fn unit(h: u64, salt: u64) -> f64 {
    let x = (h ^ salt.wrapping_mul(0x9e3779b97f4a7c15)).wrapping_mul(0xff51afd7ed558ccd);
    ((x >> 40) & 0xffff) as f64 / 65535.0
}

/// The kind of a node, from its key: file, shell, web, connector ... Same kind drifts near each other.
fn kind_of(key: &str) -> &str {
    key.split(':').next().unwrap_or("")
}

impl LayerSet {
    /// Give the node in slot `i` its first spot, seeded from its name: near its kind's
    /// direction, spread loosely across the band, away from the others.
    fn seed(&mut self, i: usize) {
        if self.nodes[i].placed {
            return;
        }
        let key = self.nodes[i].key.clone();
        let (h, kh) = (fnv(&key), fnv(kind_of(&key)));
        let kind_angle = unit(kh, 1) * std::f64::consts::TAU;
        let mut best = ((0.0, 0.0), -1.0);
        for c in 0..8u64 {
            let ang = kind_angle + (unit(h, 2 + c * 2) - 0.5) * 2.4;
            let r = (BAND_MIN * BAND_MIN + (BAND_MAX * BAND_MAX - BAND_MIN * BAND_MIN) * unit(h, 3 + c * 2)).sqrt();
            let p = (r * ang.cos(), r * ang.sin());
            let gap = self.nodes.iter().enumerate().filter(|(j, n)| *j != i && n.placed).map(|(_, n)| dist(n.pos, p)).fold(f64::MAX, f64::min);
            if gap > best.1 {
                best = (p, gap);
            }
            if gap >= SEP * 1.4 {
                break;
            }
        }
        let n = &mut self.nodes[i];
        n.pos = best.0;
        n.vel = (0.0, 0.0);
        n.placed = true;
    }

    /// One slow, smooth physics step (dt seconds): frequently and recently used nodes drift in
    /// toward Claude, idle ones drift out, nodes push apart, same-kind nodes stay loosely near
    /// each other. Never closer than BAND_MIN, never past BAND_MAX.
    pub fn step(&mut self, dt: f64, now: f64) {
        let n = self.nodes.len();
        if n == 0 {
            return;
        }
        for i in 0..n {
            self.seed(i);
        }
        let maxc = self.nodes.iter().map(|x| x.count).max().unwrap_or(1).max(8) as f64;
        // Kind centres.
        let mut cen: std::collections::HashMap<&str, (f64, f64, f64)> = Default::default();
        for x in &self.nodes {
            let e = cen.entry(kind_of(&x.key)).or_default();
            e.0 += x.pos.0;
            e.1 += x.pos.1;
            e.2 += 1.0;
        }
        let mut want = vec![(0.0, 0.0); n];
        for i in 0..n {
            let x = &self.nodes[i];
            let r = (x.pos.0 * x.pos.0 + x.pos.1 * x.pos.1).sqrt().max(1e-6);
            let freq = ((x.count as f64).ln_1p() / (1.0 + maxc).ln()).min(1.0);
            let pull = freq * (1.0 - x.stale(now));
            let target = BAND_MAX - (BAND_MAX - BAND_MIN - 0.04) * pull;
            let radial = (target - r) * 0.05;
            let (mut vx, mut vz) = (x.pos.0 / r * radial, x.pos.1 / r * radial);
            // Soft push away from close neighbours.
            for j in 0..n {
                if j == i {
                    continue;
                }
                let (dx, dz) = (x.pos.0 - self.nodes[j].pos.0, x.pos.1 - self.nodes[j].pos.1);
                let d = (dx * dx + dz * dz).sqrt();
                if d < SEP {
                    let (nx, nz) = if d > 1e-6 { (dx / d, dz / d) } else { (1.0, 0.0) };
                    let k = 0.12 * (SEP - d) / SEP;
                    vx += nx * k;
                    vz += nz * k;
                }
            }
            // Loose cohesion with the same kind, only when far from its centre (so no tight blob).
            if let Some(c) = cen.get(kind_of(&x.key)).filter(|c| c.2 > 1.0) {
                let (cx, cz) = (c.0 / c.2, c.1 / c.2);
                let (dx, dz) = (cx - x.pos.0, cz - x.pos.1);
                let d = (dx * dx + dz * dz).sqrt();
                if d > 0.3 {
                    vx += dx / d * 0.01 * (d - 0.3);
                    vz += dz / d * 0.01 * (d - 0.3);
                }
            }
            want[i] = (vx, vz);
        }
        let blend = 1.0 - (-dt / 1.5).exp();
        for i in 0..n {
            let x = &mut self.nodes[i];
            x.vel.0 += (want[i].0 - x.vel.0) * blend;
            x.vel.1 += (want[i].1 - x.vel.1) * blend;
            let sp = (x.vel.0 * x.vel.0 + x.vel.1 * x.vel.1).sqrt();
            if sp > 0.06 {
                x.vel = (x.vel.0 / sp * 0.06, x.vel.1 / sp * 0.06);
            }
            x.pos.0 += x.vel.0 * dt;
            x.pos.1 += x.vel.1 * dt;
        }
        // Nothing overlaps: nudge close pairs apart a little each step, then keep to the band.
        for _ in 0..2 {
            for i in 0..n {
                for j in i + 1..n {
                    let (dx, dz) = (self.nodes[i].pos.0 - self.nodes[j].pos.0, self.nodes[i].pos.1 - self.nodes[j].pos.1);
                    let d = (dx * dx + dz * dz).sqrt();
                    if d < SEP_HARD {
                        let (nx, nz) = if d > 1e-6 { (dx / d, dz / d) } else { (1.0, 0.0) };
                        let m = ((SEP_HARD - d) / 2.0).min(0.01);
                        self.nodes[i].pos.0 += nx * m;
                        self.nodes[i].pos.1 += nz * m;
                        self.nodes[j].pos.0 -= nx * m;
                        self.nodes[j].pos.1 -= nz * m;
                    }
                }
            }
            for x in &mut self.nodes {
                let r = (x.pos.0 * x.pos.0 + x.pos.1 * x.pos.1).sqrt();
                if r < BAND_MIN || r > BAND_MAX {
                    let k = r.clamp(BAND_MIN, BAND_MAX) / r.max(1e-6);
                    x.pos = (x.pos.0 * k, x.pos.1 * k);
                }
            }
        }
    }
}

fn dist(a: (f64, f64), b: (f64, f64)) -> f64 {
    ((a.0 - b.0).powi(2) + (a.1 - b.1).powi(2)).sqrt()
}

/// Position on the prism (x, y up, z) of each layer's slot.
pub fn layer_y(l: Layer) -> f64 {
    match l {
        Layer::Top => 0.7,
        Layer::Mid => 0.0,
        Layer::Bot => -0.7,
    }
}

pub fn slot_pos(l: Layer, slot: usize) -> (f64, f64, f64) {
    // The user layer's handed-over nodes sit on an outer ring, turned a little off the middle ring.
    let (r, off) = if l == Layer::Bot { (0.76, 15f64.to_radians()) } else { (0.72, 0.0) };
    // The middle layer's "+N" node sits at the edge of the band, off to one side.
    if l == Layer::Mid && slot == MORE {
        return (0.9, layer_y(l), 0.0);
    }
    let slot = if slot == MORE { SLOTS - 1 } else { slot };
    let a = std::f64::consts::TAU * slot as f64 / SLOTS as f64 + off;
    (r * a.cos(), layer_y(l), r * a.sin())
}

/// How many user nodes ring the central "you" node.
pub const USER_NODES: usize = 6;

/// The user ring: small nodes around "you", where prompts start and replies land.
pub fn user_pos(i: usize) -> (f64, f64, f64) {
    let a = std::f64::consts::TAU * (i % USER_NODES) as f64 / USER_NODES as f64 + 0.3;
    (0.3 * a.cos(), layer_y(Layer::Bot) + height_offset(&format!("user{i}")), 0.3 * a.sin())
}

/// Distance between two layers, and how far a node may sit above or below its layer's plane
/// (15% of that gap), so the layers stay distinct but the nodes aren't all on one flat sheet.
pub const LAYER_GAP: f64 = 0.7;
pub const HEIGHT_SPREAD: f64 = 0.15 * LAYER_GAP;

/// A node's fixed height offset, seeded from its name so it never jumps.
pub fn height_offset(key: &str) -> f64 {
    (unit(fnv(key), 77) * 2.0 - 1.0) * HEIGHT_SPREAD
}

/// Where subagent number `k` (in start order) sits on the top face: the first
/// six on a hexagon around Claude, the next six on a larger one.
pub fn sub_pos(k: usize) -> (f64, f64, f64) {
    let k = k.min(11);
    let (ring, i) = (k / 6, k % 6);
    let r = if ring == 0 { 0.36 } else { 0.62 };
    let a = (i as f64 * 60.0 + if ring == 1 { 30.0 } else { 0.0 } - 90.0).to_radians();
    (r * a.cos(), layer_y(Layer::Top), r * a.sin())
}

impl Layers {
    pub fn point(&self, r: &Ref) -> (f64, f64, f64) {
        match r {
            Ref::Claude => (0.0, layer_y(Layer::Top), 0.0),
            Ref::Sub(id) => sub_pos(self.subs.iter().position(|s| s.id == *id).unwrap_or(0)),
            Ref::Node(l, i) => self.node_point(*l, *i),
            Ref::More(l) => slot_pos(*l, MORE),
            Ref::You => (0.0, layer_y(Layer::Bot), 0.0),
            Ref::User(i) => user_pos(*i),
            Ref::Sat(k) => self.sat_point(k),
        }
    }

    /// Where a node is drawn: middle-layer nodes wherever they have drifted to, the rest on their slot.
    pub fn node_point(&self, l: Layer, slot: usize) -> (f64, f64, f64) {
        let off = self.sets[l as usize].nodes.get(slot).map_or(0.0, |n| height_offset(&n.key));
        if l == Layer::Mid {
            if let Some(n) = self.sets[1].nodes.get(slot).filter(|n| n.placed) {
                return (n.pos.0, layer_y(l) + off, n.pos.1);
            }
        }
        let (x, y, z) = slot_pos(l, slot);
        (x, y + off, z)
    }

    /// Overall activity 0..1, for lighting a session in the fleet view.
    pub fn activity(&self, now: f64) -> f64 {
        let s: f64 = self.sets.iter().flat_map(|l| l.nodes.iter().chain(std::iter::once(&l.more))).map(|n| n.act(now)).sum();
        (s / 3.0).min(1.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn run(tool: &str, input: Value) -> Vec<(Layer, String, String)> {
        classify(tool, &input, "/w/proj", &|p| p.to_string()).into_iter().map(|a| (a.layer, a.label, a.last)).collect()
    }

    #[test]
    fn classifies() {
        let r = run("Bash", json!({"command": "git push origin main"}));
        assert_eq!(r, vec![(Layer::Mid, "proj".into(), "push main".into())]);
        // A new project is just a shell command now; nothing lands on Claude's layer.
        let r = run("Bash", json!({"command": "cd x && cargo new demo-cli"}));
        assert_eq!(r, vec![(Layer::Mid, "$ cargo".into(), "cargo new demo-cli".into())]);
        // The body of a heredoc is not a list of commands.
        let h = run("Bash", json!({"command": "python3 - <<'EOF'\ndef f():\n    global x\nsed -i s/a/b/ y.rs\nEOF"}));
        assert_eq!(h, vec![(Layer::Mid, "$ python3".into(), "python3 - <<'EOF'".into())]);
        assert_eq!(run("WebFetch", json!({"url": "https://docs.rs/ratatui/x"}))[0].1, "docs.rs");
        assert_eq!(run("mcp__Gmail__search_threads", json!({}))[0].1, "search_threads");
        let f = run("Bash", json!({"command": "cargo test tests/auth_test.rs"}));
        assert_eq!(f, vec![(Layer::Mid, "$ cargo".into(), "cargo test tests/auth_test.rs".into()), (Layer::Mid, "auth_test.rs".into(), "cargo auth_test.rs".into())]);
        // A file Claude creates is one local-file node in the middle ring.
        let w = run("Write", json!({"file_path": "a/b.rs", "content": "x\ny\n"}));
        assert_eq!(w, vec![(Layer::Mid, "b.rs".into(), "write +2".into())]);
        // Things handed over sit on the user layer.
        assert_eq!(run("SendUserFile", json!({"files": ["/x/report.md"]}))[0].0, Layer::Bot);
        assert_eq!(run("mcp__playwright__browser_take_screenshot", json!({}))[1].0, Layer::Bot);
        let a = run("mcp__claude-artifacts__publish_version", json!({"title": "Auth flow"}));
        assert!(a.iter().any(|x| x.0 == Layer::Bot && x.1 == "Auth flow") && a.iter().any(|x| x.0 == Layer::Mid));
        assert!(run("Edit", json!({"file_path": "a.rs", "old_string": "a", "new_string": "b"})).iter().all(|x| x.0 == Layer::Mid));
    }

    #[test]
    fn caps_and_folds() {
        let mut l = LayerSet::default();
        for i in 0..50 {
            l.touch(&format!("k{i}"), "n", "x".into(), i as f64, 0, &Ref::Claude, CAP_MID);
        }
        assert_eq!(l.nodes.len(), CAP_MID);
        assert_eq!(l.folded(), 10);
        assert!(l.touch("k0", "n", "x".into(), 60.0, 0, &Ref::Claude, CAP_MID).is_none());
    }

    #[test]
    fn nodes_scatter_drift_and_never_overlap() {
        let mut l = LayerSet::default();
        for i in 0..40 {
            l.touch(&format!("f:src/file{i}.rs"), "n", "x".into(), 0.0, 0, &Ref::Claude, CAP_MID);
            l.seed(i);
        }
        // Claude uses one node all the time; the rest sit idle.
        let mut now = 0.0;
        while now < 1800.0 {
            now += 0.25;
            if (now as i64) % 3 == 0 {
                l.nodes[0].fire(now, 0.8);
            }
            l.step(0.25, now);
            for n in &l.nodes {
                let r = (n.pos.0.powi(2) + n.pos.1.powi(2)).sqrt();
                assert!(r >= BAND_MIN - 1e-9 && r <= BAND_MAX + 1e-9, "left the band: {r}");
            }
        }
        let r = |i: usize| (l.nodes[i].pos.0.powi(2) + l.nodes[i].pos.1.powi(2)).sqrt();
        assert!(r(0) < r(1) && r(0) < BAND_MIN + 0.12, "busy node should hug Claude: {} vs {}", r(0), r(1));
        let mut min = f64::MAX;
        for i in 0..40 {
            for j in i + 1..40 {
                min = min.min(dist(l.nodes[i].pos, l.nodes[j].pos));
            }
        }
        assert!(min > 0.05, "nodes overlap: {min}");
    }

    #[test]
    fn same_name_seeds_the_same_spot() {
        let mk = || {
            let mut l = LayerSet::default();
            l.touch("f:a.rs", "a", "x".into(), 0.0, 0, &Ref::Claude, CAP_MID);
            l.seed(0);
            l.nodes[0].pos
        };
        assert_eq!(mk(), mk());
    }

    fn acts(tool: &str, input: Value) -> Vec<Act> {
        classify(tool, &input, "/w/proj", &|p| p.to_string())
    }

    /// The paths of a call as readable names: "Claude > $ cargo > auth_test.rs".
    fn named(agent: &str, tool: &str, input: Value, lead: &[&str]) -> Vec<String> {
        let a = acts(tool, input);
        let lead: Vec<String> = lead.iter().map(|s| s.to_string()).collect();
        build_paths(agent, &a, &lead)
            .into_iter()
            .map(|(_, p)| {
                p.iter()
                    .map(|s| match s {
                        Step::Claude => "Claude".to_string(),
                        Step::Sub(id) => format!("sub:{id}"),
                        Step::Act(j) => a[*j].label.clone(),
                        Step::Key(k) => k.clone(),
                    })
                    .collect::<Vec<_>>()
                    .join(" > ")
            })
            .collect()
    }

    #[test]
    fn paths_follow_only_what_the_action_passed_through() {
        // A command that names a file: Claude, the command, the file.
        assert_eq!(named(MAIN, "Bash", json!({"command": "cargo test tests/auth_test.rs"}), &[]), ["Claude > $ cargo > auth_test.rs"]);
        // Two commands, each with its own file: each file hangs off its own command.
        assert_eq!(
            named(MAIN, "Bash", json!({"command": "cat a.rs && cargo build b.rs"}), &[]),
            ["Claude > $ cat > a.rs", "Claude > $ cargo > b.rs"]
        );
        // The same inside a subagent goes through its corner.
        assert_eq!(named("ag1", "Bash", json!({"command": "cargo test x.rs"}), &[]), ["Claude > sub:ag1 > $ cargo > x.rs"]);
        // No invented hops: a bare command, a plain read, a push, a search stay single steps.
        assert_eq!(named(MAIN, "Bash", json!({"command": "cargo build"}), &[]), ["Claude > $ cargo"]);
        assert_eq!(named("ag1", "Read", json!({"file_path": "a.rs"}), &[]), ["sub:ag1 > a.rs"]);
        assert_eq!(named(MAIN, "Bash", json!({"command": "git push origin main"}), &[]), ["Claude > proj"]);
        assert_eq!(named(MAIN, "mcp__Gmail__search_threads", json!({"query": "x"}), &[]), ["Claude > search_threads"]);
        // A connector tool that names a repo or a page in its input.
        assert_eq!(
            named(MAIN, "mcp__github__get_file_contents", json!({"owner": "acme", "repo": "api", "path": "a.rs"}), &[]),
            ["Claude > get_file_contents > api"]
        );
        assert_eq!(named(MAIN, "mcp__notion__fetch", json!({"url": "https://www.notion.so/x"}), &[]), ["Claude > fetch > notion.so"]);
        assert_eq!(
            named("ag1", "mcp__github__list_pull_requests", json!({"repo": "acme/api"}), &[]),
            ["Claude > sub:ag1 > list_pull_requests > api"]
        );
        // A page reached from a search result, then from that page.
        let url = json!({"url": "https://b.com/p"});
        assert_eq!(named(MAIN, "WebFetch", url.clone(), &[]), ["Claude > b.com"]);
        assert_eq!(named(MAIN, "WebFetch", url.clone(), &["web:search"]), ["Claude > web:search > b.com"]);
        assert_eq!(named(MAIN, "WebFetch", url.clone(), &["web:search", "web:a.com"]), ["Claude > web:search > web:a.com > b.com"]);
        // Never more than four nodes: the oldest stop on the way goes first.
        assert_eq!(named("ag1", "WebFetch", url, &["web:search", "web:a.com"]), ["Claude > sub:ag1 > web:a.com > b.com"]);
    }

    fn ev(ts: f64, kind: &str, agent: Option<&str>, tool: &str, input: Value, resp: Value) -> Event {
        let mut d = json!({"hook_event_name": kind, "tool_name": tool, "tool_input": input, "tool_response": resp, "cwd": "/w/proj"});
        if let Some(a) = agent {
            d["agent_id"] = json!(a);
        }
        Event::new(ts, d)
    }

    fn hops(ly: &Layers, tag: &str) -> Vec<usize> {
        ly.pulses.iter().filter(|p| p.tag == tag).map(|p| p.via.len()).collect()
    }

    #[test]
    fn lights_hop_one_node_at_a_time_and_light_the_nodes() {
        let rel = |p: &str| p.to_string();
        let mut ly = Layers::default();
        let call = |ly: &mut Layers, t: f64, tool: &str, input: Value, resp: Value| {
            ly.apply(&ev(t, "PreToolUse", None, tool, input.clone(), json!(null)), &rel, 0);
            ly.apply(&ev(t + 0.1, "PostToolUse", None, tool, input, resp), &rel, 0);
        };
        call(&mut ly, 1.0, "Bash", json!({"command": "cargo test tests/a.rs"}), json!("ok ".repeat(100)));
        // Out: Claude > cargo > a.rs (one via). Back: the same way in reverse.
        let out = ly.pulses.iter().find(|p| p.tag == "a.rs").unwrap();
        assert_eq!((out.from.clone(), out.via.len()), (Ref::Claude, 1));
        let back = ly.pulses.iter().find(|p| p.tag.ends_with("tok")).unwrap();
        assert_eq!(back.to, Ref::Claude);
        assert_eq!(back.from, out.to);
        // The light moves along one hop at a time, pausing at the node.
        let (start, hop) = (out.start, HOP_SECONDS);
        let l = out.leg(start + 0.2).unwrap();
        assert!((l.from, l.to, l.curved) == (&Ref::Claude, &out.via[0], true) && l.t < 1.0 && l.dwell == 0.0);
        let l = out.leg(start + hop * 0.9).unwrap();
        assert!(l.t == 1.0 && l.dwell > 0.0 && l.to == &out.via[0]);
        let l = out.leg(start + hop * 1.2).unwrap();
        assert_eq!((l.from, l.to), (&out.via[0], &out.to));
        assert!(out.leg(start + out.seconds() + 0.01).is_none());
        // The node it passes through pulses without counting a use.
        let (cargo_uses, before) = (ly.sets[1].nodes[0].count, ly.sets[1].nodes[0].act(start + 0.2));
        ly.tick(start + hop * 0.8);
        assert_eq!(ly.sets[1].nodes[0].count, cargo_uses);
        assert!(ly.sets[1].nodes[0].act(start + hop * 0.8) > before);
        // A one-step call stays one straight line.
        call(&mut ly, 5.0, "Read", json!({"file_path": "z.rs"}), json!("x".repeat(400)));
        assert_eq!(hops(&ly, "z.rs"), [0]);
        assert!(ly.pulses.iter().find(|p| p.tag == "z.rs").unwrap().leg(5.3).is_some_and(|l| !l.curved));
    }

    #[test]
    fn a_page_only_follows_a_search_when_its_address_was_in_the_results() {
        let rel = |p: &str| p.to_string();
        let mut ly = Layers::default();
        let call = |ly: &mut Layers, t: f64, tool: &str, input: Value, resp: Value| {
            ly.apply(&ev(t, "PreToolUse", None, tool, input.clone(), json!(null)), &rel, 0);
            ly.apply(&ev(t + 0.1, "PostToolUse", None, tool, input, resp), &rel, 0);
        };
        call(&mut ly, 1.0, "WebSearch", json!({"query": "jwt"}), json!({"results": [{"content": [{"title": "A", "url": "https://a.com/x"}]}]}));
        // A page the search did not list: a plain one-step fetch.
        call(&mut ly, 2.0, "WebFetch", json!({"url": "https://z.org/"}), json!("nothing"));
        assert_eq!(hops(&ly, "z.org"), [0]);
        // A listed page goes through the search node.
        call(&mut ly, 3.0, "WebFetch", json!({"url": "https://a.com/x"}), json!("see (https://c.dev/doc), and https://a.com/y"));
        let p = ly.pulses.iter().rev().find(|p| p.tag == "a.com").unwrap();
        assert_eq!(p.via.len(), 1);
        // A link inside that page goes search > a.com > c.dev (a link to its own site doesn't count).
        call(&mut ly, 4.0, "WebFetch", json!({"url": "https://c.dev/doc"}), json!("x"));
        assert_eq!(ly.pulses.iter().rev().find(|p| p.tag == "c.dev").unwrap().via.len(), 2);
        call(&mut ly, 5.0, "WebFetch", json!({"url": "https://a.com/y"}), json!("x"));
        assert_eq!(ly.pulses.iter().rev().find(|p| p.tag == "a.com").unwrap().via.len(), 0);
        // The trail lists the pages in the order they were fetched, once each in a row.
        assert_eq!(ly.trail, ["web:z.org", "web:a.com", "web:c.dev", "web:a.com"]);
    }

    #[test]
    fn failures_scar_the_command_and_fade() {
        let rel = |p: &str| p.to_string();
        let mut ly = Layers::default();
        let input = json!({"command": "cargo test tests/a.rs"});
        ly.apply(&ev(1.0, "PreToolUse", None, "Bash", input.clone(), json!(null)), &rel, 0);
        let mut fail = ev(2.0, "PostToolUseFailure", None, "Bash", input, json!(null));
        fail.data["error"] = json!("\nerror[E0308]: mismatched types\n  --> src/a.rs");
        ly.apply(&fail, &rel, 0);
        let cargo = &ly.sets[1].nodes[0];
        assert_eq!(cargo.scar.as_ref().map(|s| s.1.as_str()), Some("error[E0308]: mismatched types"));
        // The file it named isn't the thing that failed.
        assert!(ly.sets[1].nodes[1].scar.is_none());
        assert!((cargo.scar_level(2.0) - 1.0).abs() < 1e-9);
        assert!((cargo.scar_level(2.0 + SCAR_SECONDS / 2.0) - 0.5).abs() < 1e-9);
        assert_eq!(cargo.scar_level(2.0 + SCAR_SECONDS + 1.0), 0.0);
        // An edit that fails scars its file. An interrupt scars nothing.
        let e = json!({"file_path": "b.rs", "old_string": "a", "new_string": "b"});
        ly.apply(&ev(3.0, "PreToolUse", None, "Edit", e.clone(), json!(null)), &rel, 0);
        ly.apply(&ev(4.0, "PostToolUseFailure", None, "Edit", e.clone(), json!("String to replace not found")), &rel, 0);
        assert!(ly.sets[1].nodes[2].scar.as_ref().is_some_and(|s| s.1.starts_with("String to replace")));
        let mut brk = ev(5.0, "PostToolUseFailure", None, "Bash", json!({"command": "cargo build"}), json!(null));
        brk.data["is_interrupt"] = json!(true);
        ly.apply(&ev(4.9, "PreToolUse", None, "Bash", json!({"command": "cargo build"}), json!(null)), &rel, 0);
        ly.apply(&brk, &rel, 0);
        assert!(ly.sets[1].nodes[0].scar.as_ref().is_some_and(|s| s.0 == 2.0));
    }

    #[test]
    fn your_intent_lives_on_the_you_layer() {
        let rel = |p: &str| p.to_string();
        // CLAUDE.md, DESIGN.md, PLAN.md and plan-mode files are not among what Claude uses.
        for f in ["CLAUDE.md", "docs/design.md", "/w/proj/PLAN.md", "/root/.claude/plans/fizzy-owl.md"] {
            let a = run("Read", json!({"file_path": f}));
            assert_eq!(a[0].0, Layer::Bot, "{f}");
        }
        assert_eq!(run("Read", json!({"file_path": "README.md"}))[0].0, Layer::Mid);
        // Named on a command line, still yours.
        assert_eq!(run("Bash", json!({"command": "cat CLAUDE.md"})).iter().filter(|a| a.0 == Layer::Bot).count(), 1);
        let mut ly = Layers::default();
        let go = |ly: &mut Layers, t: f64, tool: &str, input: Value| ly.apply(&ev(t, "PreToolUse", None, tool, input, json!(null)), &rel, 0);
        // Reading it sends a wave up to Claude; editing it sends a laser down.
        go(&mut ly, 1.0, "Read", json!({"file_path": "CLAUDE.md"}));
        go(&mut ly, 2.0, "Edit", json!({"file_path": "CLAUDE.md", "old_string": "a", "new_string": "b\nc"}));
        let (read, edit) = (&ly.pulses[0], &ly.pulses[1]);
        assert!(!read.laser && read.from == Ref::Node(Layer::Bot, 0) && read.to == Ref::Claude);
        assert!(edit.laser && edit.from == Ref::Claude && edit.to == Ref::Node(Layer::Bot, 0));
        assert!(ly.sets[1].nodes.is_empty());
        assert_eq!(ly.sets[2].nodes[0].label, "CLAUDE.md");
        assert_eq!(ly.sets[2].nodes[0].hist.len(), 2);
        // The todo list: one node whose label shows progress, a laser each time it is written.
        let todos = |done: usize| json!({"todos": (0..7).map(|i| json!({"content": "x", "status": if i < done { "completed" } else { "pending" }})).collect::<Vec<_>>()});
        go(&mut ly, 3.0, "TodoWrite", todos(3));
        go(&mut ly, 4.0, "TodoWrite", todos(4));
        let todo = ly.sets[2].nodes.iter().find(|n| n.key == "intent:todo").unwrap();
        assert_eq!((todo.label.as_str(), todo.count), ("todo 4/7", 2));
        assert!(ly.pulses.iter().rev().take(2).all(|p| p.laser));
        go(&mut ly, 5.0, "ExitPlanMode", json!({"plan": "1. do it"}));
        assert!(ly.sets[2].nodes.iter().any(|n| n.key == "intent:plan"));
        // Heights: a small seeded offset (at most 15% of the layer gap), the same every time.
        let ys: Vec<f64> = (0..ly.sets[2].nodes.len()).map(|i| ly.node_point(Layer::Bot, i).1 - layer_y(Layer::Bot)).collect();
        assert!(ys.iter().all(|y| y.abs() <= HEIGHT_SPREAD + 1e-9) && ys.iter().any(|y| y.abs() > 0.01));
        assert_eq!(height_offset("a.rs"), height_offset("a.rs"));
        assert!((0..USER_NODES).all(|i| (user_pos(i).1 - layer_y(Layer::Bot)).abs() <= HEIGHT_SPREAD + 1e-9));
    }

    fn go(ly: &mut Layers, t: f64, kind: &str, tool: &str, input: Value, resp: Value) {
        ly.apply(&ev(t, kind, None, tool, input, resp), &|p| p.to_string(), 0);
    }
    fn read(ly: &mut Layers, t: f64, f: &str) {
        go(ly, t, "PreToolUse", "Read", json!({"file_path": f}), json!(null));
    }
    fn edit(ly: &mut Layers, t: f64, f: &str) {
        go(ly, t, "PreToolUse", "Edit", json!({"file_path": f, "old_string": "a", "new_string": "b"}), json!(null));
    }
    fn lines(ly: &Layers, kind: TraceKind) -> Vec<(String, String)> {
        ly.traces.iter().filter(|t| t.kind == kind).map(|t| (t.from.clone(), t.to.clone())).collect()
    }

    #[test]
    fn an_edit_links_back_to_the_files_read_in_the_two_minutes_before() {
        let mut ly = Layers::default();
        read(&mut ly, 0.0, "old.rs");
        read(&mut ly, 100.0, "a.rs");
        read(&mut ly, 150.0, "b.rs");
        edit(&mut ly, 160.0, "c.rs");
        // a.rs and b.rs are within 2 minutes; old.rs (160 s ago) is not.
        assert_eq!(lines(&ly, TraceKind::ReadEdit), [("f:b.rs".into(), "f:c.rs".into()), ("f:a.rs".into(), "f:c.rs".into())]);
        // Reads after the edit don't point at it, and a file read then edited gets no line to itself.
        read(&mut ly, 170.0, "later.rs");
        edit(&mut ly, 175.0, "a.rs");
        assert!(!lines(&ly, TraceKind::ReadEdit).contains(&("f:later.rs".into(), "f:c.rs".into())));
        assert!(!lines(&ly, TraceKind::ReadEdit).iter().any(|(f, t)| f == t));
        // Nothing read, nothing drawn: an edit with no reads in the window makes no line.
        let mut quiet = Layers::default();
        edit(&mut quiet, 10.0, "x.rs");
        assert!(quiet.traces.is_empty());
        // A command that merely names a file reads it too; a slow light runs along a new line, and it fades with time.
        let mut b = Layers::default();
        go(&mut b, 1.0, "PreToolUse", "Bash", json!({"command": "cat notes.md"}), json!(null));
        edit(&mut b, 5.0, "y.rs");
        let t = &b.traces[0];
        assert_eq!((t.from.as_str(), t.to.as_str()), ("f:notes.md", "f:y.rs"));
        assert!(t.light(5.0).is_some_and(|u| u < 0.01) && t.light(7.0).is_some_and(|u| (u - 0.5).abs() < 0.01) && t.light(5.0 + TRACE_TRAVEL + 0.1).is_none());
        assert!(TRACE_TRAVEL > PULSE_SECONDS * 2.0, "slower than a tool path");
        assert!(t.strength(5.0) > t.strength(15.0) && t.strength(5.0 + TRACE_SECONDS) == 0.0);
        b.tick(5.0 + TRACE_SECONDS + 1.0);
        assert!(b.traces.is_empty());
    }

    #[test]
    fn a_failed_command_links_to_the_edits_that_fix_it() {
        let mut ly = Layers::default();
        let cmd = json!({"command": "cargo test  auth"});
        // Edits before any failure are not fixes.
        edit(&mut ly, 1.0, "early.rs");
        go(&mut ly, 2.0, "PreToolUse", "Bash", cmd.clone(), json!(null));
        go(&mut ly, 3.0, "PostToolUseFailure", "Bash", cmd.clone(), json!({"error": "1 test failed"}));
        assert!(lines(&ly, TraceKind::Fix).is_empty());
        // Edits after it fails, before it runs again: red lines from the command's node to each file.
        edit(&mut ly, 10.0, "token.rs");
        edit(&mut ly, 12.0, "login.rs");
        assert_eq!(lines(&ly, TraceKind::Fix), [("sh:cargo".into(), "f:token.rs".into()), ("sh:cargo".into(), "f:login.rs".into())]);
        assert!(ly.traces.iter().filter(|t| t.kind == TraceKind::Fix).all(|t| t.resolved.is_none() && t.green(13.0) == 0.0 && t.strength(13.0) > 0.9));
        // A different command running doesn't count as the re-run.
        go(&mut ly, 14.0, "PreToolUse", "Bash", json!({"command": "cargo build"}), json!(null));
        go(&mut ly, 15.0, "PostToolUse", "Bash", json!({"command": "cargo build"}), json!("ok"));
        assert!(ly.traces.iter().all(|t| t.resolved.is_none()));
        // The same command (whitespace aside) runs again and passes: green flash, then it fades away.
        go(&mut ly, 20.0, "PreToolUse", "Bash", json!({"command": "cargo test auth"}), json!(null));
        // An edit now, while the re-run is in flight, is no longer a fix for the old failure.
        edit(&mut ly, 20.5, "other.rs");
        assert_eq!(lines(&ly, TraceKind::Fix).len(), 2);
        go(&mut ly, 21.0, "PostToolUse", "Bash", json!({"command": "cargo test auth"}), json!("ok"));
        let t = ly.traces.iter().find(|t| t.kind == TraceKind::Fix).unwrap();
        assert_eq!(t.resolved, Some(21.0));
        assert!(t.green(21.0) == 1.0 && t.green(21.0 + FIX_GREEN + 0.1) == 0.0);
        assert!(t.strength(22.0) > 0.0 && t.strength(21.0 + FIX_FADE + 0.1) == 0.0);
        ly.tick(21.0 + FIX_FADE + 1.0);
        assert!(lines(&ly, TraceKind::Fix).is_empty());
        // If the re-run fails again the lines stay red, and later edits link to the new failure.
        let mut again = Layers::default();
        go(&mut again, 1.0, "PostToolUseFailure", "Bash", cmd.clone(), json!("boom"));
        edit(&mut again, 2.0, "a.rs");
        go(&mut again, 3.0, "PreToolUse", "Bash", cmd.clone(), json!(null));
        go(&mut again, 4.0, "PostToolUseFailure", "Bash", cmd.clone(), json!("boom"));
        edit(&mut again, 5.0, "b.rs");
        assert!(again.traces.iter().all(|t| t.resolved.is_none()));
        assert_eq!(lines(&again, TraceKind::Fix), [("sh:cargo".into(), "f:a.rs".into()), ("sh:cargo".into(), "f:b.rs".into())]);
        // An interrupt is not a failure.
        let mut brk = Layers::default();
        let mut e = ev(1.0, "PostToolUseFailure", None, "Bash", cmd, json!(null));
        e.data["is_interrupt"] = json!(true);
        brk.apply(&e, &|p| p.to_string(), 0);
        edit(&mut brk, 2.0, "a.rs");
        assert!(brk.traces.is_empty());
    }

    #[test]
    fn search_patterns_are_satellites_of_their_tool() {
        let mut ly = Layers::default();
        read(&mut ly, 0.0, "src/a.rs");
        read(&mut ly, 0.5, "src/b.rs");
        let grep = |ly: &mut Layers, t: f64, pat: &str, hits: &[&str]| {
            go(ly, t, "PreToolUse", "Grep", json!({"pattern": pat}), json!(null));
            go(ly, t + 0.2, "PostToolUse", "Grep", json!({"pattern": pat}), json!({"filenames": hits}));
        };
        // Hidden until used: nothing exists before the first pattern.
        assert!(ly.sats.is_empty());
        grep(&mut ly, 1.0, "fn refresh_token_rotation_v2", &["src/a.rs", "src/b.rs", "src/never_read.rs"]);
        assert_eq!(ly.sats.len(), 1);
        assert_eq!(ly.sats[0].label.chars().count(), 16);
        assert!(ly.sats[0].label.ends_with('…') && ly.sats[0].label.starts_with("fn refresh_"));
        // Claude -> Grep -> pattern when it runs, and on to each matched file that has a node (not the unread one).
        let mine: Vec<&Pulse> = ly.pulses.iter().filter(|p| p.laser == false && matches!(p.to, Ref::Sat(_)) || (p.via.len() == 2)).collect();
        let to_pat = mine.iter().find(|p| matches!(p.to, Ref::Sat(_))).unwrap();
        assert_eq!((to_pat.from.clone(), to_pat.via.len()), (Ref::Claude, 1));
        let to_files: Vec<&&Pulse> = mine.iter().filter(|p| p.via.len() == 2).collect();
        assert_eq!(to_files.len(), 2, "only files that have a node");
        assert!(to_files.iter().all(|p| p.from == Ref::Claude && matches!(p.via[1], Ref::Sat(_)) && matches!(p.to, Ref::Node(Layer::Mid, _))));
        assert_eq!(ly.sats[0].files, ["f:src/a.rs", "f:src/b.rs"]);
        // The satellite sits next to its tool's node, never on it.
        let tool = ly.sets[1].nodes.iter().position(|n| n.key == "find:Grep").unwrap();
        let (tp, sp) = (ly.node_point(Layer::Mid, tool), ly.sat_point(&ly.sats[0].key()));
        let d = ((tp.0 - sp.0).powi(2) + (tp.2 - sp.2).powi(2)).sqrt();
        assert!((d - SAT_R).abs() < 1e-9);
        // The same pattern again is the same satellite; Glob patterns cluster around the Glob node instead.
        grep(&mut ly, 5.0, "fn refresh_token_rotation_v2", &[]);
        assert_eq!((ly.sats.len(), ly.sats[0].count), (1, 2));
        go(&mut ly, 6.0, "PreToolUse", "Glob", json!({"pattern": "**/*.rs"}), json!(null));
        assert_eq!(ly.sats[1].tool, "find:Glob");
        // Up to 8 around a tool, each on its own spot; the rest are counted in "+N".
        for k in 0..10 {
            grep(&mut ly, 10.0 + k as f64, &format!("pat{k}"), &[]);
        }
        let shown: Vec<usize> = ly.sats.iter().filter(|s| s.tool == "find:Grep").filter_map(|s| s.slot).collect();
        let mut uniq = shown.clone();
        uniq.sort();
        uniq.dedup();
        assert_eq!((shown.len(), uniq.len()), (SAT_MAX, SAT_MAX));
        assert_eq!(ly.sat_more("find:Grep", 20.0), 3);
        // The one-minute rule: a pattern not used for a minute fades, then goes; its spot is free again.
        let first = &ly.sats[0];
        assert!(first.fade(first.last_ts + 30.0) == 1.0 && first.fade(first.last_ts + 50.0) < 1.0 && first.fade(first.last_ts + SAT_SECONDS) == 0.0);
        ly.tick(5.0 + SAT_SECONDS + 1.0);
        assert!(!ly.sats.iter().any(|s| s.pattern == "fn refresh_token_rotation_v2"));
        ly.tick(200.0);
        assert!(ly.sats.is_empty());
    }

    #[test]
    fn a_screenshot_lights_its_line_to_you() {
        let mut ly = Layers::default();
        go(&mut ly, 1.0, "PreToolUse", "mcp__playwright__browser_take_screenshot", json!({}), json!(null));
        let shot = ly.sets[2].nodes.iter().position(|n| n.key == "screenshot").unwrap();
        let p = ly.pulses.iter().find(|p| p.to == Ref::You).expect("a light from the screenshot node to you");
        assert_eq!(p.from, Ref::Node(Layer::Bot, shot));
        // The node glows when it lands and fades with time, and so does the line drawn from that.
        let n = &ly.sets[2].nodes[shot];
        assert!(n.act(1.0) > 0.7 && n.act(10.0) < 0.2 && n.glow(1.0) > n.glow(600.0));
    }

    #[test]
    fn co_use_links_grow_and_fade() {
        let mut ly = Layers::default();
        ly.colink("f:a.rs", "sh:cargo", 0.0);
        let first = ly.links[0].strength(0.0);
        ly.colink("sh:cargo", "f:a.rs", 1.0);
        assert_eq!(ly.links.len(), 1);
        assert!(ly.links[0].strength(1.0) > first);
        assert!(ly.links[0].strength(LINK_HALF + 1.0) < ly.links[0].strength(1.0) * 0.6);
    }
}
