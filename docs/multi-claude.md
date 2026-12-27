# Proposal: several live Claudes in one chip

**Status:** the chip's board is still a proposal, nothing of it is built. Since 2.0 the web view does show several Claudes at once (its **fleet**, see the README), and that gave first answers to the questions at the end: one shared picture, sessions of all projects together with their folders kept apart, and numbers instead of names. This page answers for the board: how can the chip show every Claude that is running now, at once, instead of one picked session?

## What you would see

**One motherboard, one socket per Claude.** Every running session gets its own Claude chip on the same board, with its own ring, its own subagents and its own glass tubes. The rooms (shell, files, search, web, ...) stay shared, because they are shared in fact: two Claudes in one repository really do work on the same files and the same shell.

```
        search      coins
   web    ┌───┐ ═══ ┌───┐    shell
          │ 1 │     │ 2 │
          └───┘ ═══ └───┘
  skills   ring      ring    files
                you
```

- **One Claude:** the board looks as it does today.
- **Two to four:** the chips move to 2, 3 or 4 sockets in the middle; the rooms move out a little. The change glides, and a new Claude is set into its socket (the crane that already exists for the lid).
- **Five and more:** the sockets get smaller and take another ring, as subagents do today. Nobody is left out and there is no "+3 more".
- A Claude that ends goes dark, stays for five minutes, then its socket closes.

## How you tell them apart

Colour already means "which layer" on every page, so a session must not get a colour. Each Claude gets a **number and a mark** instead: `1` to `9` on its chip, the same number on its balls (a small notch pattern), on its row in the corner box and on its files. The box in the corner becomes a list of Claudes: `1 claude-brain · editing usage.rs · 12s`, each with its subagents under it.

## What it adds that one session cannot show

- **Two Claudes on one file.** The block gets both numbers, and turns amber if both edit it within 90 seconds. Today that warning exists only for subagents of one session.
- **Who needs you.** The chip that waits for you is lit while the others step back, and one tap goes there.
- **Following one** works as it now does for a subagent: tap a chip, and the other Claudes fade on the board, the map and the lanes.
- **Inside:** each Claude keeps its own hall with its own six screens. The arrows at the top left go from hall to hall, and a tube between the halls shows when one Claude messages another, if the events say so.

## Three ways to do it

| | A · sockets on one board | B · several boards side by side | C · cores in one chip |
|---|---|---|---|
| Picture | one board, a chip per session, shared rooms | a full small board per session | one chip, split into a core per session |
| Shows shared files | yes, the main reason to do it | no | yes |
| Readable on an iPhone | up to 4, then zoom to one | 2 at most | up to 4 |
| Subagents | each ring has its own | each board has its own | crowded: all on one ring |
| Drawing cost | about 1.3 times for 3 sessions (estimate) | about 3 times (estimate) | about 1.2 times (estimate) |
| Work | medium | small | large: the hall must be redrawn |

**I recommend A.** B is a fleet view, which the web page already has. C looks good with two sessions and gets unclear with four.

## How it would be built

1. **Models side by side.** `newModel()`, `build()` and `fork()` already make a model per session, and *compare* already keeps a second one up to date. A `CHIPS` list would hold `{id, M, socket}` for every session that `isOver()` calls alive (the same rule that now moves the view to a live session).
2. **Places instead of the middle.** Claude is now always at `0, 0`. `tubeWay()`, `ringArc()`, `subSpot()`, `drawChip()` and the map would take a socket `{u, v, k}`. This is the largest part, and it can be done first without any visible change.
3. **Shared blocks.** The key of a file becomes its full path, so two sessions in one repository meet on one block; a block keeps its uses per session. Sessions in different repositories get their own quarter of the files district.
4. **Balls and gnomes.** A ball carries its Claude's number. Rooms keep one crew; the card says for which Claude a gnome works.
5. **Numbers.** Tokens, dollars and context stay per session, as `CLAUDE.md` demands: they stand on each chip, and the bar at the top follows the chip you tapped. Only the 5-hour estimate sums them, as today.
6. **Relay.** Nothing new: it already sends every session's events to the page.

## In what order

| Step | What you get | Can be merged alone |
|---|---|---|
| 1 | sockets in the code, still one Claude | yes, looks the same |
| 2 | two to four live chips, shared rooms, numbers, the list in the corner box | yes, the first useful version |
| 3 | both numbers on a shared file and the "two edit one file" warning; following one Claude | yes |
| 4 | the hall of each, five and more sockets, the phone layout | yes |

## What could go wrong

- **Too much at once.** Four Claudes with six subagents each are 28 workers. The answer is following one, with only what waits for you kept bright.
- **Speed on an iPhone.** Only the open hall is ever drawn in full; the boards' still parts are shared. Step 2 would be measured on a phone before step 3.
- **Old habits.** With one session running, nothing may change. The tests that exist would run with one socket and with three.

## Questions for you

1. Sockets on one board (A), or would you rather have small boards side by side (B)?
2. Should sessions of different repositories share one board, or should the board show only those of one repository?
3. Is a number on each Claude enough, or do you want to give them names?
