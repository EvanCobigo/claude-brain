//! Terminal renderer: goal bar, agent tree, brain, knowledge trees and ticker.

use ratatui::Frame;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::symbols::Marker;
use ratatui::text::{Line, Span};
use ratatui::widgets::canvas::{Canvas, Line as CLine, Points};
use ratatui::widgets::{Block, Clear, Paragraph, Wrap};

use crate::agents::Status;
use crate::alerts::Kind;
use crate::brain::{Brain, CLUSTER_NODES};
use crate::app::{App, Focus, Mode};
use crate::event::{self, MAIN, basename, one_line};
use crate::knowledge::CATEGORIES;

/// Agent colours, all phosphor shades so the screen stays green-on-black.
const PALETTE: [(u8, u8, u8); 8] = [
    (120, 255, 140), // green
    (90, 255, 215),  // aqua
    (205, 255, 90),  // lime
    (255, 200, 80),  // amber
    (130, 210, 255), // ice
    (255, 150, 120), // coral
    (175, 255, 205), // mint
    (235, 255, 160), // pale
];

pub fn agent_rgb(i: usize) -> (u8, u8, u8) {
    PALETTE[i % PALETTE.len()]
}

pub fn agent_color(i: usize) -> Color {
    let (r, g, b) = agent_rgb(i);
    Color::Rgb(r, g, b)
}

/// The hacker-terminal palette.
pub mod theme {
    use ratatui::style::Color;
    pub const TEXT: Color = Color::Rgb(150, 255, 170);
    pub const HOT: Color = Color::Rgb(225, 255, 230);
    pub const MID: Color = Color::Rgb(70, 205, 105);
    pub const DIM: Color = Color::Rgb(38, 115, 58);
    pub const FAINT: Color = Color::Rgb(22, 70, 35);
    pub const ACCENT: Color = Color::Rgb(90, 255, 215);
    pub const AMBER: Color = Color::Rgb(255, 196, 70);
    pub const RED: Color = Color::Rgb(255, 85, 70);
    pub const BG: Color = Color::Rgb(0, 0, 0);
    /// Every other row is a shade lighter: light scanlines.
    pub const SCAN: Color = Color::Rgb(0, 13, 5);
    pub const SELECT: Color = Color::Rgb(0, 55, 20);

    fn gray(level: u8) -> Color {
        // A grey of this brightness, as a green of the same brightness.
        let l = level as f64 / 255.0;
        Color::Rgb((l * 120.0) as u8, (40.0 + l * 215.0) as u8, (l * 140.0) as u8)
    }

    pub fn fg(c: Color) -> Color {
        match c {
            Color::Reset | Color::Gray => TEXT,
            Color::White => HOT,
            Color::DarkGray => DIM,
            Color::Black => BG,
            Color::Green => MID,
            Color::LightGreen => TEXT,
            Color::Cyan | Color::LightCyan | Color::Blue | Color::LightBlue => ACCENT,
            Color::Yellow | Color::LightYellow => AMBER,
            Color::Red | Color::LightRed => RED,
            Color::Magenta | Color::LightMagenta => Color::Rgb(205, 255, 90),
            Color::Indexed(i) if (232..=255).contains(&i) => gray(((i - 232) as u16 * 255 / 23) as u8),
            Color::Indexed(_) => TEXT,
            other => other,
        }
    }

    pub fn bg(c: Color, row: u16) -> Color {
        match c {
            Color::Reset | Color::Black => {
                if row % 2 == 1 { SCAN } else { BG }
            }
            Color::Indexed(_) => SELECT,
            other => fg(other),
        }
    }

    /// Recolour a finished frame into the palette and lay the scanlines on.
    pub fn apply(buf: &mut ratatui::buffer::Buffer) {
        let area = buf.area;
        for y in area.top()..area.bottom() {
            for x in area.left()..area.right() {
                if let Some(cell) = buf.cell_mut((x, y)) {
                    let (f, b) = (fg(cell.fg), bg(cell.bg, y));
                    cell.set_fg(f);
                    cell.set_bg(b);
                }
            }
        }
    }
}

fn clock_str(ts: f64) -> String {
    chrono::DateTime::from_timestamp(ts as i64, 0)
        .map(|d| d.with_timezone(&chrono::Local).format("%H:%M:%S").to_string())
        .unwrap_or_default()
}

fn dur(secs: f64) -> String {
    let s = secs.max(0.0) as u64;
    if s >= 3600 {
        format!("{}:{:02}:{:02}", s / 3600, (s / 60) % 60, s % 60)
    } else {
        format!("{:02}:{:02}", s / 60, s % 60)
    }
}

/// Plain ASCII borders, like an old terminal.
const ASCII_BORDER: ratatui::symbols::border::Set = ratatui::symbols::border::Set {
    top_left: "+",
    top_right: "+",
    bottom_left: "+",
    bottom_right: "+",
    vertical_left: "|",
    vertical_right: "|",
    horizontal_top: "-",
    horizontal_bottom: "-",
};

fn pane(title: &str, focused: bool) -> Block<'static> {
    let b = Block::bordered().border_set(ASCII_BORDER).title(Span::styled(
        format!("[ {title} ]"),
        Style::new().fg(if focused { theme::HOT } else { theme::TEXT }).add_modifier(Modifier::BOLD),
    ));
    b.border_style(Style::new().fg(if focused { theme::MID } else { theme::DIM }))
}

pub fn draw(f: &mut Frame, app: &mut App) {
    let [goal, body, ticker] =
        Layout::vertical([Constraint::Length(5), Constraint::Min(6), Constraint::Length(3)]).areas(f.area());
    draw_goal(f, app, goal);
    if app.zoom {
        match app.focus {
            Focus::Agents => draw_agents(f, app, body),
            Focus::Brain => draw_brain(f, app, body),
            Focus::Knowledge => draw_knowledge(f, app, body),
            Focus::Usage => draw_usage(f, app, body),
        }
    } else if app.multi {
        let [a, b] = Layout::horizontal([Constraint::Percentage(26), Constraint::Min(20)]).areas(body);
        draw_agents(f, app, a);
        draw_multi(f, app, b);
    } else {
        let [a, b, k] = Layout::horizontal([
            Constraint::Percentage(26),
            Constraint::Min(20),
            Constraint::Percentage(28),
        ])
        .areas(body);
        let ins_h = insights_height(app).min(a.height / 2);
        if ins_h >= 5 {
            let [ag, ins] = Layout::vertical([Constraint::Min(5), Constraint::Length(ins_h)]).areas(a);
            draw_agents(f, app, ag);
            draw_insights(f, app, ins);
        } else {
            draw_agents(f, app, a);
        }
        draw_brain(f, app, b);
        let n_ag = app.m().usage.per_agent.len().min(6) as u16;
        let usage_h = (n_ag * 2 + 12).clamp(14, 26).min(k.height * 2 / 3);
        let [kn, us] = Layout::vertical([Constraint::Min(5), Constraint::Length(usage_h)]).areas(k);
        draw_knowledge(f, app, kn);
        draw_usage(f, app, us);
    }
    draw_ticker(f, app, ticker);
    if app.show_goals {
        draw_goal_history(f, app);
    }
    if app.show_help {
        draw_help(f);
    }
    if app.show_alerts {
        draw_alerts(f, app);
    }
    theme::apply(f.buffer_mut());
}

fn mode_badge(app: &App) -> Span<'static> {
    let (text, color) = match (app.mode, app.follow, app.playing) {
        (Mode::Live, true, _) => (" ● LIVE ".to_string(), Color::Green),
        (Mode::Demo, true, _) => (" ● DEMO ".to_string(), Color::Magenta),
        (Mode::Relay, true, _) => (" ● CLOUD ".to_string(), Color::LightBlue),
        (_, _, false) => (" ❚❚ PAUSED ".to_string(), Color::Yellow),
        (_, _, true) => (format!(" ▶ {}× ", app.speed), Color::Cyan),
    };
    Span::styled(text, Style::new().fg(Color::Black).bg(color).add_modifier(Modifier::BOLD))
}

