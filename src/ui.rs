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
    pub const RED_RGB: (u8, u8, u8) = (255, 85, 70);
    pub const AMBER_RGB: (u8, u8, u8) = (255, 196, 70);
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
    // The conversation panel takes the right edge of the body (not in zoom, and only when there is room).
    let mut body = body;
    app.chat_area = Rect::default();
    if app.show_chat && !app.zoom && body.width >= 110 {
        let w = (body.width * 27 / 100).clamp(34, 64);
        let [rest, chat] = Layout::horizontal([Constraint::Min(60), Constraint::Length(w)]).areas(body);
        body = rest;
        app.chat_area = chat;
        draw_chat(f, app, chat);
    }
    if app.zoom {
        match app.focus {
            Focus::Agents => draw_agents(f, app, body),
            Focus::Brain => draw_brain(f, app, body),
            Focus::Knowledge => draw_knowledge(f, app, body),
            Focus::Usage => draw_usage(f, app, body),
        }
    } else if app.fleet {
        draw_fleet(f, app, body);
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
        let n_ag = app.m().usage.per_agent.len().min(4) as u16;
        let usage_h = (n_ag + 17).clamp(19, 24).min(k.height * 2 / 3);
        let git_h = git_height(app).min(k.height / 4);
        let [gi, kn, us] =
            Layout::vertical([Constraint::Length(git_h), Constraint::Min(5), Constraint::Length(usage_h)]).areas(k);
        if git_h > 0 {
            draw_git(f, app, gi);
        }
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

fn git_height(app: &App) -> u16 {
    app.m().git.as_ref().map_or(0, |g| 4 + g.pr.is_some() as u16)
}

/// The session's branch, uncommitted files and open PR (the PR line is skipped when there is none).
fn draw_git(f: &mut Frame, app: &App, area: Rect) {
    let Some(g) = &app.m().git else { return };
    let block = pane("GIT", false);
    let inner = block.inner(area);
    f.render_widget(block, area);
    let w = inner.width as usize;
    let mut lines = vec![
        Line::from(vec![Span::styled(" ⎇ ", Style::new().fg(theme::DIM)), Span::styled(one_line(&g.branch, w.saturating_sub(4)), Style::new().fg(theme::HOT).add_modifier(Modifier::BOLD))]),
        Line::from(vec![
            Span::styled(" ✎ ", Style::new().fg(theme::DIM)),
            if g.dirty == 0 {
                Span::styled("clean", Style::new().fg(theme::MID))
            } else {
                Span::styled(format!("{} uncommitted file{}", g.dirty, if g.dirty == 1 { "" } else { "s" }), Style::new().fg(theme::AMBER))
            },
        ]),
    ];
    if let Some(n) = g.pr {
        lines.push(Line::from(vec![Span::styled(" ⇄ ", Style::new().fg(theme::DIM)), Span::styled(format!("PR #{n}"), Style::new().fg(theme::ACCENT))]));
    }
    f.render_widget(Paragraph::new(lines), inner);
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

/// "1h 42m", or "42m 10s" under an hour.
fn countdown(secs: f64) -> String {
    let s = secs.max(0.0).ceil() as u64;
    match (s / 3600, (s / 60) % 60) {
        (0, 0) => format!("{s}s"),
        (0, m) => format!("{m}m {:02}s", s % 60),
        (h, m) => format!("{h}h {m}m"),
    }
}

/// The limit badge: a countdown when the transcript gave a reset time, else just "LIMIT REACHED".
fn limit_text(app: &App) -> Option<String> {
    let l = app.m().usage.limit.as_ref().filter(|l| l.active(app.clock))?;
    Some(match l.reset {
        Some(r) => format!("LIMIT · resets in {}", countdown(r - app.clock)),
        None => "LIMIT REACHED".to_string(),
    })
}

fn draw_goal(f: &mut Frame, app: &App, area: Rect) {
    let g = &app.m().goal;
    let title = if app.sessions.len() > 1 {
        format!("GOAL · session {} ({}/{}) [s]", crate::model::short_id(&app.m().session), app.sel + 1, app.sessions.len())
    } else {
        "GOAL".to_string()
    };
    let mut badges = vec![];
    if !app.m().usage.main_model.is_empty() {
        // The model, and the effort level when the transcript shows one.
        let u = &app.m().usage;
        let text = match &u.effort {
            Some(e) => format!(" {} · {e} ", crate::usage::short_model(&u.main_model)),
            None => format!(" {} ", crate::usage::short_model(&u.main_model)),
        };
        badges.push(Span::styled(text, Style::new().fg(theme::ACCENT).add_modifier(Modifier::BOLD)));
    }
    badges.push(mode_badge(app));
    let block = pane(&title, false).title_top(Line::from(badges).right_aligned());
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
    if let Some(text) = limit_text(app) {
        let used: usize = l2.iter().map(|s| s.width()).sum();
        let room = inner_w.saturating_sub(used + text.chars().count() + 3);
        if room > 0 {
            l2.push(Span::raw(" ".repeat(room)));
            l2.push(Span::styled(format!(" {text} "), Style::new().fg(Color::White).bg(Color::Red).add_modifier(Modifier::BOLD)));
        }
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
    /// Wireframe tint: a colour and how far to blend toward it (error flash, waiting pulse).
    tint: Option<((u8, u8, u8), f64)>,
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
    let frame_rgb = match v.tint {
        Some((c, w)) => {
            let m = |a: u8, b: u8| (a as f64 + (b as f64 - a as f64) * w.clamp(0.0, 1.0)) as u8;
            (m(frame_rgb.0, c.0), m(frame_rgb.1, c.1), m(frame_rgb.2, c.2))
        }
        None => frame_rgb,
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
    let focused = app.focus == Focus::Brain;
    if app.diff_age().is_none() {
        return draw_layers(f, app, area, focused);
    }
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
    let (tint, waiting, breathe) = signal_tint(app);
    let mut block = pane(&title, focused);
    if waiting {
        block = block.border_style(Style::new().fg(rgb(theme::AMBER_RGB, 0.35 + 0.65 * breathe)));
    }
    let inner = block.inner(area);
    f.render_widget(block, area);
    let [canvas_area, now_area, info_area] =
        Layout::vertical([Constraint::Min(3), Constraint::Length(1), Constraint::Length(2)]).areas(inner);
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
        tint,
    };
    f.render_widget(brain_canvas(view), canvas_area);
    f.render_widget(Paragraph::new(now_line(app, now_area.width as usize)), now_area);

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

/// Error flash (red flicker) or waiting pulse (amber breathing) for the wireframe.
fn signal_tint(app: &App) -> (Option<((u8, u8, u8), f64)>, bool, f64) {
    let sig = &app.m().signals;
    let waiting = sig.waiting_at.is_some();
    let breathe = 0.5 + 0.5 * (app.clock * 5.0).sin();
    let err = sig.error_level(app.clock);
    let compact = sig.compact_level(app.clock);
    let tint = if err > 0.0 {
        Some((theme::RED_RGB, err * if (app.clock * 14.0) as i64 % 2 == 0 { 1.0 } else { 0.35 }))
    } else if compact > 0.0 {
        // Compaction: the wireframe flashes white-cyan and settles.
        Some(((225, 255, 245), 0.25 + 0.75 * compact * if (app.clock * 10.0) as i64 % 2 == 0 { 1.0 } else { 0.5 }))
    } else if waiting {
        Some((theme::AMBER_RGB, 0.15 + 0.6 * breathe))
    } else {
        None
    };
    (tint, waiting, breathe)
}

/// The line under the prism: what Claude is doing now, plus the waiting and loop badges.
fn now_line(app: &App, w: usize) -> Line<'static> {
    let sig = &app.m().signals;
    let mut badges: Vec<Span> = vec![];
    let mut used = 0;
    if let Some(l) = &sig.loop_msg {
        let t = format!(" LOOP? {l} ");
        used += t.chars().count() + 1;
        badges.push(Span::styled(t, Style::new().fg(Color::White).bg(Color::Red).add_modifier(Modifier::BOLD)));
        badges.push(Span::raw(" "));
    }
    if let Some((text, k)) = warn_flash(app) {
        let t = format!(" ⚠ {text} ");
        used += t.chars().count() + 1;
        let st = if (app.clock * 4.0) as i64 % 2 == 0 || k < 0.2 { Style::new().fg(Color::White).bg(Color::Red) } else { Style::new().fg(Color::LightRed) };
        badges.push(Span::styled(t, st.add_modifier(Modifier::BOLD)));
        badges.push(Span::raw(" "));
    }
    if sig.compact_at.is_some_and(|t| app.clock >= t && app.clock - t < 4.0) {
        used += 20;
        badges.push(Span::styled(" CONTEXT COMPACTED ", Style::new().fg(Color::Black).bg(Color::Cyan).add_modifier(Modifier::BOLD)));
        badges.push(Span::raw(" "));
    }
    if sig.waiting_at.is_some() {
        let on = (app.clock * 2.0) as i64 % 2 == 0;
        let st = if on { Style::new().fg(Color::Black).bg(Color::Yellow) } else { Style::new().fg(Color::Yellow) };
        used += 16;
        badges.push(Span::styled(" AWAITING INPUT ", st.add_modifier(Modifier::BOLD)));
    }
    let text = if sig.doing.is_empty() { "idle".to_string() } else { sig.doing.clone() };
    let mut spans = vec![
        Span::styled("> ", Style::new().fg(Color::Green)),
        Span::styled(one_line(&text, w.saturating_sub(used + 3)), Style::new().fg(Color::White)),
    ];
    if !badges.is_empty() {
        let shown: usize = spans.iter().map(|s| s.width()).sum();
        spans.push(Span::raw(" ".repeat(w.saturating_sub(shown + used))));
        spans.extend(badges);
    }
    Line::from(spans)
}

const TOP_RGB: (u8, u8, u8) = (90, 255, 215);
const MID_RGB: (u8, u8, u8) = (255, 196, 70);
const USER_RGB: (u8, u8, u8) = (130, 210, 255);
/// The reply laser at its peak.
const LASER_RGB: (u8, u8, u8) = (150, 255, 235);
/// Read -> edit lines: a soft warm white, apart from the agents' tool-path colours.
const READ_RGB: (u8, u8, u8) = (235, 215, 170);
const RED_RGB: (u8, u8, u8) = (255, 85, 70);

fn layer_rgb(l: crate::layers::Layer) -> (u8, u8, u8) {
    match l {
        crate::layers::Layer::Top => TOP_RGB,
        crate::layers::Layer::Mid => MID_RGB,
        crate::layers::Layer::Bot => USER_RGB,
    }
}

/// What the three-layer prism needs to draw one session.
struct LayersView<'a> {
    m: &'a crate::model::Model,
    now: f64,
    angle: f64,
    aspect: f64,
    /// Canvas size in terminal cells, for keeping labels from overlapping.
    cols: u16,
    rows: u16,
    /// Small fleet prism: dots only, no text.
    compact: bool,
    /// How brightly the whole prism burns, 0..1 (its session's activity in the fleet).
    lit: f64,
    /// Wireframe tint: a colour and how far to blend toward it (error flash, waiting pulse).
    tint: Option<((u8, u8, u8), f64)>,
    /// The node picked with the keys or the mouse: (layer, slot).
    sel: Option<(crate::layers::Layer, usize)>,
    /// A limit warning flashing on the "you" layer: its text and how strongly (0..1).
    warn: Option<(String, f64)>,
    /// The prism is replaying an earlier busy moment.
    replay: bool,
}

/// The limit warning, flashing for 12 seconds after the prompt that triggered it.
fn warn_flash(app: &App) -> Option<(String, f64)> {
    let w = app.warn.as_ref()?;
    let age = app.clock - w.ts;
    (0.0..12.0).contains(&age).then(|| (w.text(), 1.0 - age / 12.0))
}

/// A point `t` of the way along a hop: straight, or (between nodes of a multi-step path) on a
/// curve that bows upward.
fn along(a: (f64, f64, f64), c: (f64, f64, f64), t: f64, curved: bool) -> (f64, f64, f64) {
    let mut p = (a.0 + (c.0 - a.0) * t, a.1 + (c.1 - a.1) * t, a.2 + (c.2 - a.2) * t);
    if curved {
        let d = ((c.0 - a.0).powi(2) + (c.1 - a.1).powi(2) + (c.2 - a.2).powi(2)).sqrt();
        p.1 += 4.0 * t * (1.0 - t) * (0.06 + 0.25 * d);
    }
    p
}

/// Blend `c` toward `to` by `w` (0..1).
fn mix(c: (u8, u8, u8), to: (u8, u8, u8), w: f64) -> (u8, u8, u8) {
    let m = |a: u8, b: u8| (a as f64 + (b as f64 - a as f64) * w.clamp(0.0, 1.0)) as u8;
    (m(c.0, to.0), m(c.1, to.1), m(c.2, to.2))
}

fn layers_canvas<'a>(v: LayersView<'a>) -> Canvas<'a, impl Fn(&mut ratatui::widgets::canvas::Context) + 'a> {
    use crate::brain::{End, flash_level, hex_edges, hsv, phosphor, project};
    use crate::layers::{LAYERS, Layer, MORE, Ref, USER_NODES, layer_y, sub_pos, user_pos};
    use crate::talk::{LASER_SECONDS, PACKET_SECONDS};
    let (m, now) = (v.m, v.now);
    let ly = &m.layers;
    let pr = move |p: (f64, f64, f64)| project(p, v.angle, v.aspect);
    let frame_rgb = {
        let (r, g, b) = hsv(phosphor(m.brain.pen_hue), 0.75, 0.95);
        (r as u8, g as u8, b as u8)
    };
    let frame_rgb = match v.tint {
        Some((c, w)) => {
            let m = |a: u8, b: u8| (a as f64 + (b as f64 - a as f64) * w.clamp(0.0, 1.0)) as u8;
            (m(frame_rgb.0, c.0), m(frame_rgb.1, c.1), m(frame_rgb.2, c.2))
        }
        None => frame_rgb,
    };
    let edges: Vec<_> = hex_edges().into_iter().map(|(p, q)| (pr(p), pr(q))).collect();
    let mid_ring: Vec<_> = (0..6)
        .map(|i| {
            let (a, b) = (std::f64::consts::TAU * i as f64 / 6.0, std::f64::consts::TAU * ((i + 1) % 6) as f64 / 6.0);
            (pr((a.cos(), 0.0, a.sin())), pr((b.cos(), 0.0, b.sin())))
        })
        .collect();
    Canvas::default().marker(Marker::Braille).x_bounds([0.0, 1.0]).y_bounds([0.0, 1.0]).paint(move |ctx| {
        let lit = v.lit.clamp(0.0, 1.0);
        // Thinking: a slow, steady pulse (one beat every 2.4 s) while Claude is between tool calls.
        let thinking_since = m.thinking.filter(|_| m.is_live(now));
        let beat = 0.5 + 0.5 * (now * std::f64::consts::TAU / 2.4).sin();
        // Label bookkeeping: one cell per character, so text never lands on text.
        let (cols, rows) = (v.cols.max(1) as usize, v.rows.max(1) as usize);
        let mut occ = vec![false; cols * rows];
        // ratatui maps (x, y) to a cell with truncation over (size - 1); do the same.
        let (wx, wy) = ((cols as f64 - 1.0).max(1.0), (rows as f64 - 1.0).max(1.0));
        let mut place = |x: f64, y: f64, len: usize| -> Option<f64> {
            let (cy, mut cx) = (((1.0 - y) * wy) as isize, (x * wx) as isize);
            if cx + len as isize > cols as isize - 1 {
                cx = (x * wx) as isize - len as isize - 2;
            }
            if cy < 0 || cy >= rows as isize || cx < 0 {
                return None;
            }
            let row = cy as usize * cols;
            let span = (cx as usize)..(cx as usize + len + 1).min(cols);
            if occ[row + span.start..row + span.end].iter().any(|&o| o) {
                return None;
            }
            occ[row + span.start..row + span.end].iter_mut().for_each(|o| *o = true);
            Some(cx as f64 / wx)
        };
        // The prism, and the middle layer's plane.
        for (p, q) in &edges {
            ctx.draw(&CLine { x1: p.0, y1: p.1, x2: q.0, y2: q.1, color: rgb(frame_rgb, (0.35 + 0.5 * (p.2 + q.2) / 2.0) * (0.4 + 0.6 * lit)) });
        }
        for (p, q) in &mid_ring {
            ctx.draw(&CLine { x1: p.0, y1: p.1, x2: q.0, y2: q.1, color: rgb(MID_RGB, 0.2 * (0.4 + 0.6 * lit)) });
        }
        let center = pr((0.0, layer_y(Layer::Top), 0.0));
        // The user layer: a ring of user nodes around "you", and the line between you and Claude.
        let tk = &m.talk;
        let you = pr(ly.point(&Ref::You));
        let user_pts: Vec<_> = (0..USER_NODES).map(|i| pr(user_pos(i))).collect();
        let warn_on = v.warn.as_ref().map(|w| w.1 * if (now * 6.0) as i64 % 2 == 0 { 1.0 } else { 0.45 });
        let ring_k = 0.2 * (0.4 + 0.6 * lit);
        for i in 0..USER_NODES {
            let (p, q) = (user_pts[i], user_pts[(i + 1) % USER_NODES]);
            let ring_col = match warn_on {
                Some(w) => rgb(RED_RGB, (ring_k + 0.8 * w).min(1.0)),
                None => rgb(USER_RGB, ring_k),
            };
            ctx.draw(&CLine { x1: p.0, y1: p.1, x2: q.0, y2: q.1, color: ring_col });
            ctx.draw(&CLine { x1: you.0, y1: you.1, x2: p.0, y2: p.1, color: rgb(USER_RGB, ring_k * 0.7) });
        }
        let snap = tk.snap_level(now);
        if snap <= 0.0 {
            ctx.draw(&CLine { x1: center.0, y1: center.1, x2: you.0, y2: you.1, color: rgb(USER_RGB, 0.16 * (0.4 + 0.6 * lit)) });
        } else {
            // Snapped: the line breaks in the middle and the halves recoil, flickering red.
            let at = |u: f64| (center.0 + (you.0 - center.0) * u, center.1 + (you.1 - center.1) * u);
            let gap = 0.05 + 0.1 * (1.0 - snap);
            let flick = if (now * 16.0) as i64 % 2 == 0 { 1.0 } else { 0.55 };
            let col = rgb(hot(RED_RGB, 0.25 * snap), snap * flick);
            let (a, b) = (at(0.5 - gap), at(0.5 + gap));
            ctx.draw(&CLine { x1: center.0, y1: center.1, x2: a.0, y2: a.1, color: col });
            ctx.draw(&CLine { x1: b.0, y1: b.1, x2: you.0, y2: you.1, color: col });
            // Sparks at the break.
            for (e, s) in [(a, -1.0), (b, 1.0)] {
                ctx.draw(&CLine { x1: e.0, y1: e.1, x2: e.0 + 0.02 * s, y2: e.1 + 0.03, color: col });
                ctx.draw(&CLine { x1: e.0, y1: e.1, x2: e.0 + 0.025 * s, y2: e.1 - 0.025, color: col });
            }
        }
        // Subagent hexagons on the top face, growing corner by corner.
        let n_sub = ly.subs.len().min(12);
        let sub_state = |id: &str| m.agents.map.get(id).map(|a| a.status);
        for k in 0..n_sub {
            let s = &ly.subs[k];
            let age = now - s.started;
            let st = sub_state(&s.id);
            let base = if st == Some(Status::Failed) { RED_RGB } else { agent_rgb(m.agents.color(&s.id)) };
            let dim = if st.is_some_and(|x| !x.active() && x != Status::Queued) { 0.4 } else { 1.0 };
            let col = rgb(base, 0.55 * dim * (0.4 + 0.6 * lit));
            let p = pr(sub_pos(k));
            let lerp = |a: (f64, f64, f64), b: (f64, f64, f64), t: f64| (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t);
            let t0 = (age / 0.5).clamp(0.0, 1.0);
            let q = lerp(center, p, t0);
            ctx.draw(&CLine { x1: center.0, y1: center.1, x2: q.0, y2: q.1, color: rgb(base, 0.22 * dim * (0.4 + 0.6 * lit)) });
            if k % 6 > 0 {
                let prev = pr(sub_pos(k - 1));
                let q = lerp(prev, p, ((age - 0.4) / 0.6).clamp(0.0, 1.0));
                ctx.draw(&CLine { x1: prev.0, y1: prev.1, x2: q.0, y2: q.1, color: col });
            }
            if k % 6 == 5 {
                let first = pr(sub_pos(k - 5));
                let q = lerp(p, first, ((age - 1.0) / 0.6).clamp(0.0, 1.0));
                ctx.draw(&CLine { x1: p.0, y1: p.1, x2: q.0, y2: q.1, color: col });
            }
        }
        ctx.layer();
        // Claude: the neuron cluster, thinking connections blinking inside it.
        let claude = m.brain.clusters.iter().position(|c| c.agent == MAIN);
        if let Some(ci) = claude {
            let c = &m.brain.clusters[ci];
            let act = if thinking_since.is_some() { (c.activation as f64).max(0.3 + 0.45 * beat) } else { c.activation as f64 };
            let base = TOP_RGB;
            let cen = pr(c.center);
            for n in &c.nodes {
                let n = pr(*n);
                ctx.draw(&CLine { x1: cen.0, y1: cen.1, x2: n.0, y2: n.1, color: rgb(hot(base, act * 0.6), (0.35 + 0.65 * act) * 0.8 * (0.4 + 0.6 * lit)) });
            }
            for fl in &m.brain.flashes {
                let level = flash_level(now - fl.start);
                if level < 0.03 {
                    continue;
                }
                if let (End::Cluster(a, i), End::Cluster(b, j)) = (fl.a, fl.b) {
                    if a == ci && b == ci {
                        let (p, q) = (pr(m.brain.end_point(End::Cluster(a, i))), pr(m.brain.end_point(End::Cluster(b, j))));
                        let (r, g, bb) = hsv(phosphor(fl.hue), 0.7 - 0.55 * level, 0.25 + 0.75 * level);
                        ctx.draw(&CLine { x1: p.0, y1: p.1, x2: q.0, y2: q.1, color: Color::Rgb(r as u8, g as u8, bb as u8) });
                    }
                }
            }
        }
        // Thinking depth: the more thinking tokens Claude's last step used, the deeper the glow around
        // its node. It breathes slowly and eases out once Claude stops thinking (never while idle).
        let depth = m.usage.depth(now);
        if depth > 0.03 {
            let breath = 0.5 + 0.5 * (now * std::f64::consts::TAU / 6.0).sin();
            let (rx, ry) = (0.03, 0.03 * v.aspect);
            for ring in 0..2 {
                let k = depth * (0.5 - 0.2 * ring as f64) * (0.7 + 0.3 * breath) * (0.4 + 0.6 * lit);
                let pts: Vec<(f64, f64)> = (0..28)
                    .map(|i| {
                        let a = std::f64::consts::TAU * i as f64 / 28.0;
                        let g = 1.0 + 0.55 * ring as f64 + 0.12 * breath;
                        (center.0 + rx * g * a.cos(), center.1 + ry * g * a.sin())
                    })
                    .collect();
                ctx.draw(&Points { coords: &pts, color: rgb(hot(TOP_RGB, 0.2 * depth), k) });
            }
        }
        ctx.layer();
        // Each node hangs on a line to whoever last used it. Transfers are waves that
        // travel along these lines, drawn as dots of the same width as the line.
        for l in LAYERS {
            let set = ly.set(l);
            let items = set.nodes.iter().enumerate().map(|(i, n)| (i, n)).chain((set.folded() > 0).then_some((MORE, &set.more)));
            for (slot, n) in items {
                let Some(via) = &n.via else { continue };
                let (a, z) = (pr(ly.point(via)), pr(ly.node_point(l, slot)));
                let k = 0.07 + 0.25 * n.glow(now).max(n.act(now));
                ctx.draw(&CLine { x1: a.0, y1: a.1, x2: z.0, y2: z.1, color: rgb(agent_rgb(n.color), k * (0.4 + 0.6 * lit)) });
            }
        }
        // Co-use lines: faint, tying two uses nodes touched by one action; they fade and brighten with joint use.
        let at_key: std::collections::HashMap<&str, usize> = ly.set(Layer::Mid).nodes.iter().enumerate().map(|(i, n)| (n.key.as_str(), i)).collect();
        for lk in &ly.links {
            let (Some(&i), Some(&j)) = (at_key.get(lk.a.as_str()), at_key.get(lk.b.as_str())) else { continue };
            let k = lk.strength(now);
            if k < 0.03 {
                continue;
            }
            let (a, z) = (pr(ly.node_point(Layer::Mid, i)), pr(ly.node_point(Layer::Mid, j)));
            ctx.draw(&CLine { x1: a.0, y1: a.1, x2: z.0, y2: z.1, color: rgb(MID_RGB, (0.1 + 0.4 * k) * (0.4 + 0.6 * lit)) });
        }
        // Where nodes are, by key, on the layers that hold them: lines between nodes only draw between nodes that are on screen.
        let loc: std::collections::HashMap<&str, (Layer, usize)> = [Layer::Mid, Layer::Bot].into_iter().flat_map(|l| ly.set(l).nodes.iter().enumerate().map(move |(i, n)| (n.key.as_str(), (l, i)))).collect();
        let node_k = |l: Layer, i: usize| 0.35 + 0.65 * ly.set(l).nodes[i].glow(now).max(ly.set(l).nodes[i].act(now));
        // A screenshot node keeps a faint line to "you" while it is visible; it lights when the screenshot lands and fades with the node.
        for (i, n) in ly.set(Layer::Bot).nodes.iter().enumerate().filter(|(_, n)| n.key.starts_with("screenshot")) {
            let a = pr(ly.node_point(Layer::Bot, i));
            let k = 0.05 + 0.3 * n.glow(now).max(n.act(now));
            ctx.draw(&CLine { x1: a.0, y1: a.1, x2: you.0, y2: you.1, color: rgb(USER_RGB, k * (0.4 + 0.6 * lit)) });
        }
        // Where a change came from, drawn slower and dimmer than a tool path: a file read before an edit -> the edited file,
        // and a failed command -> the file edited to fix it (red; green when the re-run passes).
        for t in &ly.traces {
            let (Some(&(la, ia)), Some(&(lb, ib))) = (loc.get(t.from.as_str()), loc.get(t.to.as_str())) else { continue };
            let st = t.strength(now);
            if st < 0.02 {
                continue;
            }
            let (pa, pb) = (ly.node_point(la, ia), ly.node_point(lb, ib));
            let (a, z) = (pr(pa), pr(pb));
            let nk = node_k(la, ia).min(node_k(lb, ib));
            let (base, alpha) = match t.kind {
                crate::layers::TraceKind::ReadEdit => (READ_RGB, (0.07 + 0.2 * st) * nk),
                crate::layers::TraceKind::Fix => {
                    let g = t.green(now);
                    (mix(RED_RGB, (90, 255, 140), g), (0.1 + 0.3 * st + 0.5 * g) * nk)
                }
            };
            ctx.draw(&CLine { x1: a.0, y1: a.1, x2: z.0, y2: z.1, color: rgb(base, alpha.min(1.0) * (0.4 + 0.6 * lit)) });
            if let Some(u) = t.light(now) {
                for k in 0..6 {
                    let f = k as f64 / 5.0;
                    let q = pr(along(pa, pb, (u - 0.08 * (1.0 - f)).max(0.0), false));
                    ctx.draw(&Points { coords: &[(q.0, q.1)], color: rgb(hot(base, 0.3 * f), (0.15 + 0.3 * f) * nk * (0.5 + 0.5 * lit)) });
                }
            }
        }
        // Search pattern satellites: small nodes around their search tool's node, on a thread to it.
        for sat in &ly.sats {
            let (Some(_), Some(&(_, ti))) = (sat.slot, loc.get(sat.tool.as_str())) else { continue };
            let fade = sat.fade(now);
            if fade <= 0.0 {
                continue;
            }
            let (parent, p) = (pr(ly.node_point(Layer::Mid, ti)), pr(ly.sat_point(&sat.key())));
            ctx.draw(&CLine { x1: parent.0, y1: parent.1, x2: p.0, y2: p.1, color: rgb(MID_RGB, (0.08 + 0.25 * sat.act(now)) * fade * (0.4 + 0.6 * lit)) });
            for f in sat.files.iter().filter_map(|k| loc.get(k.as_str())).filter(|_| sat.act(now) > 0.05) {
                let z = pr(ly.node_point(f.0, f.1));
                ctx.draw(&CLine { x1: p.0, y1: p.1, x2: z.0, y2: z.1, color: rgb(MID_RGB, 0.12 * sat.act(now).min(1.0) * fade * (0.4 + 0.6 * lit)) });
            }
        }
        // The search trail: the web pages Claude visited, joined in the order it visited them, dim.
        let trail: Vec<usize> = ly.trail.iter().filter_map(|k| at_key.get(k.as_str()).copied()).collect();
        for (n, w) in trail.windows(2).enumerate() {
            if w[0] == w[1] {
                continue;
            }
            let (a, z) = (pr(ly.node_point(Layer::Mid, w[0])), pr(ly.node_point(Layer::Mid, w[1])));
            let age = (n + 1) as f64 / trail.len() as f64;
            ctx.draw(&CLine { x1: a.0, y1: a.1, x2: z.0, y2: z.1, color: rgb(mix(MID_RGB, (255, 255, 255), 0.15), (0.07 + 0.17 * age) * (0.4 + 0.6 * lit)) });
        }
        // Lights that hop through several nodes: a faint curve along the whole way while they travel.
        for p in ly.pulses.iter().filter(|p| !p.via.is_empty() && !p.laser && p.leg(now).is_some()) {
            let pts: Vec<_> = p.nodes().into_iter().map(|r| ly.point(r)).collect();
            for w in pts.windows(2) {
                let mut prev = pr(w[0]);
                for k in 1..=10 {
                    let q = pr(along(w[0], w[1], k as f64 / 10.0, true));
                    ctx.draw(&CLine { x1: prev.0, y1: prev.1, x2: q.0, y2: q.1, color: rgb(agent_rgb(p.color), 0.13 * (0.4 + 0.6 * lit)) });
                    prev = q;
                }
            }
        }
        // Transfer waves, and your prompt's phrase packets running from the user nodes up to Claude
        // (just waves: the words are never shown).
        let mut tags = vec![];
        let claude_pt = ly.point(&Ref::Claude);
        // (from, to, how far along, colour, tag, bowed, tail length)
        let mut waves: Vec<_> = vec![];
        let mut writes = vec![];
        for p in &ly.pulses {
            if p.laser {
                writes.push(p);
            } else if let Some(leg) = p.leg(now) {
                waves.push((ly.point(leg.from), ly.point(leg.to), leg.t, agent_rgb(p.color), Some(&p.tag), leg.curved, 0.35 * (1.0 - leg.dwell)));
            }
        }
        for k in &tk.packets {
            let t = (now - k.start) / PACKET_SECONDS;
            if (0.0..1.3).contains(&t) {
                waves.push((ly.point(&Ref::User(k.node)), claude_pt, t, USER_RGB, None, false, 0.35));
            }
        }
        for (a, c, t, base, tag, curved, tail) in waves {
            for k in 0..14 {
                let f = k as f64 / 13.0;
                let tt = t - tail * (1.0 - f);
                if !(0.0..=1.0).contains(&tt) {
                    continue;
                }
                let s = pr(along(a, c, tt, curved));
                ctx.draw(&Points { coords: &[(s.0, s.1)], color: rgb(hot(base, 0.6 * f * f), (0.3 + 0.7 * f) * (0.5 + 0.5 * lit)) });
            }
            if let Some(tag) = tag.filter(|g| !v.compact && !g.is_empty() && t < 0.95) {
                let head = pr(along(a, c, t, curved));
                tags.push((head, tag.clone(), base, 1.0 - t));
            }
        }
        // Claude writing to something of yours (a plan, CLAUDE.md, a ticked todo): a laser straight down to it.
        for p in writes {
            let age = now - p.start;
            if !(0.0..LASER_SECONDS).contains(&age) {
                continue;
            }
            let (a, z) = (pr(ly.point(&p.from)), pr(ly.point(&p.to)));
            let head = (age / 0.07).min(1.0);
            let fade = if age < 0.07 { 1.0 } else { (-(age - 0.07) / 0.3).exp() };
            let tip = (a.0 + (z.0 - a.0) * head, a.1 + (z.1 - a.1) * head);
            ctx.draw(&CLine { x1: a.0, y1: a.1, x2: tip.0, y2: tip.1, color: rgb(hot(LASER_RGB, 0.2 + 0.5 * fade), (0.35 + 0.5 * fade) * (0.6 + 0.4 * lit)) });
            if !v.compact && !p.tag.is_empty() && age < 0.8 {
                tags.push(((tip.0, tip.1, 0.0), p.tag.clone(), LASER_RGB, 1.0 - age / 0.8));
            }
        }
        ctx.layer();
        // Replies: a sharp, bright, straight laser from Claude to a user node. It appears at once and fades.
        let mut landed = vec![0.0f64; USER_NODES];
        for l in &tk.lasers {
            let age = now - l.start;
            if !(0.0..LASER_SECONDS).contains(&age) {
                continue;
            }
            let head = (age / 0.07).min(1.0);
            let fade = if age < 0.07 { 1.0 } else { (-(age - 0.07) / 0.3).exp() };
            let z = user_pts[l.node];
            let tip = (center.0 + (z.0 - center.0) * head, center.1 + (z.1 - center.1) * head);
            let col = rgb(hot(LASER_RGB, 0.15 + 0.65 * fade), (0.3 + 0.7 * l.power) * fade * (0.6 + 0.4 * lit));
            // A sharp one-dot beam; a very long reply burns a second, parallel one.
            let twin = if l.power > 0.85 { vec![0.0, 0.003] } else { vec![0.0] };
            for dx in twin {
                ctx.draw(&CLine { x1: center.0 + dx, y1: center.1, x2: tip.0 + dx, y2: tip.1, color: col });
            }
            if head >= 1.0 {
                landed[l.node] = landed[l.node].max(l.power * fade);
            }
        }
        // The permission gate: rings spread from "you" while Claude waits for an approval.
        if let Some(g) = tk.gate_secs(now) {
            for ph in [0.0, 0.5] {
                let u = (g * 0.9 + ph) % 1.0;
                let r = 0.1 + 0.34 * u;
                let pts: Vec<_> = (0..=24)
                    .map(|i| {
                        let a = std::f64::consts::TAU * i as f64 / 24.0;
                        pr((r * a.cos(), layer_y(Layer::Bot), r * a.sin()))
                    })
                    .collect();
                for w in pts.windows(2) {
                    ctx.draw(&CLine { x1: w[0].0, y1: w[0].1, x2: w[1].0, y2: w[1].1, color: rgb(theme::AMBER_RGB, (1.0 - u) * 0.9 * (0.5 + 0.5 * lit)) });
                }
            }
        }
        ctx.layer();
        // Layer captions at one corner of each plane.
        if !v.compact {
            for (l, name) in [(Layer::Top, "▲ CLAUDE"), (Layer::Mid, "◆ USES"), (Layer::Bot, "▼ YOU")] {
                let p = pr((1.0, layer_y(l), 0.0));
                if let Some(x) = place(p.0 + 0.01, p.1, name.chars().count()) {
                    ctx.print(x, p.1, Span::styled(name, Style::new().fg(rgb(layer_rgb(l), 0.5)).add_modifier(Modifier::BOLD)));
                }
            }
        }
        // Collected labels, most important first.
        let mut labels: Vec<(f64, (f64, f64, f64), Vec<Span>)> = vec![];
        if v.replay {
            labels.push((200.0, (0.0, 0.97, 0.0), vec![Span::styled("replay", Style::new().fg(rgb(USER_RGB, 0.55)).add_modifier(Modifier::ITALIC))]));
        }
        // Claude's node.
        if let Some(ci) = claude {
            let c = &m.brain.clusters[ci];
            let act = if thinking_since.is_some() { (c.activation as f64).max(0.3 + 0.45 * beat) } else { c.activation as f64 };
            let cen = pr(c.center);
            for (j, n) in c.nodes.iter().enumerate() {
                let n = pr(*n);
                let flick = c.activation as f64 > 0.15 && ((now * 6.0) as usize + j) % CLUSTER_NODES < 2;
                let col = rgb(hot(TOP_RGB, if flick { 0.7 } else { act * 0.5 }), (0.45 + 0.55 * act) * (0.6 + 0.4 * n.2) * (0.5 + 0.5 * lit));
                ctx.print(n.0, n.1, Span::styled(if flick || act > 0.6 { "●" } else { "•" }, Style::new().fg(col)));
            }
            let calls = m.usage.per_agent.get(MAIN).map(|a| a.calls).unwrap_or(0);
            labels.push((9.0, cen, vec![Span::styled(format!("<Claude>×{calls}"), Style::new().fg(rgb(TOP_RGB, 0.95)).add_modifier(Modifier::BOLD))]));
            // The thought line, with a timer, so the view never looks dead.
            if let (Some(since), false) = (thinking_since, v.compact) {
                let line = format!("> thinking {}", dur(now - since));
                labels.push((20.0, (cen.0, cen.1 - 0.06, cen.2), vec![Span::styled(line, Style::new().fg(rgb(TOP_RGB, 0.55 + 0.4 * beat)))]));
            }
        } else {
            ctx.print(center.0, center.1, Span::styled("•", Style::new().fg(rgb(TOP_RGB, 0.4))));
        }
        // The user: a ring of nodes that light when a prompt leaves or a reply lands, and "you" in the middle.
        let sent = |i: usize| tk.packets.iter().filter(|k| k.node == i && (0.0..0.5).contains(&(now - k.start))).map(|k| 1.0 - (now - k.start) / 0.5).fold(0.0, f64::max);
        for (i, p) in user_pts.iter().enumerate() {
            let a: f64 = (sent(i) as f64).max(landed[i]);
            let col = rgb(hot(USER_RGB, a * 0.7), (0.4 + 0.6 * a) * (0.55 + 0.45 * p.2) * (0.5 + 0.5 * lit));
            ctx.print(p.0, p.1, Span::styled(if a > 0.45 { "●" } else { "•" }, Style::new().fg(col)));
        }
        let waiting = tk.waiting_secs(now);
        let you_k = (0.65 + 0.35 * if tk.gate_at.is_some() { beat } else { 0.0 }) * (0.5 + 0.5 * lit);
        ctx.print(you.0, you.1, Span::styled("◎", Style::new().fg(rgb(hot(USER_RGB, 0.3), you_k)).add_modifier(Modifier::BOLD)));
        if !v.compact {
            labels.push((9.0, you, vec![Span::styled("<you>", Style::new().fg(rgb(USER_RGB, 0.95)).add_modifier(Modifier::BOLD))]));
            let below = (you.0, you.1 - 0.06, you.2);
            if let Some(g) = tk.gate_secs(now) {
                // A pulse with a timer, until you answer.
                labels.push((30.0, below, vec![Span::styled(format!("approve? {}", crate::talk::mmss(g)), Style::new().fg(rgb(theme::AMBER_RGB, 0.6 + 0.4 * beat)).add_modifier(Modifier::BOLD))]));
            } else if let Some(w) = waiting {
                labels.push((12.0, below, vec![Span::styled(format!("waiting on you {}", crate::talk::since(w)), Style::new().fg(rgb(USER_RGB, 0.4)))]));
            }
            if let (Some((text, _)), Some(w)) = (&v.warn, warn_on) {
                let below2 = (you.0, you.1 - 0.12, you.2);
                labels.push((60.0, below2, vec![Span::styled(format!("⚠ {text}"), Style::new().fg(rgb(RED_RGB, 0.55 + 0.45 * w)).add_modifier(Modifier::BOLD))]));
            }
            if snap > 0.0 {
                let mid = ((center.0 + you.0) / 2.0, (center.1 + you.1) / 2.0, 1.0);
                labels.push((40.0, mid, vec![Span::styled("✗ interrupted", Style::new().fg(rgb(RED_RGB, 0.4 + 0.6 * snap)).add_modifier(Modifier::BOLD))]));
            }
        }
        // Subagent corners: pulse while running, dim when done, red on failure.
        for k in 0..n_sub {
            let s = &ly.subs[k];
            let st = sub_state(&s.id);
            let p = pr(sub_pos(k));
            let failed = st == Some(Status::Failed);
            let running = st.is_none_or(|x| x.active() || x == Status::Queued);
            let act = m.brain.clusters.iter().find(|c| c.agent == s.id).map(|c| c.activation as f64).unwrap_or(0.0);
            let base = if failed { RED_RGB } else { agent_rgb(m.agents.color(&s.id)) };
            let pulse = if running { 0.65 + 0.35 * (now * 6.0 + k as f64).sin() } else { 0.0 };
            let (glyph, kk) = if failed {
                ("✗", 0.95)
            } else if running {
                ("●", pulse.max(act))
            } else {
                ("•", 0.3)
            };
            let mut style = Style::new().fg(rgb(hot(base, if running { 0.3 * pulse } else { 0.0 }), kk * (0.6 + 0.4 * p.2) * (0.5 + 0.5 * lit)));
            if running {
                style = style.add_modifier(Modifier::BOLD);
            }
            ctx.print(p.0, p.1, Span::styled(glyph, style));
            if !v.compact {
                let a = m.agents.map.get(&s.id);
                let tools: usize = a.map(|a| a.tools.iter().map(|t| t.1).sum()).unwrap_or(0);
                let mut text = format!("{}×{}", one_line(&s.kind, 14), tools);
                if running && !a.is_none_or(|a| a.last_tool.is_empty()) {
                    text = format!("{text} {}", one_line(&a.unwrap().last_tool, 18));
                }
                let pri = if running { 6.0 + act } else { 2.0 };
                labels.push((pri, p, vec![Span::styled(text, Style::new().fg(rgb(base, if running { 0.95 } else { 0.4 })))]));
            }
        }
        if ly.subs.len() > 12 {
            let p = pr(sub_pos(11));
            labels.push((5.0, p, vec![Span::styled(format!("+{} more", ly.subs.len() - 12), Style::new().fg(rgb(RED_RGB, 0.6)))]));
        }
        // The nodes of every layer.
        for l in LAYERS {
            let set = ly.set(l);
            let base = layer_rgb(l);
            let mut items: Vec<(usize, &crate::layers::Node, bool)> = set.nodes.iter().enumerate().map(|(i, n)| (i, n, false)).collect();
            if set.folded() > 0 {
                items.push((MORE, &set.more, true));
            }
            // Uses nodes are small; only the busiest few carry a label (the others show it on hover).
            let busy_at = if l == Layer::Mid {
                let mut c: Vec<usize> = set.nodes.iter().map(|n| n.count).collect();
                c.sort_unstable_by(|a, b| b.cmp(a));
                c.get(4).copied().unwrap_or(0).max(3)
            } else {
                0
            };
            for (slot, n, is_more) in items {
                let p = pr(ly.node_point(l, slot));
                let act = n.act(now);
                let glow = n.glow(now);
                // A failed command or edit keeps a faint red mark that fades over about ten minutes.
                let scar = n.scar_level(now);
                let hotter = mix(hot(base, (act * 0.7).min(0.9)), RED_RGB, 0.65 * scar);
                // Long idle nodes dim very slightly.
                let k = (0.3 + 0.7 * glow.max(act)) * (0.55 + 0.45 * p.2) * (0.45 + 0.55 * lit) * (1.0 - 0.2 * n.stale(now));
                let selected = v.sel == Some((l, slot));
                let glyph = if selected {
                    "◉"
                } else if is_more {
                    "+"
                } else if act > 0.45 {
                    "●"
                } else if l != Layer::Mid && (glow > 0.3 || n.count > 3) {
                    "•"
                } else if l == Layer::Mid && glow > 0.55 {
                    "•"
                } else {
                    "·"
                };
                let mut st = Style::new().fg(if selected { rgb((235, 255, 240), 1.0) } else { rgb(hotter, k) });
                if act > 0.45 || selected {
                    st = st.add_modifier(Modifier::BOLD);
                }
                ctx.print(p.0, p.1, Span::styled(glyph, st));
                if v.compact {
                    continue;
                }
                if l == Layer::Mid && !is_more && !selected && act <= 0.45 && n.count < busy_at {
                    continue;
                }
                let name = if is_more { format!("+{}", set.folded()) } else { one_line(&n.label, 14) };
                let mut text = format!("{name}×{}{}", n.count, if scar > 0.05 { " ✗" } else { "" });
                if (act > 0.12 || selected) && !n.last.is_empty() {
                    text = format!("{text} {}", one_line(&n.last, 22));
                }
                let pri = if selected { 100.0 } else { 0.0 } + act * 4.0 + glow + (n.count as f64).ln_1p() * 0.1 + if p.2 > 0.5 { 0.3 } else { 0.0 };
                labels.push((pri, p, vec![Span::styled(text, Style::new().fg(rgb(hotter, 0.45 + 0.5 * act.max(glow * 0.6))))]));
            }
        }
        // Satellite dots and their patterns (shortened to 16 characters), and "+N" for the tool's extra ones.
        for sat in &ly.sats {
            let (Some(_), Some(&(_, ti))) = (sat.slot, loc.get(sat.tool.as_str())) else { continue };
            let fade = sat.fade(now);
            if fade <= 0.0 {
                continue;
            }
            let p = pr(ly.sat_point(&sat.key()));
            let act = sat.act(now);
            let col = rgb(hot(MID_RGB, (act * 0.6).min(0.8)), (0.3 + 0.5 * act) * fade * (0.55 + 0.45 * p.2) * (0.45 + 0.55 * lit));
            ctx.print(p.0, p.1, Span::styled(if act > 0.3 { "•" } else { "·" }, Style::new().fg(col)));
            if !v.compact && act > 0.12 {
                labels.push((act * 3.0, p, vec![Span::styled(sat.label.clone(), Style::new().fg(rgb(MID_RGB, (0.35 + 0.5 * act) * fade)))]));
            }
            let _ = ti;
        }
        if !v.compact {
            let mut tools: Vec<&str> = ly.sats.iter().map(|s| s.tool.as_str()).collect();
            tools.sort_unstable();
            tools.dedup();
            for t in tools {
                let more = ly.sat_more(t, now);
                if let (true, Some(&(_, ti))) = (more > 0, loc.get(t)) {
                    let p = pr(ly.node_point(Layer::Mid, ti));
                    labels.push((1.0, (p.0, p.1 - 0.035, p.2), vec![Span::styled(format!("+{more}"), Style::new().fg(rgb(MID_RGB, 0.6)))]));
                }
            }
        }
        labels.sort_by(|a, b| b.0.total_cmp(&a.0));
        for (_, p, spans) in labels {
            let len: usize = spans.iter().map(|s| s.width()).sum();
            if let Some(x) = place(p.0 + 0.012, p.1, len) {
                ctx.print(x, p.1, Line::from(spans));
            }
        }
        // What moved, riding the head of each wave.
        for (head, tag, base, fade) in tags.into_iter().rev().take(10) {
            if let Some(x) = place(head.0 + 0.01, head.1 + 0.03, tag.chars().count()) {
                ctx.print(x, head.1 + 0.03, Span::styled(tag, Style::new().fg(rgb(hot(base, 0.4), 0.45 + 0.5 * fade)).italic()));
            }
        }
    })
}

/// Active mode: the picked session, full size, with the three layers.
/// Where each prism node sits on screen this frame, so the mouse can find it.
fn node_cells(app: &App, canvas: Rect) -> Vec<crate::app::NodeCell> {
    use crate::layers::{LAYERS, MORE};
    let ly = &app.prism().0.layers;
    let (wx, wy) = ((canvas.width as f64 - 1.0).max(1.0), (canvas.height as f64 - 1.0).max(1.0));
    let mut out = vec![];
    for l in LAYERS {
        let set = ly.set(l);
        let slots = (0..set.nodes.len()).chain((set.folded() > 0).then_some(MORE));
        for slot in slots {
            let p = crate::brain::project(ly.node_point(l, slot), app.spin(), app.brain_aspect);
            let (col, row) = (canvas.x as f64 + p.0 * wx, canvas.y as f64 + (1.0 - p.1) * wy);
            if p.0 >= 0.0 && p.0 <= 1.0 && p.1 >= 0.0 && p.1 <= 1.0 {
                out.push(crate::app::NodeCell { col: col as u16, row: row as u16, layer: l, slot });
            }
        }
    }
    out
}

/// The last five actions of the node under the mouse or picked with the keys.
fn draw_node_card(f: &mut Frame, app: &App, canvas: Rect, sel: Option<(crate::layers::Layer, usize)>) {
    use crate::layers::MORE;
    let Some((l, slot)) = sel else { return };
    let (pm, pclock) = app.prism();
    let set = pm.layers.set(l);
    let node = if slot == MORE && set.folded() > 0 { &set.more } else if let Some(n) = set.nodes.get(slot) { n } else { return };
    if node.hist.is_empty() || canvas.width < 24 || canvas.height < 4 {
        return;
    }
    let title = if slot == MORE && set.folded() > 0 { format!("+{} more ×{}", set.folded(), node.count) } else { format!("{} ×{}", one_line(&node.label, 18), node.count) };
    let w = 40.min(canvas.width - 2);
    // A failed command or edit: the first line of its error, while the red mark lasts.
    let scar = node.scar.as_ref().filter(|_| node.scar_level(pclock) > 0.0);
    let h = (node.hist.len() as u16 + 2 + scar.is_some() as u16).min(canvas.height);
    // Keep the card off the node: on the side of the canvas it isn't on.
    let col = app.node_cells.iter().find(|c| c.layer == l && c.slot == slot).map(|c| c.col).unwrap_or(canvas.x);
    let x = if col > canvas.x + canvas.width / 2 { canvas.x + 1 } else { canvas.x + canvas.width - w - 1 };
    let area = Rect::new(x, canvas.y + 1, w, h);
    let mut lines: Vec<Line> = scar
        .map(|(ts, err)| {
            Line::from(vec![
                Span::styled(format!("{} ", clock_str(*ts)), Style::new().fg(theme::DIM)),
                Span::styled(format!("✗ {}", one_line(err, w.saturating_sub(14) as usize)), Style::new().fg(rgb(RED_RGB, 0.6 + 0.4 * node.scar_level(pclock)))),
            ])
        })
        .into_iter()
        .collect();
    lines.extend(node.hist.iter().rev().map(|(ts, what)| {
        Line::from(vec![
            Span::styled(format!("{} ", clock_str(*ts)), Style::new().fg(theme::DIM)),
            Span::styled(one_line(what, w.saturating_sub(12) as usize), Style::new().fg(theme::TEXT)),
        ])
    }));
    f.render_widget(Clear, area);
    f.render_widget(Paragraph::new(lines).block(pane(&title, true)), area);
}

fn draw_layers(f: &mut Frame, app: &mut App, area: Rect, focused: bool) {
    let (tint, waiting, breathe) = signal_tint(app);
    let (m, _) = app.prism();
    let replay = app.ambient.is_some();
    let title = if replay {
        "PRISM · replaying today's busiest moments · any live event ends it".to_string()
    } else {
        format!("PRISM · ▲ Claude  ◆ uses  ▼ you · {}", crate::model::short_id(if m.session.is_empty() { "-" } else { &m.session }))
    };
    let mut block = pane(&title, focused);
    if waiting {
        block = block.border_style(Style::new().fg(rgb(theme::AMBER_RGB, 0.35 + 0.65 * breathe)));
    }
    let inner = block.inner(area);
    f.render_widget(block, area);
    let [canvas_area, now_area, info_area] =
        Layout::vertical([Constraint::Min(3), Constraint::Length(1), Constraint::Length(2)]).areas(inner);
    app.brain_aspect = canvas_area.width as f64 / (canvas_area.height.max(1) as f64 * 2.0);
    app.prism_area = canvas_area;
    app.node_cells = node_cells(app, canvas_area);
    let sel = app.picked_node();
    let (m, pclock) = app.prism();
    let view = LayersView {
        m,
        now: pclock,
        angle: app.spin(),
        aspect: app.brain_aspect,
        cols: canvas_area.width,
        rows: canvas_area.height,
        compact: false,
        lit: if replay { 0.45 } else { 1.0 },
        tint: if replay { None } else { tint },
        sel,
        warn: if replay { None } else { warn_flash(app) },
        replay,
    };
    f.render_widget(layers_canvas(view), canvas_area);
    f.render_widget(Paragraph::new(now_line(app, now_area.width as usize)), now_area);
    draw_node_card(f, app, canvas_area, sel);
    use crate::layers::Layer;
    let count = |l: Layer| {
        let s = m.layers.set(l);
        let more = if s.folded() > 0 { format!("+{}", s.folded()) } else { String::new() };
        format!("{}{more}", s.nodes.len())
    };
    let (mut run, mut done, mut fail) = (0, 0, 0);
    for s in &m.layers.subs {
        match m.agents.map.get(&s.id).map(|a| a.status) {
            Some(Status::Failed) => fail += 1,
            Some(Status::Done) => done += 1,
            _ => run += 1,
        }
    }
    let line1 = Line::from(vec![
        Span::styled("▲ mind ", Style::new().fg(rgb(TOP_RGB, 0.9))),
        Span::styled(format!("◆ {} used ", count(Layer::Mid)), Style::new().fg(rgb(MID_RGB, 0.9))),
        Span::styled(format!("▼ {} handed to you   ", count(Layer::Bot)), Style::new().fg(rgb(USER_RGB, 0.9))),
        Span::styled(format!("subagents {run} running · {done} done · "), Style::new().fg(Color::Gray)),
        Span::styled(format!("{fail} failed"), Style::new().fg(if fail > 0 { Color::Red } else { Color::DarkGray })),
    ]);
    let line2 = Line::from(Span::styled(
        format!("{} running  [m] fleet [s] session [d] diff  hover a node, or [2] then ↑↓, for its last actions", app.live_sessions().len()),
        Style::new().fg(Color::DarkGray),
    ));
    f.render_widget(Paragraph::new(vec![line1, line2]), info_area);
}

/// Fleet view: a small three-layer prism for every session running now, sized
/// by its spend and lit by its activity.
fn draw_fleet(f: &mut Frame, app: &mut App, area: Rect) {
    let mut live = app.live_sessions();
    // The only place the sessions are added together on screen besides the 5-hour gauge.
    let (all_tok, all_usd) = live.iter().fold((0u64, 0.0f64), |(t, c), &i| (t + app.sessions[i].usage.total_tokens(), c + app.sessions[i].usage.total_cost()));
    let outer = pane(&format!("FLEET · {} running · all sessions {} tok ${:.2} · [s] pick  [Enter] open  [m] back", live.len(), tokens(all_tok), all_usd), true);
    let inner = outer.inner(area);
    f.render_widget(outer, area);
    if live.is_empty() {
        f.render_widget(Paragraph::new("No session has sent an event in the last 10 minutes."), inner);
        return;
    }
    live.truncate(12);
    let max_cost = live.iter().map(|&i| app.sessions[i].usage.total_cost()).fold(0.0, f64::max);
    // Width of a cell grows with the square root of what the session has cost.
    let weight = |i: usize| -> u16 {
        let r = if max_cost > 0.0 { (app.sessions[i].usage.total_cost() / max_cost).sqrt() } else { 0.5 };
        (35.0 + 65.0 * r) as u16
    };
    let cols = (live.len() as f64).sqrt().ceil() as usize;
    let chunks: Vec<&[usize]> = live.chunks(cols).collect();
    let row_w: Vec<u16> = chunks.iter().map(|c| c.iter().map(|&i| weight(i)).max().unwrap_or(50)).collect();
    let row_areas = Layout::vertical(row_w.iter().map(|&w| Constraint::Fill(w)).collect::<Vec<_>>()).split(inner);
    for (r, chunk) in chunks.iter().enumerate() {
        let cells = Layout::horizontal(chunk.iter().map(|&i| Constraint::Fill(weight(i))).collect::<Vec<_>>()).split(row_areas[r]);
        for (c, &i) in chunk.iter().enumerate() {
            let m = &app.sessions[i];
            let act = (m.layers.activity(app.clock) * 1.6 + if m.thinking.is_some() { 0.25 } else { 0.0 } + m.brain.clusters.iter().map(|c| c.activation as f64).fold(0.0, f64::max) * 0.6).min(1.0);
            let goal = m.goal.current().map(|g| g.prompt.clone()).unwrap_or_else(|| "no prompt yet".into());
            let title = format!(
                "{} · ${:.2} · {} sub · {}",
                crate::model::short_id(&m.session),
                m.usage.total_cost(),
                m.layers.subs.len(),
                one_line(&goal, (cells[c].width as usize).saturating_sub(30))
            );
            let selected = i == app.sel;
            let block = pane(&title, selected);
            let block = if selected { block } else { block.border_style(Style::new().fg(rgb((70, 205, 105), 0.4 + 0.6 * act))) };
            let ia = block.inner(cells[c]);
            f.render_widget(block, cells[c]);
            let view = LayersView {
                m,
                now: app.clock,
                angle: app.spin() + i as f64 * 0.7,
                aspect: ia.width as f64 / (ia.height.max(1) as f64 * 2.0),
                cols: ia.width,
                rows: ia.height,
                compact: true,
                lit: 0.25 + 0.75 * act,
                sel: None,
                tint: None,
                warn: None,
                replay: false,
            };
            f.render_widget(layers_canvas(view), ia);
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

/// Greedy word wrap to `w` columns; newlines are kept, and a word longer than a line is broken.
fn wrap_text(text: &str, w: usize) -> Vec<String> {
    let w = w.max(8);
    let mut out = vec![];
    for para in text.lines() {
        let mut line = String::new();
        for word in para.split_whitespace() {
            let mut word = word.to_string();
            while word.chars().count() > w {
                let head: String = word.chars().take(w).collect();
                word = word.chars().skip(w).collect();
                if !line.is_empty() {
                    out.push(std::mem::take(&mut line));
                }
                out.push(head);
            }
            let len = line.chars().count();
            if len > 0 && len + 1 + word.chars().count() > w {
                out.push(std::mem::take(&mut line));
            }
            if !line.is_empty() {
                line.push(' ');
            }
            line.push_str(&word);
        }
        out.push(line);
    }
    out
}

/// The session's name for the panel: its folder and the tail of its id.
fn session_name(m: &crate::model::Model) -> String {
    let dir = m.root.as_deref().map(|r| basename(r.trim_end_matches(['/', '\\'])).to_string()).unwrap_or_default();
    let id = crate::model::short_id(if m.session.is_empty() { "-" } else { &m.session });
    if dir.is_empty() { id.to_string() } else { format!("{dir}·{id}") }
}

/// The conversation: your prompts (dimmer) and each block of text Claude wrote, newest at the bottom.
fn draw_chat(f: &mut Frame, app: &mut App, area: Rect) {
    let name = session_name(app.m());
    let block = pane(&format!("CONVERSATION · {name} · [t] hide  [ ] scroll"), false);
    let inner = block.inner(area);
    f.render_widget(block, area);
    let (w, h) = (inner.width as usize, inner.height as usize);
    let now = app.clock;
    let m = app.m();
    let mut lines: Vec<Line> = vec![];
    if m.transcript.is_empty() {
        lines.push(Line::from(Span::styled("no messages yet", Style::new().fg(theme::DIM))));
    }
    let newest = m.transcript.len().saturating_sub(1);
    for (i, msg) in m.transcript.iter().enumerate() {
        // The newest block glows for a few seconds after it lands.
        let fresh = if i == newest { (1.0 - (now - msg.ts) / 5.0).clamp(0.0, 1.0) } else { 0.0 };
        let who = if msg.user { "you".to_string() } else { name.clone() };
        let (head, body) = if msg.user {
            (rgb(USER_RGB, 0.4), rgb(USER_RGB, 0.55))
        } else {
            (rgb(TOP_RGB, 0.55 + 0.4 * fresh), rgb(hot(TOP_RGB, 0.5 * fresh), 0.8 + 0.2 * fresh))
        };
        lines.push(Line::from(vec![
            Span::styled(if fresh > 0.0 { "▌" } else { " " }, Style::new().fg(rgb(LASER_RGB, fresh))),
            Span::styled(format!("{} {}", clock_str(msg.ts), one_line(&who, w.saturating_sub(12))), Style::new().fg(head)),
        ]));
        for l in wrap_text(&msg.text, w.saturating_sub(2)) {
            lines.push(Line::from(vec![
                Span::styled(if fresh > 0.0 { "▌" } else { " " }, Style::new().fg(rgb(LASER_RGB, fresh))),
                Span::styled(format!(" {l}"), Style::new().fg(body)),
            ]));
        }
        lines.push(Line::default());
    }
    // Scrolled up from the newest line; clamp to what exists.
    let max = lines.len().saturating_sub(h);
    app.chat_scroll = app.chat_scroll.min(max);
    let end = lines.len() - app.chat_scroll;
    let shown: Vec<Line> = lines.drain(end.saturating_sub(h)..end).collect();
    f.render_widget(Paragraph::new(shown), inner);
    if app.chat_scroll > 0 {
        let tag = format!(" ↓ {} more ", app.chat_scroll);
        let r = Rect::new(inner.x + inner.width.saturating_sub(tag.chars().count() as u16), inner.y + inner.height.saturating_sub(1), tag.chars().count() as u16, 1);
        f.render_widget(Paragraph::new(Span::styled(tag, Style::new().fg(rgb(theme::AMBER_RGB, 0.8)))), r);
    }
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
            "Interrupt" => "interrupted by you".into(),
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
    let area = centered(f.area(), 74, 30);
    f.render_widget(Clear, area);
    let rows = [
        ("Tab / 1-4", "focus agents, brain, knowledge, usage"),
        ("z", "zoom the focused pane"),
        ("↑↓ j k", "move selection (prism: pick a node, shows its last 5 actions)"),
        ("mouse", "hover a prism node for its last 5 actions"),
        ("Enter", "agents: filter by agent · knowledge: open, or jump to neuron"),
        ("Esc", "clear filter, search and selection"),
        ("/", "search the knowledge trees"),
        ("space", "pause / resume"),
        ("← →", "scrub 5 s (Shift: 60 s)"),
        ("Home / End", "jump to start / end (live: back to live)"),
        ("+ -", "playback speed"),
        ("h", "diff map: show every repo file"),
        ("d", "session diff map: only changed files, with +/-"),
        ("s / S", "pick next / previous running session"),
        ("m / f", "fleet view (all running sessions) / active mode"),
        ("Enter", "fleet: open the selected session"),
        ("a", "alerts: loops, re-reads, conflicts, turn limits"),
        ("t", "show / hide the conversation panel · [ ] or wheel scrolls it"),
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
    // Warning colours as it nears the point where Claude compacts (about COMPACT_AT of the window).
    let near = ratio / crate::usage::COMPACT_AT;
    let color = if near > 0.9 {
        Color::Red
    } else if near > 0.7 {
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
    if near > 0.9 {
        spans.push(Span::styled(format!("  compacts at ~{:.0}%, or start a fresh session", crate::usage::COMPACT_AT * 100.0), Style::new().fg(Color::Red)));
    } else if near > 0.7 {
        spans.push(Span::styled("  nearing compaction", Style::new().fg(Color::Yellow)));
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
    let block = pane("TOKENS & COST", focused);
    let inner = block.inner(area);
    f.render_widget(block, area);
    let w = inner.width as usize;
    let dim = Style::new().fg(theme::DIM);
    let bold = Style::new().fg(theme::HOT).add_modifier(Modifier::BOLD);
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
    let table_room = (inner.height as usize).saturating_sub(17).max(2);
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
    lines.push(Line::from(vec![
        Span::styled(total_t[..total_t.len() - 7].to_string(), bold),
        Span::styled(format!("{:>7}", format!("${:.2}", u.total_cost())), bold),
    ]));

    // ---- the counters: "+N" and "+$0.03" fade out above the totals over a second ----
    let fade = |age: Option<f64>| (1.0 - age.unwrap_or(1.0)).clamp(0.0, 1.0);
    let (half, rest) = (w / 2, w - w / 2);
    let gain: u64 = app.token_gains.iter().map(|g| g.1).sum();
    let tok_fade = fade(app.token_gains.last().map(|g| g.0.elapsed().as_secs_f64()));
    let usd: f64 = app.cost_gains.iter().map(|g| g.1).sum();
    let usd_fade = fade(app.cost_gains.last().map(|g| g.0.elapsed().as_secs_f64()));
    let plus_t = if gain > 0 && tok_fade > 0.0 { format!("+{}", grouped(gain)) } else { String::new() };
    let plus_u = if usd > 0.0 && usd_fade > 0.0 { format!("+${:.2}", usd) } else { String::new() };
    let glow = |k: f64| Style::new().fg(rgb((225, 255, 230), 0.15 + 0.85 * k));
    lines.push(Line::from(vec![
        Span::styled(format!("{plus_t:>half$}"), glow(tok_fade)),
        Span::styled(format!("{plus_u:>rest$}"), glow(usd_fade)),
    ]));
    let tok_cell = grouped(u.total_tokens());
    let usd_cell = format!("${:.2}", u.total_cost());
    let of = app.budget.map(|b| format!(" of ${b:.0}")).unwrap_or_default();
    let usd_pad = rest.saturating_sub(usd_cell.chars().count() + of.chars().count());
    // The cache meter sits beside the token count: the share of the last step's input that came from
    // the cache (cache reads out of all input), flagged in red when it suddenly drops.
    // Room left on the line once the token count and the dollars are placed: the long form needs 11 columns.
    let room = w.saturating_sub(7 + tok_cell.chars().count() + usd_cell.chars().count() + of.chars().count() + 1);
    let (cache_txt, cache_style) = match u.cache_now(app.clock) {
        Some((share, was)) => {
            let pct = (share * 100.0).round();
            match was {
                Some(w) => (format!(" ▼{pct}%←{}%", (w * 100.0).round()), Style::new().fg(rgb(RED_RGB, 0.9)).add_modifier(Modifier::BOLD)),
                None if room >= 11 => (format!(" cache {pct}%"), Style::new().fg(theme::DIM)),
                None => (format!(" ◔{pct}%"), Style::new().fg(theme::DIM)),
            }
        }
        None => (String::new(), dim),
    };
    let cache_w = cache_txt.chars().count();
    lines.push(Line::from(vec![
        Span::styled("tokens ", dim),
        Span::styled(format!("{tok_cell:>w2$}", w2 = half.saturating_sub(7 + cache_w)), Style::new().fg(theme::MID)),
        Span::styled(cache_txt, cache_style),
        Span::raw(" ".repeat(usd_pad)),
        Span::styled(usd_cell, bold),
        Span::styled(of, dim),
    ]));

    // ---- the last five hours across every session claude-brain saw ----
    let (win_total, buckets) = app.window_tokens();
    lines.push(Line::from(Span::styled("-".repeat(w), Style::new().fg(theme::FAINT))));
    lines.push(Line::from(Span::styled("seen by claude-brain, 5h", dim)));
    let top = buckets.iter().copied().max().unwrap_or(0).max(1);
    const BARS: [&str; 8] = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];
    let mut gauge = vec![Span::styled(format!("{:>7} tok ", tokens(win_total)), Style::new().fg(theme::TEXT))];
    for b in &buckets {
        gauge.push(if *b == 0 {
            Span::styled("·", Style::new().fg(theme::FAINT))
        } else {
            Span::styled(BARS[(((*b as f64 / top as f64) * 7.0).round() as usize).min(7)], Style::new().fg(theme::MID))
        });
    }
    lines.push(Line::from(gauge));
    // Filling against the learned ceiling (an estimate), once a limit has been hit.
    match app.ceiling.estimate() {
        Some(c) => {
            let pct = win_total as f64 / c as f64;
            let fill = ((pct.min(1.0)) * 20.0).round() as usize;
            let col = if pct >= 1.0 { theme::RED } else if pct >= 0.8 { theme::AMBER } else { theme::MID };
            lines.push(Line::from(vec![
                Span::styled("█".repeat(fill), Style::new().fg(col)),
                Span::styled("░".repeat(20 - fill), Style::new().fg(theme::FAINT)),
                Span::styled(format!(" ~{:.0}% of est. limit", pct * 100.0), Style::new().fg(col)),
            ]));
            lines.push(Line::from(Span::styled(format!("est. limit ~{} tok, from {} hit{}", tokens(c), app.ceiling.hits.len(), if app.ceiling.hits.len() == 1 { "" } else { "s" }), dim)));
        }
        None => lines.push(Line::from(Span::styled("limit not learned yet", dim))),
    }

    // ---- cost per prompt: the last five, newest first ----
    lines.push(Line::from(Span::styled("-".repeat(w), Style::new().fg(theme::FAINT))));
    let tw = w.saturating_sub(2 + 1 + 6 + 1 + 7 + 1 + 5).max(6);
    lines.push(Line::from(Span::styled(
        format!("{:<w1$} {:>6} {:>7} {:>5}", "PROMPT", "TOK", "USD", "TIME", w1 = tw + 2),
        dim.add_modifier(Modifier::UNDERLINED),
    )));
    if u.prompts.is_empty() {
        lines.push(Line::from(Span::styled("no prompts yet", dim)));
    }
    for p in u.prompts.iter().rev().take(5) {
        let mut words = p.text.split_whitespace();
        let head: Vec<&str> = words.by_ref().take(5).collect();
        let text = format!("{}{}", head.join(" "), if words.next().is_some() { "…" } else { "" });
        let mark = if p.compactions > 0 { Span::styled("⟲ ", Style::new().fg(theme::AMBER).add_modifier(Modifier::BOLD)) } else { Span::raw("  ") };
        lines.push(Line::from(vec![
            mark,
            Span::styled(format!("{:<tw$}", one_line(&text, tw)), Style::new().fg(theme::TEXT)),
            Span::styled(format!(" {:>6} {:>7}", tokens(p.tokens), format!("${}", money(p.cost))), Style::new().fg(theme::MID)),
            // Prompt to final reply; dim while it is still running, red if you stopped it.
            Span::styled(
                format!(" {:>5}", crate::talk::mmss(p.round_trip(app.clock))),
                Style::new().fg(if p.interrupted { theme::RED } else if p.done.is_none() { theme::DIM } else { theme::ACCENT }),
            ),
        ]));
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
