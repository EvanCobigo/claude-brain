//! claude-brain: a terminal dashboard that shows what Claude Code is doing.

mod agents;
mod alerts;
mod app;
mod brain;
mod ceiling;
mod collector;
mod demo;
mod event;
mod gitinfo;
mod goal;
mod insights;
mod install;
mod knowledge;
mod layers;
mod model;
mod reel;
mod relay;
mod signals;
mod tailer;
mod talk;
mod transcript;
mod ui;
mod usage;

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use clap::{Parser, Subcommand};
use ratatui::crossterm::event::{self as cev, Event as CEvent, KeyEventKind};

use app::{App, Mode};

#[derive(Parser)]
#[command(name = "claude-brain", version, about = "Watch Claude Code think: subagent tree, goal, knowledge trees and a file brain.")]
struct Cli {
    #[command(subcommand)]
    cmd: Option<Cmd>,
    /// Port for the hook collector.
    #[arg(long, short, default_value_t = 7878, global = true)]
    port: u16,
    /// Project folder (defaults to the current folder).
    #[arg(long, global = true)]
    root: Option<PathBuf>,
    /// Your 5-hour usage limit, in USD of API-priced tokens, for the limit forecast.
    #[arg(long, global = true)]
    budget: Option<f64>,
    /// Context window size in tokens, if the guess from the model name is wrong.
    #[arg(long, global = true)]
    context_window: Option<u64>,
}

#[derive(Subcommand)]
enum Cmd {
    /// Watch live sessions (default). Run `install` once first.
    Run {
        /// Don't scan the project folder for neurons up front.
        #[arg(long)]
        no_scan: bool,
    },
    /// Add the HTTP hooks that feed the GUI to .claude/settings.json.
    Install {
        /// Install into ~/.claude/settings.json so every project is watched.
        #[arg(long)]
        user: bool,
        /// Remove the hooks instead.
        #[arg(long)]
        uninstall: bool,
    },
    /// Replay a finished session from a transcript or a claude-brain event log.
    /// With no file, the newest transcript for the project is used.
    Replay {
        file: Option<PathBuf>,
        /// Playback speed.
        #[arg(long, default_value_t = 10.0)]
        speed: f64,
    },
    /// Run a scripted fake session to try the GUI out.
    Demo {
        #[arg(long, default_value_t = 1.0)]
        speed: f64,
        /// How many fake sessions to run side by side.
        #[arg(long, default_value_t = 2)]
        sessions: usize,
        /// End the sessions after one episode and go quiet, so the prism's replay of the day starts (press d to leave the diff map).
        #[arg(long)]
        idle: bool,
    },
    /// Send the scripted demo to a relay, to try the phone page without Claude.
    DemoFeed {
        /// The relay's URL.
        url: String,
        /// The relay's post key.
        #[arg(long)]
        key: String,
        #[arg(long, default_value_t = 1.0)]
        speed: f64,
        #[arg(long, default_value_t = 1)]
        sessions: usize,
        /// Add a session that runs ultracode: a coordinator and a swarm of sixteen parallel subagents.
        #[arg(long)]
        ultracode: bool,
    },
    /// Export a GIF of a session's brain lighting up.
    Reel {
        /// A transcript or claude-brain event log (default: newest transcript for the folder).
        file: Option<PathBuf>,
        #[arg(long, short, default_value = "claude-brain-reel.gif")]
        out: PathBuf,
        /// Length of the playback part in seconds.
        #[arg(long, default_value_t = 16.0)]
        seconds: f64,
        #[arg(long, default_value_t = 15)]
        fps: u32,
        #[arg(long, default_value_t = 720)]
        width: usize,
        #[arg(long, default_value_t = 450)]
        height: usize,
    },
    /// Watch cloud sessions through a claude-brain relay.
    Watch {
        /// The relay's URL, e.g. https://claude-brain-relay.you.workers.dev
        url: String,
        /// The relay's read key (or set CLAUDE_BRAIN_READ_KEY).
        #[arg(long)]
        key: Option<String>,
    },
    /// Set a repo up so its cloud sessions send events to a relay.
    InstallCloud {
        /// The relay's URL.
        #[arg(required_unless_present = "uninstall")]
        url: Option<String>,
        /// Remove the relay hooks and script instead.
        #[arg(long)]
        uninstall: bool,
    },
    /// Print the events parsed from a transcript or log (for debugging).
    Dump {
        file: PathBuf,
        /// Print one {"ts","event"} JSON object per line, the format the relay stores
        #[arg(long)]
        json: bool,
    },
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    let root_path = match &cli.root {
        Some(r) => r.clone(),
        None => std::env::current_dir()?,
    };
    let root_str = std::fs::canonicalize(&root_path)
        .map(|p| clean(&p))
        .unwrap_or_else(|_| root_path.to_string_lossy().to_string());

