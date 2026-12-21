# Handoff: the chip view (`relay/src/chip.html`)

**Status:** working first version, on branch `claude/relaxed-ride-xhnf53`. It has been tested with the built-in demo and with made-up events through the dev relay. It has not yet been tested on a real Claude Code session or a real iPhone (only Playwright's iPhone 13 emulation). `viewer.html` is unchanged.

![desktop and iPhone](../screenshots/chip-side-by-side.png)

## What it is

The user picked sketch **E · chip** from the five factory prototypes in `relay/src/factory/`. It was modelled on a reference picture of a glowing isometric CPU on a circuit board, with light running along the traces. This file grows that sketch into a live view:

- **Board:** an isometric circuit board in deep blue, with faint gold and blue decorative traces, pads and a grid. All of this is pre-rendered once per resize into an offscreen canvas (`bg`).
- **Claude:** the raised, glowing chip in the middle, with four "bus lanes" running to the board's edges. The glow deepens while Claude is thinking. While thinking, a label above the chip shows a rotating -ing verb (every 4 s) and a timer.
- **Districts:** areas around the chip, placed by angle in board space: **files**, **shell**, **search**, **web**, **connectors** (MCP), **skills**, and **you** at the front. Each file or tool name is one small block in its district, filled from the centre outwards. Blocks grow taller with use (log scale). Files rest cyan (read) or amber (written), whichever they get more. A block that hasn't been used for a while keeps at least half its brightness.
- **Traces:** every block has its own right-angled trace to the chip, with 45° chamfered corners. It leaves from the chip's edge with a small per-name lane offset.
- **Streaks:** every action is a streak of light (a comet with a tail, drawn additively) running out along the trace, and a fainter one coming back.
  - A command that names a file goes chip → command → file and back, waiting `HOP_DELAY` (0.1 s) at each node.
  - Prompts: blue packets (2 to 5 words each) from you to the chip.
  - Replies (`Typed`): pink packets from the chip to you.
  - TodoWrite, AskUserQuestion and plan mode: a green streak to you.
  - Failures: a red streak back from the block, which burns red and fades over 10 s.
  - Ambient: faint gold and blue streaks wander the decorative traces, more often while Claude is busy.
- **Subagents:** each one gets a small green chip on a ring of 8 around Claude. Its tool calls start from its own chip. It pulses while running and dims when done.
- **Panels:**
  - Top bar:
    - session picker (follows the newest active session until you pick one)
    - model, tokens, dollars with a fading `+$0.03`, and `of $40` with `?budget=40`
    - context bar (same window rule as `viewer.html`)
    - cache meter, which flags a sudden drop for 90 s
  - Transcript side panel (right on desktop, bottom sheet on iPhone): the only place prompt and reply text is shown.
  - Collapsible legend.
- **Tap anything:** tap a block, subagent chip, Claude's chip or you to see its last five actions. There is no hover handler.
- **Idle:** with no events for 5 minutes, the board dims and shows "idle · last activity 12m ago".

## How to run it

```bash
cd relay && node dev-relay.mjs 8787
```

- `http://127.0.0.1:8787/chip`: the demo (no key). Add `?speed=4` to speed it up and `?budget=40` to show a budget.
- `http://127.0.0.1:8787/chip#key=x`: live, from the relay's events. Feed it with `claude-brain demo-feed http://127.0.0.1:8787 --key x --speed 4` or real hooks.
- In production, the worker serves it at `https://<your relay>/chip#key=<READ_KEY>`. The route is added in `relay/src/worker.js` with the same hash-based CSP as `/` (`relay/src/csp.mjs`), and one `cd relay && npx wrangler deploy` ships it with the viewer. Once you have given either view the key, the links between them need none.
- Tests: `cd relay && npm test`. `test/chip.test.mjs` runs chip.html's script in a vm with a do-nothing DOM.

## How the code is laid out (`chip.html`, one file, no dependencies)

The relay serves it with a hash-based CSP (`relay/src/csp.mjs`): only the page's own inline `<script>` can run, so everything is in that one script, with no `src` scripts and no inline event handlers (`onclick=` attributes). Sections, in order:

1. **constants**: colours, `HOP_DELAY`, `WAVE_OUT`, `EV_CAP` (60,000 events per session), `IDLE_AFTER`, `PRICES` (copied from `viewer.html`; keep them in step), `DISTRICTS` (angle, radius, cap; iPhone caps are 65%), `CELL`.
2. **helpers**: `packets()` cuts text into 2 to 5 word phrase packets.
3. **`targets(e, root)`**: the one place that decides what a `PreToolUse` touched. It returns `{d: district, key, label, op: read|write|tool|you, text, flags}`, with each command followed by the files on its line. Bash lines are split on `&& || ; |` (first 4 segments); env assignments and `sudo` are skipped; flags are kept as written (`--name=value` → `--name`). Files are words that look like `name.ext`, written if the segment has `sed -i`, `tee`, `cp`, `mv`, `touch`, `rm` or a redirect (unless the command is a reader like `cat`).
4. **the session model**: `newModel()`, `blockFor()` (allocates a cell, evicting the district's least recently used block when full), `subFor()`.
5. **`apply(row, live)`**: one relay row into the model. History is applied with `live=false` (no streaks). Live rows also call `light()`, which schedules the streaks with their hop delays. Usage is deduplicated by `message_id`; cost uses the same formula as `viewer.html`.
6. **geometry**: `proj(u, v, z)` maps board space (−1..1) to the screen, with a steeper tilt on iPhone. `route()` builds the right-angled path. `layout()` handles resize and the side panel, and repaints `bg`.
7. **drawing**: `frame()` draws the background, then lanes and traces, then blocks, subagents, chip and you sorted back to front by `u+v`, then streaks with `lighter` blending. `drawChip()` draws the chip.
8. **panels**: `hud()`, `drawLog()`, legend, and the tap card (`card()`; hit-testing uses projected block tops).
9. **sessions and feed**: `addRow()`, `show(sid)` (rebuilds the model from that session's history), `follow()`, `poll(key)` (pages `/events?since=` until done, then polls every second).
10. **`demo()`**: a made-up session sent through `addRow()`, with Usage, subagents, failures and replies.

## Decisions made so far

- The chip view is **separate from `viewer.html`**, so CLAUDE.md's PR #9 baseline rules (which are about `viewer.html`) don't bind it. It keeps the same data rules: counts per session, words only in the transcript panel, the same price table and context window rule, and phrase packets of 2 to 5 words.
- The factory sketches A to E in `relay/src/factory/` stay as they are, for reference. They share `factory/feed.js`; `chip.html` does not.
- Colours: blue board, gold decoration; cyan read, amber write, blue prompts, pink replies, green subagents and you-actions, red failures; each district has its tool colour.

## Not done yet (suggested order)

1. **Try it on a real session and a real iPhone.** Watch for: the streak count on busy sessions (capped at 600 live streaks), labels overlapping in the files district, and whether the files cap (64 desktop / 42 iPhone) is too small for big repos.
2. **Search hits:** link Grep/Glob to the files they matched (parse `PostToolUse.tool_response`, as `viewer.html` does), as streaks from the search block to each file block.
3. **Satellites:** command flags, search patterns, functions changed and test cases, as tiny pads beside their block. Flags are already collected (`block.flags`) and shown in the tap card.
4. **You-district nodes:** todo items, permissions (allowed/denied), questions and PRs, as small blocks in the you district (`viewer.html`'s logic for these can be ported).
5. **Git:** branch blocks and commit satellites; deleted files (`rm`, `git rm`) crack and fade.
6. **5-hour gauge and limit warning** (both labelled estimates), using the same method as the README.
7. **Ambient replay** of the day when no session is running (it only dims now), and a replay slider.
8. **Folder grouping** inside the files district (sub-clusters per folder) once real sessions show whether it's needed.
9. Optionally, a link between `/` and `/chip` so either view can be reached from the other.

## Files touched on this branch

- `relay/src/chip.html` (new): the view.
- `relay/test/chip.test.mjs` (new) and `relay/package.json` (`npm test` runs both test files).
- `relay/src/worker.js`: the `/chip` route.
- `relay/dev-relay.mjs`: the `/chip` and `/factory/` routes.
- `relay/src/factory/*` (new): the five sketches.
- README.md, CLAUDE.md, this file, and `screenshots/chip-*.png` and `factory-*.png`.
