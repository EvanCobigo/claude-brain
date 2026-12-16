//! The three layers of the prism, built only from what the hooks send.
//!
//!   top    Claude: the things it makes (text, screenshots, artifacts, new files and projects)
//!   middle outside services: GitHub repos, MCP connectors, skills, web fetches and searches
//!   bottom local: files read or edited, shell commands, messages and files sent to the user
//!
//! Nodes merge repeat uses, each layer holds at most CAP nodes and folds the
//! rest into a "+N" node. Subagents become the corners of a hexagon on the top face.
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
/// Real nodes per layer; slot 11 is the "+N" node.
pub const CAP: usize = 11;
pub const SLOTS: usize = 12;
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
    fn touch(&mut self, key: &str, label: &str, last: String, ts: f64, color: usize, via: &Ref) -> Option<usize> {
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
        if self.nodes.len() < CAP {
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
    known: HashSet<String>,
    /// Subagents that have stopped, so their corners can be reused.
    pub finished: HashSet<String>,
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
}

fn act(layer: Layer, key: impl Into<String>, label: impl Into<String>, last: impl Into<String>, tag: impl Into<String>, inbound: bool) -> Act {
    Act { layer, key: key.into(), label: label.into(), last: last.into(), tag: tag.into(), inbound }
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

fn bash_acts(cmd: &str, cwd: &str) -> Vec<Act> {
    const MULTI: [&str; 14] = ["cargo", "git", "npm", "pnpm", "yarn", "go", "pip", "docker", "kubectl", "make", "uv", "poetry", "dotnet", "bun"];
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
        // New project?
        let new_project = matches!(
            (prog, sub),
            ("cargo", "new" | "init") | ("npm", "init" | "create") | ("pnpm", "create") | ("yarn", "create") | ("git", "init") | ("rails", "new")
                | ("poetry", "new") | ("uv", "init") | ("django-admin", "startproject")
        ) || (prog == "npx" && sub.starts_with("create-"));
        if new_project {
            let name = args.last().filter(|_| args.len() > 1).copied().unwrap_or(".");
            let name = if name == "." { basename(cwd.trim_end_matches(['/', '\\'])).to_string() } else { name.to_string() };
            out.push(act(Layer::Top, format!("proj:{name}"), name.clone(), "new project", one_line(&name, 14), false));
        }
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
        let key = if MULTI.contains(&prog) && !sub.is_empty() { format!("{prog} {sub}") } else { prog.to_string() };
        if shell_seen.insert(key.clone()) {
            out.push(act(Layer::Bot, format!("sh:{key}"), format!("$ {key}"), one_line(seg, 40), one_line(&key, 14), false));
        }
    }
    if cmd.to_lowercase().contains("screenshot") {
        out.push(act(Layer::Top, "screenshot", "screenshots", "screenshot", "png", false));
    }
    out
}

/// Classify one tool call from the hook data alone. `post` is the PostToolUse
/// side, which only reports what came back, so it creates nothing new.
fn classify(tool: &str, input: &Value, cwd: &str, rel: &dyn Fn(&str) -> String, known: &mut HashSet<String>, post: bool) -> Vec<Act> {
    let s = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or("");
    let mut out = vec![];
    match tool {
        "Read" | "NotebookRead" | "Edit" | "MultiEdit" | "NotebookEdit" | "Write" => {
            let Some(f) = event::file_of(tool, input) else { return out };
            let path = rel(&f);
            let name = basename(&path).to_string();
            if matches!(tool, "Read" | "NotebookRead") {
                if !post {
                    known.insert(path.clone());
                }
                out.push(act(Layer::Bot, format!("f:{path}"), name.clone(), "read", name, true));
            } else {
                let (p, m) = knowledge::diff_counts(tool, input);
                let fresh = tool == "Write" && !known.contains(&path);
                if !post {
                    known.insert(path.clone());
                }
                let last = if tool == "Write" { format!("write +{p}") } else { format!("edit +{p} −{m}") };
                out.push(act(Layer::Bot, format!("f:{path}"), name.clone(), last, format!("+{p} −{m}"), false));
                if fresh && !post {
                    out.push(act(Layer::Top, format!("new:{path}"), name.clone(), "created", name, false));
                }
            }
        }
        "Grep" | "Glob" => out.push(act(Layer::Bot, format!("find:{tool}"), tool.to_lowercase(), format!("{} {}", tool.to_lowercase(), one_line(s("pattern"), 20)), one_line(s("pattern"), 14), true)),
        "Bash" => out = bash_acts(s("command"), cwd),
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
        t if t.starts_with("Artifact") => out.push(act(Layer::Top, "artifact", "artifacts", "artifact", "artifact", false)),
        t if t.starts_with("mcp__") => {
            let mut parts = t.splitn(3, "__").skip(1);
            let server = parts.next().unwrap_or("mcp");
            let name = parts.next().unwrap_or("");
            out.push(act(Layer::Mid, format!("mcp:{server}"), one_line(server, 14), name.to_string(), one_line(name, 14), false));
            if t.to_lowercase().contains("screenshot") {
                out.push(act(Layer::Top, "screenshot", "screenshots", "screenshot", "png", false));
            }
            if server.contains("artifact") && matches!(name, "publish_version" | "publish_files" | "edit_version" | "create_from_type") {
                let title = if s("title").is_empty() { "artifact" } else { s("title") };
                out.push(act(Layer::Top, format!("artifact:{title}"), one_line(title, 14), "published", one_line(title, 14), false));
            }
        }
        _ => {}
    }
    if tool.to_lowercase().contains("screenshot") && !tool.starts_with("mcp__") {
        out.push(act(Layer::Top, "screenshot", "screenshots", "screenshot", "png", false));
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
            "Typed" => {
                // Claude's typed words, read from the transcript at Stop.
                let words = ev.data["words"].as_u64().unwrap_or(0);
                let tag = format!("{words}w");
                let idx = self.sets[0].touch("text", "text", format!("wrote {words} words"), ts, color, &Ref::Claude);
                let to = idx.map(|i| Ref::Node(Layer::Top, i)).unwrap_or(Ref::More(Layer::Top));
                self.push(Pulse { from: Ref::Claude, to, start: ts, tag, color });
            }
            k @ ("PreToolUse" | "PostToolUse") => {
                let post = k == "PostToolUse";
                let cwd = ev.str("cwd").unwrap_or("").to_string();
                let acts = classify(ev.tool(), ev.input(), &cwd, rel, &mut self.known, post);
                if acts.is_empty() {
                    return;
                }
                let origin = self.origin(&agent, kind, ts);
                // Roughly four characters a token.
                let toks = event::text_of(&ev.data["tool_response"]).len() / 4;
                for a in acts {
                    if post {
                        // What came back: a token count flowing in to the agent.
                        if toks < 25 || !a.inbound && a.layer == Layer::Top {
                            continue;
                        }
                        let Some(i) = self.sets[a.layer as usize].nodes.iter().position(|n| n.key == a.key) else { continue };
                        let tag = if toks >= 1000 { format!("~{:.1}k tok", toks as f64 / 1000.0) } else { format!("~{toks} tok") };
                        self.push(Pulse { from: Ref::Node(a.layer, i), to: origin.clone(), start: ts, tag, color });
                        continue;
                    }
                    let idx = self.sets[a.layer as usize].touch(&a.key, &a.label, a.last.clone(), ts, color, &origin);
                    let node = idx.map(|i| Ref::Node(a.layer, i)).unwrap_or(Ref::More(a.layer));
                    let (from, to) = if a.inbound { (node, origin.clone()) } else { (origin.clone(), node) };
                    self.push(Pulse { from, to, start: ts, tag: a.tag, color });
                }
            }
            _ => {}
        }
    }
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
    let (r, off) = if l == Layer::Top { (0.84, 15f64.to_radians()) } else { (0.72, 0.0) };
    let a = std::f64::consts::TAU * slot as f64 / SLOTS as f64 + off;
    (r * a.cos(), layer_y(l), r * a.sin())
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
            Ref::Node(l, i) => slot_pos(*l, *i),
            Ref::More(l) => slot_pos(*l, SLOTS - 1),
        }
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
        let mut known = HashSet::new();
        classify(tool, &input, "/w/proj", &|p| p.to_string(), &mut known, false).into_iter().map(|a| (a.layer, a.label, a.last)).collect()
    }

    #[test]
    fn classifies() {
        let r = run("Bash", json!({"command": "git push origin main"}));
        assert_eq!(r, vec![(Layer::Mid, "proj".into(), "push main".into())]);
        let r = run("Bash", json!({"command": "cd x && cargo new demo-cli"}));
        assert!(r.iter().any(|a| a.0 == Layer::Top && a.2 == "new project"));
        assert!(r.iter().any(|a| a.0 == Layer::Bot && a.1 == "$ cargo new"));
        assert_eq!(run("WebFetch", json!({"url": "https://docs.rs/ratatui/x"}))[0].1, "docs.rs");
        assert_eq!(run("mcp__Gmail__search_threads", json!({}))[0].1, "Gmail");
        let w = run("Write", json!({"file_path": "a/b.rs", "content": "x\ny\n"}));
        assert_eq!(w.len(), 2);
        assert_eq!(w[0].2, "write +2");
    }

    #[test]
    fn caps_and_folds() {
        let mut l = LayerSet::default();
        for i in 0..20 {
            l.touch(&format!("k{i}"), "n", "x".into(), i as f64, 0, &Ref::Claude);
        }
        assert_eq!(l.nodes.len(), CAP);
        assert_eq!(l.folded(), 9);
        assert!(l.touch("k0", "n", "x".into(), 30.0, 0, &Ref::Claude).is_none());
    }
}
