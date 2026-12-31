---
paths:
  - "relay/src/viewer.html"
  - "relay/test/prism*"
  - "relay/test/brain*"
---
## The brain
- Everything that is a node elsewhere is a nerve cell here: body, nucleus, branching dendrites (`tree()`, more with more links) and an axon to whatever it really worked with. A region of the brain is a layer or a zone; its name stands outside the outline. Claude's own cells (thinking, plan, context, speech) stand for values the events hold.
- The folds and the outline are only the brain's shape and the key says so. Never draw a cell or an axon that stands for nothing.
- **Connections come first** (the user asked for that): nothing of the brain's surface is ever painted over a connection. Only the far wall is drawn, seen through the open near side, and the order in `paint()` is wall, engraving, outline, cells, every axon, lights (tested). Keep the wall dark and its lines quiet: with the whole picture on, a connection must be as bright as when it is drawn alone, and one at work lies in front of the idle ones. Claude's dendrites stay shorter and dimmer than its axons.
- `drawNet` says what there is and how it is (`soma`, `G.axon`, `G.light`, `G.dot`, `G.heat`); `PIC` (WebGL 2, canvas `#gl` under `#net`) only paints it. Words, rings and crosses stay on the 2D canvas. Without WebGL 2, in the fleet's cards and in the tests the same function paints it flat.
- The code is between the `BRAIN PICTURE` markers: the mesh (`BRAIN_MESH`, from the Colin 27 average brain; its copyright line must stay in the page, and `relay/LICENSE-brain-mesh.txt` in the repository), `engrave` (a generator: a few ms a frame), `CELLS` (places, branches, axon paths: pure; places are given in the order things first appeared (`first`), so the same session gives the same brain whenever it is opened, and nothing new ever moves what stands; tested). In a crowd a cell leaves out its finest branches and keeps the rest of the same tree, `PIC`, and `brainCells`/`brainAxon`.
- A light runs on the very curve of its axon. A cell has room by its neighbours and never reaches out of the brain. A region warms the folds behind it while its work runs (`heat`). It sways round its side view (`CAMS.brain`), a drag turns it all the way.
- A slow device gets fewer pixels (`pace`), never fewer cells, and gets them back. The buffers keep one order (by id): never sort cells by depth, that sends every branch again in every frame. At rest (`PIC.rest`) it draws twice a second. What subagents do now stands outside the outline. Idle names are few (the newest); zooming in brings the rest.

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

## Spires, background, replay (later rules)
- Claude has a small ring of spire nodes and "you" has its small ring of user nodes as spires. A node receives directly and sends out through one of its spires, taken in turn (`routeOf` in viewer.html): prompt node → you → one of your spires → Claude; tool → Claude directly, Claude → one of its spires → you. Subagent hexagons are outer Claude spires. Signals are one light muted green, not a hue blend. Folder hubs are parents: their files ring around them, slightly below. All nodes are the same size and shape (spheres); there are no package nodes.
- A read closes a ring in on its file, a write runs a ring out; the hue stays the layer's. The key shows both.
- Files used in the same turn are pulled slowly closer (small minimum gap); pairs unused for long drift apart more slowly.
- Satellites never fade out; a file or folder node holds at most 10 and a tool node 5, further ones hang on overflow nodes chained to it (10 or 5 each, and so on). Deleted files (rm, git rm) crack apart, then fade out. Background commands are slowly pulsing tool nodes for as long as they run, then they fade out. What starts and ends one is `bgStep` (the BACKGROUND COMMANDS block, the same lines in `viewer.html` and `chip.html`, `test/bg.test.mjs`): asked for, moved there while it ran, or left behind by a single `&`. It ends only on evidence (task id, id of the call, process number, port, name, the session's end), never "the most recent"; the one guess is marked `guess` and shown as "probably".
- The thinking label rotates Claude Code's own -ing verbs every 4 s. The replay slider rebuilds the prism from the last hour of events at a fixed lag (panels stay live); per-session history is capped at 60,000 events.