fn draw_goal(f: &mut Frame, app: &App, area: Rect) {
    let g = &app.m().goal;
    let title = if app.sessions.len() > 1 {
        format!("GOAL · session {} ({}/{}) [s]", crate::model::short_id(&app.m().session), app.sel + 1, app.sessions.len())
    } else {
        "GOAL".to_string()
    };
    let block = pane(&title, false).title_top(Line::from(mode_badge(app)).right_aligned());
    let inner_w = area.width.saturating_sub(2) as usize;
    let (done, total) = g.progress();
    let elapsed = match g.current() {
        Some(c) => dur(g.stopped_at.unwrap_or(app.clock).max(c.start) - c.start),
        None => "--:--".into(),
    };
    let bar_w = 10;
    let filled = if total == 0 { 0 } else { done * bar_w / total };
    let right = vec![
        Span::raw("["),
        Span::styled("█".repeat(filled), Style::new().fg(Color::Green)),
        Span::styled("░".repeat(bar_w - filled), Style::new().fg(Color::DarkGray)),
        Span::raw(format!("] {done}/{total} todos  ⏱ {elapsed} ")),
    ];
    let right_w: usize = right.iter().map(|s| s.width()).sum();
    let prompt = g.current().map(|c| c.prompt.as_str()).unwrap_or("waiting for a prompt…");
    let left_w = inner_w.saturating_sub(right_w + 3);
    let p = one_line(prompt, left_w);
    let pad = left_w.saturating_sub(p.chars().count());
    let mut l1 = vec![Span::styled(" ▶ ", Style::new().fg(Color::Cyan)), Span::styled(p, Style::new().bold())];
    l1.push(Span::raw(" ".repeat(pad)));
    l1.extend(right);

    let step = g
        .step()
        .or_else(|| app.m().agents.active_task())
        .or_else(|| {
            let m = app.m().agents.map.get(MAIN)?;
            (m.status.active() && !m.last_tool.is_empty()).then(|| m.last_tool.clone())
        })
        .unwrap_or_else(|| if g.stopped_at.is_some() { "turn finished".into() } else { "—".into() });
    let comp = g.current().map(|c| c.compactions).unwrap_or(0);
    let mut l2 = vec![
        Span::styled("   now: ", Style::new().fg(Color::DarkGray)),
        Span::styled(format!("\"{}\"", one_line(&step, inner_w.saturating_sub(24))), Style::new().fg(Color::Yellow)),
    ];
    if comp > 0 {
        l2.push(Span::styled(format!("  ⟲ {comp} compactions"), Style::new().fg(Color::DarkGray)));
    }
    let l3 = context_line(app, inner_w);
    f.render_widget(Paragraph::new(vec![Line::from(l1), Line::from(l2), l3]).block(block), area);
}

fn draw_agents(f: &mut Frame, app: &App, area: Rect) {
    let focused = app.focus == Focus::Agents;
    let mut title = "PROCESSES".to_string();
    if let Some(fid) = &app.filter {
        title = format!("PROCESSES · filter: {}", app.m().agent_label(fid));
    }
    let block = pane(&title, focused);
    let inner = block.inner(area);
    f.render_widget(block, area);
    let detail_h = if inner.height > 14 { 6 } else { 0 };
    let [list_area, detail_area] =
        Layout::vertical([Constraint::Min(1), Constraint::Length(detail_h)]).areas(inner);

    let rows = app.agent_rows();
    let w = list_area.width as usize;
    let mut lines: Vec<Line> = vec![];
    let head_l = "NAME";
    let head_r = " STATE    TIME";
    lines.push(Line::from(Span::styled(
        format!("{head_l}{}{head_r}", " ".repeat(w.saturating_sub(head_l.len() + head_r.len()))),
        Style::new().fg(theme::DIM).add_modifier(Modifier::UNDERLINED),
    )));
    let mut sel_line = 0;
    for (i, (depth, id, prefix)) in rows.iter().enumerate() {
        let Some(a) = app.m().agents.map.get(id) else { continue };
        let selected = i == app.agent_sel;
        if selected {
            sel_line = lines.len();
        }
        let status_color = match a.status {
            Status::Working => Color::LightGreen,
            Status::Waiting => Color::Green,
            Status::Done => Color::DarkGray,
            Status::Failed => Color::Red,
            Status::Queued => Color::Gray,
            Status::Idle => Color::DarkGray,
        };
        // Parallel agents pulse together.
        let pulse = a.status.active() && ((app.clock * 2.0) as i64 % 2 == 0);
        let mut glyph_style = Style::new().fg(status_color);
        if pulse {
            glyph_style = glyph_style.add_modifier(Modifier::BOLD);
        } else if a.status.active() {
            glyph_style = glyph_style.add_modifier(Modifier::DIM);
        }
        let end = a.ended.unwrap_or(app.clock);
        let elapsed = if a.started > 0.0 { dur(end - a.started) } else { String::new() };
        let right = format!(" {:<7}{:>6}", a.status.label(), elapsed);
        let name = if *depth == 0 { "main".to_string() } else { a.kind.clone() };
        let alert = app.m().alerts.active_for(id, app.clock, 300.0);
        let (filt, filt_color) = match alert {
            Some(al) if al.kind == Kind::Conflict => ("⚠ ", Color::LightRed),
            Some(_) => ("⚠ ", Color::Yellow),
            None if app.filter.as_deref() == Some(id.as_str()) => ("⧩ ", Color::Cyan),
            None => ("", Color::Cyan),
        };
        let left_w = prefix.chars().count() + 2 + filt.chars().count();
        let name_w = w.saturating_sub(left_w + right.chars().count());
        let name = one_line(&name, name_w);
        let pad = name_w.saturating_sub(name.chars().count());
        let mut spans = vec![
            Span::styled(prefix.clone(), Style::new().fg(Color::DarkGray)),
            Span::styled(format!("{} ", a.status.glyph()), glyph_style),
            Span::styled(filt.to_string(), Style::new().fg(filt_color).add_modifier(Modifier::BOLD)),
            Span::styled(name, Style::new().fg(agent_color(a.color)).add_modifier(Modifier::BOLD)),
            Span::raw(" ".repeat(pad)),
            Span::styled(right, Style::new().fg(status_color)),
        ];
        if selected {
            let st = if focused { Style::new().add_modifier(Modifier::REVERSED) } else { Style::new().bg(Color::Indexed(236)) };
            spans = spans.into_iter().map(|s| s.patch_style(st)).collect();
        }
        lines.push(Line::from(spans));

        // Child line: what the agent is doing, or its tool counts.
        let kid_prefix: String = if *depth == 0 {
            String::new()
        } else {
            let base: String = prefix.chars().take(prefix.chars().count().saturating_sub(2)).collect();
            let last = prefix.ends_with("└─");
            format!("{base}{}", if last { "  " } else { "│ " })
        };
        let has_kids = !a.children.is_empty();
        let joint = if has_kids { "│ " } else { "  " };
        let detail = if a.status == Status::Waiting && !a.last_tool.is_empty() {
            format!("└ {}", a.last_tool)
        } else if !a.tools.is_empty() {
            let mut ts = a.tools.clone();
            ts.sort_by(|x, y| y.1.cmp(&x.1));
            let s: Vec<String> = ts.iter().take(4).map(|(n, c)| format!("{n} ×{c}")).collect();
            format!("└ {}", s.join(", "))
        } else if !a.task.is_empty() && *depth > 0 {
            format!("└ {}", a.task)
        } else {
            String::new()
        };
        if !detail.is_empty() {
            let text = format!("{kid_prefix}{joint}{detail}");
            let text = if text.chars().count() > w { text.chars().take(w.saturating_sub(1)).chain(['…']).collect() } else { text };
            lines.push(Line::from(Span::styled(text, Style::new().fg(Color::DarkGray))));
        }
    }
    let h = list_area.height as usize;
    let scroll = sel_line.saturating_sub(h.saturating_sub(2));
    f.render_widget(Paragraph::new(lines).scroll((scroll as u16, 0)), list_area);

    if detail_h > 0 {
        if let Some((_, id, _)) = rows.get(app.agent_sel) {
            if let Some(a) = app.m().agents.map.get(id) {
                let mut d = vec![Line::from(Span::styled("─".repeat(detail_area.width as usize), Style::new().fg(Color::DarkGray)))];
                let label = app.m().agent_label(id);
                d.push(Line::from(vec![
                    Span::styled(label, Style::new().fg(agent_color(a.color)).bold()),
                    Span::styled("  [Enter] filter", Style::new().fg(Color::DarkGray)),
                ]));
                if !a.task.is_empty() {
                    d.push(Line::from(vec![Span::styled("task: ", Style::new().fg(Color::DarkGray)), Span::raw(a.task.clone())]));
                }
                if !a.last_message.is_empty() {
                    d.push(Line::from(vec![
                        Span::styled("said: ", Style::new().fg(Color::DarkGray)),
                        Span::styled(one_line(&a.last_message, 400), Style::new().italic()),
                    ]));
                }
                f.render_widget(Paragraph::new(d).wrap(Wrap { trim: true }), detail_area);
            }
        }
    }
}

