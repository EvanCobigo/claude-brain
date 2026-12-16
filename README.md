# claude-brain

A terminal dashboard that runs beside Claude Code and shows, live, what Claude is doing:

- **Goal bar**: the latest prompt, the todo item in progress, todo progress and elapsed time. `g` shows goal history.
- **Agents**: the subagent tree (`●` working, `◐` waiting on a tool, `✓` done, `✗` failed, `○` queued) with tool counts. `Enter` filters the other panes to one agent.
- **Prism**: a slowly rotating hexagonal prism with three layers, built only from what the hooks send (tool names, file paths, commands):
  - **Top, Claude's own mind**: the neuron cluster, the thinking pulse and the subagent hexagon. It holds no nodes.
  - **Middle, everything Claude uses**: a node per GitHub repo it touches (`git push/pull`, `gh`), per connector **tool** (not per connector: `search_threads` and `get_thread` are two nodes), per skill it loads, per web domain fetched, one for searches, per local **file** (never per folder; files Claude creates are just another file node, and a file named on a command line such as `cargo test tests/a.rs` or `cat src/x.rs` gets its node too) and per shell command **name** (`git`, `cargo`, `npm`; the full command is what the node last did). The layer holds 40 nodes on the PC (20 on the phone) for the whole session; further ones fold into `+N`.
  - **No fixed shape.** Uses nodes are scattered loosely across the layer's band like a constellation, each starting where its name hashes to (near the direction of its kind, so files drift near files and web domains near web domains) and pushing apart so none overlap. They are small; only the busiest few carry a label, the rest show theirs on hover or tap.
  - **Gravity.** Nodes Claude uses often and recently drift slowly toward the Claude node, never closer than a set minimum distance and never out of the band. Nodes it hasn't used for a while (half-life 4 minutes) drift outward and dim very slightly. Movement is slow and smooth.
  - **Co-use lines.** When one action touches two uses nodes (a command and the file it names, two commands in one line, or a test run and the file Claude edited in the 3 minutes before) a faint line joins them. It fades with a half-life of 2.5 minutes and gets a little brighter each time the pair is used together again.
  - **Bottom, you**: a ring of 6 user nodes around a central `you` node. Things handed to you sit here as small nodes on an outer ring: artifacts, screenshots, files and messages sent to you.
  - Each node shows a short label, its use count and the last thing done there (`edit +12 −3`, `push main`, `fetch docs.rs`). Repeat uses merge into one node. It pulses when used, glows brighter with heavier use and fades when idle.
  - Each node hangs on a thin line to whoever used it last (Claude or a subagent). Transfers are waves that travel along these lines, drawn no thicker than the line, tagged with what moved (a file name, `~1.2k tok`).
  - **Thinking**: from a prompt or a finished tool until the next tool call or Stop, the main Claude node pulses slowly and steadily, with a `> thinking 00:07` line and timer beside it, so the view never looks dead.
  - **Subagent hexagon**: when Claude starts a subagent, a line leaves the Claude node and draws a hexagon on the top face. Each corner is one subagent, labelled with its type, in start order. Past 6, a larger hexagon grows around the first (12 corners; after that a new subagent reuses the oldest finished corner). A corner pulses while it runs, dims when done and turns red if it fails, and fires its own lines to the nodes it uses.
  - **Your prompts and Claude's replies** travel between the two ends of a thin line joining `you` and Claude. The words are never shown, only their size:
    - A prompt is cut into phrase packets of 2 to 5 words. Each packet leaves a randomly chosen user node as its own wave and runs up to Claude, a fraction of a second after the last, so a prompt arrives as a short burst (a longer prompt means more waves, up to 12).
    - A reply (read from the transcript at `Stop`) comes back as a laser: a sharp, bright, straight beam that appears at once from Claude and fades as it lands on a random user node. Longer replies burn brighter.
    - **Approval gate**: when Claude asks you to approve something (a `PermissionRequest`, or a permission `Notification`), rings spread from `you` with an `approve? 0:42` timer until you answer. A plain "Claude is waiting for your input" notification does not count.
    - **Interrupt**: when you stop Claude mid-turn, the line between Claude and you snaps in red for a moment, with `✗ interrupted`. The prompt's time in the cost list turns red.
    - **Your turn**: once Claude finishes and you haven't sent anything, a dim `waiting on you 4m` counts up under `you`, and clears with your next prompt.
  - Claude's typed words are not in hook data, so at `Stop` they are read from the transcript (the cloud hook does this and sends the word count and a 60-character preview). Anything the hooks cannot see is left out: for example a screenshot taken by a tool whose name and command don't say "screenshot", files made by a script's side effects, and what a subagent typed.