    match cli.cmd.unwrap_or(Cmd::Run { no_scan: false }) {
        Cmd::Install { user, uninstall } => {
            let path = install::settings_path(&root_path, user)?;
            install::run(&path, cli.port, uninstall)?;
            if !uninstall {
                println!("Now run `claude-brain` in this folder, and start Claude Code in another terminal.");
            }
            Ok(())
        }
        Cmd::Watch { url, key } => {
            let key = key
                .or_else(|| std::env::var("CLAUDE_BRAIN_READ_KEY").ok())
                .context("pass --key or set CLAUDE_BRAIN_READ_KEY")?;
            let (tx, rx) = mpsc::channel();
            let (stx, srx) = mpsc::channel();
            relay::spawn(url.clone(), key, tx, stx);
            let host = url.trim_start_matches("https://").trim_end_matches('/').to_string();
            let app = App::new(Mode::Relay, None, vec![], vec![], Some(rx), format!("relay {}", event::one_line(&host, 30)))
                .with_status(srx);
            run_tui(configure(app, cli.budget, cli.context_window))
        }
        Cmd::InstallCloud { url, uninstall } => match (uninstall, url) {
            (true, _) => install::uncloud(&root_path),
            (false, Some(url)) => install::cloud(&root_path, &url),
            (false, None) => unreachable!("clap requires the url"),
        },
        Cmd::Dump { file, json } => {
            for e in transcript::load(&file)? {
                if json {
                    println!("{}", serde_json::json!({"ts": e.ts, "event": e.data}));
                    continue;
                }
                println!("{:.3} {:<18} {:<10} {}", e.ts, e.kind(), model::short_id(&e.agent()), event::tool_summary(e.tool(), e.input()));
            }
            Ok(())
        }
        Cmd::Run { no_scan } => {
            let (tx, rx) = mpsc::channel();
            let rx_tx = tx.clone();
            let log = root_path.join(".claude").join("claude-brain").join("events.jsonl");
            collector::spawn(cli.port, Some(log), tx)
                .with_context(|| "is another claude-brain already running? Try --port")?;
            let (ptx, prx) = mpsc::channel();
            tailer::spawn(prx, tx_usage(&rx_tx));
            let (gtx, grx) = mpsc::channel();
            gitinfo::spawn(grx, tx_usage(&rx_tx));
            let seed = if no_scan { vec![] } else { scan(&root_path, 3000) };
            let src = format!("listening on 127.0.0.1:{}", cli.port);
            let app = App::new(Mode::Live, Some(root_str), seed, vec![], Some(rx), src).with_tailer(ptx).with_git(gtx);
            run_tui(configure(app, cli.budget, cli.context_window))
        }
        Cmd::Replay { file, speed } => {
            let file = match file {
                Some(f) => f,
                None => transcript::latest_for(&root_path)
                    .context("no transcript found for this folder; pass a file path")?,
            };
            let events = transcript::load(&file)?;
            if events.is_empty() {
                bail!("no events found in {}", file.display());
            }
            let root = events.iter().find_map(|e| e.str("cwd").map(str::to_string)).or(Some(root_str));
            let name = file.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            let mut app = App::new(Mode::Replay, root, vec![], events, None, format!("replay {}", event::one_line(&name, 30)));
            app.speed = speed;
            run_tui(configure(app, cli.budget, cli.context_window))
        }
        Cmd::Demo { speed, sessions, idle } => {
            let (tx, rx) = mpsc::channel();
            for k in 0..sessions.clamp(1, 6) {
                demo::spawn_with(tx.clone(), speed.max(0.1), k, idle);
            }
            let seed: Vec<String> = demo::FILES.iter().map(|s| s.to_string()).collect();
            let mut app = App::new(Mode::Demo, Some(demo::ROOT.into()), seed, vec![], Some(rx), "demo".into());
            app.show_all = true;
            run_tui(configure(app, cli.budget.or(Some(demo::BUDGET)), cli.context_window))
        }
        Cmd::DemoFeed { url, key, speed, sessions, ultracode } => {
            let (tx, rx) = mpsc::channel();
            for k in 0..sessions.clamp(1, 6) {
                demo::spawn(tx.clone(), speed.max(0.1), k);
            }
            if ultracode {
                demo::spawn_ultracode(tx.clone(), speed.max(0.1), 0);
            }
            drop(tx);
            relay::feed(&url, &key, rx)
        }
        Cmd::Reel { file, out, seconds, fps, width, height } => {
            let file = match file {
                Some(f) => f,
                None => transcript::latest_for(&root_path)
                    .context("no transcript found for this folder; pass a file path")?,
            };
            let events = transcript::load(&file)?;
            let root = events.iter().find_map(|e| e.str("cwd").map(str::to_string)).or(Some(root_str));
            // The first session in the file.
            let sid = events.iter().find_map(|e| e.str("session_id").map(str::to_string));
            let events: Vec<_> = events
                .into_iter()
                .filter(|e| sid.is_none() || e.str("session_id") == sid.as_deref())
                .collect();
            let opts = reel::Options { seconds, fps: fps.clamp(1, 50), width: width.max(200), height: height.max(150), ..Default::default() };
            reel::render(&events, root, &out, &opts)?;
            println!("Saved {}", out.display());
            Ok(())
        }
    }
}

