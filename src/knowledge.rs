//! Information trees: what Claude has learned this session, built from tool calls.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde_json::Value;

use crate::event::{self, Event};

pub const CATEGORIES: [&str; 6] =
    ["Files read", "Files changed", "Searches", "Web pages", "Commands", "Tools used"];

#[derive(Clone, Debug)]
pub struct Entry {
    pub cat: usize,
    /// Path below the category, e.g. ["src/auth", "token.rs"].
    pub path: Vec<String>,
    pub agents: Vec<String>,
    pub count: usize,
    pub last_ts: f64,
    pub file: Option<String>,
    pub plus: usize,
    pub minus: usize,
    pub ok: Option<bool>,
}

#[derive(Clone, Default)]
pub struct Knowledge {
    pub entries: Vec<Entry>,
    index: HashMap<(usize, Vec<String>), usize>,
    by_tool_use: HashMap<String, usize>,
}

/// A row of the flattened tree.
#[derive(Clone, Debug)]
pub struct Row {
    pub depth: usize,
    pub key: String,
    pub label: String,
    pub count: usize,
    pub leaf: Option<usize>,
    pub expanded: bool,
    pub has_children: bool,
}

#[derive(Default)]
struct Node {
    children: BTreeMap<String, Node>,
    count: usize,
    leaf: Option<usize>,
}

impl Knowledge {
    fn add(&mut self, cat: usize, path: Vec<String>, agent: &str, ts: f64, file: Option<String>) -> usize {
        let key = (cat, path.clone());
        let i = match self.index.get(&key) {
            Some(&i) => i,
            None => {
                self.entries.push(Entry {
                    cat,
                    path,
                    agents: vec![],
                    count: 0,
                    last_ts: ts,
                    file,
                    plus: 0,
                    minus: 0,
                    ok: None,
                });
                self.index.insert(key, self.entries.len() - 1);
                self.entries.len() - 1
            }
        };
        let e = &mut self.entries[i];
        e.count += 1;
        e.last_ts = ts;
        if !e.agents.iter().any(|a| a == agent) {
            e.agents.push(agent.to_string());
        }
        i
    }

    /// Apply an event. `rel` turns an absolute path into a repo-relative one.
    pub fn apply(&mut self, ev: &Event, agent_label: &str, rel: &dyn Fn(&str) -> String) {
        let agent = ev.agent();
        let tool = ev.tool();
        let input = ev.input();
        let ts = ev.ts;
        match ev.kind() {
            "PreToolUse" => {
                self.add(5, vec![tool.to_string()], &agent, ts, None);
                let s = |k: &str| input[k].as_str().unwrap_or("").to_string();
                match tool {
                    "Read" | "NotebookRead" => {
                        if let Some(f) = event::file_of(tool, input) {
                            let r = rel(&f);
                            self.add(0, split_dir(&r), &agent, ts, Some(r));
                        }
                    }
                    "Edit" | "Write" | "MultiEdit" | "NotebookEdit" => {
                        if let Some(f) = event::file_of(tool, input) {
                            let r = rel(&f);
                            let (p, m) = diff_counts(tool, input);
                            let i = self.add(1, split_dir(&r), &agent, ts, Some(r));
                            self.entries[i].plus += p;
                            self.entries[i].minus += m;
                        }
                    }
                    "Grep" | "Glob" | "WebSearch" => {
                        let q = if tool == "WebSearch" { s("query") } else { s("pattern") };
                        let label = format!("{tool}: \"{}\"", event::one_line(&q, 60));
                        self.add(2, vec![agent_label.to_string(), label], &agent, ts, None);
                    }
                    "WebFetch" => {
                        let url = s("url");
                        let domain = url
                            .split("://")
                            .nth(1)
                            .unwrap_or(&url)
                            .split('/')
                            .next()
                            .unwrap_or("")
                            .to_string();
                        self.add(3, vec![domain, url], &agent, ts, None);
                    }
                    "Bash" => {
                        let cmd = event::one_line(&s("command"), 80);
                        let i = self.add(4, vec![agent_label.to_string(), cmd], &agent, ts, None);
                        self.entries[i].ok = None;
                        self.by_tool_use.insert(ev.tool_use_id(), i);
                    }
                    _ => {}
                }
            }
            "PostToolUse" | "PostToolUseFailure" => {
                let failed = ev.kind() == "PostToolUseFailure";
                if let Some(&i) = self.by_tool_use.get(&ev.tool_use_id()) {
                    let code = ev.data["tool_response"]["exit_code"].as_i64();
                    self.entries[i].ok = Some(!failed && code.unwrap_or(0) == 0);
                }
                if !failed && (tool == "Grep" || tool == "Glob") {
                    for f in result_files(&ev.data["tool_response"]).into_iter().take(50) {
                        let r = rel(&f);
                        self.add(0, split_dir(&r), &agent, ts, Some(r));
                    }
                }
            }
            _ => {}
        }
    }