/// What the network needs to know about each agent cluster.
#[derive(Clone)]
struct ClusterInfo {
    label: String,
    active: bool,
    failed: bool,
}

struct BrainView<'a> {
    b: &'a Brain,
    visible: Vec<usize>,
    now: f64,
    sel: Option<usize>,
    labels: bool,
    /// Seconds since the session diff map was switched on.
    diff_age: Option<f64>,
    blink: bool,
    /// Rotation of the hexagon, radians.
    angle: f64,
    /// Physical width / height of the canvas.
    aspect: f64,
    /// One entry per `b.clusters`.
    clusters: Vec<ClusterInfo>,
}

fn rgb(c: (u8, u8, u8), k: f64) -> Color {
    Color::Rgb((c.0 as f64 * k).min(255.0) as u8, (c.1 as f64 * k).min(255.0) as u8, (c.2 as f64 * k).min(255.0) as u8)
}

/// Blend toward white: 0 = the colour, 1 = white.
fn hot(c: (u8, u8, u8), w: f64) -> (u8, u8, u8) {
    let m = |x: u8| (x as f64 + (255.0 - x as f64) * w.clamp(0.0, 1.0)) as u8;
    (m(c.0), m(c.1), m(c.2))
}

fn cluster_infos(m: &crate::model::Model) -> Vec<ClusterInfo> {
    m.brain
        .clusters
        .iter()
        .map(|c| {
            let a = m.agents.map.get(&c.agent);
            ClusterInfo {
                label: if c.agent == MAIN { "main".into() } else { a.map(|a| a.kind.clone()).unwrap_or_else(|| "agent".into()) },
                active: a.is_none_or(|a| a.status.active() || a.status == Status::Idle),
                failed: a.is_some_and(|a| a.status == Status::Failed),
            }
        })
        .collect()
}