fn configure(mut app: App, budget: Option<f64>, ctx: Option<u64>) -> App {
    app.budget = budget;
    app.ctx_override = ctx;
    app
}

fn tx_usage(tx: &mpsc::Sender<event::Event>) -> mpsc::Sender<event::Event> {
    tx.clone()
}

fn clean(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s)
}

/// Repo files to seed as dormant neurons. Skips build output and hidden folders.
fn scan(root: &Path, limit: usize) -> Vec<String> {
    const SKIP: [&str; 9] = ["target", "node_modules", "dist", "build", "out", "__pycache__", "venv", "vendor", "bin"];
    let mut out = vec![];
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        let mut entries: Vec<_> = rd.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || SKIP.contains(&name.as_str()) {
                continue;
            }
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else if let Ok(rel) = p.strip_prefix(root) {
                out.push(rel.to_string_lossy().replace('\\', "/"));
                if out.len() >= limit {
                    return out;
                }
            }
        }
    }
    out
}

fn run_tui(mut app: App) -> Result<()> {
    let mut terminal = ratatui::init();
    let _ = ratatui::crossterm::execute!(std::io::stdout(), ratatui::crossterm::event::EnableMouseCapture);
    let frame = Duration::from_millis(33);
    let mut last = Instant::now();
    let result = (|| -> Result<()> {
        while !app.quit {
            let now = Instant::now();
            let dt = now.duration_since(last).as_secs_f64();
            last = now;
            app.update(dt);
            terminal.draw(|f| ui::draw(f, &mut app))?;
            let deadline = frame.saturating_sub(now.elapsed());
            if cev::poll(deadline)? {
                while cev::poll(Duration::ZERO)? {
                    match cev::read()? {
                        CEvent::Key(k) if k.kind == KeyEventKind::Press => app.on_key(k),
                        CEvent::Mouse(m) => match m.kind {
                            cev::MouseEventKind::ScrollUp => app.on_scroll(m.column, m.row, true),
                            cev::MouseEventKind::ScrollDown => app.on_scroll(m.column, m.row, false),
                            cev::MouseEventKind::Moved => app.on_mouse_move(m.column, m.row),
                            _ => {}
                        },
                        _ => {}
                    }
                }
            }
        }
        Ok(())
    })();
    let _ = ratatui::crossterm::execute!(std::io::stdout(), ratatui::crossterm::event::DisableMouseCapture);
    ratatui::restore();
    result
}

