# Handoff: the chip view (`relay/src/chip.html`)

**Status:** fifth version: closed houses on the board that open when you zoom in, everything solid drawn in 3D with a depth test, first-person walk mode, glass tubes and trucks, wave machines, gnome workers, coin room, walk mode, detail levels, GitHub links. Tested with the demo, `claude-brain demo-feed`, hand-made events and replayed real transcripts, in Chromium at desktop size and with iPhone 13 emulation. Not yet on a real iPhone, in Safari, or on a live hooked session.

![board and factory, desktop and iPhone](../screenshots/chip-rooms-desktop.png)

## What it is

The user picked sketch **E · chip** from the five factory prototypes in `relay/src/factory/`. It was modelled on a reference picture of a glowing isometric CPU on a circuit board, with light running along the traces. This file grows that sketch into a live view:

- **Board:** an isometric circuit board in deep blue, with faint gold and blue decorative traces, pads and a grid. All of this is painted on its own canvas, repainted only when the camera or layout changes. It is a thin, calm sheet.
- **Solid things:** `SCREEN` is a WebGL canvas between the still board and the labels. `REC` notes shapes in board units (a 2D-canvas-like pen that finds the point in space behind each page point, plus boxes, round bodies, balls and glows); lists that stand still are noted once (`TUBES`, `STAND`, `REST`), moving ones every frame (`LIVE`, `MOVES`). Each shape lies a hair in front of the one before it, scaled to the size of a pixel, and `REC.under()` puts a floor below all else; that prevents z-fighting. Without WebGL the triangles are sorted and painted about four times a second.
- **Soft glow:** the byte at offset 15 of a corner is the light it gives (0 to 255). `haloOf`, `bloom` and `paint` in `SCREEN` draw those parts again small, with everything unlit in black so that hidden lights stay hidden, blur that and add a little of it.
- **Claude:** the raised, glowing chip in the middle, with four "bus lanes" running to the board's edges. The glow deepens while Claude is thinking. While thinking, a label above the chip shows a rotating -ing verb (every 4 s) and a timer.
- **Districts:** areas around the chip, placed by angle in board space: **files**, **shell**, **search**, **web**, **connectors** (MCP), **skills**, and **you** at the front. Each file or tool name is one small block in its district, filled from the centre outwards. Blocks grow taller with use (log scale). Files rest cyan (read) or amber (written), whichever they get more. A block that hasn't been used for a while keeps at least half its brightness.
- **Tubes, road and ring:** `DEPOT` places each room's door and tube, `tubeWay(a, b)` gives the way between two ends (rooms, "claude" or a subagent's chip) along the ring at `LOOP`. `ball()` sends a ball, `sendOff()` first makes it from a wave at `MILL`, `gotBall()` turns it back into one. Trucks run on the road between you and Claude only.
- **Traces:** every block has its own right-angled trace to the chip, with 45° chamfered corners. It leaves from the chip's edge with a small per-name lane offset.
- **Streaks:** every action is a streak of light (a comet with a tail, drawn additively) running out along the trace, and a fainter one coming back.
  - A command that names a file goes chip → command → file and back, waiting `HOP_DELAY` (0.1 s) at each node.
  - Prompts: blue packets (2 to 5 words each) from you to the chip.
  - Replies (`Typed`): pink packets from the chip to you.
  - TodoWrite, AskUserQuestion and plan mode: a green streak to you.
  - Failures: a red streak back from the block, which burns red and fades over 10 s.
  - Ambient: faint gold and blue streaks wander the decorative traces, more often while Claude is busy.
