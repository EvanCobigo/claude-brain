# claude-brain: design rules

claude-brain is a read-only live visualizer for Claude Code sessions. The web viewer (relay/src/viewer.html), fed through the relay, is the only view, for desktop browsers and iPhone. The Rust code collects events (hooks, transcript reading, relay) and is changed only for that. The PC terminal view and the Windows exe are frozen: don't change or rebuild them. It never steers Claude.

## Baseline
- The viewer has three views of one session, picked in the view switch and saved as `cbLook`: **web** (default; flat, or as planes in space with the **3D** button, saved as `cbDeep`), **prism** (PR #9's prism: its layers, placement and slow turn, `git show 2b25b19:relay/src/viewer.html`) and **brain** (the whole session as one brain).
- One renderer draws all of them (`drawNet`); only the placement differs (`viewOf()`: flat, deep, prism, brain). A change to how a node, a fibre or a state looks is made once and shows everywhere.
- **Everything is on the page.** No caps, no "N more", no folding, in the pictures and in the panels (the only limit is the technical ceiling of 3000 nodes a layer, 1200 on a phone). When it gets crowded, things get smaller, closer or take another column; names may give way to each other, nodes never do. A test checks that every node can be tapped in every view.
- Relationships look like neurons: connections are fibres (see "Fibres"). In web and prism nodes stay plain dots; whole nerve cells are only in the brain. The user asked for exactly this split.
- Tapping a node shows its last five actions and there is no hover handler.

## One design on every page
- Web, 3D, prism, brain, fleet, diff, the Claude scene, the key page, the chip's board, factory, rooms and walk are one product. The same top bar (view switch, session, meters, panels button), the same side panel, the same buttons, font and sizes, sharp corners, thin lines, a filled button means on.
- The tokens in `:root` of `viewer.html` and `chip.html` are equal (a test in `relay.test.mjs` compares them and the view switch). Change both or neither.
- Colour means one layer, everywhere: Claude and subagents green, tools amber, files lilac, you blue, failure red. The chip's kinds (`COL`) are shades within those families. Everything else is a neutral tinted green; no other blue or violet.
- The view switch links across pages by hash (`/#v=brain`, `/chip#v=factory`).

## Always
- Every feature goes in the web viewer and works in a desktop browser and on iPhone, in the one design above.
- Counts are per session (keyed by session_id): tokens, dollars, "+N" gains, cost per prompt, cache meter, the context bar and every panel (timeline, report, latency, cost by tool) follow the session being viewed. Only the fleet view, the 5-hour gauge and the limit warning sum across sessions; the attention badge and notifications cover every running session (flags, not counts).
- Anything estimated (5-hour gauge, learned limit, limit warning, bloom difficulty, cost by tool) is labelled as an estimate, and the method is in the README.
- Motion is calm: the prism, the brain and the 3D web turn slowly (`#spin` stops it, a drag turns it by hand, reduced motion stops it); ambient mode replays the day dimmed when no session is running.

## The web (default)
- Left to right: what came from you, you, Claude, subagents, tools, folders, files (`netLayout`). Every layer takes as many columns as it needs (`columns do not overlap` is tested). Positions keep a fixed order (`N.ord`) and glide.
- **3D** keeps the same layers in the same order, each as a round plane in space, one behind the other; the camera is in `CAMS`. Drag turns, wheel and pinch zoom. In the flat web drag pans.
- Tools stand under the zone of their work (`zoneOfCall`, `zoneOfUse`): Explore, Edit, Test, Build & run, Git, Connect, Web; folders follow that order. A node changes zone only when another is clearly ahead, at most every 12 s.
- State is told by marks, shapes and words; a layer's hue never changes, only its brightness. A dark centre is a folder or a file only read, a full one is edited.
- Subagents act directly on tools and files. Claude (and in ultracode the coordinator) is only in the start path, and the answer returns to Claude. Each running subagent says what it does now, at its node (on a phone in lines at the top).
- Words never cover each other or a node more than needed: put new labels through `boxes`/`hitBox`. No text in the page is under 11px.
- Buttons: set them with `press()`, which also sets `aria-pressed`; a label never changes. Notices such as CONTEXT COMPACTED stand on a solid ground at the bottom.
- Zoom by wheel, pinch, `+` `-` `0`; a tap must hit the right node at every zoom.
- The diff (`drawDiff`) is a list on fibres: every changed file under its folder.
- The Claude scene (between the `CLAUDE SCENE` markers, CSS prefix `.sc-`) and the Processes panel both read `delegation(S, now)`; anything the events don't say shows as "unknown". Agents differ by number, kind and task, not colour. Only the short goal line and task descriptions appear there, never an answer's words.

## Fibres
- Every link is one `fibre()`, made only from real calls (`X.uses`), the same curve both ways, so lights stay on it. It tapers and ends in a bulb `GAP` short of the next node: a synapse. When a light arrives, a few grains cross the gap (`leaps`).
- Reinforcement: a fibre gets thicker and brighter with its number of uses and fades back with time since the last one; in the brain it also grows more bulbs. Never thicken a fibre for any other reason.

## The brain
- Everything that is a node elsewhere is a nerve cell here: body, nucleus, branching dendrites (`tree()`, more with more links) and an axon to whatever it really worked with. A region of the brain is a layer or a zone; its name stands outside the outline. Claude's own cells (thinking, plan, context, speech) stand for values the events hold.
- The folds and the outline are only the brain's shape and the key says so. Never draw a cell or an axon that stands for nothing.

## The prism
Three layers as in PR #9, the middle one split into two planes. The placement and the paths below hold; how things look (dots, fibres, colours, the light's shape) comes from the shared renderer, so where an older rule here speaks of straight lines, line colours, diamonds, spires as spheres or a blink, "Fibres" and "One design" win.

1. Claude: neuron cluster, thinking pulse and timer, a glow that deepens with thinking tokens, and the subagent hexagon. No other nodes, except in ultracode (a prompt saying `ultracode` or `/effort ultracode`): a coordinator node above Claude, which subagent starts pass through (Claude → coordinator → corner), with a line to each running corner that flares when that subagent acts; the hexagon then holds up to 18 corners. Outside ultracode nothing changes.
2. Tools and files (PR #9's "uses" layer, as two planes):
   - Tools, the upper plane: shell command names, web domains, connectors, skills, repos and git branches. One node per name. Tools are small bright warm diamonds packed tightly into a small clump near the centre of the plane (about a third of its radius), one clump per type, spread evenly up and down the plane with some random variation (Bash, Grep/Glob, web, MCP and skills). Read/Edit/Write make no tool node: they go straight to the file.
   - Files, the lower plane: one node per file read, edited, created or named in a command, as soft cool circles (core radius a third smaller than first, still larger than a tool diamond with its halo), spread all around the layer with some randomness and drifting as PR #9's nodes did.
   - No "+N" nodes and no caps on nodes or satellites (only a high technical ceiling: 3000 tools/files on desktop, 1200 on iPhone, silently dropping the least used). A legend in the view shows the same shapes and colours.
   - Satellites (tiny dots) orbiting their parent slowly, further out and thicker, all connectors lighting whenever the parent lights; shown by the same timing as PR #9's search-pattern satellites: each command's flags (as written, never their values), each search tool's patterns, the functions an edit changed and the test cases of a test file around their file (green for pass, red for fail), and each commit made in the session around its git branch (with faint lines to the files it included).
3. You: PR #9's central "you" node, ring of user nodes and ring of handed-over nodes (artifacts, screenshots, files, plan file, CLAUDE.md, DESIGN.md, PLAN.md, the todo list) exactly as they were, plus new nodes placed among them: each todo item (dim when added, lit when Claude starts it, a laser when ticked), each prompt (its phrase packets rise from it), each permission the user allowed (green) or denied (red), each question Claude asked (ringed while it waits), each PR the session opens (`#12 title`, a laser from Claude, then merged or closed).

Paths (a light only passes through nodes the action really went through; never invent a hop):
- Command with flags on a file: Claude → command → flag → file, then back file → flag → command → Claude. One light per flag. With flags but no file: Claude → command → flag and back.
- git commit: Claude → git → branch → the new commit.
- Search: Claude → search tool → pattern → each matched file that has a node.
- Direct Read, Edit or Write: straight between Claude and the file. Subagents: Claude → hexagon → command → …
- Test results return test case → file → command → Claude.
- Hop by hop: the light waits 0.1 s (one constant, HOP_DELAY) at each node, which pulses as it arrives. A passed connection stays lit for a moment and fades over about 6 s. Prompts travel prompt node → you → Claude. Each node kind has its own area in its layer.
- Approvals: a wave from the approval node up to Claude. Questions: a laser down when asked, a wave up when answered.
- Unchanged from PR #9: read → edit lines, error → fix lines, screenshot lines, error scars, the web search trail, co-use lines.

## Messages
- User to Claude: each prompt is split into phrase packets of 2 to 5 words, each a wave from that prompt's node up to Claude, staggered. Words are never shown in the prism.
- Claude to user: each finished block of reply text is split into phrase packets of 2 to 5 words, the same way as a prompt but the other way: staggered quick packets from Claude down to a random user node, in their own colour (pink) so they differ from your prompts' blue packets. Longer text, more packets.
- The transcript side panel is the only place message text is shown.
- Reading a plan file or CLAUDE.md sends a wave up from its "you" node; writing one sends a laser down to it (as in PR #9).

## Money and limits
- No money tube or $ pipes. Dollars are a plain counter beside tokens, with a fading "+$0.03", and "of $40" with a budget.
- Context bar: (input_tokens + cache_read_input_tokens + cache_creation_input_tokens) of the latest assistant message, divided by the model's window (1M for ids ending in [1m], or once a session passes 200k; 200k otherwise).
- Cache meter: share of input tokens read from cache, with a flag on a sudden drop.
- 5-hour gauge fills against a ceiling learned from past limit hits; the limit warning only warns and never blocks.

## How to work
- Read README.md and only the files the change needs.
- Run cargo test and `cd relay && npm test`, check the web viewer with the demo (`relay/dev-relay.mjs` and `claude-brain demo-feed`) in a desktop-size and an iPhone-size browser window next to PR #9's viewer, add new events to the demo, and test against a real session where possible.
- After changing `cloud/claude_brain_relay.py` run `python3 cloud/test_relay_hook.py` and copy it to `.claude/hooks/`. It stays one standard-library file, spools before it sends, and ends within 12.5 s.
- Open a PR and never merge. Take one screenshot at desktop size and one at iPhone size at the end, side by side with PR #9.
- Update the README and this file when a design decision changes.

## Spires, background, replay (later rules)
- Claude has a small ring of spire nodes and "you" has its small ring of user nodes as spires. A node receives directly and sends out through one of its spires, taken in turn (`routeOf` in viewer.html): prompt node → you → one of your spires → Claude; tool → Claude directly, Claude → one of its spires → you. Subagent hexagons are outer Claude spires. Signals are one light muted green, not a hue blend. Folder hubs are parents: their files ring around them, slightly below. All nodes are the same size and shape (spheres); there are no package nodes.
- A read closes a ring in on its file, a write runs a ring out; the hue stays the layer's. The key shows both.
- Files used in the same turn are pulled slowly closer (small minimum gap); pairs unused for long drift apart more slowly.
- Satellites never fade out; a file or folder node holds at most 10 and a tool node 5, further ones hang on overflow nodes chained to it (10 or 5 each, and so on). Deleted files (rm, git rm) crack apart, then fade out. Background commands (run_in_background or a trailing `&`) are slowly pulsing tool nodes until a kill/stop (matched by task id, else the most recent).
- The thinking label rotates Claude Code's own -ing verbs every 4 s. The replay slider rebuilds the prism from the last hour of events at a fixed lag (panels stay live); per-session history is capped at 60,000 events.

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

## The chip view
- `relay/src/chip.html` (served at `/chip`) is the factory sketch "E · chip" grown into a live view; docs/chip-handoff.md holds its design, code map and next steps. It is its own file but the same product ("One design on every page"), with the same data rules: counts per session, words only in the transcript panel, the same price table and context window rule, phrase packets of 2 to 5 words, `HOP_DELAY` 0.1 s, tap for the last five actions, works on desktop and iPhone. Keep it one self-contained file with one inline <script> and no inline event handlers (the relay serves it with the same hash-based CSP as the viewer) and keep `test/chip.test.mjs` passing. It is reached by the view switch, sharing the saved read key (`cbKey`).
- The board turns, tilts and zooms: draw only through `proj()`/`box()`, and never assume which side faces the viewer. New features are modules pushed to `MODS` (hooks described there), with their session state in `M.ext[id]`.
- Search hits (`hitFiles`, `linkHits`) link a search to the files it matched; they are counted apart from uses and never push out a file block in use.
- A district never drops a block: when it is full it divides more finely (`fitOf`, `b.k`), and the live hexagon lists every agent (its list scrolls).
- Chrome is monochrome; colour means data. `tag()` is the only way to put a one-line name on the board; signs with several lines reserve their space in `taken`. The still board is its own canvas, repainted only when the camera or layout changes; keep the board calm: a thin sheet, low blocks, one faint shadow.
- Three layers: the still board (2D), `SCREEN` (WebGL with a depth test) for everything solid, and the 2D canvas on top for labels, comets and ornaments. Solid things are noted with `REC`, a pen with the calls of a 2D canvas plus real shapes (`box`, `snake`, `egg`, `ball`, `glow`). Note points with `X(a, b)`, `Y(a, b, c)` directly (never add pixels to a height yourself), call `REC.item()` for each new thing, and draw floors before `REC.under()`: that order is what prevents z-fighting. Without WebGL the same shapes are painted from far to near a few times a second.
- Replay reaches modules through `clock()` and `M`; never read `Date.now()` in a module.
- A subagent's signals never pass through Claude's chip (`tubeWay()` leads them round the ring); only its task and answer travel between it and whoever started it. "Looks stuck" is a guess with its thresholds in `STUCK`: prefer missing one to a false alarm.
- Rooms: `ROOMS`, `openRoom`, `makeRoom` and the `RK`/`KIT` drawing kits. On the board every room is a closed house (`house`, `ROOFS`; `DEPOT` says where): its inside and its gnomes show only when you zoom in, and nobody works in a room nobody looks into. A house, its room and its tube share one scale (`ROOM` = `MINI`), so the glass tubes inside are the ones on the board. No gnome is outside a room, except the drivers of the trucks (`DRIVERS`). Its jobs come from real events and queues hold at most 3. Nobody sits, sleeps or stands about: with no call to act out a gnome does a chore (`CHORES`, `choresOf`, `keepBusy`; state in `w.keep`, never `w.job`), the card says it is no call, and it is never counted. While Claude thinks everyone in the hall works (`thinkChore`). There are no stools. A room's design must show its purpose at a glance (`def.ground`, `def.wall`, `def.laid` set its floor and walls). Prompt, reply and question words never appear there, only counts and question headers. Agent rooms (`agent:<id>`) stand still so their wall stays readable, and show the short task, never the prompt. The factory and the rooms note their still parts once (`still`, `REST`); new solid machines go in `SOLID`.
- Signals: balls in round glass tubes between rooms, coloured by what they carry (`BALL`), errors red; trucks only between you and Claude; the wave machine (`MILL`, `GRIND` in the hall, `MILLAT` in a workshop) turns balls into waves and back. A gnome puts every ball into a tube and takes it out by hand: `callOut`/`tubeWork` in the hall, `r.answer`/`tubeWork` in a room, `flowIn`/`tubeHand` in a workshop; never start a ball at a tube's end yourself. Parcels run on belts (`LANE`, `DOCK`) to the loading bay (`dockAt`) at the chip's corner where the road begins, and the ring climbs over the road (`BRIDGE`, `tubeZ`). Never send anything else by truck. Colours and signs must be in the legend.
- Detail: `lvl` (0 to 2) and `QUAL`; `setDetail` keeps the choice as `cbDetail`. It never hides a node. Anything costly or decorative must depend on `lvl`, and everything that moves must be calmer when `calm` (reduced motion) is set.
- What runs now: the live hexagon (`whoDoes`, `hexagon`, `nowBox`, `callsOut`) reads only `M.ext.agents`; Claude in the middle, one corner a subagent in start order, a line to the room of a running call, the same in words beside it. It is in every view; on a phone it must leave the room and the board visible.
- Coin room: a bank (`bankWork`, `openVault`, `vaultDoor`), with no heap of coins in the middle. Tokens go tube → press → scales → bag → vault, and `pend()` plus the vault is always the exact total. The door follows the guard's hand, and nobody goes in while it is shut. Totals and times are exact, the split by room is an estimate and says so. Walk mode (module `walk`) is in the first person (`EYE`, `eyeCam`; your own body is not drawn) and only looks: it must work by keys, mouse and touch, and never lets the visitor stand inside a machine.
- A file links to GitHub only when the events or the user say which repository it is (`ghLink`); never guess one.
- Workers (`draw1`, used by the factory and every room) are small, stocky gnomes: cute, but trying very hard to look serious. They are solid bodies built in `draw1`: arms go shoulder, elbow, hand and stay outside the coat (`girth`, `clearOf`), the standing foot stays where it is while the body moves over it, and brows are drawn together. Pointed hat and vest in the role's colour, beard, gear for the job (`GEAR`), light from the upper left. Each has habits and chores that fit its room. No "z"s, no bouncing, no silly faces. Fine parts are drawn only when the worker is large enough on screen (`fine`).
- Claude's chip lies in a socket: `SOCKET` (frame, contacts, clips) stays, `CROWN` (`crown()`: carrier, teeth, channels, island) is what lifts off when the chip opens; light in the channels and the name are drawn in `drawChip`. Every loose part has a seat: tubes and the ring lie in channels with a saddle where they join, caps and chips on pads, subagents in small sockets (`agentChip`). Call `REC.item()` before each solid in a long still list, or the order of drawing beats the depth test.
- The hall's floor is cut (`TRENCH`, `PITS`, `PAVE`): real channels below the floor under a grating that is walked on, with one cable (`CABLES`) for each station, lit only while that station works. Machines stand in plinths (`PLINTH`, by their number in `SOLID`), bays have raised corners. Nothing on the floor is higher than a boot sole where gnomes walk.
- The whip: a tap on a worker (`poke`, `whip`, `lash`) cracks a soft rope over them, still opens the card, and makes them up to twice as fast for a few seconds (`hurry`). It is a toy: it never makes up a job, never reaches the session, shakes no screen, and with reduced motion only the hurry stays. Truck drivers, the cat and the couriers are left alone.
- How gnomes move: `figure()` turns a pose (`POSES`), a habit (`HABITS`) or the walk (`gait`) into one body and blends every change; its state is on `w.fig`, so never share one worker between two places. Add a movement as a pose, never as a special case in `draw1`. All walking goes through `walkOn`, springs through `spring`. A machine follows the hands' clock (`struck`, `heave`, `pageTurn`), never one of its own; reach heights are real heights (`high`). The walking foot stays planted. `test/chip-gnomes.test.mjs` fails if anything jumps between two frames at 60 a second.
- Compare uses the same counting code as the board, calls neither session better, and shows unknown values as "—".
- The factory inside the chip: every job a worker does comes from a real event, workers without one do chores that are named as such, and queues are bounded so it never lags behind the session. Prompt and reply words are never shown there.
