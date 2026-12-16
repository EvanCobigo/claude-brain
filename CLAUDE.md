# claude-brain: design rules

claude-brain is a read-only live visualizer for Claude Code sessions: a PC terminal view (Rust) and an iPhone viewer (relay/src/viewer.html) fed through the relay. It never steers Claude.

## Always
- Every feature goes in both views. The iPhone version is subtler. Keep the hacker-terminal style.
- Counts are per session (keyed by session_id): tokens, dollars, "+N" gains, cost per prompt and the context bar follow the session being viewed. Only the fleet view, the 5-hour gauge and the limit warning sum across sessions.
- Anything estimated (5-hour gauge, learned limit, limit warning) is labelled as an estimate, and the method is in the README.
- Nothing on screen moves constantly without meaning. Motion means something happened.

## The prism
- Three layers, distinct, each node with a small height offset (about ±15% of the layer gap) seeded from its name so it never jumps.
- Top, Claude's mind: neuron cluster, thinking pulse and timer, subagent hexagon. No other nodes.
- Middle, everything Claude uses: repos, connectors, skills, web, local files (including ones Claude creates), shell commands. A loose constellation, not a ring or shape. Positions seeded from names; often-used nodes drift toward Claude (with a minimum distance), unused ones drift out and dim slightly. Co-use lines link nodes touched by one action. Lights travel through several nodes only when the action really passed through them.
- Bottom, the user: a central "you" node with a small ring of user nodes. Things handed to the user (artifacts, screenshots, files) and things carrying the user's intent (plan file, CLAUDE.md, todo list) live here.
- Rotation is slow and stops under the mouse.

## Messages
- User to Claude: each prompt is split into phrase packets of 2 to 5 words, each a wave from a random user node up to Claude, staggered. Words are never shown in the prism.
- Claude to user: each finished block of reply text is a laser from Claude down to a random user node, brighter for longer text.
- The transcript side panel is the only place message text is shown.

## Money
- No money tube or $ pipes. Dollars are a plain counter beside tokens, with a fading "+$0.03", and "of $40" with a budget.

## How to work
- Read README.md and only the files the change needs.
- Run cargo test and "claude-brain demo", check the phone viewer with the demo, add new events to the demo, and test against a real session where possible.
- Rebuild claude-brain.exe. Open a PR and never merge. Take one screenshot of each view at the end.
- Update the README and this file when a design decision changes.