- **Knowledge**: trees of files read, files changed (+/- lines), searches, web pages, commands (✓/✗) and tools used. `/` searches, `Enter` on a file jumps to its neuron.
- **Usage** (tokens & cost): tokens and USD per agent (main and each helper), read from the session transcripts because hooks don't carry token counts. Counts update after every tool call. The totals sit side by side as plain counters: the token count, and the dollar total (`$1.23 of $40` with `--budget`). A `+N` and a `+$0.03` fade out above them over a second whenever they go up.
  - **Cost per prompt**: the last 5 prompts you sent, each with its first few words and what it cost in tokens and USD from that prompt until the next one (subagents included). `⟲` marks a prompt during which the context was compacted.
  - **5-hour gauge**: tokens from every session claude-brain saw in the rolling last 5 hours, with a small bar (20 buckets of 15 minutes, oldest on the left). It is labelled "seen by claude-brain, 5h" because it undercounts: usage from claude.ai, the desktop app and anything else claude-brain can't see isn't in it, and sessions from before it started only count once their transcript is read. On the phone it sums every session the relay received.
  - **Learned ceiling** (an estimate): Anthropic doesn't publish plan limits as a token figure, so claude-brain learns one. Each time a session hits the usage limit (the limit message above), it records the tokens it had counted in the rolling 5 hours at that moment and keeps them in `~/.claude-brain/limits.json` (`CLAUDE_BRAIN_HOME` changes the folder), so they survive restarts. The median of the records is the estimated ceiling, and the 5-hour gauge fills against it: `~62% of est. limit`. Until a limit has been hit once it says `limit not learned yet` and shows no percentage. Because claude-brain only counts what it saw, the ceiling and the percentage are both underestimates of your real usage in the same way, so they are only as good as that. On the phone the records are kept in the browser's local storage and are also re-learned from every limit message the relay still holds.
  - **Limit warning** (an estimate; it only warns, it never blocks): when you send a prompt, claude-brain guesses what it will cost: the median token cost of your last 10 prompts, times a weight of up to 1.5 for a long prompt (above 200 characters, full at 1,200) and 1.5 more if it asks for broad work (`all`, `every`, `each`, `whole`, `entire`, `across`, `codebase`). If the 5-hour tokens plus that guess would pass the ceiling, the `you` layer flashes red and a `⚠ this ask may hit the 5-hour limit (~85% → ~110%)` banner shows for 12 seconds (the phone also buzzes: Android vibrates; iPhone Safari has no vibration API, so a haptic tick is tried instead, which only newer iOS versions allow). It needs a learned ceiling and at least one earlier prompt with a known cost.
  - **Limit countdown**: when a transcript holds a usage-limit message ("limit reached, resets 4:20 PM"; also `resets 4pm`, `resets at 16:20`, `resets in 1h 42m`, or an epoch after a `|`), the goal bar shows `LIMIT · resets in 1h 42m`, counting down in your local time. If the reset time can't be read it shows `LIMIT REACHED`. It clears when the time passes or when Claude answers again.