fn brain_canvas<'a>(v: BrainView<'a>) -> Canvas<'a, impl Fn(&mut ratatui::widgets::canvas::Context) + 'a> {
    use crate::brain::{End, flash_level, hex_edges, hsv, neuron_rgb, phosphor, project};
    let b = v.b;
    let mut is_vis = vec![false; b.neurons.len()];
    for &i in &v.visible {
        is_vis[i] = true;
    }
    let vis_end = move |e: &End, is_vis: &[bool]| match e {
        End::Neuron(i) => is_vis.get(*i).copied().unwrap_or(false),
        _ => true,
    };
    let proj: Vec<(f64, f64, f64)> = b.neurons.iter().map(|n| project(n.p3, v.angle, v.aspect)).collect();
    // Region labels sit at the middle of each region's visible neurons.
    let mut regions: Vec<(String, f64, f64, f64)> = vec![];
    for r in &b.regions {
        let pts: Vec<&(f64, f64, f64)> = v.visible.iter().filter(|&&i| &b.neurons[i].region == r).map(|&i| &proj[i]).collect();
        if !pts.is_empty() {
            let n = pts.len() as f64;
            regions.push((
                r.clone(),
                pts.iter().map(|p| p.0).sum::<f64>() / n,
                pts.iter().map(|p| p.1).sum::<f64>() / n,
                pts.iter().map(|p| p.2).sum::<f64>() / n,
            ));
        }
    }
    // The glowing wireframe: phosphor green, nudged by the letters written last.
    let frame_rgb = {
        let (r, g, bb) = hsv(phosphor(b.pen_hue), 0.75, 0.95);
        (r as u8, g as u8, bb as u8)
    };
    let edges: Vec<((f64, f64, f64), (f64, f64, f64))> = hex_edges()
        .into_iter()
        .map(|(p, q)| (project(p, v.angle, v.aspect), project(q, v.angle, v.aspect)))
        .collect();
    let in_diff = v.diff_age.is_some();
    let fade = v.diff_age.map(|a| (a / 2.5).clamp(0.0, 1.0)).unwrap_or(0.0);
    let cl_proj: Vec<((f64, f64, f64), Vec<(f64, f64, f64)>)> = b
        .clusters
        .iter()
        .map(|c| (project(c.center, v.angle, v.aspect), c.nodes.iter().map(|p| project(*p, v.angle, v.aspect)).collect()))
        .collect();
    Canvas::default().marker(Marker::Braille).x_bounds([0.0, 1.0]).y_bounds([0.0, 1.0]).paint(move |ctx| {
        // The hexagonal prism, back edges dimmer than front ones.
        for (p, q) in &edges {
            let depth = (p.2 + q.2) / 2.0;
            ctx.draw(&CLine { x1: p.0, y1: p.1, x2: q.0, y2: q.1, color: rgb(frame_rgb, 0.45 + 0.55 * depth) });
        }
        if !in_diff {
            for (&(i, j), &w) in &b.synapses {
                if w < 0.2 || !(is_vis[i] && is_vis[j]) {
                    continue;
                }
                let (p, q) = (proj[i], proj[j]);
                let k = (0.2 + 0.45 * w as f64) * (0.5 + 0.5 * (p.2 + q.2) / 2.0);
                ctx.draw(&CLine { x1: p.0, y1: p.1, x2: q.0, y2: q.1, color: rgb((90, 200, 120), k) });
            }
            // Agent clusters: spokes inside each one, and a tether to the file it's on.
            for (ci, c) in b.clusters.iter().enumerate() {
                let info = v.clusters.get(ci);
                let base = if info.is_some_and(|i| i.failed) { (255, 85, 70) } else { agent_rgb(c.color) };
                let live = info.is_none_or(|i| i.active);
                let act = c.activation as f64;
                let k = if live { 0.35 + 0.65 * act } else { 0.22 };
                let (center, nodes) = &cl_proj[ci];
                for n in nodes {
                    ctx.draw(&CLine { x1: center.0, y1: center.1, x2: n.0, y2: n.1, color: rgb(hot(base, act * 0.6), k * 0.8) });
                }
                if live {
                    if let Some(&f) = b.last_by_agent.get(&c.agent) {
                        if is_vis.get(f).copied().unwrap_or(false) {
                            let p = proj[f];
                            ctx.draw(&CLine { x1: center.0, y1: center.1, x2: p.0, y2: p.1, color: rgb(base, 0.18 + 0.3 * act) });
                        }
                    }
                }
            }
            ctx.layer();
            // Thinking: connections blink on and fade down, white-hot at the peak.
            for fl in &b.flashes {
                let level = flash_level(v.now - fl.start);
                if level < 0.03 {
                    continue;
                }
                let (p, q) = (project(b.end_point(fl.a), v.angle, v.aspect), project(b.end_point(fl.b), v.angle, v.aspect));
                let (r, g, bb) = hsv(phosphor(fl.hue), 0.7 - 0.55 * level, 0.25 + 0.75 * level);
                ctx.draw(&CLine { x1: p.0, y1: p.1, x2: q.0, y2: q.1, color: Color::Rgb(r as u8, g as u8, bb as u8) });
            }
            ctx.layer();
            // File transfers: a wave sweeps along the connection, bright at its head.
            for p in &b.pulses {
                if !(vis_end(&p.from, &is_vis) && vis_end(&p.to, &is_vis)) {
                    continue;
                }
                let t = b.pulse_progress(p, v.now);
                let (a, c) = (b.end_point(p.from), b.end_point(p.to));
                let base = agent_rgb(p.color);
                for k in 0..16 {
                    let f = k as f64 / 15.0; // 0 = tail, 1 = head
                    let tt = t - 0.35 * (1.0 - f);
                    if !(0.0..=1.0).contains(&tt) {
                        continue;
                    }
                    let m = (a.0 + (c.0 - a.0) * tt, a.1 + (c.1 - a.1) * tt, a.2 + (c.2 - a.2) * tt);
                    let s = project(m, v.angle, v.aspect);
                    ctx.draw(&Points { coords: &[(s.0, s.1)], color: rgb(hot(base, 0.6 * f * f), 0.3 + 0.7 * f) });
                }
            }
        }
        ctx.layer();
        if v.labels {
            for (r, x, y, d) in &regions {
                let label = if r == "." { "./".to_string() } else { format!("{r}/") };
                let shade = (236.0 + 8.0 * d) as u8;
                ctx.print(*x - 0.02, *y + 0.07, Span::styled(label, Style::new().fg(Color::Indexed(shade)).italic()));
            }
        }
        // Cluster nodes and names.
        if !in_diff {
            for (ci, c) in b.clusters.iter().enumerate() {
                let info = v.clusters.get(ci);
                let live = info.is_none_or(|i| i.active);
                let base = if info.is_some_and(|i| i.failed) { (255, 85, 70) } else { agent_rgb(c.color) };
                let act = c.activation as f64;
                let (center, nodes) = &cl_proj[ci];
                for (j, n) in nodes.iter().enumerate() {
                    // Nodes flicker in turn while the agent is busy.
                    let flick = live && act > 0.15 && ((v.now * 6.0) as usize + j) % CLUSTER_NODES < 2;
                    let glyph = if flick || act > 0.6 { "●" } else { "•" };
                    let k = if live { 0.45 + 0.55 * act } else { 0.3 };
                    let col = rgb(hot(base, if flick { 0.7 } else { act * 0.5 }), k * (0.6 + 0.4 * n.2));
                    ctx.print(n.0, n.1, Span::styled(glyph, Style::new().fg(col)));
                }
                if v.labels && live {
                    if let Some(i) = info {
                        let st = Style::new().fg(rgb(base, if live { 0.9 } else { 0.4 })).add_modifier(Modifier::BOLD);
                        ctx.print(center.0 + 0.03, center.1 + 0.06, Span::styled(format!("<{}>", i.label), st));
                    }
                }
            }
        }
        // Far neurons first, so near ones draw on top.
        let mut order = v.visible.clone();
        order.sort_by(|&x, &y| proj[x].2.total_cmp(&proj[y].2));
        for &i in &order {
            let n = &b.neurons[i];
            let (x, y, depth) = proj[i];
            let conflict = n.conflict.is_some_and(|t| v.now - t < 600.0);
            let near = 0.5 + 0.5 * depth;
            let (glyph, mut st) = if conflict {
                ("!", Style::new().fg(Color::White).bg(Color::Red).add_modifier(Modifier::BOLD))
            } else if in_diff {
                if n.edited {
                    ("◆", Style::new().fg(rgb(neuron_rgb(n), 1.0)).add_modifier(Modifier::BOLD))
                } else {
                    let shade = 240u8.saturating_sub((fade * 6.0) as u8);
                    ("·", Style::new().fg(Color::Indexed(shade)))
                }
            } else {
                let g = if n.activation > 0.6 {
                    "●"
                } else if n.edited {
                    "◆"
                } else if n.activation > 0.12 || n.touched {
                    "•"
                } else {
                    "·"
                };
                (g, Style::new().fg(rgb(neuron_rgb(n), near)))
            };
            if n.activation > 0.6 && !in_diff {
                st = st.add_modifier(Modifier::BOLD);
            }
            if (conflict && v.blink) || Some(i) == v.sel {
                st = st.add_modifier(Modifier::REVERSED);
            }
            ctx.print(x, y, Span::styled(glyph, st));
        }
        if !v.labels {
            return;
        }
        let mut labelled = 0;
        for &i in order.iter().rev() {
            let n = &b.neurons[i];
            let conflict = n.conflict.is_some_and(|t| v.now - t < 600.0);
            let (x, y) = (proj[i].0 + 0.012, proj[i].1);
            if in_diff {
                if n.edited {
                    ctx.print(
                        x,
                        y,
                        Line::from(vec![
                            Span::styled(basename(&n.path).to_string(), Style::new().fg(Color::White)),
                            Span::styled(format!(" +{}", n.plus), Style::new().fg(Color::Green)),
                            Span::styled(format!(" -{}", n.minus), Style::new().fg(Color::Red)),
                        ]),
                    );
                }
                continue;
            }
            let hot_n = n.activation > 0.45 && labelled < 6;
            if hot_n || conflict || Some(i) == v.sel {
                if hot_n {
                    labelled += 1;
                }
                let st = if Some(i) == v.sel {
                    Style::new().fg(Color::Black).bg(Color::Green)
                } else if conflict {
                    Style::new().fg(Color::LightRed).add_modifier(Modifier::BOLD)
                } else {
                    Style::new().fg(rgb(neuron_rgb(n), 1.0))
                };
                ctx.print(x, y, Span::styled(basename(&n.path).to_string(), st));
            }
        }
    })
}

fn draw_brain(f: &mut Frame, app: &mut App, area: Rect) {
    if app.multi {
        return draw_multi(f, app, area);
    }
    let focused = app.focus == Focus::Brain;
    let visible = app.visible_neurons();
    let diff_age = app.diff_age();
    let b = &app.m().brain;
    let title = if diff_age.is_some() {
        let edited: Vec<_> = b.neurons.iter().filter(|n| n.edited).collect();
        let (p, m): (usize, usize) = edited.iter().fold((0, 0), |(p, m), n| (p + n.plus, m + n.minus));
        format!("NETWORK · session diff: {} files +{p} -{m}  [d] back", edited.len())
    } else if app.show_all {
        "NETWORK · all files".to_string()
    } else {
        "NETWORK · clusters = agents, colour = letters written, white = most used".to_string()
    };
    let block = pane(&title, focused);
    let inner = block.inner(area);
    f.render_widget(block, area);
    let [canvas_area, info_area] = Layout::vertical([Constraint::Min(3), Constraint::Length(2)]).areas(inner);
    app.brain_aspect = canvas_area.width as f64 / (canvas_area.height.max(1) as f64 * 2.0);
    let b = &app.m().brain;
    let sel = app.neuron_sel;
    let view = BrainView {
        b,
        visible: visible.clone(),
        now: app.clock,
        sel,
        labels: true,
        diff_age,
        blink: (app.clock * 2.0) as i64 % 2 == 0,
        angle: app.spin(),
        aspect: app.brain_aspect,
        clusters: cluster_infos(app.m()),
    };
    f.render_widget(brain_canvas(view), canvas_area);

    let mut info = vec![];
    if let Some(n) = sel.and_then(|i| b.neurons.get(i)) {
        let last = n.touches.last().map(|t| {
            format!(
                "last: {} by {} ({})",
                clock_str(t.ts),
                app.m().agent_label(&t.agent),
                if t.edit { "edit" } else { "read" }
            )
        });
        info.push(Line::from(vec![
            Span::styled(n.path.clone(), Style::new().fg(Color::Cyan).bold()),
            Span::styled(
                format!("  reads {}  edits {} (+{} -{})  act {:.2}", n.reads, n.edits, n.plus, n.minus, n.activation),
                Style::new().fg(Color::Gray),
            ),
        ]));
        info.push(Line::from(Span::styled(last.unwrap_or_else(|| "never touched".into()), Style::new().fg(Color::DarkGray))));
    } else {
        let firing = visible.iter().filter(|&&i| b.neurons[i].activation > 0.6).count();
        info.push(Line::from(vec![
            Span::styled("●", Style::new().fg(Color::White).bold()),
            Span::raw(" firing  "),
            Span::styled("◆", Style::new().fg(Color::Yellow)),
            Span::raw(" edited  "),
            Span::styled("•", Style::new().fg(Color::Gray)),
            Span::raw(" used  "),
            Span::styled("·", Style::new().fg(Color::DarkGray)),
            Span::raw(" idle  "),
            Span::styled("!", Style::new().fg(Color::White).bg(Color::Red)),
            Span::raw(" conflict"),
        ]));
        info.push(Line::from(Span::styled(
            format!(
                "{} neurons · {} synapses · {} firing   [h] all files [d] diff [m] sessions",
                visible.len(),
                b.synapses.len(),
                firing
            ),
            Style::new().fg(Color::DarkGray),
        )));
    }
    f.render_widget(Paragraph::new(info), info_area);
}

