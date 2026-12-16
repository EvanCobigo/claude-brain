//! Brain simulation: every file is a neuron, every touch fires it, and files
//! touched close together in time grow a synapse (fire together, wire together).

use std::collections::{HashMap, VecDeque};

/// Activation halves every this many seconds.
pub const ACTIVATION_HALF_LIFE: f64 = 3.0;
/// Synapse weight halves every this many seconds.
pub const SYNAPSE_HALF_LIFE: f64 = 240.0;
/// Files fired within this many seconds of each other get linked.
pub const COACTIVATION_WINDOW: f64 = 4.0;
pub const READ_SPIKE: f32 = 0.4;
pub const EDIT_SPIKE: f32 = 1.0;
const PULSE_SECONDS: f64 = 1.1;

#[derive(Clone, Debug)]
pub struct Touch {
    pub ts: f64,
    pub agent: String,
    pub edit: bool,
}

#[derive(Clone, Debug)]
pub struct Neuron {
    pub path: String,
    pub region: String,
    pub target: (f64, f64),
    pub pos: (f64, f64),
    pub activation: f32,
    pub edited: bool,
    pub touched: bool,
    pub reads: usize,
    pub edits: usize,
    pub color: usize,
    pub last_fire: f64,
    pub touches: Vec<Touch>,
    /// When two agents last edited this file close together.
    pub conflict: Option<f64>,
    pub plus: usize,
    pub minus: usize,
    /// Position inside the hexagonal prism (x, y up, z), roughly within [-1, 1].
    pub p3: (f64, f64, f64),
    /// Colour hue in degrees, from the letters written into the file (or its name).
    pub hue: f64,
}

impl Neuron {
    pub fn touched_by(&self, agent: &str) -> bool {
        self.touches.iter().any(|t| t.agent == agent)
    }
}

/// One end of a flash or a wave: a file neuron, a hexagon corner, or a node in
/// an agent's cluster.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum End {
    Neuron(usize),
    Corner(usize),
    Cluster(usize, usize),
}

/// Each agent is its own small cluster of neurons on the prism's lid.
#[derive(Clone, Debug)]
pub struct Cluster {
    pub agent: String,
    pub color: usize,
    pub center: (f64, f64, f64),
    pub nodes: Vec<(f64, f64, f64)>,
    pub activation: f32,
    pub last_fire: f64,
}

pub const CLUSTER_NODES: usize = 6;

#[derive(Clone, Debug)]
pub struct Pulse {
    pub from: End,
    pub to: End,
    pub start: f64,
    pub color: usize,
}

/// A connection blinking on and fading, for a thinking step.
#[derive(Clone, Debug)]
pub struct Flash {
    pub a: End,
    pub b: End,
    pub start: f64,
    pub hue: f64,
}

pub const FLASH_SECONDS: f64 = 1.4;

/// Brightness of a flash `age` seconds after it fired: a sharp blink, then a slow fade.
pub fn flash_level(age: f64) -> f64 {
    if !(0.0..FLASH_SECONDS).contains(&age) {
        0.0
    } else if age < 0.07 {
        age / 0.07
    } else {
        (-(age - 0.07) / 0.35).exp()
    }
}

#[derive(Clone, Default)]
pub struct Brain {
    pub neurons: Vec<Neuron>,
    pub index: HashMap<String, usize>,
    pub synapses: HashMap<(usize, usize), f32>,
    pub pulses: Vec<Pulse>,
    pub regions: Vec<String>,
    /// Hue of the letters Claude wrote most recently; tints the hexagon frame.
    pub pen_hue: f64,
    pub flashes: Vec<Flash>,
    pub clusters: Vec<Cluster>,
    cluster_index: HashMap<String, usize>,
    pub last_by_agent: HashMap<String, usize>,
    think_count: u64,
    recent: VecDeque<(f64, usize)>,
    last_tick: f64,
}