- **Model badge** (goal bar, top right): the model of the main agent, from the transcript, plus the effort level **when the transcript records one**. Claude Code doesn't write the effort it started with into the transcript, so claude-brain only learns it from a `/effort` command run in the session; otherwise only the model is shown.
- **Git panel**: the session's branch, the number of uncommitted files and the open PR (`PR #12`). The PR line is left out when none is found or `gh` isn't installed or logged in. Local sessions: the HTTP hooks can't run commands, so claude-brain runs `git`/`gh` itself in the session's folder (at most every 8 s). Cloud sessions: the relay hook script runs them (at most every 20 s).
- **Node details**: hover a prism node with the mouse (the prism holds still while the mouse is over it), or press `2` and pick one with `↑↓`, to see its last 5 actions with times. On the phone, tap a node; tap it again or empty space to close.
- **Compaction flash**: on `PreCompact` the prism flashes, `CONTEXT COMPACTED` shows for a few seconds, and the prompt in the cost list gets a `⟲`.
- **Context meter** (third line of the goal bar, and on the phone): how full Claude's context is, from the latest token counts in the transcript against the model's window, with a history and a yellow `┃` at every compaction. The bar turns yellow, then red, as it nears the point where Claude compacts (assumed at about 95% of the window, an estimate), and starts again from empty after a compaction.
- **Heat map and tests** (left column, and on the phone): the top 8 files by reads and edits, hottest first and brightest (`◆` = edited), then `+N more`; below it, the last 10 test runs (cargo test, npm test, pytest and similar) with ✓/✗ and pass/fail counts when the output has them.
- **Alerts**: a helper that keeps running the same command, re-reads a file without editing it, keeps failing, or hits its turn limit gets a `⚠` in the agent tree. A file that two agents edit within 3 minutes of each other turns into a red `!` neuron. `a` lists all alerts.
- **Session diff map**: when a session ends (or press `d`), the brain fades to only the files that changed, labelled with `+added -removed` lines.
- **Fleet and active mode**: each Claude Code session gets its own model (kept apart by the `session_id` the hooks send). `m` or `f` toggles the **fleet view**: a small three-layer prism for every session running now, sized by its dollar spend and lit by its activity. A session drops off after 10 minutes with no events. In **active mode** one session is shown full size; it follows the one you picked with `s`/`S` (or `Enter` in the fleet), and if that session stops running (SessionEnd or 10 idle minutes) it switches to the most recently active one by itself.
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

Try it without Claude (two fake sessions at once, one running 8 subagents, with demo events for every layer and a pretend $150 budget; press `m` for the fleet view):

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

Usage and budget:

```
claude-brain --budget 40          # your 5-hour limit, in USD of API-priced tokens
claude-brain --context-window 200000   # if the context size guessed from the model is wrong
```

Costs use Anthropic's published API prices per model (input, output, cache writes at 1.25x/2x input, cache reads). On a Pro or Max plan you don't pay these, but they're a fair measure of which helper is using your allowance. Anthropic doesn't publish plan limits as a dollar or token figure, so `--budget` is yours to set (on the phone: `#budget=40` in the address, or the box under the totals).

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
   - iPhone: open `https://claude-brain-relay.<you>.workers.dev/#key=<READ_KEY>` in Safari, then Share → Add to Home Screen. The key is saved on the phone and removed from the address bar. The page has the same three-layer prism and subagent hexagon in a quieter style. **Fleet** shows every running session (tap a card to open it); in active mode tap the prism, or the button, to go back. The session list picks a session by hand; if the picked one stops running the page moves to the newest running one.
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
| h | diff map: show every repo file as a neuron |
| d | session diff map |
| s / S | pick next / previous running session |
| m / f | fleet view / active mode |
| Enter (fleet) | open the selected session full size |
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
  usage.rs       prices, per-agent and per-prompt cost, 5-hour window, limit/effort parsing, context size
  gitinfo.rs     branch, uncommitted files and PR for the git panel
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
  layers.rs      the three layers: classifies tool calls into nodes, drifting uses nodes, co-use lines, the subagent hexagon
  ceiling.rs     learned 5-hour ceiling, prompt cost estimate, limit warning
  talk.rs        prompt packets, reply lasers, the approval gate, interrupts and the wait for you
  app.rs         event store, playback clock, keys
  ui.rs          ratatui rendering, three-layer prism, fleet view, usage and git panes
cloud/
  claude_brain_relay.py   hook script for cloud sessions
relay/
  src/worker.js  Cloudflare Worker + Durable Object storing events
  src/viewer.html  the phone viewer
```

## Not done yet

- Goal summaries by a model (the goal is the prompt, truncated).
- Interrupts are not always seen live. Claude Code has no hook for Esc, so a break is detected two ways: from a failed tool call flagged `is_interrupt` (immediate), and from the `[Request interrupted by user]` line Claude Code writes to the transcript. The terminal app polls the transcript every second, so it catches both within about a second. A cloud session only reads its transcript when some hook runs, so an interrupt while Claude is writing text (no tool running) reaches the phone page only with the next hook, too late for the red flash; it still marks the prompt as interrupted in the cost list. If your Claude Code version words that line differently, only the transcript path stops working.
- Seeding synapses from imports, and a file watcher for edits made outside tool calls.
- Zooming into one brain region, and mouse selection.
