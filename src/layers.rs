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
    /// Middle layer: position in the layer's plane (x, z) and the velocity it drifts at.
    pub pos: (f64, f64),
    vel: (f64, f64),
    placed: bool,
}

pub const HIST: usize = 5;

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
}

#[derive(Clone, Debug)]
pub struct Pulse {
    pub from: Ref,
    pub to: Ref,
    pub start: f64,
    pub tag: String,
    pub color: usize,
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
}

fn act(layer: Layer, key: impl Into<String>, label: impl Into<String>, last: impl Into<String>, tag: impl Into<String>, inbound: bool) -> Act {
    Act { layer, key: key.into(), label: label.into(), last: last.into(), tag: tag.into(), inbound, test: false }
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

fn bash_acts(cmd: &str, cwd: &str, rel: &dyn Fn(&str) -> String) -> Vec<Act> {    let mut out = vec![];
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
        for t in toks.iter().skip(1).filter_map(|t| file_arg(t)).take(3) {
            let path = rel(&t);
            let name = basename(&path).to_string();
            out.push(act(Layer::Mid, format!("f:{path}"), name.clone(), format!("{prog} {name}"), name, reads));
        }
    }
    if cmd.to_lowercase().contains("screenshot") {
        out.push(act(Layer::Bot, "screenshot", "screenshots", "screenshot", "png", false));
    }
    out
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
                out.push(act(Layer::Mid, format!("f:{path}"), name.clone(), "read", name, true));
            } else {
                // Files Claude creates are local files like any other: one node.
                let (p, m) = knowledge::diff_counts(tool, input);
                let last = if tool == "Write" { format!("write +{p}") } else { format!("edit +{p} −{m}") };
                out.push(act(Layer::Mid, format!("f:{path}"), name.clone(), last, format!("+{p} −{m}"), false));
            }
        }
        "Grep" | "Glob" => out.push(act(Layer::Mid, format!("find:{tool}"), tool.to_lowercase(), format!("{} {}", tool.to_lowercase(), one_line(s("pattern"), 20)), one_line(s("pattern"), 14), true)),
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
        self.pulses.retain(|p| now - p.start < PULSE_SECONDS && now >= p.start);
        self.links.retain(|l| l.strength(now) > 0.02 || now < l.lt);
        let dt = match self.stepped {
            Some(t) if now >= t => (now - t).min(0.5),
            _ => 0.0,
        };
        self.stepped = Some(now);
        if dt > 0.0 {
            self.sets[1].step(dt, now);
        }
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
                self.push(Pulse { from: Ref::Claude, to: Ref::Sub(agent.clone()), start: ts, tag: one_line(&self.subs[i].kind.clone(), 12), color });
            }
            k @ ("PreToolUse" | "PostToolUse") => {
                let post = k == "PostToolUse";
                let cwd = ev.str("cwd").unwrap_or("").to_string();
                let acts = classify(ev.tool(), ev.input(), &cwd, rel);
                if acts.is_empty() {
                    return;
                }
                let origin = self.origin(&agent, kind, ts);
                // Roughly four characters a token.
                let toks = event::text_of(&ev.data["tool_response"]).len() / 4;
                // Nodes this one action touches in the middle layer, to tie together.
                let mut together: Vec<String> = vec![];
                let mut test_run = false;
                for a in acts {
                    if post {
                        // What came back: a token count flowing in to the agent.
                        if toks < 25 || !a.inbound && a.layer == Layer::Bot {
                            continue;
                        }
                        let Some(i) = self.sets[a.layer as usize].nodes.iter().position(|n| n.key == a.key) else { continue };
                        let tag = if toks >= 1000 { format!("~{:.1}k tok", toks as f64 / 1000.0) } else { format!("~{toks} tok") };
                        self.push(Pulse { from: Ref::Node(a.layer, i), to: origin.clone(), start: ts, tag, color });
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
                    }
                    let node = idx.map(|i| Ref::Node(a.layer, i)).unwrap_or(Ref::More(a.layer));
                    let (from, to) = if a.inbound { (node, origin.clone()) } else { (origin.clone(), node) };
                    self.push(Pulse { from, to, start: ts, tag: a.tag, color });
                }
                if !post {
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
    (0.3 * a.cos(), layer_y(Layer::Bot), 0.3 * a.sin())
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
        }
    }

    /// Where a node is drawn: middle-layer nodes wherever they have drifted to, the rest on their slot.
    pub fn node_point(&self, l: Layer, slot: usize) -> (f64, f64, f64) {
        if l == Layer::Mid {
            if let Some(n) = self.sets[1].nodes.get(slot).filter(|n| n.placed) {
                return (n.pos.0, layer_y(l), n.pos.1);
            }
        }
        slot_pos(l, slot)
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