/// All sessions side by side as small brains.
fn draw_multi(f: &mut Frame, app: &mut App, area: Rect) {
    let n = app.sessions.len().max(1);
    let cols = (n as f64).sqrt().ceil() as usize;
    let rows = n.div_ceil(cols);
    let row_areas = Layout::vertical(vec![Constraint::Ratio(1, rows as u32); rows]).split(area);
    for (r, row_area) in row_areas.iter().enumerate() {
        let col_areas = Layout::horizontal(vec![Constraint::Ratio(1, cols as u32); cols]).split(*row_area);
        for (c, cell) in col_areas.iter().enumerate() {
            let i = r * cols + c;
            if i >= app.sessions.len() {
                continue;
            }
            let m = &app.sessions[i];
            let goal = m.goal.current().map(|g| g.prompt.clone()).unwrap_or_else(|| "no prompt yet".into());
            let edited = m.brain.neurons.iter().filter(|n| n.edited).count();
            let title = format!(
                "{} · {} · {} edited · ${:.2}",
                crate::model::short_id(if m.session.is_empty() { "-" } else { &m.session }),
                one_line(&goal, (cell.width as usize).saturating_sub(34)),
                edited,
                m.usage.total_cost()
            );
            let block = pane(&title, i == app.sel);
            let inner = block.inner(*cell);
            f.render_widget(block, *cell);
            let view = BrainView {
                b: &m.brain,
                visible: app.visible_in(i),
                now: app.clock,
                sel: None,
                labels: inner.width > 50,
                diff_age: None,
                blink: (app.clock * 2.0) as i64 % 2 == 0,
                angle: app.spin() + i as f64 * 0.7,
                aspect: inner.width as f64 / (inner.height.max(1) as f64 * 2.0),
                clusters: cluster_infos(m),
            };
            f.render_widget(brain_canvas(view), inner);
        }
    }
}

fn draw_knowledge(f: &mut Frame, app: &App, area: Rect) {
    let focused = app.focus == Focus::Knowledge;
    let mut title = "KNOWLEDGE".to_string();
    if !app.query.is_empty() {
        title = format!("KNOWLEDGE · /{}", app.query);
    }
    let block = pane(&title, focused);
    let inner = block.inner(area);
    f.render_widget(block, area);
    let search_h = if app.typing_query { 1 } else { 0 };
    let [list_area, search_area] = Layout::vertical([Constraint::Min(1), Constraint::Length(search_h)]).areas(inner);
    let rows = app.know_rows();
    let w = list_area.width as usize;
    let mut lines = vec![];
    for (i, r) in rows.iter().enumerate() {
        let indent = "  ".repeat(r.depth);
        let arrow = if r.has_children || r.leaf.is_none() {
            if r.expanded { "▾ " } else { "▸ " }
        } else {
            "  "
        };
        let mut spans = vec![Span::raw(indent), Span::styled(arrow, Style::new().fg(Color::DarkGray))];
        if r.depth == 0 {
            spans.push(Span::styled(r.label.clone(), Style::new().bold()));
        } else if let Some(ei) = r.leaf {
            let e = &app.m().knowledge.entries[ei];
            let color = e
                .agents
                .last()
                .map(|a| agent_color(app.m().agents.color(a)))
                .unwrap_or(Color::Gray);
            let mut tail = String::new();
            if e.cat == 1 {
                tail = format!(" +{} -{}", e.plus, e.minus);
            }
            if e.cat == 5 || (e.count > 1 && e.cat != 1) {
                tail.push_str(&format!(" ×{}", e.count));
            }
            let mark = match e.ok {
                Some(true) => Span::styled(" ✓", Style::new().fg(Color::Green)),
                Some(false) => Span::styled(" ✗", Style::new().fg(Color::Red)),
                None if e.cat == 4 => Span::styled(" …", Style::new().fg(Color::Yellow)),
                None => Span::raw(""),
            };
            let room = w.saturating_sub(r.depth * 2 + 4 + tail.chars().count() + 2);
            spans.push(Span::styled("● ", Style::new().fg(color)));
            spans.push(Span::raw(one_line(&r.label, room)));
            spans.push(Span::styled(tail, Style::new().fg(Color::DarkGray)));
            spans.push(mark);
        } else {
            spans.push(Span::styled(r.label.clone(), Style::new().fg(Color::Blue)));
            spans.push(Span::styled(format!(" ({})", r.count), Style::new().fg(Color::DarkGray)));
        }
        let mut line = Line::from(spans);
        if i == app.know_sel {
            line = line.patch_style(if focused { Style::new().add_modifier(Modifier::REVERSED) } else { Style::new().bg(Color::Indexed(236)) });
        }
        lines.push(line);
    }
    if rows.iter().all(|r| r.depth == 0 && r.count == 0) {
        lines.push(Line::from(""));
        lines.push(Line::from(Span::styled("  nothing learned yet", Style::new().fg(Color::DarkGray))));
    }
    let h = list_area.height as usize;
    let scroll = app.know_sel.saturating_sub(h.saturating_sub(2));
    f.render_widget(Paragraph::new(lines).scroll((scroll as u16, 0)), list_area);
    if app.typing_query {
        f.render_widget(
            Paragraph::new(Line::from(vec![Span::styled("/", Style::new().fg(Color::Cyan)), Span::raw(format!("{}▏", app.query))])),
            search_area,
        );
    }
    let _ = CATEGORIES;
}

const HEAT_ROWS: usize = 8;

/// Rows the heat map and test feed want, borders included.
fn insights_height(app: &App) -> u16 {
    let ins = &app.m().insights;
    if ins.files.is_empty() && ins.tests.is_empty() {
        return 0;
    }
    let heat = ins.files.len().min(HEAT_ROWS) + usize::from(ins.files.len() > HEAT_ROWS);
    let tests = if ins.tests.is_empty() { 0 } else { ins.tests.len() + 1 };
    (heat + tests + 2) as u16
}

/// Dim to white-hot as `k` goes 0 to 1.
fn heat_color(k: f64) -> Color {
    let k = k.clamp(0.0, 1.0);
    let (a, b) = ((22.0, 70.0, 35.0), (225.0, 255.0, 230.0));
    let m = |x: f64, y: f64| (x + (y - x) * k) as u8;
    Color::Rgb(m(a.0, b.0), m(a.1, b.1), m(a.2, b.2))
}

