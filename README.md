# claude-brain

A terminal dashboard that runs beside Claude Code and shows, live, what Claude is doing:

- **Goal bar**: the latest prompt, the todo item in progress, todo progress and elapsed time. `g` shows goal history.
- **Agents**: the subagent tree (`●` working, `◐` waiting on a tool, `✓` done, `✗` failed, `○` queued) with tool counts. `Enter` filters the other panes to one agent.
- **Network**: a rotating 3D hexagon with every file as a neuron inside it (each folder gets its own wedge). A neuron's colour comes from the letters Claude wrote into it, and it glows whiter the more it is used and the more recently it fired. Reads fire it a little, edits fire it fully and mark it `◆`. Thinking (prompts, replies, tool calls without a file) makes lines blink on and fade like real neurons; moving between files sends a wave along the connection. Files touched within a few seconds of each other grow a synapse.
- **Knowledge**: trees of files read, files changed (+/- lines), searches, web pages, commands (✓/✗) and tools used. `/` searches, `Enter` on a file jumps to its neuron.
- **Usage**: a cartoon cash register that rings up the session's cost, with a few sparse `$` drifting down each agent's pipe, plus tokens and their USD value per agent (main and each helper), read from the session transcripts because hooks don't carry token counts. Shows the burn rate, when the 5-hour window resets, and, with `--budget`, when you'll hit your limit at the current pace.
- **Context meter** (third line of the goal bar): how full Claude's context is, a history of it with a yellow `┃` at every compaction, and a nudge to start a fresh session past 85%.
- **Heat map and tests** (left column, and on the phone): the top 8 files by reads and edits, hottest first and brightest (`◆` = edited), then `+N more`; below it, the last 10 test runs (cargo test, npm test, pytest and similar) with ✓/✗ and pass/fail counts when the output has them.
- **Alerts**: a helper that keeps running the same command, re-reads a file without editing it, keeps failing, or hits its turn limit gets a `⚠` in the agent tree. A file that two agents edit within 3 minutes of each other turns into a red `!` neuron. `a` lists all alerts.
- **Session diff map**: when a session ends (or press `d`), the brain fades to only the files that changed, labelled with `+added -removed` lines.
- **Sessions**: each Claude Code session gets its own model. `s` switches between them, `m` shows them all side by side as small brains.
- **Highlight reel**: `R` (or `claude-brain reel`) renders the session's brain lighting up into a GIF, ending on the diff map.
- **Ticker** and timeline at the bottom.

It is read-only: it never steers Claude.

## Install