    /// Flatten into visible rows. `open` holds keys whose default expansion was toggled.
    pub fn rows(&self, filter_agent: Option<&str>, query: &str, toggled: &HashSet<String>) -> Vec<Row> {
        let q = query.to_lowercase();
        let mut cats: Vec<Node> = (0..CATEGORIES.len()).map(|_| Node::default()).collect();
        for (i, e) in self.entries.iter().enumerate() {
            if let Some(a) = filter_agent {
                if !e.agents.iter().any(|x| x == a) {
                    continue;
                }
            }
            if !q.is_empty() && !e.path.iter().any(|p| p.to_lowercase().contains(&q)) {
                continue;
            }
            let mut node = &mut cats[e.cat];
            node.count += e.count;
            for p in &e.path {
                node = node.children.entry(p.clone()).or_default();
                node.count += e.count;
            }
            node.leaf = Some(i);
        }
        let mut out = vec![];
        let searching = !q.is_empty();
        for (ci, node) in cats.iter().enumerate() {
            let key = CATEGORIES[ci].to_string();
            // Categories start open, except the long "Tools used" list.
            let default_open = ci != 5;
            let expanded = searching || (default_open != toggled.contains(&key));
            out.push(Row {
                depth: 0,
                key: key.clone(),
                label: format!("{} ({})", CATEGORIES[ci], node.children.len()),
                count: node.count,
                leaf: None,
                expanded,
                has_children: !node.children.is_empty(),
            });
            if expanded {
                flatten(node, 1, &key, searching, toggled, &mut out);
            }
        }
        out
    }
}

fn flatten(node: &Node, depth: usize, parent: &str, searching: bool, toggled: &HashSet<String>, out: &mut Vec<Row>) {
    for (name, child) in &node.children {
        let key = format!("{parent}\u{1f}{name}");
        // Deeper levels start collapsed, except while searching.
        let expanded = searching || toggled.contains(&key);
        out.push(Row {
            depth,
            key: key.clone(),
            label: name.clone(),
            count: child.count,
            leaf: child.leaf,
            expanded,
            has_children: !child.children.is_empty(),
        });
        if expanded {
            flatten(child, depth + 1, &key, searching, toggled, out);
        }
    }
}

fn split_dir(rel: &str) -> Vec<String> {
    match rel.rfind('/') {
        Some(i) => vec![format!("{}/", &rel[..i]), rel[i + 1..].to_string()],
        None => vec!["./".into(), rel.to_string()],
    }
}

fn lines(v: &Value) -> usize {
    v.as_str().map(|s| if s.is_empty() { 0 } else { s.lines().count().max(1) }).unwrap_or(0)
}

pub fn diff_counts(tool: &str, input: &Value) -> (usize, usize) {
    match tool {
        "Write" => (lines(&input["content"]), 0),
        "Edit" => (lines(&input["new_string"]), lines(&input["old_string"])),
        "MultiEdit" => input["edits"]
            .as_array()
            .map(|es| {
                es.iter().fold((0, 0), |(p, m), e| (p + lines(&e["new_string"]), m + lines(&e["old_string"])))
            })
            .unwrap_or((0, 0)),
        "NotebookEdit" => (lines(&input["new_source"]), 0),
        _ => (0, 0),
    }
}

/// File paths out of a Grep or Glob result.
pub fn result_files(resp: &Value) -> Vec<String> {
    if let Some(arr) = resp["filenames"].as_array() {
        return arr.iter().filter_map(|v| v.as_str().map(str::to_string)).collect();
    }
    vec![]
}
