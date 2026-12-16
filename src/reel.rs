//! Highlight reel: render a session's brain lighting up into a GIF.

use std::fs::File;
use std::path::Path;

use anyhow::{Context, Result, bail};
use font8x8::{BASIC_FONTS, UnicodeFonts};

use crate::brain::{flash_level, hex_edges, hsv, neuron_rgb, project};
use crate::event::{Event, basename, one_line};
use crate::model::Model;

pub struct Options {
    /// Length of the played-back part; long sessions are sped up to fit.
    pub seconds: f64,
    pub fps: u32,
    pub width: usize,
    pub height: usize,
    /// Seconds the closing diff map is held.
    pub hold: f64,
}

impl Default for Options {
    fn default() -> Self {
        Self { seconds: 16.0, fps: 15, width: 720, height: 450, hold: 2.5 }
    }
}

const PALETTE: [[u8; 3]; 8] = [
    [0, 205, 225],
    [225, 85, 225],
    [80, 215, 95],
    [240, 205, 60],
    [105, 155, 255],
    [255, 115, 115],
    [150, 245, 150],
    [245, 145, 245],
];
const BG: [u8; 3] = [11, 14, 20];

struct Canvas {
    w: usize,
    h: usize,
    px: Vec<u8>,
}

impl Canvas {
    fn new(w: usize, h: usize) -> Self {
        let mut px = vec![0; w * h * 3];
        for c in px.chunks_mut(3) {
            c.copy_from_slice(&BG);
        }
        Self { w, h, px }
    }

    fn blend(&mut self, x: i64, y: i64, c: [u8; 3], a: f64) {
        if x < 0 || y < 0 || x >= self.w as i64 || y >= self.h as i64 || a <= 0.0 {
            return;
        }
        let i = (y as usize * self.w + x as usize) * 3;
        let a = a.min(1.0);
        for k in 0..3 {
            self.px[i + k] = (self.px[i + k] as f64 * (1.0 - a) + c[k] as f64 * a) as u8;
        }
    }

    fn line(&mut self, x0: f64, y0: f64, x1: f64, y1: f64, c: [u8; 3], a: f64) {
        let steps = ((x1 - x0).abs().max((y1 - y0).abs()) as usize).max(1);
        for s in 0..=steps {
            let t = s as f64 / steps as f64;
            self.blend((x0 + (x1 - x0) * t) as i64, (y0 + (y1 - y0) * t) as i64, c, a);
        }
    }

    /// A soft disc: full colour inside `r`, fading out to `r + glow`.
    fn disc(&mut self, cx: f64, cy: f64, r: f64, glow: f64, c: [u8; 3], a: f64) {
        let rr = (r + glow).ceil() as i64;
        for dy in -rr..=rr {
            for dx in -rr..=rr {
                let d = ((dx * dx + dy * dy) as f64).sqrt();
                let k = if d <= r { 1.0 } else if glow > 0.0 { (1.0 - (d - r) / glow).max(0.0).powi(2) } else { 0.0 };
                self.blend(cx as i64 + dx, cy as i64 + dy, c, a * k);
            }
        }
    }

    fn ring(&mut self, cx: f64, cy: f64, r: f64, c: [u8; 3]) {
        for k in 0..48 {
            let t = k as f64 / 48.0 * std::f64::consts::TAU;
            self.blend((cx + r * t.cos()) as i64, (cy + r * t.sin()) as i64, c, 1.0);
        }
    }

    fn text(&mut self, x: i64, y: i64, s: &str, c: [u8; 3]) -> i64 {
        let mut cx = x;
        for ch in s.chars() {
            let glyph = BASIC_FONTS.get(ch).or_else(|| BASIC_FONTS.get('?')).unwrap_or([0; 8]);
            for (row, bits) in glyph.iter().enumerate() {
                for col in 0..8 {
                    if bits & (1 << col) != 0 {
                        self.blend(cx + col, y + row as i64, c, 1.0);
                    }
                }
            }
            cx += 8;
        }
        cx
    }
}

