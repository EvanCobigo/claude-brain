//! Terminal renderer: goal bar, agent tree, brain, knowledge trees and ticker.

use ratatui::Frame;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::symbols::Marker;
use ratatui::text::{Line, Span};
use ratatui::widgets::canvas::{Canvas, Line as CLine, Points};
use ratatui::widgets::{Block, BorderType, Clear, Paragraph, Wrap};

use crate::agents::Status;
use crate::alerts::Kind;
use crate::brain::Brain;
use crate::app::{App, Focus, Mode};
use crate::event::{self, MAIN, basename, one_line};
use crate::knowledge::CATEGORIES;

const PALETTE: [Color; 8] = [
    Color::Cyan,
    Color::Magenta,
    Color::Green,
    Color::Yellow,
    Color::LightBlue,
    Color::LightRed,
    Color::LightGreen,
    Color::LightMagenta,
];

pub fn agent_color(i: usize) -> Color {
    PALETTE[i % PALETTE.len()]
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

fn pane(title: &str, focused: bool) -> Block<'static> {
    let b = Block::bordered().border_type(BorderType::Rounded).title(Span::styled(
        format!(" {title} "),
        Style::new().add_modifier(Modifier::BOLD),
    ));
    if focused { b.border_style(Style::new().fg(Color::Cyan)) } else { b.border_style(Style::new().fg(Color::DarkGray)) }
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
        draw_agents(f, app, a);
        draw_brain(f, app, b);
        let usage_h = (app.m().usage.per_agent.len() as u16 + 13).clamp(10, 19).min(k.height * 3 / 5);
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
    let mut title = "AGENTS".to_string();
    if let Some(fid) = &app.filter {
        title = format!("AGENTS · filter: {}", app.m().agent_label(fid));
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
    let mut sel_line = 0;
    for (i, (depth, id, prefix)) in rows.iter().enumerate() {
        let Some(a) = app.m().agents.map.get(id) else { continue };
        let selected = i == app.agent_sel;
        if selected {
            sel_line = lines.len();
        }
        let status_color = match a.status {
            Status::Working => Color::Green,
            Status::Waiting => Color::Yellow,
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
}

fn rgb(c: (u8, u8, u8), k: f64) -> Color {
    Color::Rgb((c.0 as f64 * k) as u8, (c.1 as f64 * k) as u8, (c.2 as f64 * k) as u8)
}

fn brain_canvas<'a>(v: BrainView<'a>) -> Canvas<'a, impl Fn(&mut ratatui::widgets::canvas::Context) + 'a> {
    use crate::brain::{flash_level, hex_edges, hsv, neuron_rgb, project};
    let b = v.b;
    let mut is_vis = vec![false; b.neurons.len()];
    for &i in &v.visible {
        is_vis[i] = true;
    }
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
    let frame_rgb = {
        let (r, g, bb) = hsv(b.pen_hue, 0.55, 0.75);
        (r as u8, g as u8, bb as u8)
    };
    let edges: Vec<((f64, f64, f64), (f64, f64, f64))> = hex_edges()
        .into_iter()
        .map(|(p, q)| (project(p, v.angle, v.aspect), project(q, v.angle, v.aspect)))
        .collect();
    let in_diff = v.diff_age.is_some();
    let fade = v.diff_age.map(|a| (a / 2.5).clamp(0.0, 1.0)).unwrap_or(0.0);
    Canvas::default().marker(Marker::Braille).x_bounds([0.0, 1.0]).y_bounds([0.0, 1.0]).paint(move |ctx| {
        // The hexagonal prism, back edges dimmer than front ones.
        for (p, q) in &edges {
            let depth = (p.2 + q.2) / 2.0;
            ctx.draw(&CLine { x1: p.0, y1: p.1, x2: q.0, y2: q.1, color: rgb(frame_rgb, 0.25 + 0.45 * depth) });
        }
        if !in_diff {
            for (&(i, j), &w) in &b.synapses {
                if w < 0.2 || !(is_vis[i] && is_vis[j]) {
                    continue;
                }
                let (p, q) = (proj[i], proj[j]);
                let k = (0.25 + 0.5 * w as f64) * (0.5 + 0.5 * (p.2 + q.2) / 2.0);
                ctx.draw(&CLine { x1: p.0, y1: p.1, x2: q.0, y2: q.1, color: rgb((200, 205, 220), k) });
            }
            ctx.layer();
            // Thinking: connections blink on and fade down.
            for fl in &b.flashes {
                let level = flash_level(v.now - fl.start);
                if level < 0.03 {
                    continue;
                }
                let (p, q) = (project(b.end_point(fl.a), v.angle, v.aspect), project(b.end_point(fl.b), v.angle, v.aspect));
                let (r, g, bb) = hsv(fl.hue, 0.55 - 0.35 * level, 0.25 + 0.75 * level);
                ctx.draw(&CLine { x1: p.0, y1: p.1, x2: q.0, y2: q.1, color: Color::Rgb(r as u8, g as u8, bb as u8) });
            }
            ctx.layer();
            // File transfers: a wave sweeps along the connection, bright at its head.
            for p in &b.pulses {
                if !(is_vis[p.from] && is_vis[p.to]) {
                    continue;
                }
                let t = b.pulse_progress(p, v.now);
                let (a, c) = (b.neurons[p.from].p3, b.neurons[p.to].p3);
                let base = match agent_color(p.color) {
                    Color::Cyan => (0.0, 205.0, 225.0),
                    Color::Magenta => (225.0, 85.0, 225.0),
                    Color::Green => (80.0, 215.0, 95.0),
                    Color::Yellow => (240.0, 205.0, 60.0),
                    Color::LightBlue => (105.0, 155.0, 255.0),
                    Color::LightRed => (255.0, 115.0, 115.0),
                    Color::LightGreen => (150.0, 245.0, 150.0),
                    _ => (245.0, 145.0, 245.0),
                };
                for k in 0..16 {
                    let f = k as f64 / 15.0; // 0 = tail, 1 = head
                    let tt = t - 0.35 * (1.0 - f);
                    if !(0.0..=1.0).contains(&tt) {
                        continue;
                    }
                    let m = (a.0 + (c.0 - a.0) * tt, a.1 + (c.1 - a.1) * tt, a.2 + (c.2 - a.2) * tt);
                    let s = project(m, v.angle, v.aspect);
                    let w = f * f;
                    let col = |x: f64| (x * (0.3 + 0.7 * w) + (255.0 - x) * w * 0.6).min(255.0) as u8;
                    ctx.draw(&Points { coords: &[(s.0, s.1)], color: Color::Rgb(col(base.0), col(base.1), col(base.2)) });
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
                    let shade = 244u8.saturating_sub((fade * 8.0) as u8);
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
            let hot = n.activation > 0.45 && labelled < 6;
            if hot || conflict || Some(i) == v.sel {
                if hot {
                    labelled += 1;
                }
                let st = if Some(i) == v.sel {
                    Style::new().fg(Color::Black).bg(Color::Cyan)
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
        "NETWORK · colour = letters written, white = most used".to_string()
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

fn draw_ticker(f: &mut Frame, app: &App, area: Rect) {
    let keys = " [Tab] focus [z] zoom [space] pause [←→] scrub [d] diff [m] sessions [a] alerts [R] reel [?] help [q] quit ";
    let mut block = Block::bordered()
        .border_type(BorderType::Rounded)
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

fn in_mins(secs: f64) -> String {
    let m = (secs / 60.0).max(0.0) as u64;
    if m >= 60 { format!("{}h{:02}m", m / 60, m % 60) } else { format!("{m}m") }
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

const REGISTER: [&str; 10] = [
    "  .-------------------.",
    "  |                   |",
    "  '--------.  .-------'",
    " .---------'  '--------.",
    " | [7] [8] [9] [ TOTAL]|",
    " | [4] [5] [6] [ $$$$ ]|",
    " | [1] [2] [3] [ CLAIM]|",
    " |_____________________|",
    " |    [===========]    |",
    " '---------------------'",
];

fn draw_usage(f: &mut Frame, app: &App, area: Rect) {
    let focused = app.focus == Focus::Usage;
    let u = &app.m().usage;
    let fc = app.forecast();
    let title = format!("USAGE · {} tokens", tokens(u.total_tokens()));
    let block = pane(&title, focused);
    let inner = block.inner(area);
    f.render_widget(block, area);
    let art = inner.height >= 13 && inner.width >= 24;
    let reg_h = if art { REGISTER.len() as u16 } else { 0 };
    let [top, rows_area] = Layout::vertical([Constraint::Length(reg_h.max(4)), Constraint::Min(0)]).areas(inner);

    // Forecast lines, shown beside the register (or alone when there's no room).
    let mut foot: Vec<Line> = vec![Line::from(Span::styled(
        format!("burn ${:.2}/h", fc.rate_per_hour),
        Style::new().fg(Color::Gray),
    ))];
    foot.push(Line::from(Span::styled(format!("{} tok/min", tokens(fc.tokens_per_min as u64)), Style::new().fg(Color::DarkGray))));
    let resets = fc.resets_at.map(|r| format!("resets {}", &clock_str(r)[..5])).unwrap_or_default();
    match fc.budget {
        Some(b) => {
            let r = (fc.window_used / b).clamp(0.0, 1.0);
            let bw = 8;
            let filled = (r * bw as f64).round() as usize;
            let c = if r > 0.85 { Color::Red } else if r > 0.6 { Color::Yellow } else { Color::Green };
            foot.push(Line::from(vec![
                Span::raw("["),
                Span::styled("█".repeat(filled), Style::new().fg(c)),
                Span::styled("░".repeat(bw - filled), Style::new().fg(Color::DarkGray)),
                Span::raw(format!("] ${:.0}/${b:.0}", fc.window_used)),
            ]));
            foot.push(Line::from(match fc.hit_at {
                Some(t) if t <= app.clock => Span::styled("limit reached!", Style::new().fg(Color::Red).bold()),
                Some(t) => Span::styled(format!("limit {} ({})", &clock_str(t)[..5], in_mins(t - app.clock)), Style::new().fg(Color::Yellow).bold()),
                None => Span::styled("safe till reset", Style::new().fg(Color::Green)),
            }));
            foot.push(Line::from(Span::styled(resets, Style::new().fg(Color::DarkGray))));
        }
        None => {
            foot.push(Line::from(Span::styled(resets, Style::new().fg(Color::DarkGray))));
            foot.push(Line::from(Span::styled("--budget for", Style::new().fg(Color::DarkGray))));
            foot.push(Line::from(Span::styled("a forecast", Style::new().fg(Color::DarkGray))));
        }
    }

    let kaching = app.last_kaching.map(|t| t.elapsed().as_secs_f64()).unwrap_or(9.0);
    if art {
        let reg_w = 24u16;
        let [reg, side] = Layout::horizontal([Constraint::Length(reg_w), Constraint::Min(0)]).areas(top);
        let open = kaching < 1.2;
        let mut lines: Vec<Line> = vec![];
        for (i, row) in REGISTER.iter().enumerate() {
            let line = match i {
                1 => {
                    let total = format!("$ {:>9.2}", u.total_cost());
                    Line::from(vec![
                        Span::styled("  |", Style::new().fg(Color::Gray)),
                        Span::styled(format!("  {total:<17}"), Style::new().fg(Color::LightGreen).bg(Color::Black).bold()),
                        Span::styled("|", Style::new().fg(Color::Gray)),
                    ])
                }
                8 if open => Line::from(vec![
                    Span::styled(" |", Style::new().fg(Color::Gray)),
                    Span::styled(" ===[$$$$$$$$$]=== ", Style::new().fg(Color::Yellow).bold()),
                    Span::styled(" |", Style::new().fg(Color::Gray)),
                ]),
                4..=6 => {
                    let keys = &row[..14];
                    let side_key = &row[14..];
                    Line::from(vec![
                        Span::styled(keys.to_string(), Style::new().fg(Color::Indexed(250))),
                        Span::styled(side_key.to_string(), Style::new().fg(Color::LightYellow)),
                    ])
                }
                _ => Line::from(Span::styled(row.to_string(), Style::new().fg(if i < 3 { Color::Gray } else { Color::Indexed(180) }))),
            };
            lines.push(line);
        }
        f.render_widget(Paragraph::new(lines), reg);
        let mut side_lines = vec![];
        if kaching < 1.0 {
            let st = if (kaching * 8.0) as i64 % 2 == 0 { Style::new().fg(Color::Black).bg(Color::Yellow).bold() } else { Style::new().fg(Color::Yellow).bold() };
            side_lines.push(Line::from(Span::styled(" KA-CHING! ", st)));
        } else {
            side_lines.push(Line::from(""));
        }
        side_lines.push(Line::from(""));
        side_lines.extend(foot);
        f.render_widget(Paragraph::new(side_lines), side);

        // Flying bills: out of the drawer, up and away in an arc.
        let buf = f.buffer_mut();
        let (x0, y0) = (reg.x as f64 + 10.0, reg.y as f64 + 8.0);
        for (t, seed) in &app.bills {
            let age = t.elapsed().as_secs_f64();
            let p = (age / 1.8).clamp(0.0, 1.0);
            let dir = ((seed >> 8) % 1000) as f64 / 1000.0; // 0..1
            let reach = 6.0 + ((seed >> 20) % 1000) as f64 / 1000.0 * (inner.width as f64 - 8.0).max(6.0);
            let x = x0 + (dir - 0.35) * reach * p * 1.6;
            let y = y0 - (10.0 * p - 9.0 * p * p) * 1.3 - p * 2.0;
            let (xi, yi) = (x.round() as i64, y.round() as i64);
            if xi < inner.x as i64 || yi < inner.y as i64 || xi + 3 > (inner.x + inner.width) as i64 || yi >= (inner.y + inner.height) as i64 {
                continue;
            }
            let glyph = if ((age * 10.0) as i64 + *seed as i64) % 2 == 0 { "[$]" } else { "{$}" };
            buf.set_string(xi as u16, yi as u16, glyph, Style::new().fg(Color::Black).bg(Color::Green).bold());
        }
    } else {
        f.render_widget(Paragraph::new(vec![
            Line::from(vec![
                Span::styled(format!("$ {:.2}", u.total_cost()), Style::new().fg(Color::LightGreen).bold()),
                Span::styled(if kaching < 1.0 { "  ka-ching!" } else { "" }, Style::new().fg(Color::Yellow).bold()),
            ]),
            foot.into_iter().next().unwrap_or_default(),
        ]), top);
    }

    // Who's spending: one bar per agent.
    let mut lines = vec![];
    let mut rows: Vec<_> = u.per_agent.iter().collect();
    rows.sort_by(|a, b| b.1.cost.total_cmp(&a.1.cost));
    let max = rows.first().map(|r| r.1.cost).unwrap_or(0.0).max(1e-9);
    let total = u.total_cost().max(1e-9);
    let w = rows_area.width as usize;
    let room = rows_area.height as usize;
    if rows.is_empty() && room > 0 {
        lines.push(Line::from(Span::styled(
            if app.mode == Mode::Live { "waiting for token counts…" } else { "no token counts yet" },
            Style::new().fg(Color::DarkGray),
        )));
    }
    for (id, a) in rows.iter().take(room) {
        let color = agent_color(app.m().agents.color(id));
        let label = app.m().agent_label(id);
        let cost = format!(" ${:.2} {:>3.0}%", a.cost, a.cost / total * 100.0);
        let name_w = 15.min(w / 3);
        let bar_w = w.saturating_sub(name_w + cost.chars().count() + 1);
        let filled = ((a.cost / max) * bar_w as f64).round() as usize;
        let name = one_line(&label, name_w);
        lines.push(Line::from(vec![
            Span::styled(format!("{name:<name_w$} "), Style::new().fg(color)),
            Span::styled("$".repeat(filled.min(bar_w)), Style::new().fg(Color::Green)),
            Span::raw(" ".repeat(bar_w - filled.min(bar_w))),
            Span::styled(cost, Style::new().bold()),
        ]));
    }
    f.render_widget(Paragraph::new(lines), rows_area);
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