fn draw_insights(f: &mut Frame, app: &App, area: Rect) {
    let block = pane("HEAT · TESTS", false);
    let inner = block.inner(area);
    f.render_widget(block, area);
    let ins = &app.m().insights;
    let w = inner.width as usize;
    let hottest = ins.hottest();
    let max = hottest.first().map(|h| h.1.touches()).unwrap_or(1).max(1) as f64;
    let mut lines: Vec<Line> = vec![];
    for (path, h) in hottest.iter().take(HEAT_ROWS) {
        let n = format!(" {}{}", if h.edits > 0 { "◆" } else { " " }, h.touches());
        let color = heat_color(0.15 + 0.85 * h.touches() as f64 / max);
        let name = one_line(path, w.saturating_sub(n.chars().count()));
        let pad = w.saturating_sub(name.chars().count() + n.chars().count());
        lines.push(Line::from(vec![
            Span::styled(name, Style::new().fg(color)),
            Span::raw(" ".repeat(pad)),
            Span::styled(n, Style::new().fg(color)),
        ]));
    }
    if hottest.len() > HEAT_ROWS {
        lines.push(Line::from(Span::styled(format!("+{} more", hottest.len() - HEAT_ROWS), Style::new().fg(theme::DIM))));
    }
    if !ins.tests.is_empty() {
        lines.push(Line::from(Span::styled("tests", Style::new().fg(theme::DIM).add_modifier(Modifier::UNDERLINED))));
        for t in ins.tests.iter().rev() {
            let (mark, color) = match t.ok {
                Some(true) => ("✓", theme::MID),
                Some(false) => ("✗", theme::RED),
                None => ("…", theme::AMBER),
            };
            let counts = match (t.passed, t.failed) {
                (Some(p), Some(f)) if f > 0 => format!(" {p}✓ {f}✗"),
                (Some(p), _) => format!(" {p}✓"),
                _ => String::new(),
            };
            let cmd = one_line(&t.cmd, w.saturating_sub(2 + counts.chars().count()));
            lines.push(Line::from(vec![
                Span::styled(format!("{mark} "), Style::new().fg(color).add_modifier(Modifier::BOLD)),
                Span::styled(cmd, Style::new().fg(theme::TEXT)),
                Span::styled(counts, Style::new().fg(color)),
            ]));
        }
    }
    f.render_widget(Paragraph::new(lines), inner);
}

fn draw_ticker(f: &mut Frame, app: &App, area: Rect) {
    let keys = " [Tab] focus [z] zoom [space] pause [←→] scrub [d] diff [m] sessions [a] alerts [R] reel [?] help [q] quit ";
    let mut block = Block::bordered()
        .border_set(ASCII_BORDER)
        .border_style(Style::new().fg(Color::DarkGray))
        .title_bottom(Line::from(Span::styled(keys, Style::new().fg(Color::Gray))));
    // Timeline position.
    let (start, end) = (app.start_ts(), app.end_ts());
    if end > start {
        let width = 24usize;
        let pos = (((app.clock - start) / (end - start)).clamp(0.0, 1.0) * (width - 1) as f64) as usize;
        let bar: String = (0..width).map(|i| if i == pos { '●' } else if i < pos { '━' } else { '─' }).collect();
        block = block.title_top(
            Line::from(vec![
                Span::styled(format!(" {} ", app.source), Style::new().fg(Color::DarkGray)),
                Span::styled(bar, Style::new().fg(Color::Cyan)),
                Span::raw(format!(" {} / {} ", dur(app.clock - start), dur(end - start))),
            ])
            .right_aligned(),
        );
    }
    if let Some((msg, at)) = &app.status {
        if at.elapsed().as_secs_f64() < 8.0 {
            block = block.title_top(Line::from(Span::styled(format!(" {msg} "), Style::new().fg(Color::Black).bg(Color::Cyan))));
        }
    }
    let w = area.width.saturating_sub(2) as usize;
    let mut items: Vec<Vec<Span>> = vec![];
    let mut used = 0;
    let session_events: Vec<&crate::event::Event> = app.session_events().collect();
    for ev in session_events.into_iter().rev() {
        let agent = ev.agent();
        let what = match ev.kind() {
            "PreToolUse" => event::tool_summary(ev.tool(), ev.input()),
            "PostToolUseFailure" => format!("✗ {}", ev.tool()),
            "UserPromptSubmit" => format!("prompt \"{}\"", one_line(ev.str("prompt").unwrap_or(""), 30)),
            "SubagentStart" => "started".into(),
            "SubagentStop" => "finished".into(),
            "Stop" => "turn done".into(),
            "PreCompact" => "compacting".into(),
            _ => continue,
        };
        let who = if agent == MAIN {
            "main".to_string()
        } else {
            app.m().agents.map.get(&agent).map(|a| a.kind.clone()).unwrap_or_else(|| "agent".into())
        };
        let color = agent_color(app.m().agents.color(&agent));
        let item = vec![
            Span::styled(format!("{} ", clock_str(ev.ts)), Style::new().fg(Color::DarkGray)),
            Span::styled(who.clone(), Style::new().fg(color)),
            Span::styled(" → ", Style::new().fg(Color::DarkGray)),
            Span::raw(what.clone()),
            Span::raw("   "),
        ];
        let len = 9 + who.chars().count() + 3 + what.chars().count() + 3;
        if used + len > w && !items.is_empty() {
            break;
        }
        used += len;
        items.push(item);
        if used > w {
            break;
        }
    }
    items.reverse();
    let spans: Vec<Span> = items.into_iter().flatten().collect();
    f.render_widget(Paragraph::new(Line::from(spans)).block(block), area);
}

fn centered(area: Rect, w: u16, h: u16) -> Rect {
    let w = w.min(area.width.saturating_sub(4));
    let h = h.min(area.height.saturating_sub(2));
    Rect { x: area.x + (area.width - w) / 2, y: area.y + (area.height - h) / 2, width: w, height: h }
}

fn draw_goal_history(f: &mut Frame, app: &App) {
    let area = centered(f.area(), 90, 20);
    f.render_widget(Clear, area);
    let hist = &app.m().goal.history;
    let mut lines = vec![];
    if hist.is_empty() {
        lines.push(Line::from("No prompts yet."));
    }
    let n = hist.len();
    for (i, g) in hist.iter().enumerate().rev() {
        let cur = i + 1 == n;
        lines.push(Line::from(vec![
            Span::styled(format!("{:>2}. {} ", i + 1, clock_str(g.start)), Style::new().fg(Color::DarkGray)),
            Span::styled(
                one_line(&g.prompt, area.width.saturating_sub(40) as usize),
                if cur { Style::new().bold().fg(Color::Cyan) } else { Style::new() },
            ),
            Span::styled(
                format!(
                    "  {}/{} todos{}",
                    g.todos_done,
                    g.todos_total,
                    if g.compactions > 0 { format!(" ⟲{}", g.compactions) } else { String::new() }
                ),
                Style::new().fg(Color::DarkGray),
            ),
        ]));
    }
    if !app.m().goal.todos.is_empty() {
        lines.push(Line::from(""));
        lines.push(Line::from(Span::styled("Current todos", Style::new().bold())));
        for t in &app.m().goal.todos {
            let (g, c) = match t.status.as_str() {
                "completed" => ("✓", Color::Green),
                "in_progress" => ("▶", Color::Yellow),
                "deleted" => continue,
                _ => ("○", Color::Gray),
            };
            lines.push(Line::from(vec![Span::styled(format!(" {g} "), Style::new().fg(c)), Span::raw(t.content.clone())]));
        }
    }
    f.render_widget(
        Paragraph::new(lines)
            .wrap(Wrap { trim: false })
            .block(pane("GOAL HISTORY · any key closes", true)),
        area,
    );
}