fn mix(c: [u8; 3], white: f64) -> [u8; 3] {
    [0, 1, 2].map(|k| (c[k] as f64 + (255.0 - c[k] as f64) * white) as u8)
}

pub fn render(events: &[Event], root: Option<String>, out: &Path, o: &Options) -> Result<()> {
    let (Some(first), Some(last)) = (events.first(), events.last()) else { bail!("no events to render") };
    let total = (last.ts - first.ts).max(0.001);
    let scale = if total > o.seconds { o.seconds / total } else { 1.0 };
    let play = total * scale;
    // Re-time events into reel seconds, so decay and ripples read well at any length.
    let timed: Vec<Event> = events
        .iter()
        .map(|e| Event::new((e.ts - first.ts) * scale, e.data.clone()))
        .collect();

    let (w, h) = (o.width, o.height);
    let file = File::create(out).with_context(|| format!("creating {}", out.display()))?;
    let mut enc = gif::Encoder::new(file, w as u16, h as u16, &[])?;
    enc.set_repeat(gif::Repeat::Infinite)?;

    let mut model = Model::new(root, &[]);
    let mut next = 0;
    let frames = ((play + o.hold) * o.fps as f64).ceil() as usize;
    let (top, bottom) = (30.0, 24.0);
    let bh = h as f64 - top - bottom;
    let aspect = w as f64 / bh;
    let spin_rate = std::f64::consts::TAU / 14.0;
    for k in 0..=frames {
        let t = k as f64 / o.fps as f64;
        while next < timed.len() && timed[next].ts <= t {
            model.apply(&timed[next]);
            next += 1;
        }
        model.tick(t.min(play + 0.5));
        let visible: Vec<usize> = (0..model.brain.neurons.len()).filter(|&i| model.brain.neurons[i].touched).collect();
        let diff = t > play + 0.4;
        let angle = t * spin_rate;

        let mut c = Canvas::new(w, h);
        let at = |p: (f64, f64, f64)| {
            let s = project(p, angle, aspect);
            (s.0 * w as f64, top + (1.0 - s.1) * bh, s.2)
        };
        let b = &model.brain;
        // The hexagonal prism, tinted by the letters Claude wrote last.
        let (fr, fg, fb) = hsv(b.pen_hue, 0.55, 0.85);
        for (p, q) in hex_edges() {
            let (a, z) = (at(p), at(q));
            let depth = (a.2 + z.2) / 2.0;
            c.line(a.0, a.1, z.0, z.1, [fr as u8, fg as u8, fb as u8], 0.25 + 0.5 * depth);
        }
        let proj: Vec<(f64, f64, f64)> = b.neurons.iter().map(|n| at(n.p3)).collect();
        if !diff {
            for (&(i, j), &wt) in &b.synapses {
                if wt < 0.15 {
                    continue;
                }
                let (p, q) = (proj[i], proj[j]);
                c.line(p.0, p.1, q.0, q.1, [150, 160, 185], (0.1 + 0.45 * wt as f64) * (0.5 + 0.5 * (p.2 + q.2) / 2.0));
            }
            // Thinking: connections blink on and fade.
            for fl in &b.flashes {
                let level = flash_level(t - fl.start);
                if level < 0.03 {
                    continue;
                }
                let (p, q) = (at(b.end_point(fl.a)), at(b.end_point(fl.b)));
                let (r, g, bl) = hsv(fl.hue, 0.5 - 0.3 * level, 1.0);
                c.line(p.0, p.1, q.0, q.1, [r as u8, g as u8, bl as u8], 0.85 * level);
            }
            // File transfers: a wave sweeps along the connection.
            for p in &b.pulses {
                let tt = b.pulse_progress(p, t);
                let (a, z) = (b.neurons[p.from].p3, b.neurons[p.to].p3);
                for k in 0..24 {
                    let f = k as f64 / 23.0;
                    let u = tt - 0.35 * (1.0 - f);
                    if !(0.0..=1.0).contains(&u) {
                        continue;
                    }
                    let m = at((a.0 + (z.0 - a.0) * u, a.1 + (z.1 - a.1) * u, a.2 + (z.2 - a.2) * u));
                    c.disc(m.0, m.1, 0.8 + 1.6 * f, 2.5 * f, mix(PALETTE[p.color % 8], 0.6 * f * f), 0.25 + 0.75 * f);
                }
            }
        }
        let mut order = visible.clone();
        order.sort_by(|&x, &y| proj[x].2.total_cmp(&proj[y].2));
        for &i in &order {
            let n = &b.neurons[i];
            let (x, y, depth) = proj[i];
            let size = 0.7 + 0.6 * depth;
            let (r, g, bl) = neuron_rgb(n);
            let col = [r, g, bl];
            let act = n.activation as f64;
            if diff {
                if n.edited {
                    c.disc(x, y, 3.5 * size, 4.0, col, 1.0);
                } else {
                    c.disc(x, y, 1.5, 0.0, [70, 75, 90], 1.0);
                }
                continue;
            }
            c.disc(x, y, (2.0 + 2.5 * act) * size, 7.0 * act * size, col, 1.0);
            if n.edited {
                c.ring(x, y, 5.0 * size, mix(col, 0.5));
            }
            if n.conflict.is_some_and(|ct| t - ct < 6.0) {
                c.ring(x, y, 8.0 * size, [255, 60, 60]);
            }
        }
        // Labels.
        let mut hot: Vec<usize> = visible.clone();
        hot.sort_by(|&a, &z| b.neurons[z].activation.total_cmp(&b.neurons[a].activation));
        for &i in hot.iter().take(if diff { 40 } else { 5 }) {
            let n = &b.neurons[i];
            if (diff && !n.edited) || (!diff && n.activation < 0.4) {
                continue;
            }
            let (x, y, _) = proj[i];
            let name = basename(&n.path);
            let suffix = if diff { format!(" +{} -{}", n.plus, n.minus) } else { String::new() };
            let len = ((name.len() + suffix.len()) * 8) as i64;
            // Flip the label to the left of the dot near the right edge.
            let lx = if x as i64 + 8 + len > w as i64 - 4 { x as i64 - 8 - len } else { x as i64 + 8 };
            let mut cx = c.text(lx, y as i64 - 4, name, [225, 230, 240]);
            if diff {
                cx = c.text(cx + 4, y as i64 - 4, &format!("+{}", n.plus), [90, 220, 100]);
                c.text(cx + 4, y as i64 - 4, &format!("-{}", n.minus), [255, 100, 100]);
            }
        }
        // Title and footer.
        let goal = model.goal.current().map(|g| g.prompt.clone()).unwrap_or_default();
        let ascii: String = goal.chars().map(|ch| if ch.is_ascii() { ch } else { '?' }).collect();
        c.text(10, 11, &format!("> {}", one_line(&ascii, (w - 20) / 8 - 2)), [0, 205, 225]);
        let edited = b.neurons.iter().filter(|n| n.edited).count();
        let agents = model.agents.map.len();
        let footer = if diff {
            let (p, m) = b.neurons.iter().fold((0, 0), |(p, m), n| (p + n.plus, m + n.minus));
            format!("session diff: {edited} files  +{p} -{m}   ${:.2}", model.usage.total_cost())
        } else {
            format!(
                "{} files  {edited} edited  {agents} agents  ${:.2}",
                visible.len(),
                model.usage.total_cost()
            )
        };
        c.text(10, h as i64 - 17, &footer, [150, 160, 175]);
        c.text(w as i64 - 8 * 13 - 10, h as i64 - 17, "claude-brain", [90, 100, 115]);

        let mut frame = gif::Frame::from_rgb_speed(w as u16, h as u16, &c.px, 20);
        frame.delay = (100 / o.fps.max(1)) as u16;
        enc.write_frame(&frame)?;
    }
    Ok(())
}