- **Subagents:** each one gets a numbered green chip around Claude with a sign saying what it does now. Its signals go from its chip to the block and back (`tubeWay()` keeps them off Claude's chip); only the task and the answer travel between it and whoever started it. `stuck(S, now)` flags the ones that look stuck.
- **Panels:**
  - Top bar:
    - session picker (goes to a session that is at work when the shown one is over; a pick is kept while something goes on in it; of past sessions it lists only those over $10, by date)
    - model, tokens, dollars with a fading `+$0.03`, and `of $40` with `?budget=40`
    - context bar (same window rule as `viewer.html`)
    - cache meter, which flags a sudden drop for 90 s
  - Transcript side panel (right on desktop, bottom sheet on iPhone): the only place prompt and reply text is shown.
  - Collapsible legend.
- **Tap anything:** tap a block, subagent chip, Claude's chip or you to see its last five actions. There is no hover handler.
- **Turning and zooming:** drag to turn and tilt (inverse: the near side goes against the hand, `TURN`); wheel, pinch or +/− to zoom (up to 26×); twist with two fingers; shift-drag or two fingers to move; ⟳ turns the board by itself; ⌂ resets. Keys: arrows, `+` `-` `0`, `f` for the factory, Escape to leave.
- **Search hits:** when a Grep, Glob or `grep`/`rg` command returns, streaks run from its pattern's dot to every file it matched (up to 14 lit, 60 linked), and a faint link stays; tapping the search or the file lights it. A matched file without a block gets one only while the files district has room (at most 8 new per search), so hits never push out a file in use. Hits are counted apart from uses.
- **Inside Claude (the factory):** zoom into the chip past 4× (or double-tap it, or "factory ▸") and the lid lifts off a workshop of small gnomes in the hat and vest of their role's colour. Each job is a real event: prompt crates on the inbound belt, the engine running while Claude thinks, folders fetched from the archive on Read, edits hammered in the workshop, levers for the shell, a dish, a switchboard and a book stand, a gnome of light for each subagent that works at the same stations, pink parcels for replies, a red lamp and a repair worker on failures, and a tank for the context. With no work they rest. Tap a worker or station for its last five jobs.
- **Artifacts:** a page is assembled above the chip while the tool runs, then flies to a gallery by "you". Publishing it again re-scans it as v2, v3; a failure cracks it.
- **Around "you":** todos, permissions, questions (header only) and PRs.
- **Board life:** changed functions and test cases as dots by their file, commits on a branch line (a push sends them off), cracking deleted files, a ring round background commands, a small machine per district that moves only when it acts, +/− bars for larger edits, a scan line on compaction, a ripple on Stop, a red rim after three failures in a row.
- **Rooms:** `ROOMS` maps an id to a room; `openRoom(id)`, `closeRoom()`, `roomOpen()`. District rooms are made with `makeRoom(def)` and drawn with `RK`; subagent rooms (`agent:<id>`) stand still (shell and writing on a 2D canvas below, machines and gnome solid in front). On the board a room is a closed house (`house`, `SKINS`) at the same scale, so `TUBES` serves both. The API is documented at the top of slot `rooms`.
- **How gnomes move:** a pose is a function of (seconds in it, progress of its step 0 to 1, the worker, a clock that stands still with reduced motion) that returns hands, feet and body in units of the body (`KEYS`); `figure()` blends from one to the next, `gait()` walks (faster means longer steps), `habitOf()`/`habitBody()` take a thing out of a pocket, use it and put it back between jobs. Machines ask the worker when it strikes (`struck`), pulls (`heave`) or turns a page (`pageTurn`).
- **Socket, trenches, whip:** `socket()` and `crown()` are noted once per detail level into `SOCKET` and `CROWN`; `crown(z)` also draws the lid that lifts when the hall opens. The hall's `floor()` lays the pieces `PAVE` worked out once from `TRENCH` and `PITS`, with walls and cables below. `lash()` steps the whip: 20 points held together (14 passes a step, 200 steps a second), a hand that swings on a fixed path, a pull towards the worker for a tenth of a second, and the floor and the coat as obstacles. The blow bends the body through `f.push1`, `f.push2` and `f.bow` in `figure()`; `hurry(w)` multiplies the worker's `dt`, and `w.ahead` lets their own clock run on.
- **Chores and tube hands:** `choresOf(A, B, solid, free, extra)` works out places for a chore beside the machines and on the floor (`def.chores` adds a room's own, `def.shut` closes a part off), `keepBusy()` acts one out. A room's tube hand is the crew role `tube`; `r.answer(s, col)` gives it a ball to send, `s.sock` holds what has arrived. In the hall `s.orbs` waits at the wave machines, `s.sock` at the socket, `s.rides` is in the pipe.
- **Corner box:** `whoDoes(S, wall)` returns the rows (tested in `chip-agents.test.mjs`), `brief()` the three lines above them, `headed()` everything under way and `chipMap()` draws the map, `nowBox()` fills the box `#nowbox`, `mapTap()` goes where you tap, `callsOut()` lights the tubes and signs the houses on the board.
- **Hall screens:** `boards(s, wall)` makes the six screens' data, `screenOf()` draws one in units of the room, `drawSigns1()` notes them into `SIGNS` when they changed, `boardCard()` is the whole text for a tap. `s.goal`, `s.mind` and `s.trend` are kept in `minds()`. Small station screens: `SMALL`, `smallOf()`.
- **Balls through Claude's cylinder:** `s.surge` holds the runs (`grind()` starts one), `marbleAt(o, x)` says where a ball is at x of its run (horn, `INLET` chute, under the floor, up in the glass, melting at `surf`; out: `surf`, floor, `CHUTE`), `runs()` moves the queue on the gutters, `drawRun()` draws, `s.dye` holds the threads of the last three answers (`col`, `k` how thick, `up` how long it still grows). An outgoing ball becomes an `orb` a tube hand may take once its run is over; calls of one kind that wait are merged (`n`).
- **The chamber:** `cage()` notes foot, ribs, hoops and lid once per detail level, `hallPipe()` the glass and the dome; the `core` machine draws gears (`cog`), iris (`gate`), lamps, the liquid (far wall, surface `top(r, w)`, near wall, then the threads), hoop plates and the clock (`DIAL`). `phi` is the side you look from. `brewOf(sec)` gives the level, `MARKS` the lines on the glass.
- **The engine room:** `seats()` gives every command an engine (six, and pairs more when more run), `place()` puts it in one of two ranks and narrows it (`s.per` glides, so engines move closer instead of jumping), `engine()` draws one: cylinder, rods (the piston follows the crank), `wheel3` flywheel, `belt` to the shaft or a thrown one, governor, lever (follows its operator through `KIT.pulled`), gauge and plate. `fans()` are the background commands, `lineShaft()` the shaft and the great wheel, driven by `power()`. The portals and hangers are still parts. In `chip-rooms.test.mjs` 17 commands at once must each have their own engine.
- **Loader:** `tray1`, `trayStep`, `seatIn`, `inPlace`, `drawRail`, `drawTray` in `KIT` serve the hall and every room; `pickUp(w, L, at)` puts up to two balls into the hands from where they lie, `atHand()` says where a hand holds one.
- **Trucks and packages:** `truck()` books a bay (`BAY`), `truckAt(t)` gives place and state at any moment (load, drive, turn, back in, unload three at a time, drive home). In the hall `t.over` feeds `s.belt`, `pressWork`/`pressJob` run the press, `vanWork` the truck for replies.
- **Operators:** `feel(s, id)` turns what the worker at a station does into numbers (`k`, `pull`, `spin`, `turn`, `hit`, `wrote`); machines draw from those only. `typed()` lets the running call appear on the station's screen as it is put in.
- **Houses:** `house()` draws walls and name, `SKINS[id]` has `side()` (each wall), `top()` (the roof, in room units, z from the roof) and `crest()` (what is left of the roof over the far walls inside). `bigOf()` is the size from far away. `r.look` is shared by the telescope outside and inside.
- **Capsules:** `ball()` gathers balls on the same way within `POD` seconds into one (`cols`), and returns how much later it leaves.
- **Lanes and following:** `lanesOf()`, `drawLanes()`, `GROUPS`, `focusId`, `back1()`.
- **Which session:** `nextSession()`, `isOver()`, `HOLD_ON`, `follow()`; `landing()` draws the rings after a jump. A plan for several live Claudes on one board: [multi-claude.md](multi-claude.md).
- **Bank:** `s.v` holds what is on its way (`mint`, `tray`, `hand`, `bags`), the door's angle and its wheel; it starts afresh when the room is opened. Nothing in it is counted: totals come from `M.tokens`.
- **Coin room** (`coins`): `M.ext.coins` counts tokens by minute and by room; `chart()`, `saysSpike()` and `worth()` are exported for the tests.
- **Walk mode** (`walk`): first person. `GUEST` is the visitor and where they are (the board, a room, or "ride"); its `eye()` freezes the board camera and sets `EYE`, which `proj()` then uses; `paintTop()` gives the ground its picture; `free(a, b)` is the collision test.
- **Names and slates:** `naming` and `setNames()`; `slate(o)` in `KIT` draws a small screen tipped towards the viewer, `def.slates(s, wall)` and `hallSlates()` say which there are. Names of a room keep clear of its slates (`r.sl`).
- **Drones and holograms:** `holograms()` moves them: `f.go` is `air`, `rack` or `off`, `f.holo` how much of the gnome is there (a drone moves only at 0), `s.fleet` holds them. `stride()` walks the gnome (`f.w`) through its errand (`f.errand`): `brief` (the task from Claude), `call` (at the station of `f.at`), `bring` (the result to its drone, a changed file to its shelf), `home` (the answer to Claude's cylinder, set by `comeBack()`, given up after 14 s). `placeBy()` finds each a free place. A call counts as seen only once the gnome has reached its station; at most 4 wait, so it never lags far. `outNow()` says who is really out, `awake()` who is at work (`QUIET`), `perch()` and `roomFor()` the places in the air, `berth()` those on the rack. `drawDrone()`, `drawHologram()` (list `HOLO`, drawn see-through), `holoPlate()` (list `PLATES`, drawn last; it steps up past screens and other plates).
- **Words in the mixture:** `brewVerbs()` chooses them (`verbOf()` for a call, `wished()` for the goal line), `serum()` lets them drift (state `s.mash`, list `MIND`).
- **Laser trail:** `lasers()`.
- **Settings:** `OPTS`, `opt`, `setOpt()`; the sheet is `settings()` in the slot "the way in, settings". Each choice has its own key on the device; the budget is `cbBudget`, shared with the web view.
- **Watchtower:** `watch()` keeps one light a file in use in `M.ext.life.watch.L`, `w.yaw` and `w.nod` turn the magnifying glass to the newest one, `drawTower()` draws tower, glass, lamp and beams. A call's files are `c.files`.
- **Detail:** `lvl`, `QUAL`, `tune()` (auto: down at once when frames come slowly, up only after ten good verdicts).
- **GitHub links** (`github`): learns the repository from git's output; `ghLink(path)` returns a link or the reason there is none.
- **Panel tabs:** a module's `panel: {id, title, render}` adds one: crew, agents, compare, alerts.
- **Replay:** `clock()` gives the time shown, models are copied with `fork()`, pauses are cut to 2 minutes.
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
7. **drawing**: `frame()` draws the background, then lanes and traces, then notes blocks, houses, tubes, balls and trucks for `SCREEN`, whose depth test sorts them, then paints labels and streaks with `lighter` blending. `drawChip()` draws the chip.
8. **panels**: `hud()`, `drawLog()`, legend, and the tap card (`card()`; hit-testing uses projected block tops).
9. **sessions and feed**: `addRow()`, `show(sid)` (rebuilds the model from that session's history), `follow()`, `poll(key)` (pages `/events?since=` until done, then polls every second, or every 10 s while no session runs).
10. **`demo()`**: a made-up session sent through `addRow()`, with Usage, subagents, failures, search results and replies, plus each module's own `demo()` scenes in turn.
11. **modules** (between `// ---------- MODULES` and `// ---------- start`): `life`, `yours`, `factory`, and the slots `agents`, `compare`, `alerts`, `rooms` and `agent rooms`, each in its own block, pushed to `MODS`. The hooks (`state`, `event`, `ground`, `items`, `over`, `interior`, `pick`, `demo`) are described at `const MODS`. Session state lives in `M.ext[id]`; a module that throws is logged once and never stops the feed.

**Camera:** `aim` is where the hands put it, `cam` follows, `setP()` turns it into the numbers `proj()` uses, and `inside` (0 to 1) is how far the chip has opened. Draw only through `proj()`/`box()`, and use `P.fu`/`P.fv` for which side faces show. The factory uses the chip's own floor (`proj(a*.11, b*.11, c*.11)`), so zooming in is seamless. `hitFiles()` reads a search's matches from `filenames` or, for Grep's content and count modes and shell searches, from the text.

## Decisions made so far

- The chip view is **separate from `viewer.html`**, so CLAUDE.md's PR #9 baseline rules (which are about `viewer.html`) don't bind it. It keeps the same data rules: counts per session, words only in the transcript panel, the same price table and context window rule, and phrase packets of 2 to 5 words.
- The factory sketches A to E in `relay/src/factory/` stay as they are, for reference. They share `factory/feed.js`; `chip.html` does not.
- Colours: blue board, gold decoration; cyan read, amber write, blue prompts, pink replies, green subagents and you-actions, red failures; each district has its tool colour.

## Not done yet (suggested order)

1. **Try it on a live hooked session and a real iPhone:** frame rate and heat in the rooms and walk mode, the walk stick, GitHub links opening from Safari, and the push alerts from start to finish.
2. **Ambient replay** of the day when no session is running (it only dims now).
3. **Folder grouping** inside the files district, if real sessions show it's needed.
4. **Swipe to close** the phone sheets.

Known limits: a quiet commit (`git commit -q`) prints no hash, so it isn't drawn; `rm` with globs is ignored; a command started with `&` that ends by itself keeps its ring and fan until SessionEnd, because no event tells (its card says so); a subagent's own tool calls blink on the foreman's board but aren't acted out in the factory.

## Files

- `relay/src/chip.html`: the view; `relay/test/chip*.test.mjs`: its tests.
- `relay/src/alerts.mjs`, `webpush.mjs`, `sw.mjs`, `icons.mjs`: push alerts and the Home Screen app.
- `relay/src/worker.js`, `relay/dev-relay.mjs`: the routes.
- `relay/src/factory/*`: the five sketches.
- README.md, CLAUDE.md, this file, and `screenshots/chip-*.png` and `factory-*.png`.
