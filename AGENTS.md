# claude-brain: design rules

claude-brain is a read-only live visualizer for Claude Code sessions. The web viewer (relay/src/viewer.html), fed through the relay, is the only view, for desktop browsers and iPhone. The Rust code collects events (hooks, transcript reading, relay) and is changed only for that. The PC terminal view and the Windows exe are frozen: don't change or rebuild them. It never steers Claude.

## Where the rest of the rules are
Read the one for what you are about to change, before you change it:
- the office: `.claude/rules/office.md`
- the chip view: `.claude/rules/chip.md`
- the brain, the prism, messages and background commands: `.claude/rules/prism-and-brain.md`

## Baseline
- The viewer has three views of one session and the **office**, one building for every running one (see "The office"), picked in the view switch and saved as `cbLook`: **web** (default; flat, or as planes in space with the **3D** button, saved as `cbDeep`), **prism** (PR #9's prism: its layers, placement and slow turn, `git show 2b25b19:relay/src/viewer.html`) and **brain** (the whole session as one brain).
- One renderer draws web, prism and brain (`drawNet`); only the placement differs (`viewOf()`: flat, deep, prism, brain). A change to how a node, a fibre or a state looks is made once and shows everywhere.
- **Everything is on the page.** No caps, no "N more", no folding, in the pictures and in the panels (the only limit is the technical ceiling of 3000 nodes a layer, 1200 on a phone). When it gets crowded, things get smaller, closer or take another column; names may give way to each other, nodes never do. A test checks that every node can be tapped in every view.
- Relationships look like neurons: connections are fibres (see "Fibres"). In web and prism nodes stay plain dots; whole nerve cells are only in the brain. The user asked for exactly this split.
- Tapping a node shows its last five actions and there is no hover handler (only things to use in the office are marked under the mouse).

## One design on every page
- Web, 3D, prism, brain, office, fleet, diff, the Claude scene, the key page, the chip's board, factory, rooms and walk are one product. The same top bar (view switch, session, meters, panels button), the same side panel, the same buttons, font and sizes, sharp corners, thin lines, a filled button means on.
- The office view alone has a look of its own for menu, panels and popups (the user asked for that; see "Look of the UI"), with the same functions in the same places.
- The tokens in `:root` of `viewer.html` and `chip.html` are equal (a test in `relay.test.mjs` compares them and the view switch). Change both or neither.
- Colour means one layer, everywhere: Claude and subagents green, tools amber, files lilac, you blue, failure red. The chip's kinds (`COL`) are shades within those families. Everything else is a neutral tinted green; no other blue or violet.
- The view switch links across pages by hash (`/#v=brain`, `/chip#v=factory`).

## Always
- Every feature goes in the web viewer and works in a desktop browser and on iPhone, in the one design above.
- Counts are per session (keyed by session_id): tokens, dollars, "+N" gains, cost per prompt, cache meter, the context bar and every panel (timeline, report, latency, cost by tool) follow the session being viewed. Only the fleet view, the office, the memory, the 5-hour gauge and the limit warning sum across sessions; the attention badge and notifications cover every running session (flags, not counts).
- Anything estimated (5-hour gauge, learned limit, limit warning, bloom difficulty, cost by tool) is labelled as an estimate, and the method is in the README.
- **Turning by hand is inverse** on every page (the user asked for that): what is near goes against the hand, on both axes; on foot you look where you drag. **The office from above is the exception** (the user asked for that too): it turns with the hand, sideways only, round one fixed upright line. One sign each: the drag handler in `viewer.html`, `TURN` in `chip.html` (tested in both).
- Motion is calm: the prism, the brain and the 3D web turn slowly (`#spin` stops it, a drag turns it by hand, reduced motion stops it); ambient mode replays the day dimmed when no session is running.

## The web (default)
- Left to right: what came from you, you, Claude, subagents, tools, folders, files (`netLayout`). Every layer takes as many columns as it needs (`columns do not overlap` is tested). Positions keep a fixed order (`N.ord`) and glide.
- **3D** keeps the same layers in the same order, each as a round plane in space, one behind the other; the camera is in `CAMS`. Drag turns (inverse), wheel and pinch zoom. In the flat web drag pans.
- Tools stand under the zone of their work (`zoneOfCall`, `zoneOfUse`): Explore, Edit, Test, Build & run, Git, Connect, Web; folders follow that order. A node changes zone only when another is clearly ahead, at most every 12 s.
- State is told by marks, shapes and words; a layer's hue never changes, only its brightness. A dark centre is a folder or a file only read, a full one is edited.
- A finished subagent leaves: 20 s (`AGENT_DONE`; `SHOW_DONE` on the board), a short fade, then only the panels and the scene's finished list have it; the one you picked, follow or whose room you are in stays. One that runs never makes room for another. Its end comes from `SubagentStop`, the Agent call's answer, `TaskStop`, or a task notification (`taskNews`, `newsOf`, `endOf`, the same in both pages; the hook sends it as `TaskNews` too): the first one counts, late events wake nobody, and a notification is never a prompt of yours.
- Subagents act directly on tools and files. Claude (and in ultracode the coordinator) is only in the start path, and the answer returns to Claude. Each running subagent says what it does now, at its node (on a phone in lines at the top).
- Words never cover each other or a node more than needed: put new labels through `boxes`/`hitBox`. No text in the page is under 11px. Names never flash: every name that can lose its place goes through `wordOf`/`fadeWord` (a shown one keeps its place and side, a lost one fades and waits `WORD_WAIT`). In a crowded picture the names of what is idle and the lines of subagents are faint (`crowd`, `agentInk`); only what is in use, picked or waiting stands out.
- Buttons: set them with `press()`, which also sets `aria-pressed`; a label never changes. Notices such as CONTEXT COMPACTED stand on a solid ground at the bottom.
- Zoom by wheel, pinch, `+` `-` `0`; a tap must hit the right node at every zoom.
- The diff (`drawDiff`) is a list on fibres: every changed file under its folder. It opens by itself only when the session ends while it is being watched, never when a page or view is opened (`pickedAt`).
- The Claude scene (between the `CLAUDE SCENE` markers, CSS prefix `.sc-`) and the Processes panel both read `delegation(S, now)`; anything the events don't say shows as "unknown". Agents differ by number, kind and task, not colour. Only the short goal line and task descriptions appear there, never an answer's words.

## Fleet, memory and opening
- **Fleet in the web is one shared web** (between the `FLEET` markers): `teamOf` turns the states of all running sessions into one state that `drawNet` draws like any other. Never give it a renderer of its own, and never change a session's state from there (tested). In the prism and the brain it is a card per session.
- Each Claude is a node `@s:c:<session>` with a number from `teamNumbers`, kept while it runs; its subagents are `1.2`. Sessions differ by number, never by colour. A shared tool is one node by name, a file one by project and path; every use and every call of every session is in it (tested).
- `CLASH` (90 s) marks a file two Claudes edited. It says who edited, and never that it is a conflict. Goal lines go through `goalText`.
- **Memory** (between the `MEMORY` markers) shows the notes `relay/src/memory.mjs` writes, one per session, kept `MEMORY_DAYS` (400). A note holds goal lines (140 characters), paths, counts, commit and PR titles and token use; never a reply, a command or a file's content. Its "What was asked" list is, with the goal line, the only place outside the transcript panel where words of a prompt stand. `step` must give the same note whether events come one by one or are folded later (tested).
- **The session menu** (viewer, chip and compare) holds what runs, waits or is on the screen, and of the past only what cost more than `LIST_USD` ($10), told by its date, never by an id (`inMenu`, `dateOf`; the user asked for that). A session that is only a head gets its cost from the head's `use`.
- **Opening**: a page reads the short heads from `/sessions` and downloads the events only of sessions it shows or that run. The `OPENING` block is the same in `viewer.html` and `chip.html` (tested). A session that is only a head carries `s.note`; ask `need(s)` for the rest and never count from a head what the events must say.
- On a phone the subagents' lines (`rosterOf`) take about a third of the picture at most in ordinary swarms: who runs keeps its words, who has just finished is a number and a mark, nobody is left out.

## Fibres
- Every link is one `fibre()`, made only from real calls (`X.uses`), the same curve both ways, so lights stay on it. It tapers and ends in a bulb `GAP` short of the next node: a synapse. When a light arrives, a few grains cross the gap (`leaps`).
- Reinforcement: a fibre gets thicker and brighter with its number of uses and fades back with time since the last one; in the brain it also grows more bulbs. Never thicken a fibre for any other reason.

- **Echoes** (between the `ECHOES` markers; the user asked for them): after a use, a similar way near it (same kind, used before it) lights up faintly (`echoPick`, `stepEchoes`). They are the one light that stands for no action, so they stay slower and weaker than a real one, run only on fibres that are there, are counted nowhere, thicken nothing, and are off in the cards and with reduced motion (tested).

## Money and limits
- No money tube or $ pipes. Dollars are a plain counter beside tokens, with a fading "+$0.03", and "of $40" with a budget.
- Context bar: (input_tokens + cache_read_input_tokens + cache_creation_input_tokens) of the latest assistant message, divided by the model's window (1M for ids ending in [1m], or once a session passes 200k; 200k otherwise).
- Cache meter: share of input tokens read from cache, with a flag on a sudden drop.
- 5-hour gauge fills against a ceiling learned from past limit hits; the limit warning only warns and never blocks.

## How to work
- Read README.md and only the files the change needs.
- Run cargo test and `cd relay && npm test`, check the web viewer with the demo (`relay/dev-relay.mjs` and `claude-brain demo-feed`) in a desktop-size and an iPhone-size browser window next to PR #9's viewer, add new events to the demo, and test against a real session where possible.
- After changing `cloud/claude_brain_relay.py` run `python3 cloud/test_relay_hook.py` and copy it to `.claude/hooks/`. It stays one standard-library file, spools before it sends, and ends within 12.5 s.
- `node relay/preview.mjs ["step, point"] [out.html]` builds one self-contained page of the viewer that opens in the office on made-up sessions, for a preview artifact; never print or read back the page it builds.
- Open a PR and never merge. Take one screenshot at desktop size and one at iPhone size at the end, side by side with PR #9.
- Update the README and this file when a design decision changes.

## Idle motion, panels, security (latest rules)
- Idle animations: every node bobs gently (a small vertical offset, about 1% of the prism, own phase per node) and twinkles softly now and then. They sit on top of PR #9's positions and never move a node's resting place. Keep them cheap: phases are cached per name and the bob is computed once per node per frame. Bloom draws cached sprites and at most BLOOM_MAX nodes a frame (fewer on iPhone).
- Panels outside the prism (all in the card style, desktop and iPhone): turn timeline under the goal (tap a tick to jump the replay slider), report card on Stop/SessionEnd, a faint STALLED? tag after 90 s without events in a running turn (not while waiting on you), tool latency (5 slowest, average per tool, ⚑ over 30 s), cost by tool and agent (estimate), attention alerts (tab badge, opt-in browser notification: waiting on you, limit hit, 3 failures in a row), search over the ticker and conversation with a brief ring on matching nodes, export (markdown summary, PNG of the prism), and a file history drawer from a file node's card (last 200 entries per file). None of them adds a prism node or a hover effect.
- The relay serves the viewer with a hash-based CSP (relay/src/csp.mjs): no 'unsafe-inline' scripts, no inline event handlers in the viewer. Keep the viewer to one inline <script>.
- The viewer's state is incremental (`advance`): keep all build state on `S`, never change an entry of a `ROWS` list after adding it, and keep `relay/test/build.test.mjs` passing (incremental equals a full build at every step, in both looks).
- Relay storage lives in `relay/src/store.mjs` and must never scan the events table on an append; the dev relay shares it and `page.mjs` with the worker.
- Push alerts (`relay/src/alerts.mjs`, `webpush.mjs`, `sw.mjs`): the rules are pure and tested; an append never sends, only the alarm does; a push holds fixed words and the session id only; endpoints must be on the known push hosts; the read key never goes in the manifest, a URL or a notification; the service worker caches nothing.
- Not done yet: a time-limited share link (it needs relay changes and adds risk).

## Factory prototypes
- `relay/src/factory/` holds five experimental "factory" views (assembly line, pipe works, pixel swarm, pick & place, chip) (the dev relay serves them; the worker does not). They are sketches to choose from, not the viewer: the PR #9 baseline rules above apply to `viewer.html`, not to them. Keep them self-contained (shared `feed.js`), working on desktop and iPhone, and don't change `viewer.html` for them.