Needs Rust (https://rustup.rs). On Windows, use Windows Terminal for proper colours and Braille.

```
cargo install --path .
```

Or use the prebuilt `claude-brain.exe` if one sits next to this README.

## Use

Try it without Claude (two fake sessions side by side, with a pretend $150 budget):

```
claude-brain demo
```

Watch a real project live:

```
cd your-project
claude-brain install     # adds HTTP hooks to .claude/settings.json (once)
claude-brain             # start the GUI, then run `claude` in another terminal
```

`claude-brain install --user` installs into `~/.claude/settings.json` so every project is watched. `--uninstall` removes the hooks. If the GUI is not running, the hooks fail quietly and Claude carries on.

Usage and the limit forecast:

```
claude-brain --budget 40          # your 5-hour limit, in USD of API-priced tokens
claude-brain --context-window 200000   # if the context size guessed from the model is wrong
```

Costs use Anthropic's published API prices per model (input, output, cache writes at 1.25x/2x input, cache reads). On a Pro or Max plan you don't pay these, but they're a fair measure of which helper is using your allowance. Anthropic doesn't publish plan limits as a dollar or token figure, so `--budget` is yours to set: watch the usage pane for a session that hits the limit and use the number it shows.

Export a GIF:

```
claude-brain reel                          # newest transcript for this folder
claude-brain reel session.jsonl -o demo.gif --seconds 12 --width 800 --height 500
```

Replay a finished session:

```
claude-brain replay                         # newest transcript for this folder
claude-brain replay path/to/session.jsonl   # a Claude Code transcript
claude-brain replay .claude/claude-brain/events.jsonl   # the GUI's own log
```

### Cloud sessions (claude.ai/code), viewed on a phone

Cloud sessions run on Anthropic's machines, so their hooks can't reach your PC. Instead they post to a small relay you host for free on Cloudflare, and you watch it from the terminal app or from a web page on your iPhone.

What was checked:

- Cloud sessions do run the hooks in a repo's `.claude/settings.json`, in sessions started on a single repository. Sessions inside a claude.ai **project** thread don't load repo hooks, so start the session from the repo itself.
- New cloud environments use **Limited** network access, which blocks `*.workers.dev`. A test from a cloud session got `HTTP 403 (this session's network settings don't allow this host)`. Step 4 below fixes that.

Setup (these steps need your accounts, so they're yours to do):

1. **Create the relay.** You need Node.js and a free Cloudflare account.
   ```
   cd relay
   npm install
   npx wrangler login
   npx wrangler deploy                 # prints https://claude-brain-relay.<you>.workers.dev
   ```
2. **Make two keys**, long random strings (for example `openssl rand -hex 24`, or a password manager). The post key lets sessions send events, the read key lets you view them.
   ```
   npx wrangler secret put POST_KEY
   npx wrangler secret put READ_KEY
   ```
3. **Point the repo at the relay**, then commit and push:
   ```
   cd path/to/your-repo
   claude-brain install-cloud https://claude-brain-relay.<you>.workers.dev
   git add .claude && git commit -m "Send Claude Code events to claude-brain" && git push
   ```
   This adds `.claude/hooks/claude_brain_relay.py` (it only runs when `CLAUDE_CODE_REMOTE=true`, so local sessions are untouched) and async command hooks. `claude-brain install-cloud --uninstall` removes them.
4. **Let cloud sessions reach the relay.** On claude.ai/code, open the environment's settings (Edit cloud environment). Either:
   - add a **network secret** for host `claude-brain-relay.<you>.workers.dev`, type Bearer, value = your POST_KEY. The proxy attaches the key and allows the host, and the key never sits in the repo; or
   - add `claude-brain-relay.<you>.workers.dev` under **Allowed domains** and add an environment variable `CLAUDE_BRAIN_KEY` = your POST_KEY.
5. **Watch.**
   - iPhone: open `https://claude-brain-relay.<you>.workers.dev/#key=<READ_KEY>` in Safari, then Share → Add to Home Screen. The key is saved on the phone and removed from the address bar.
   - Terminal: `claude-brain watch https://claude-brain-relay.<you>.workers.dev --key <READ_KEY>` (or set `CLAUDE_BRAIN_READ_KEY`).

The relay keeps events for 7 days. Prompts, file paths and edit snippets go to it (long strings cut to 2000 characters), so keep the read key private. Cloudflare's free plan covers this easily: each hook call is one request.

To try the relay without an account: `cd relay`, put `POST_KEY=a` and `READ_KEY=b` in `.dev.vars`, run `npx wrangler dev`, then `claude-brain watch http://localhost:8787 --key b` and open `http://localhost:8787/#key=b`.

### Logs

Live events are logged to `.claude/claude-brain/events.jsonl` in the project. The collector only listens on 127.0.0.1 (port 7878, change with `--port` on both `install` and the GUI).

## Keys

| Key | Does |
|---|---|
| Tab, 1-4 | focus agents, brain, knowledge, usage |
| z | zoom the focused pane |
| ↑↓ / j k | move; in the brain, cycle neurons |
| Enter | agents: filter · knowledge: open, or jump to neuron |
| Esc | clear filter, search and selection |
| / | search knowledge |
| space | pause / resume |
| ← → | scrub 5 s (Shift: 60 s) |
| Home / End | start / end (live: back to live) |
| + - | playback speed |
| h | show every repo file as a neuron |
| d | session diff map |
| s / S | next / previous session |
| m | all sessions side by side |
| a | alerts |
| R | export a GIF of this session |
| g | goal history |
| ? | help |
| q | quit |

## Layout

```
src/
  main.rs        CLI, repo scan, event loop
  relay.rs       polls a cloud relay for `watch`
  tailer.rs      follows transcripts for token usage while live
  usage.rs       prices, per-agent cost, burn rate, 5-hour forecast, context size
  alerts.rs      stuck detector and file conflicts
  reel.rs        GIF export
  collector.rs   localhost HTTP endpoint for hooks, JSONL log
  install.rs     adds/removes hooks in settings.json
  transcript.rs  turns transcripts (and subagent transcripts) into hook-shaped events
  demo.rs        scripted fake session
  event.rs       the event type and helpers
  model.rs       runs the four reducers
  agents.rs      subagent tree
  goal.rs        goal, todos, history
  knowledge.rs   information trees
  insights.rs    file heat and test results
  brain.rs       neurons, synapses, flashes, waves, 3D hexagon layout, letter colours
  app.rs         event store, playback clock, keys
  ui.rs          ratatui rendering, cash register
cloud/
  claude_brain_relay.py   hook script for cloud sessions
relay/
  src/worker.js  Cloudflare Worker + Durable Object storing events
  src/viewer.html  the phone viewer
```

## Not done yet

- Goal summaries by a model (the goal is the prompt, truncated).
- Seeding synapses from imports, and a file watcher for edits made outside tool calls.
- Zooming into one brain region, and mouse selection.