fn draw_help(f: &mut Frame) {
    let area = centered(f.area(), 66, 28);
    f.render_widget(Clear, area);
    let rows = [
        ("Tab / 1-4", "focus agents, brain, knowledge, usage"),
        ("z", "zoom the focused pane"),
        ("↑↓ j k", "move selection (brain: cycle neurons)"),
        ("Enter", "agents: filter by agent · knowledge: open, or jump to neuron"),
        ("Esc", "clear filter, search and selection"),
        ("/", "search the knowledge trees"),
        ("space", "pause / resume"),
        ("← →", "scrub 5 s (Shift: 60 s)"),
        ("Home / End", "jump to start / end (live: back to live)"),
        ("+ -", "playback speed"),
        ("h", "show every file in the repo as a neuron"),
        ("d", "session diff map: only changed files, with +/-"),
        ("s / S", "next / previous session"),
        ("m", "all sessions side by side"),
        ("a", "alerts: loops, re-reads, conflicts, turn limits"),
        ("R", "export a GIF highlight reel of this session"),
        ("g", "goal history and todos"),
        ("q", "quit"),
    ];
    let lines: Vec<Line> = rows
        .iter()
        .map(|(k, d)| Line::from(vec![Span::styled(format!(" {k:<13}"), Style::new().fg(Color::Cyan).bold()), Span::raw(*d)]))
        .collect();
    f.render_widget(Paragraph::new(lines).wrap(Wrap { trim: false }).block(pane("KEYS · any key closes", true)), area);
}

fn tokens(n: u64) -> String {
    if n >= 1_000_000 {
        format!("{:.1}M", n as f64 / 1e6)
    } else if n >= 1_000 {
        format!("{}k", n / 1000)
    } else {
        n.to_string()
    }
}

/// Third goal-bar line: the context meter with compaction markers, and the latest alert.
fn context_line(app: &App, width: usize) -> Line<'static> {
    let u = &app.m().usage;
    let win = app.context_window();
    let used = u.context_now();
    let ratio = if win == 0 { 0.0 } else { (used as f64 / win as f64).clamp(0.0, 1.0) };
    let bar_w = 16;
    let filled = (ratio * bar_w as f64).round() as usize;
    let color = if ratio > 0.85 {
        Color::Red
    } else if ratio > 0.6 {
        Color::Yellow
    } else {
        Color::Green
    };
    let mut spans = vec![
        Span::styled("   ctx ", Style::new().fg(Color::DarkGray)),
        Span::styled("█".repeat(filled), Style::new().fg(color)),
        Span::styled("░".repeat(bar_w - filled), Style::new().fg(Color::DarkGray)),
        Span::raw(format!(" {:>3.0}% {}/{} ", ratio * 100.0, tokens(used), tokens(win))),
    ];
    // History: context size over the session, with ┃ where it compacted.
    let hist_w = 24usize;
    if let (Some(first), Some(last)) = (u.context.first(), u.context.last()) {
        let span = (last.0 - first.0).max(1.0);
        let mut cells = vec![0u64; hist_w];
        let mut marks = vec![false; hist_w];
        for (t, c) in &u.context {
            let i = (((t - first.0) / span) * (hist_w - 1) as f64) as usize;
            cells[i] = cells[i].max(*c);
        }
        for t in &u.compactions {
            if *t >= first.0 && *t <= last.0 {
                marks[(((t - first.0) / span) * (hist_w - 1) as f64) as usize] = true;
            }
        }
        const BARS: [char; 8] = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
        for i in 0..hist_w {
            if marks[i] {
                spans.push(Span::styled("┃", Style::new().fg(Color::Yellow).add_modifier(Modifier::BOLD)));
            } else if cells[i] == 0 {
                spans.push(Span::styled(" ", Style::new()));
            } else {
                let r = (cells[i] as f64 / win.max(1) as f64).clamp(0.0, 1.0);
                spans.push(Span::styled(BARS[((r * 7.0).round()) as usize].to_string(), Style::new().fg(Color::Indexed(244))));
            }
        }
    }
    if !u.compactions.is_empty() {
        spans.push(Span::styled(format!(" ⟲{}", u.compactions.len()), Style::new().fg(Color::Yellow)));
    }
    if ratio > 0.85 {
        spans.push(Span::styled("  start a fresh session soon", Style::new().fg(Color::Red)));
    }
    // Latest alert, right-aligned.
    let alerts = &app.m().alerts.list;
    let recent: Vec<_> = alerts.iter().filter(|a| a.ts <= app.clock && app.clock - a.ts < 600.0).collect();
    if let Some(a) = recent.iter().max_by(|x, y| x.ts.total_cmp(&y.ts)) {
        let used_w: usize = spans.iter().map(|s| s.width()).sum();
        let more = if recent.len() > 1 { format!(" (+{} [a])", recent.len() - 1) } else { " [a]".into() };
        let text = format!("⚠ {}: {}", app.m().agent_label(&a.agent), a.msg);
        let room = width.saturating_sub(used_w + more.chars().count() + 3);
        if room > 12 {
            let text = one_line(&text, room);
            let pad = room.saturating_sub(text.chars().count());
            let c = if a.kind == Kind::Conflict { Color::LightRed } else { Color::Yellow };
            spans.push(Span::raw(" ".repeat(pad + 1)));
            spans.push(Span::styled(text, Style::new().fg(c).add_modifier(Modifier::BOLD)));
            spans.push(Span::styled(more, Style::new().fg(Color::DarkGray)));
        }
    }
    Line::from(spans)
}

fn grouped(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    out
}

fn money(c: f64) -> String {
    if c >= 1000.0 { format!("{c:.0}") } else if c >= 100.0 { format!("{c:.1}") } else { format!("{c:.2}") }
}

