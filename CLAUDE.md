# claude-brain: design rules

claude-brain is a read-only live visualizer for Claude Code sessions. The web viewer (relay/src/viewer.html), fed through the relay, is the only view, for desktop browsers and iPhone. The Rust code collects events (hooks, transcript reading, relay) and is changed only for that. The PC terminal view and the Windows exe are frozen: don't change or rebuild them. It never steers Claude.

## Always
- Every feature goes in the web viewer and works in a desktop browser and on iPhone. Keep the hacker-terminal style.
- Counts are per session (keyed by session_id): tokens, dollars, "+N" gains, cost per prompt, cache meter and the context bar follow the session being viewed. Only the fleet view, the 5-hour gauge and the limit warning sum across sessions.
- Anything estimated (5-hour gauge, learned limit, limit warning) is labelled as an estimate, and the method is in the README.
- Nothing on screen moves constantly without meaning. Motion means something happened. The one exception is ambient mode, which replays the day dimmed when no session is running.

## The prism
Four layers, top to bottom, each distinct.

1. Claude: neuron cluster, thinking pulse and timer, a glow that deepens with thinking tokens, and the subagent hexagon. Small markers around the Claude node, one per compaction and one per model switch, labelled on hover or tap. No other nodes.
2. Tools: shell command names (python, git, cargo, npm…), web domains, connectors, skills, packages and local servers (ports or URLs). One node per name. Each command's flags, and each search tool's patterns, are smaller satellite nodes clustered tightly around it. Git branches are nodes, with each commit made in the session as a satellite around its branch.
3. Files: one node per file read, edited, created or named in a command. Functions changed by an edit, and test cases in a test file, are tiny satellites around their file.
4. You: a central "you" node with user nodes around it:
   - each screenshot, with a faint line to "you" while visible
   - each todo item as its own node, lighting up when Claude ticks it
   - each prompt the user sends, fading after a while
   - each permission the user allowed (green) or denied (red)
   - each question Claude asks the user, lit while it waits for an answer
   - each PR the session opens, arriving as a laser from Claude
   - things handed to the user (artifacts, files) and things carrying the user's intent (plan file, CLAUDE.md, DESIGN.md, PLAN.md)

Tools and files layers:
- Many nodes: up to about 300 per layer in a desktop browser and 120 on iPhone, folding into "+N" only past that. Satellites don't count toward the cap; each parent shows up to about 8, with "+N" for the rest.
- Hidden until used: a node is invisible until a signal passes through it. It then lights up and stays visible for one minute after the last signal, then fades over a few seconds to a faint ghost (about 10% opacity), never fully invisible, so the shape of the brain stays readable when idle; lines and labels belong only to nodes that are really lit. Satellites (flags, patterns, commits, functions, test cases) do go completely after their minute. The Claude node, the "you" node and the four layer outlines are always visible, and with no session connected the view says "waiting for a session".
- Fixed positions, no shape: each node's spot on the layer's flat plane is seeded from its name, chosen once so it doesn't overlap a neighbour, and never moves after that. Files sit in a loose cloud spread wide across the plane with no ring, grid or outline. Tool nodes are packed tightly into a small cluster near the centre (about a third of the plane's radius), in one clump per type (Bash, Grep/Glob, web, MCP and skills).
- Height and gravity: each node starts at a random height within its layer's band, seeded from its name. Gravity moves nodes only up and down, never sideways. Often-used nodes rise slowly toward Claude, never past the top of their band; unused ones sink slowly back to their starting height. Satellites move with their parent.
- Looks: tools are small bright diamonds in a warm colour, files larger soft circles in a cool colour, satellites tiny dots; a legend in the view uses the same shapes and colours.
- Size: the viewer keeps the PR #9 footprint (same prism size, panel widths and fonts) on desktop and iPhone.
- Hover is cheap: mousemove only records the pointer; one grid lookup per animation frame over the visible nodes; the tooltip changes only when the hovered node changes; nothing runs while the mouse is still.
- Labels only on visible nodes: the busiest few always, and the rest on hover or tap. Hover or tap on a visible node shows its last 5 actions.
- Co-use lines join visible nodes touched by one action, and fade with them.
- Error scars: a node where something failed lights up red and stays visible, with a faint red mark, for about 10 minutes. Test case satellites are green for pass and red for fail.
- On iPhone, tools and files share one band, with files as smaller dots and satellites as tiny unlabelled dots.

You layer:
- You-layer nodes follow the same one-minute rule, except open items stay lit until resolved: an unticked todo item, an unanswered question, and an open PR.
- Caps: about 12 screenshots, 30 todo items, 20 prompts, 20 approvals, 10 questions and 10 PRs in a desktop browser, about half that on iPhone, newest kept, older ones folding into "+N".

Paths:
- A light only passes through nodes the action really went through. Never invent a hop for looks.
- Command on a file: Claude → command → its flags → file, then the result returns file → command → Claude. For `python -abc x.py`: Claude → python → -abc → x.py.
- A command with flags but no file: Claude → command → its flags, then back.
- git commit: Claude → git → branch → new commit satellite, with faint lines from the commit to each file it included that has a node.
- Search: Claude → search tool → pattern → each matched file that has a node.
- Direct Read, Edit or Write: Claude → file, passing through the tools layer without stopping.
- Subagents: Claude → subagent hexagon → command → file.
- Web lookups chain as a dim search trail between domain nodes.
- Read → edit: a slower, dimmer line from each file read in the previous 2 minutes to the file Claude edits.
- Error → fix: a red line from a failed command to the file Claude edits before rerunning it, flashing green if the rerun passes.
- Approvals: a wave from the approval node up to Claude when the user answers.
- Questions: a laser from Claude down to the question node when asked, and a wave back up when answered.
- Hop by hop: the light travels one hop at a time and waits about 0.4 seconds at each node, which flashes as it arrives. The line behind it stays faintly lit until the whole path finishes.
- Rotation is slow and stops under the mouse.

## Messages
- User to Claude: each prompt is split into phrase packets of 2 to 5 words, each a wave from that prompt's node up to Claude, staggered. Words are never shown in the prism.
- Claude to user: each finished block of reply text is a laser from Claude down to a random user node, brighter for longer text.
- The transcript side panel is the only place message text is shown.
- Reading a plan file or CLAUDE.md sends a wave up from its "you" node; writing one sends a laser down to it.

## Money and limits
- No money tube or $ pipes. Dollars are a plain counter beside tokens, with a fading "+$0.03", and "of $40" with a budget.
- Context bar: (input_tokens + cache_read_input_tokens + cache_creation_input_tokens) of the latest assistant message, divided by the model's window (1M for ids ending in [1m], or once a session passes 200k; 200k otherwise).
- Cache meter: share of input tokens read from cache, with a flag on a sudden drop.
- 5-hour gauge fills against a ceiling learned from past limit hits; the limit warning only warns and never blocks.

## How to work
- Read README.md and only the files the change needs.
- Run cargo test, check the web viewer with the demo in a desktop-size and an iPhone-size browser window, add new events to the demo, and test against a real session where possible.
- Open a PR and never merge. Take one screenshot at desktop size and one at iPhone size at the end.
- Update the README and this file when a design decision changes.