fn hash(s: &str) -> u64 {
    // FNV-1a: stable across runs so the layout does not jump between sessions.
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn unit_pair(s: &str) -> (f64, f64) {
    let h = hash(s);
    ((h & 0xffff) as f64 / 65535.0, ((h >> 16) & 0xffff) as f64 / 65535.0)
}

/// A region (lobe) is the file's folder, at most two levels deep.
fn basename_of(p: &str) -> &str {
    p.rsplit('/').next().unwrap_or(p)
}

/// A hue from the letters in a text: each letter a-z has its own angle on the
/// colour wheel, and the text's hue is their circular mean.
pub fn letters_hue(text: &str) -> Option<f64> {
    // Typical English letter frequencies (%), a..z. Measuring how a text
    // differs from them gives every text its own hue instead of one average.
    const ENGLISH: [f64; 26] = [
        8.2, 1.5, 2.8, 4.3, 12.7, 2.2, 2.0, 6.1, 7.0, 0.15, 0.77, 4.0, 2.4, 6.7, 7.5, 1.9, 0.095, 6.0, 6.3, 9.1,
        2.8, 0.98, 2.4, 0.15, 2.0, 0.074,
    ];
    let mut counts = [0f64; 26];
    let mut n = 0.0;
    for c in text.chars().take(4000) {
        let c = c.to_ascii_lowercase();
        if c.is_ascii_lowercase() {
            counts[(c as u8 - b'a') as usize] += 1.0;
            n += 1.0;
        }
    }
    if n == 0.0 {
        return None;
    }
    let (mut x, mut y) = (0.0f64, 0.0f64);
    for i in 0..26 {
        let a = i as f64 / 26.0 * std::f64::consts::TAU;
        let r = counts[i] / n - ENGLISH[i] / 100.0;
        x += r * a.cos();
        y += r * a.sin();
    }
    if x.abs() + y.abs() < 1e-6 {
        let first = text.chars().find(|c| c.is_ascii_alphabetic())?.to_ascii_lowercase();
        return Some((first as u8 - b'a') as f64 / 26.0 * 360.0);
    }
    Some(y.atan2(x).to_degrees().rem_euclid(360.0))
}

/// Squeeze a letter hue into the terminal palette: amber-green through green to cyan.
pub fn phosphor(hue: f64) -> f64 {
    70.0 + hue.rem_euclid(360.0) / 360.0 * 120.0
}

/// RGB for a neuron: its letter hue, brighter the more active, and closer to
/// white the more (and the more recently) it is used.
pub fn neuron_rgb(n: &Neuron) -> (u8, u8, u8) {
    let act = n.activation as f64;
    let uses = (n.reads + n.edits * 2) as f64;
    let use_f = (uses.ln_1p() / 20f64.ln_1p()).min(1.0);
    let white = (0.55 * act + 0.3 * use_f * (0.4 + 0.6 * act)).min(0.92);
    let bright = if n.touched { 0.4 + 0.6 * act.max(use_f * 0.6) } else { 0.22 };
    let (r, g, b) = hsv(phosphor(n.hue), 0.85, bright);
    let mix = |c: f64| (c + (255.0 * bright.max(0.6) - c) * white).clamp(0.0, 255.0) as u8;
    (mix(r), mix(g), mix(b))
}

pub fn hsv(h: f64, s: f64, v: f64) -> (f64, f64, f64) {
    let c = v * s;
    let hp = (h.rem_euclid(360.0)) / 60.0;
    let x = c * (1.0 - (hp % 2.0 - 1.0).abs());
    let (r, g, b) = match hp as u32 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    let m = v - c;
    ((r + m) * 255.0, (g + m) * 255.0, (b + m) * 255.0)
}

/// Rotate a point in the prism and project it to the unit square.
/// `aspect` is the canvas's physical width / height. Returns (x, y, depth) with
/// depth in 0 (far) .. 1 (near).
pub fn project(p: (f64, f64, f64), angle: f64, aspect: f64) -> (f64, f64, f64) {
    let (s, c) = angle.sin_cos();
    let x = p.0 * c + p.2 * s;
    let z = -p.0 * s + p.2 * c;
    // Look down on the prism a little, so the top face shows.
    let tilt: f64 = 0.42;
    let (ts, tc) = tilt.sin_cos();
    let y = p.1 * tc + z * ts;
    let z2 = -p.1 * ts + z * tc;
    let d = 6.0;
    let k = d / (d + z2);
    let (sx, sy) = if aspect >= 1.0 { (0.36 / aspect, 0.36) } else { (0.36, 0.36 * aspect) };
    (0.5 + x * k * sx, 0.5 + y * k * sy, ((1.2 - z2) / 2.4).clamp(0.0, 1.0))
}

/// The hexagonal prism's 18 edges, in prism coordinates.
pub fn hex_edges() -> Vec<((f64, f64, f64), (f64, f64, f64))> {
    let r = 1.0;
    let h = 0.7;
    let pts: Vec<(f64, f64)> = (0..6)
        .map(|i| {
            let a = std::f64::consts::TAU * i as f64 / 6.0;
            (r * a.cos(), r * a.sin())
        })
        .collect();
    let mut e = vec![];
    for i in 0..6 {
        let (a, b) = (pts[i], pts[(i + 1) % 6]);
        e.push(((a.0, h, a.1), (b.0, h, b.1)));
        e.push(((a.0, -h, a.1), (b.0, -h, b.1)));
        e.push(((a.0, h, a.1), (a.0, -h, a.1)));
    }
    e
}

fn region_of(path: &str) -> String {
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    match parts.len() {
        0 | 1 => ".".to_string(),
        2 => parts[0].to_string(),
        _ => format!("{}/{}", parts[0], parts[1]),
    }
}

impl Brain {
    /// Add a neuron for a file that has not been touched yet (seeded from a repo scan).
    pub fn seed(&mut self, path: &str) {
        self.neuron(path);
    }

    fn neuron(&mut self, path: &str) -> usize {
        if let Some(&i) = self.index.get(path) {
            return i;
        }
        let region = region_of(path);
        let new_region = !self.regions.contains(&region);
        if new_region {
            self.regions.push(region.clone());
            self.regions.sort();
        }
        let target = self.target_for(path, &region);
        self.neurons.push(Neuron {
            path: path.to_string(),
            region,
            target,
            pos: target,
            activation: 0.0,
            edited: false,
            touched: false,
            reads: 0,
            edits: 0,
            color: 0,
            last_fire: f64::MIN,
            touches: vec![],
            conflict: None,
            plus: 0,
            minus: 0,
            p3: (0.0, 0.0, 0.0),
            hue: letters_hue(basename_of(path)).unwrap_or(200.0),
        });
        let i = self.neurons.len() - 1;
        self.index.insert(path.to_string(), i);
        if new_region {
            for j in 0..self.neurons.len() {
                let (p, r) = (self.neurons[j].path.clone(), self.neurons[j].region.clone());
                self.neurons[j].target = self.target_for(&p, &r);
                self.neurons[j].p3 = self.place_3d(&p, &r);
            }
        } else {
            self.neurons[i].p3 = self.place_3d(path, &self.neurons[i].region.clone());
        }
        i
    }

    /// Where a file sits inside the hexagonal prism: each folder (region) owns a
    /// wedge around the axis, subfolders cluster by height, files scatter inside.
    fn place_3d(&self, path: &str, region: &str) -> (f64, f64, f64) {
        let tau = std::f64::consts::TAU;
        let others: Vec<&String> = self.regions.iter().filter(|r| *r != ".").collect();
        let n = others.len().max(1) as f64;
        let k = others.iter().position(|r| *r == region).unwrap_or(0) as f64;
        let dir = path.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
        let (a, b) = unit_pair(dir);
        let (u, v) = unit_pair(path);
        let w = ((hash(path) >> 32) & 0xffff) as f64 / 65535.0;
        let (angle, radius) = if region == "." {
            (tau * u, 0.25 * v.sqrt())
        } else {
            (tau * (k + 0.1 + 0.8 * u) / n, 0.3 + 0.48 * v.sqrt())
        };
        let height = ((a - 0.5) * 0.8 + (w - 0.5) * 0.4 + (b - 0.5) * 0.1).clamp(-0.62, 0.62);
        (radius * angle.cos(), height, radius * angle.sin())
    }

    /// Colour the neuron by the letters just written into it.
    pub fn write_letters(&mut self, path: &str, text: &str) {
        if let (Some(&i), Some(h)) = (self.index.get(path), letters_hue(text)) {
            self.neurons[i].hue = h;
            self.pen_hue = h;
        }
    }

    pub fn region_center(&self, region: &str) -> (f64, f64) {
        let n = self.regions.len().max(1);
        if n == 1 {
            return (0.5, 0.5);
        }
        let i = self.regions.iter().position(|r| r == region).unwrap_or(0);
        // Regions sit around an ellipse like lobes; the root folder sits in the middle.
        if region == "." {
            return (0.5, 0.5);
        }
        let others = if self.regions.iter().any(|r| r == ".") { n - 1 } else { n };
        let k = self.regions.iter().filter(|r| *r != ".").position(|r| r == region).unwrap_or(i);
        let theta = std::f64::consts::TAU * k as f64 / others as f64 - std::f64::consts::FRAC_PI_2;
        (0.5 + 0.33 * theta.cos(), 0.5 + 0.31 * theta.sin())
    }

    fn target_for(&self, path: &str, region: &str) -> (f64, f64) {
        let c = self.region_center(region);
        let dir = path.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
        let (a, b) = unit_pair(dir);
        let (u, v) = unit_pair(path);
        let tau = std::f64::consts::TAU;
        // Subfolders cluster inside the region; files scatter inside the cluster.
        let (r1, t1) = (0.04 * a.sqrt(), tau * b);
        let (r2, t2) = (0.07 * u.sqrt(), tau * v);
        (
            (c.0 + r1 * t1.cos() + r2 * t2.cos()).clamp(0.04, 0.96),
            (c.1 + r1 * t1.sin() + r2 * t2.sin()).clamp(0.05, 0.95),
        )
    }

    /// Fire a neuron. Edits mark it as edited for the rest of the session.
    /// Returns the other agent if this edit collides with another agent's recent edit.
    pub fn spike(&mut self, path: &str, edit: bool, agent: &str, color: usize, ts: f64) -> Option<String> {
        let i = self.neuron(path);
        let mut clash = None;
        if edit {
            let n = &self.neurons[i];
            clash = n
                .touches
                .iter()
                .rev()
                .filter(|t| t.edit && t.agent != agent && ts - t.ts <= crate::alerts::CONFLICT_WINDOW)
                .map(|t| t.agent.clone())
                .next();
            if clash.is_some() {
                self.neurons[i].conflict = Some(ts);
            }
        }
        let amount = if edit { EDIT_SPIKE } else { READ_SPIKE };
        {
            let n = &mut self.neurons[i];
            n.activation = (n.activation + amount).min(1.0);
            n.touched = true;
            n.color = color;
            n.last_fire = ts;
            if edit {
                n.edited = true;
                n.edits += 1;
            } else {
                n.reads += 1;
            }
            n.touches.push(Touch { ts, agent: agent.to_string(), edit });
            if n.touches.len() > 50 {
                n.touches.remove(0);
            }
        }
        // Hebbian learning with everything that fired recently.
        while self.recent.front().is_some_and(|(t, _)| ts - t > COACTIVATION_WINDOW) {
            self.recent.pop_front();
        }
        let partners: Vec<usize> = self.recent.iter().map(|(_, j)| *j).filter(|&j| j != i).collect();
        for j in partners {
            let key = (i.min(j), i.max(j));
            let w = self.synapses.entry(key).or_insert(0.0);
            *w = (*w + 0.18).min(1.0);
        }
        // A transfer: a wave sweeps from the agent's cluster into the file it
        // writes, or out of the file it reads back to the cluster.
        let c = self.cluster(agent, color);
        self.clusters[c].activation = (self.clusters[c].activation + 0.5).min(1.0);
        self.clusters[c].last_fire = ts;
        let node = End::Cluster(c, (hash(path) % CLUSTER_NODES as u64) as usize);
        let (from, to) = if edit { (node, End::Neuron(i)) } else { (End::Neuron(i), node) };
        self.pulses.push(Pulse { from, to, start: ts, color });
        self.last_by_agent.insert(agent.to_string(), i);
        self.recent.push_back((ts, i));
        if self.recent.len() > 4 {
            self.recent.pop_front();
        }
        // Propagation: a ripple travels along strong synapses.
        let links: Vec<(usize, f32)> = self
            .synapses
            .iter()
            .filter_map(|(&(a, b), &w)| {
                if w < 0.15 {
                    None
                } else if a == i {
                    Some((b, w))
                } else if b == i {
                    Some((a, w))
                } else {
                    None
                }
            })
            .collect();
        for (j, w) in links {
            let n = &mut self.neurons[j];
            n.activation = (n.activation + amount * w * 0.35).min(1.0);
            self.pulses.push(Pulse { from: End::Neuron(i), to: End::Neuron(j), start: ts, color });
        }
        if self.pulses.len() > 200 {
            let drop = self.pulses.len() - 200;
            self.pulses.drain(..drop);
        }
        clash
    }

    /// Advance the simulation to time `now`: decay, prune and relax the layout.
    pub fn tick(&mut self, now: f64) {
        let dt = if self.last_tick == 0.0 { 0.0 } else { (now - self.last_tick).max(0.0) };
        self.last_tick = now;
        if dt > 0.0 {
            let a = 0.5f64.powf(dt / ACTIVATION_HALF_LIFE) as f32;
            for n in &mut self.neurons {
                n.activation *= a;
            }
            for c in &mut self.clusters {
                c.activation *= a;
            }
            let s = 0.5f64.powf(dt / SYNAPSE_HALF_LIFE) as f32;
            self.synapses.retain(|_, w| {
                *w *= s;
                *w > 0.03
            });
        }
        self.pulses.retain(|p| now - p.start < PULSE_SECONDS && now >= p.start);
        self.flashes.retain(|f| now - f.start < FLASH_SECONDS);
    }

    /// The cluster for an agent, made on first use. The main agent sits in the
    /// middle of the lid, helpers around its rim.
    pub fn cluster(&mut self, agent: &str, color: usize) -> usize {
        if let Some(&c) = self.cluster_index.get(agent) {
            return c;
        }
        let main = agent == crate::event::MAIN;
        let k = self.clusters.iter().filter(|c| c.agent != crate::event::MAIN).count();
        let center = if main {
            (0.0, 0.7, 0.0)
        } else {
            let a = k as f64 * 2.399_963 + 0.5; // golden angle keeps helpers apart
            (0.62 * a.cos(), 0.7, 0.62 * a.sin())
        };
        let spread = if main { 0.11 } else { 0.08 };
        let nodes = (0..CLUSTER_NODES)
            .map(|j| {
                let h = hash(&format!("{agent}#{j}"));
                let a = std::f64::consts::TAU * j as f64 / CLUSTER_NODES as f64 + (h % 100) as f64 / 300.0;
                let r = spread * (0.45 + ((h >> 8) % 100) as f64 / 180.0);
                let dy = ((h >> 16) % 100) as f64 / 100.0 * 0.12 - 0.04;
                (center.0 + r * a.cos(), center.1 + dy, center.2 + r * a.sin())
            })
            .collect();
        self.clusters.push(Cluster { agent: agent.to_string(), color, center, nodes, activation: 0.0, last_fire: f64::MIN });
        let c = self.clusters.len() - 1;
        self.cluster_index.insert(agent.to_string(), c);
        c
    }

    /// Park a subagent's cluster on its hexagon corner (all its nodes at one point).
    pub fn set_cluster_pos(&mut self, agent: &str, p: (f64, f64, f64)) {
        if let Some(&c) = self.cluster_index.get(agent) {
            let cl = &mut self.clusters[c];
            cl.center = p;
            cl.nodes = vec![p; CLUSTER_NODES];
        }
    }

    /// A thinking step: the agent's cluster lights up inside, and a few
    /// connections out to the files it is working on blink on and fade.
    pub fn think(&mut self, agent: &str, color: usize, ts: f64) {
        let ts = ts.max(self.last_tick);
        self.think_count += 1;
        let c = self.cluster(agent, color);
        self.clusters[c].activation = (self.clusters[c].activation + 0.35).min(1.0);
        self.clusters[c].last_fire = ts;
        let touched: Vec<usize> = (0..self.neurons.len()).filter(|&i| self.neurons[i].touched).collect();
        let seed = hash(&format!("{agent}{}", self.think_count));
        let focus = self.last_by_agent.get(agent).copied();
        let n = 3 + (seed % 4) as usize;
        for k in 0..n {
            let h = hash(&format!("{seed}-{k}"));
            let node = |x: u64| End::Cluster(c, (x % CLUSTER_NODES as u64) as usize);
            let (a, b) = match k % 3 {
                // Inside the cluster.
                0 => (node(h), node(h >> 8)),
                // Out to the file in focus, or any file it knows.
                1 => match (focus, touched.is_empty()) {
                    (Some(f), _) => (node(h), End::Neuron(f)),
                    (None, false) => (node(h), End::Neuron(touched[((h >> 8) % touched.len() as u64) as usize])),
                    _ => (node(h), End::Corner(((h >> 8) % 12) as usize)),
                },
                // Between files, sometimes out to a corner of the prism.
                _ => {
                    if touched.len() > 2 && h % 4 != 0 {
                        (
                            End::Neuron(touched[(h % touched.len() as u64) as usize]),
                            End::Neuron(touched[((h >> 8) % touched.len() as u64) as usize]),
                        )
                    } else {
                        (node(h), End::Corner(((h >> 16) % 12) as usize))
                    }
                }
            };
            if a == b {
                continue;
            }
            let hue = self.pen_hue + ((h >> 24) % 60) as f64 - 30.0;
            self.flashes.push(Flash { a, b, start: ts + k as f64 * 0.05, hue });
        }
        if self.flashes.len() > 120 {
            let drop = self.flashes.len() - 120;
            self.flashes.drain(..drop);
        }
    }

    /// Prism-space point of a flash or wave end.
    pub fn end_point(&self, e: End) -> (f64, f64, f64) {
        match e {
            End::Neuron(i) => self.neurons.get(i).map(|n| n.p3).unwrap_or_default(),
            End::Corner(k) => {
                let a = std::f64::consts::TAU * (k % 6) as f64 / 6.0;
                (a.cos(), if k < 6 { 0.7 } else { -0.7 }, a.sin())
            }
            End::Cluster(c, j) => self.clusters.get(c).and_then(|c| c.nodes.get(j).copied()).unwrap_or_default(),
        }
    }

    /// Move neurons toward their targets and push overlapping ones apart.
    /// Only visible neurons take part, which keeps this cheap on big repos.
    pub fn relax(&mut self, visible: &[usize], aspect: f64) {
        for &i in visible {
            let n = &mut self.neurons[i];
            n.pos.0 += (n.target.0 - n.pos.0) * 0.15;
            n.pos.1 += (n.target.1 - n.pos.1) * 0.15;
        }
        if visible.len() > 1500 {
            return;
        }
        let min_d = 0.045;
        for (k, &i) in visible.iter().enumerate() {
            for &j in &visible[k + 1..] {
                let (a, b) = (self.neurons[i].pos, self.neurons[j].pos);
                let dx = (b.0 - a.0) * aspect;
                let dy = b.1 - a.1;
                let d = (dx * dx + dy * dy).sqrt();
                if d < min_d {
                    let (ux, uy) = if d < 1e-6 {
                        let (u, v) = unit_pair(&self.neurons[j].path);
                        (u - 0.5, v - 0.5)
                    } else {
                        (dx / d, dy / d)
                    };
                    let push = (min_d - d) * 0.5;
                    self.neurons[i].pos.0 -= ux * push / aspect;
                    self.neurons[i].pos.1 -= uy * push;
                    self.neurons[j].pos.0 += ux * push / aspect;
                    self.neurons[j].pos.1 += uy * push;
                }
            }
        }
        for &i in visible {
            let n = &mut self.neurons[i];
            n.pos.0 = n.pos.0.clamp(0.02, 0.98);
            n.pos.1 = n.pos.1.clamp(0.03, 0.97);
        }
    }

    pub fn pulse_progress(&self, p: &Pulse, now: f64) -> f64 {
        ((now - p.start) / PULSE_SECONDS).clamp(0.0, 1.0)
    }
}