fn draw_usage(f: &mut Frame, app: &App, area: Rect) {
    let focused = app.focus == Focus::Usage;
    let m = app.m();
    let u = &m.usage;
    let fc = app.forecast();
    let block = pane("TOKENS & BURN", focused);
    let inner = block.inner(area);
    f.render_widget(block, area);
    let w = inner.width as usize;
    let dim = Style::new().fg(theme::DIM);
    let mut lines: Vec<Line> = vec![];

    // ---- tokens table ----
    let mut rows: Vec<(&String, &crate::usage::AgentUsage)> = u.per_agent.iter().collect();
    rows.sort_by(|a, b| b.1.cost.total_cmp(&a.1.cost));
    let name_w = w.saturating_sub(4 * 7 + 1).clamp(4, 14);
    let row = |name: String, inp: String, out: String, cached: String, cost: String| {
        format!("{name:<name_w$} {inp:>6} {out:>6} {cached:>6} {cost:>7}")
    };
    lines.push(Line::from(Span::styled(
        row("AGENT".into(), "IN".into(), "OUT".into(), "CACHED".into(), "USD".into()),
        dim.add_modifier(Modifier::UNDERLINED),
    )));
    if rows.is_empty() {
        lines.push(Line::from(Span::styled(
            if app.mode == Mode::Live { "waiting for token counts..." } else { "no token counts yet" },
            dim,
        )));
    }
    let table_room = (inner.height as usize).saturating_sub(13).max(2);
    for (id, a) in rows.iter().take(table_room) {
        let label = one_line(&m.agent_label(id), name_w);
        let color = agent_color(m.agents.color(id));
        let text = row(String::new(), tokens(a.input + a.cache_write), tokens(a.output), tokens(a.cache_read), format!("${}", money(a.cost)));
        lines.push(Line::from(vec![
            Span::styled(format!("{label:<name_w$}"), Style::new().fg(color)),
            Span::styled(text[name_w..].to_string(), Style::new().fg(theme::TEXT)),
        ]));
    }
    let (ti, to, tc) = u.per_agent.values().fold((0, 0, 0), |(i, o, c), a| (i + a.input + a.cache_write, o + a.output, c + a.cache_read));
    let total_t = row("TOTAL".into(), tokens(ti), tokens(to), tokens(tc), String::new());
    let bold = Style::new().fg(theme::HOT).add_modifier(Modifier::BOLD);
    lines.push(Line::from(vec![
        Span::styled(total_t[..total_t.len() - 7].to_string(), bold),
        Span::styled(format!("{:>7}", format!("${:.2}", u.total_cost())), bold),
    ]));
    // "+N" just above the token count, fading out over a second.
    let gain: u64 = app.token_gains.iter().map(|g| g.1).sum();
    let age = app.token_gains.last().map(|g| g.0.elapsed().as_secs_f64()).unwrap_or(1.0);
    let fade = (1.0 - age).clamp(0.0, 1.0);
    let plus = if gain > 0 && fade > 0.0 { format!("+{}", grouped(gain)) } else { String::new() };
    lines.push(Line::from(Span::styled(
        format!("{plus:>w$}", w = w),
        Style::new().fg(rgb((225, 255, 230), 0.15 + 0.85 * fade)),
    )));
    lines.push(Line::from(vec![
        Span::styled(format!("{:<w2$}", "tokens", w2 = w.saturating_sub(12)), dim),
        Span::styled(format!("{:>12}", grouped(u.total_tokens())), Style::new().fg(theme::MID)),
    ]));

    // ---- money flow: $ travel down each agent's pipe into the burn meter ----
    lines.push(Line::from(Span::styled("-".repeat(w), Style::new().fg(theme::FAINT))));
    let pulse = fc.accelerating() && (app.clock * 4.0) as i64 % 2 == 0;
    let meter_w = 4usize;
    let lab_w = 8usize.min(w / 4);
    let side_w = 12usize;
    let pipe_w = w.saturating_sub(lab_w + 2 + meter_w + 2 + side_w + 1).max(4);
    let flow_rows: Vec<_> = rows.iter().take(6).collect();
    let meter_h = flow_rows.len().max(4);
    let fill_ratio = fc.budget.map(|b| (fc.window_used / b.max(1e-9)).clamp(0.0, 1.0));
    let filled_rows = fill_ratio.map(|r| (r * meter_h as f64).ceil() as usize).unwrap_or(0);
    let meter_color = match fill_ratio {
        Some(r) if r > 0.85 => theme::RED,
        Some(r) if r > 0.6 => theme::AMBER,
        _ => theme::MID,
    };
    let mut side: Vec<Line> = vec![];
    side.push(Line::from(Span::styled(format!("${:.2}/h", fc.rate_per_hour), Style::new().fg(if pulse { theme::HOT } else { theme::TEXT }).add_modifier(Modifier::BOLD))));
    side.push(Line::from(Span::styled(format!("{}/min", tokens(fc.tokens_per_min as u64)), dim)));
    match fc.budget {
        Some(b) => {
            side.push(Line::from(Span::styled(format!("${:.0}/${b:.0}", fc.window_used), Style::new().fg(meter_color))));
            side.push(Line::from(match fc.hit_at {
                Some(t) if t <= app.clock => Span::styled("LIMIT HIT", Style::new().fg(theme::RED).bold()),
                Some(t) => Span::styled(format!("lim {}", &clock_str(t)[..5]), Style::new().fg(theme::AMBER).bold()),
                None => Span::styled("ok to reset", Style::new().fg(theme::MID)),
            }));
        }
        None => side.push(Line::from(Span::styled("no --budget", dim))),
    }
    if let Some(r) = fc.resets_at {
        side.push(Line::from(Span::styled(format!("reset {}", &clock_str(r)[..5]), dim)));
    }
    if fc.accelerating() {
        side.push(Line::from(Span::styled("speeding up", Style::new().fg(theme::AMBER))));
    }
    for r in 0..meter_h.max(side.len()) {
        let mut spans: Vec<Span> = vec![];
        if let Some((id, a)) = flow_rows.get(r) {
            let color = agent_color(m.agents.color(id));
            let label = one_line(&m.agent_label(id), lab_w);
            spans.push(Span::styled(format!("{label:<lab_w$} "), Style::new().fg(color)));
            spans.push(Span::styled("o", Style::new().fg(color).add_modifier(Modifier::BOLD)));
            // A few sparse coins per pipe: busier agents get a few more, never more than 3.
            let rate = a.rate_per_min(app.clock);
            let phase = app.flow_phase.get(*id).copied().unwrap_or(0.0);
            let gap = if rate > 0.0 { (pipe_w as f64 / (1.0 + (rate * 25.0).sqrt()).min(3.0)).max(10.0).max(pipe_w as f64 / 3.0 + 0.5) } else { f64::INFINITY };
            for x in 0..pipe_w {
                let coin = gap.is_finite() && ((x as f64 - phase).rem_euclid(gap)) < 1.0;
                if coin {
                    spans.push(Span::styled("$", Style::new().fg(theme::HOT).add_modifier(Modifier::BOLD)));
                } else {
                    spans.push(Span::styled(if rate > 0.0 { "=" } else { "-" }, Style::new().fg(if rate > 0.0 { theme::MID } else { theme::FAINT })));
                }
            }
            spans.push(Span::styled(">", Style::new().fg(if rate > 0.0 { theme::TEXT } else { theme::FAINT })));
        } else {
            spans.push(Span::raw(" ".repeat(lab_w + 2 + pipe_w + 1)));
        }
        // The meter: fills with ▓ from the bottom toward the budget.
        if fc.budget.is_some() {
            let from_bottom = meter_h.saturating_sub(r + 1);
            if r < meter_h {
                let full = from_bottom < filled_rows;
                let st = Style::new().fg(if full && pulse { theme::HOT } else if full { meter_color } else { theme::FAINT });
                spans.push(Span::styled("|", Style::new().fg(theme::DIM)));
                spans.push(Span::styled(if full { "▓▓" } else { "░░" }, st));
                spans.push(Span::styled("| ", Style::new().fg(theme::DIM)));
            } else {
                spans.push(Span::raw(" ".repeat(meter_w + 1)));
            }
        } else if r == 0 {
            // No budget: the pipes pour into the running total.
            let st = Style::new().fg(if pulse { theme::HOT } else { theme::TEXT }).add_modifier(Modifier::BOLD);
            spans.push(Span::styled(format!("${:<4}", money(u.total_cost())).chars().take(meter_w + 1).collect::<String>(), st));
        } else {
            spans.push(Span::raw(" ".repeat(meter_w + 1)));
        }
        if let Some(l) = side.get(r) {
            spans.extend(l.spans.iter().cloned());
        }
        lines.push(Line::from(spans));
    }
    f.render_widget(Paragraph::new(lines), inner);
}

fn draw_alerts(f: &mut Frame, app: &App) {
    let area = centered(f.area(), 96, 20);
    f.render_widget(Clear, area);
    let m = app.m();
    let mut lines = vec![];
    let list: Vec<_> = m.alerts.list.iter().filter(|a| a.ts <= app.clock).collect();
    if list.is_empty() {
        lines.push(Line::from("No loops or conflicts so far."));
    }
    for a in list.iter().rev() {
        let (tag, c) = match a.kind {
            Kind::Conflict => ("conflict", Color::LightRed),
            Kind::Stuck => ("stuck?  ", Color::Yellow),
            Kind::TurnLimit => ("limit   ", Color::Red),
        };
        lines.push(Line::from(vec![
            Span::styled(format!("{} ", clock_str(a.ts)), Style::new().fg(Color::DarkGray)),
            Span::styled(format!("{tag} "), Style::new().fg(c).bold()),
            Span::styled(format!("{}: ", m.agent_label(&a.agent)), Style::new().fg(agent_color(m.agents.color(&a.agent)))),
            Span::raw(a.msg.clone()),
        ]));
    }
    f.render_widget(Paragraph::new(lines).wrap(Wrap { trim: false }).block(pane("ALERTS · any key closes", true)), area);
}
