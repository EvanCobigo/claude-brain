# claude-brain
**Codex** can send live events to the same office. See the [Windows setup and field-only test](cloud/codex.md).

**The web viewer is the only view going forward.** `relay/src/viewer.html`, fed through the relay, works in a desktop browser and on an iPhone. The PC terminal view and `claude-brain.exe` are frozen: not changed or rebuilt, and the sections below that describe them are the old design. The Rust code is changed only where it collects data for the web viewer (hooks, transcript reading, relay, the demo).

**Eight views, one design.** The switch at the top left (at the bottom on a phone) goes from **web** to **prism**, **brain**, **office**, **board**, **factory**, **rooms** and **walk**. All of them share the same bars, panels, buttons and colours: Claude and its subagents are green, tools amber, files lilac, you are blue, and red is a failure. They show one session, except the office, which shows every one that is running. The first four are drawn by `relay/src/viewer.html`, the last four by `relay/src/chip.html` ([The chip view](#the-chip-view-chip)).

![Web, web in 3D, prism, brain, board, and PR #9's viewer on the same events](screenshots/views-desktop.png)

![The same on an iPhone](screenshots/views-iphone.png)

### Newest

- **Office.** One building for all running sessions, around a square hallway: an office for each Claude and each subagent, a main room for the assistants, rooms for each kind of work, people who arrive through a ceiling hatch and walk to them, your own room on top in the middle, and you can walk through it yourself ([below](#the-office)).
  On foot, tap the minimap or press **M** to choose a room and follow directions. Click a desk stack to read the newest work first. The lab acts out real runs, with reports for failures and optional intercom announcements.
- **Idle pathways.** In the web, the prism and the brain a similar path nearby lights up faintly after something was used ([below](#web-prism-and-brain)).
- **A shorter session menu.** Of the past sessions it keeps only those that cost more than $10, each with its date instead of its id ([below](#the-session-menu)).

![The office from above, the hallway, a hall that goes too far, the context room, the red light after a turn and a computer, next to PR #9's viewer on the same events](screenshots/office-desktop-vs-pr9.png)

![The same on an iPhone-size screen](screenshots/office-iphone-vs-pr9.png)

![Offices per repository from above, a context tank with its session and branch, the door of a wing and a wing from above; right the same on an iPhone-size screen](docs/office-repo.png)

![The library in its four stages, desktop and iPhone side by side](docs/office-library.png)

![Bookmarks, a glowing book and the opened book with its branches, desktop and iPhone side by side](docs/office-books.png)

### New in 2.0

- **Several Claudes in one picture.** **Fleet** in the web now puts every running session into one web ([below](#several-claudes-at-once-fleet)).
- **A new brain.** The brain view shows the shape of a real brain, engraved in fine lines, with whole nerve cells and their connections inside it; nothing of the surface covers a connection ([below](#web-prism-and-brain)).
- **Memory.** Every session the relay remembers, day by day: what was asked, what it cost, which files and commits came out of it ([below](#memory)).
- **Pages open faster.** They used to download all events of every session first. Now they read one short note per session and download only the sessions you look at.
- **On a phone a swarm leaves the picture its room.** Who runs still says what it does; a subagent that has just finished is only its number and a mark.

![Fleet, memory, web and prism of 2.0 next to PR #9's viewer on the same demo sessions](screenshots/v2-desktop-vs-pr9.png)

![Fleet, memory and web on an iPhone-size screen, next to PR #9](screenshots/v2-iphone-vs-pr9.png)

![The new brain, the one before and PR #9 on the same events](screenshots/brain-desktop-vs-pr9.png)

![The same on an iPhone-size screen](screenshots/brain-iphone-vs-pr9.png)

### Web, prism and brain

- **Everything is on the page.** Every prompt, todo, approval, subagent, tool, folder and file has its own node that you can tap. Nothing is folded away or counted as "more"; a full layer takes another column and its nodes get smaller. When it is crowded, names give way to each other and those not in use turn faint, so zoom in or tap to read one. The only limit is a technical one: 3000 nodes a layer, 1200 on a phone.
- **Web** (default) reads from left to right: what you gave, you, Claude, its subagents, the tools, the folders, the files. The **3D** button turns the same layers into planes in space, one behind the other. Drag to turn it; `⟳` stops or starts the slow turn. Turning is inverse in every view but the office seen from above: what is near goes against the hand (drag right and it goes left, drag down and it goes up). Your choice is remembered.
- **Prism** is PR #9's prism: Claude on top, then tools, files and you, in the same places and with the same slow turn, now with the connections below. The sections "Added on top of PR #9", "Spires, …" and "More nodes on the files plane" describe its layers.
- **Brain** is the whole session as one brain. Every node is a nerve cell with a body, a nucleus and branching dendrites, and its axon runs to whatever it really worked with. Each part of the work has its region: files, each kind of tool, subagents, what you said and gave, and Claude's own cells for thinking, the plan, the context and speech in the middle. The files of a folder open like a flower over the cortex outside it. The brain has the shape of a real one, engraved in fine lines, and you look into it from the open side: only its far wall is drawn, always behind the cells and the connections, so nothing of it ever covers a connection. Folds warm up where work is going on. It sways slowly; drag to look from any side, zoom in to see single cells and names. It is drawn with WebGL 2; a connection at work lies in front of the idle ones, so you can follow it from end to end. A device that can't keep up gets a coarser picture, never fewer cells, and a sharper one again when it can; a brain that stands still is drawn only twice a second, and a browser without WebGL 2 gets a flat version of the same. The shape comes from the Colin 27 average brain (© 1993-2009 Louis Collins, McConnell Brain Imaging Centre, Montreal Neurological Institute, McGill University; terms in `relay/LICENSE-brain-mesh.txt`).
- **Connections work like synapses**, in all three. A fibre tapers and ends in a small bulb just short of the next node. A light runs along it for each action, and when it arrives a few grains cross the gap. What is used again and again is **reinforced**: its fibre gets thicker and brighter, and fades back when it isn't used. In the brain it also grows more bulbs. Only what happened makes a fibre.
- **Idle pathways.** A moment after something was used, a similar path close to it lights up faintly: another file of that corner, another tool of that kind. Just after a use one comes about every second, at rest about every three seconds. They run only on fibres that are really there, slower and weaker than a real action, count nowhere, and are off with reduced motion.
- **State** is told by marks and words, never by another hue: a dark centre is a folder or a file that was only read, a full one was edited; a ring closing in is a read, one running out a write, `✕` a failure. `?` shows the key.
- **Zones.** Tools stand together by the work they are used for: Explore, Edit, Test, Build & run, Git, Connect, Web. A node changes zone only when another zone's share is clearly ahead, and at most every 12 s. Tap a zone's name (or keys `1` to `7`) for what runs there now and its last five actions.
- **Subagents act directly**: their light goes from their own node to the tool or file and back. Claude is only touched when it hands over the task and when the answer returns. A finished one keeps its place for 20 s, then fades out of the picture in every view (on the board its chip sinks away); the panels and the Claude scene's finished list keep it, and one that still runs never goes. A background agent ends with its own `SubagentStop`, or with Claude Code's notice that the task ended when that was missed.
- **Moving around**: wheel, pinch, `+` `-` `0` or the buttons to zoom; drag to move the flat web and to turn the others. Tapping a node shows its last five actions and dims everything it has nothing to do with.
- **Diff** lists every changed file under its folder with its added and removed lines. **Fleet** shows every running session: in the web all in one picture, in the prism and the brain side by side.
- **Inside Claude.** Press Claude, a subagent, or a row in Processes: a full-screen page with what Claude does now, its last steps, goal, plan and context, and one lane per agent with its task, current action, a time bar of its calls, files, failures and cost. What the events don't say shows as "unknown". After you approve a permission, the agent reads "waiting for you" until that call ends, because no event marks the approval.
- Shell words (`for`, `do`, `done`, `then`, brackets) are not counted as commands; the command inside a loop or condition is.

### The office

Press **office** (link: `/#v=office`). It is a low-poly office with grey partitions and green carpet, inspired by the series Severance. All running sessions share one building. The lobby opens straight onto a loop with four corners. The tower holds the private elevator, the lift to YOU and your room, **YOU**, above the lobby. Each side has a name. Follow the arrows for the shorter walk to a project, its library or the lobby.

- **Easy to read, easy to hear.** Times are 12-hour local time (6:48 PM). The directory across from the lift lists each project once, nearest first in each direction. Corner signs point along the shorter route. Turning pages is quiet, and assistants, the accountant and messengers are quieter than Claude and the subagents.
- **Each subagent's room looks its own way** (shelves, plants, lamps, pictures, small things), for as long as it has the room, with a hint of its kind: one that explores has more books. None of it counts anything.
- **One office for each repository.** All sessions in a repository share it, one after the other and at the same time. A repository is known by itself (its remote address without any user name or password, else its first commit), not by its folder, so copies and worktrees share an office; a folder without a repository has one of its own. The relay keeps the books, commits and history. When the last session ends, the shared rooms stay for ten minutes and until everyone inside has left. They reopen with the same contents.
- **A wing for each running session**, with the project above its door and the branch beneath it: a main room, the rooms for searches, tests and calls, **Claude's own office** at the far end with its cash register, and a closed office with a door for every subagent. Two sessions on one branch have a wing each. When a session ends, its people leave through the trapdoor and the wing closes (never while you stand in it); the next session can have it.
- **Each project** has a corridor off the square loop with its own library, archive, break room and **context room** for limits.
- **The hallway fits the offices in use.** Session wings open off the project corridor. Relay numbers decide the order around the loop. Missing numbers take no space. When a room grows or a project comes or goes, the loop can change size and offices can turn a corner. The people and things inside turn with them, including your view. Changes are grouped at least 30 seconds apart.
- **The main room** has desks for the accountant, messenger and up to twelve employees. Eight employees stay on duty by default. Only real tasks send them on errands.
- **Size.** There are always a few offices for subagents, and four more whenever they are needed, further back. The rooms at the sides get deeper with what was done there, in steps of 40 cm, at most 1.6 m: the print room with searches (8), the test lab with test runs (8), the archive with commits (4) and the phones with calls (4). The library and the archive grow with the whole office. The same session always gives the same wing, and when it grows, the furniture keeps its place relative to the room.
- **The library grows in stages.** It begins as one modest room. At 150, 600 and 1,500 books, or sooner when 88 % of its shelf boards are taken, it becomes a longer room, then gets a second floor with galleries and stairs, then a great hall. If you are there you see a wall slide back; with reduced motion, or when the page is opened later, the stage is simply there. It keeps its size. The loop makes space for the new shelves when they arrive. Shelves are sorted by folder: a folder owns half boards, a new one starts in the emptiest bay and a full one goes on beside it. A book's place depends only on the books before it, so it never changes. Click the card index on the first table for the **catalogue**: every book by folder with its shelf, a search, and **show me**, which lights the way to the book.
- **The break room grows the same way.** Its measure is the most subagents the office's running sessions had at one time, since all of them may rest there. With more than 9, 15 and 21 its end wall slides back by 2.6 m and there are 6 more seats, up to 27 ([smallest and largest, desktop and iPhone](docs/office-breakroom.png)). The relay remembers it, so it never shrinks.
- **One book for each file, shared by every session of the repository.** Opened, it lists which session read or changed the file, when, on which branch and by how many lines; never what stands in the file. Each branch that changed it adds a bookmark with a letter, an end (straight, pointed, notched) and a shade of its own, and the buttons in the book switch between the branches.
- **A soft, steady glow means a possible conflict**: two running sessions changed the same file on different branches. The book names both and what each changed (lines, functions, time). "Possible", because nobody has checked whether the changes really collide. The glow stops only on evidence: one of the two sessions ends, or git, asked by the hook after the last change, says that one branch holds the other's commits, that the change is in the default branch (also as a squash), that the file is the same there again (reverted or restored), or that the file or the branch was deleted. A new change starts it again. A list of files git had to cut short proves nothing, and with an older hook only the end of a session stops the glow.
- **A room for each kind of work.** Library, print room and test lab are on the left as you come in, archive, phones and break room on the right, each with a wide doorway and a window onto the main room. Whoever makes a call walks to its room:

| Room | What brings somebody there | What you can count |
|---|---|---|
| Library | reading a file: that very book is taken from its place, and a gap stays until it is back | a lilac book for each file the session read, edited or named in a command, brighter once edited |
| Print room | searching (Grep, Glob, `rg`, `find`, `ls`) | a sheet for each search |
| Test lab | running tests | a lamp for each of the last runs, green or red |
| Archive | git: a drawer is pulled out, the folder put in or taken out | a folder for each commit, in one of 36 drawers |
| Phones | web and connectors | a plug for each call |
| Own desk | edits, commands, thinking | typing, a hand at the chin, hands in the lap |
| Break room | whoever has nothing to do and may be called again; never before the work is finished | |
| Context room | nobody: the tank in it is a gauge | the tokens the session's context holds now |

- **The context room** has a glass tank for each running session of the repository, each with the session and its branch on a label, holding up to 1 million tokens. When another session starts the pipe splits and its tank unfolds and fills; when one ends its tank runs dry and folds away. A tank's level is what its session's context really holds now, the same number as in the top bar. When the session compacts, a press squeezes the substance together, and it settles at the new, lower level as soon as Claude's next answer gives the number. Until then, and before the first answer, the glass is clouded and the tank says *not known*. Click or tap it for the exact number, its share of the model's window, and every compaction with before and after.
- **Errands.** Claude hands most of its calls on. For every one, also a background command, an employee goes to the room for it, stays until it is over and lays a sheet on Claude's desk. There are at most twelve of them in an office; further calls wait for one who is free. Subagents, the accountant and messengers don't count. Claude calls whoever it gives something to do: a telephone rings at a desk, a pager buzzes anywhere else. An errand is called by its command's name alone ("npm test", "sed app.css").
- **Between errands.** Four times in five an employee goes back to the own desk, else to the break room for 15 minutes; a new errand ends a break. At the desk they type in soft bursts. That typing stands for nothing and is counted nowhere.
- **The accountant** fetches the files Claude reads: the very book from its place in the library, a look into it, then on to Claude's desk. What Claude is done with is carried back to its place.
- **The boss's desk.** Papers, books and prompt boxes wait on the desk and the boss picks them up in arrival order while seated. The chair rolls right for calls and returns to the keyboard afterward.
- **Claude gets up itself** only for what matters: an edit (it takes the file from the library), a commit, a push, something that failed, and a parcel for you. Otherwise it reads what lies on its desk, several sheets at once if several came, crumples them and throws them into the bin beside the desk.
- **Typing.** Each key lights a patch of decorative digits. Click for the terminal, use the bottom keys or arrows and Enter, and press C for the catalogue. Claude plugs each prompt into the wall in order. The PBR switch controls reflections on floors and context tanks.
- **At the desk.** Whoever gets up turns out with the chair, stands up and walks round the desk, and sits down the same way.
- **Coming and going.** Watch from the rail of the private elevator. New arrivals land on the platform. After three idle minutes, extra staff return for the bell and the trapdoor. Stopped or failed subagents leave too. Finished subagents stay available until the session ends. Reduced motion skips the falls.
- In walk mode, someone passing you may turn their head and watch you for a few seconds.
- **Nobody is missing.** Every running subagent the other views show is in the office too, also after a session ended and was resumed, in the background, nested, or when one long command gives no sign of life (up to an hour).
- **Safety.** Lights never flash three times a second, whatever happens at once, and the red at the end of a turn is a steady glow. With reduced motion nothing shakes, flickers or falls and no wall opens.
- **Fissures.** Very rarely, once in about 200 arrivals, somebody comes through a wall instead: it splits open, all lights dip a few times, and it closes without a trace. `/#v=office&rift` makes the next arrival come that way, `/#v=office&rift=now` opens one at once.
- **Simulator.** `/#v=office&sim` plays a made-up ultracode run (5, 16, 60 or 200 subagents; 1x, 5x, 20x) under a panel marked SIMULATED: no relay, no key, no real session, no notification, nothing learned.
- **When Claude finishes a turn**, its offices turn a steady red for two seconds, its clocks run 230 times faster, its ceiling shakes and a little dust falls. Then everything is as before. Not for subagents, and never twice on top of each other.
- **Certificates.** When a subagent finishes its task, it is recognised: a small framed Certificate of Completion, or one balloon. It takes a few seconds, then goes back into its pocket. There is never more than one at a time in an office, so when many finish together most get nothing.
- **Talking to people.** Click or tap anybody and they tell you, very politely, what they are doing right now and what the goal is. Both come from the session's events; only the manners are theirs.
- **Parcels.** Subagents bring green task boxes. The chute sends one box at a time to the oldest prompt with a messenger ready. During busy spells extra messengers help across long wings. Claude picks up the first blue box and the messenger brings the rest to Claude's desk. Finished work is carried to the lift: the lift dings, goes up one floor and brings it to **YOU**, your own room: a large one with a desk, a window over the hills, easy chairs, a table, a model of the building and shelves, all free to walk round. A parcel lies on its shelves for every turn that was answered and every subagent that finished.
- **Lift to YOU.** Ride through the tower in a continuously lit cabin with sliding doors, a floor display and a handrail.
- **Walk.** Press **walk** and you are in the lobby, before the lift to YOU. `W A S D` or the arrows walk, `Q` `E` turn, shift is faster, drag looks round, click (or `F`, Enter) uses what you point at, Esc leads back. On a phone there is a pad for walking, a finger looks round and a tap uses. Signs in the lobby, in the hallway and over every door say where each way leads; the line at the top says where you are. Step into the lift and it takes you up to YOU.
- **Sitting.** On foot you can sit in any chair nobody sits in, and get up again by walking. If somebody needs yours, they tap you on the shoulder and wait beside you; their work goes on meanwhile.
- **Halls that go too far.** On foot, a few side corridors lead off the lobby and the hallway into the dark, lined with identical doors. They are scenery: their doors never open, no sign points to them, and turning round always brings you back quickly.
- **Strange spaces.** A long window looks onto a cubicle floor, and plain openings off the far leg of the loop lead to a few side rooms. The map keeps your arrow at the door you came in by. Turn the spaces off under Office settings. With Reduced motion, the workers behind the window stay still.
- **Full screen.** The **full screen** button walks on the whole screen. With a mouse it takes the mouse: moving it turns your head, a small cross marks the middle, a click uses what is behind it. Esc gives the mouse back, a click on nothing takes it again, and a second Esc (or the ×) leaves the whole screen. In browsers that can't hold back Esc, the first one leaves at once. On an iPhone the pad and the finger stay; where Safari gives a page no full screen, the office fills the page instead, without the bars of the viewer.
- **Light.** On foot only the hallway panels come on ahead of you and go out behind you, and the light hum grows stronger right under a lit panel; rooms where somebody is working stay lit. Each room keeps its own shade of light when the building changes. The panels drift slowly, with faint grain and soft shadows where walls, floors and furniture meet. Now and then, every half minute to minute and a half, one lamp near you stutters for less than a second. Signs, screens and lamps keep their light. From above it stays bright. With reduced motion there is no flicker and no grain.
- **Interior detail.** Surfaces keep the original low-detail look. PBR gives bare floors a soft reflection of the ceiling lights. Under Graphics, Full adds office furnishings, Low leaves out extra clutter and Off restores the exterior views. iPhones start on Low.
- **Office details.** Change Clutter or switch off Clocks disagree under Office. Only wall clocks lose time. The two-tab stationery and locked service fixtures carry no session information.
- **Camera look.** Under Graphics, Recording starts on. It softens the contrast and takes about two seconds to settle as you walk into the light. Choose Clean to remove the camera treatment or Surveillance for a faint 540-line picture on foot. Adjust camera strength, room light temperature and lamp drift separately. Low skips surveillance sampling and drift.
- **Halos.** Lamps, screens and lit signs have a soft halo; their words stay sharp. A phone gets a cheaper version, and a device that can't keep up gets fewer pixels first, then no halos, and at last no bulge.
- **Sign lights.** A small light flashes now and then on the signs of every Claude at work. One that waits has none. With reduced motion it burns steadily.
- **The building at rest.** Under Sound you can adjust ventilation, light hum and office music separately. On foot, listen for soft piano, synth and bass in halls and the break room. The music fades out for 3 to 12 minutes between sets and steps back for announcements.
- **Sound.** Keyboards, the copier, drawers, doors, telephones, footsteps (carpet and hard floor sound different), the cash register and the lift, louder the nearer you are, duller behind a wall, with an echo that changes as you walk between rooms. Claude's own typing is the loudest; everybody else types at less than half of that. Everything is computed in the page, most sounds in several versions, and the same one never comes twice in a row. They start after your first tap or key press, because browsers ask for one, and the **sound** button turns them off.
- **From above:** drag to the side and the picture turns with your hand round one fixed upright line; its tilt and size stay as they are. Tap an office to go to it (its session becomes the one in the panels), tap a person to follow them and see their last five actions, tap outside to go back. `1` to `9` go to the running sessions by number.
- **The card of an office or a subagent** has a button with a count for its files, searches, tests, commits, calls out, commands, subagents, cost and steps. Press one and its list opens in the card, with filters by state and by whom. Each row unfolds: the whole command, path or address, who made the call, when, how long it took and how it ended. From there you get on to the file's book, the commit's folder or the agent. Esc or the back button goes one step back, × closes. Text fed into a command with `<<` is left out, because it is a file's content.

#### Menu and computers

Open **settings** in the office toolbar. Use Up and Down to pick a line and Less and More to change it. Changes apply immediately and are saved on this device. Reset group restores its defaults.

In the office the menu and the panels look like the office: green enamel for what you steer with, printed forms for what you read. A computer opens as an old terminal: the keys `1` to `9` and `0` (or a tap) turn its pages (status, files, searches, tests, commits, calls, commands, subagents, cost, steps), Esc goes back. Books, folders, the printer, the register and the tank each open in a form of their own.

#### The cash register

An old cash register stands beside the desk in each Claude's office. Its window and the page in it show what the session had cost when the page was printed; the popup has the cost right now. When the cost has gone up by a cent or more, it rings softly, tears off the old page, which flies away, and prints a new one with the new total and what was added.

- **It is an estimate**, and the register, its page and its popup say so: the tokens of every model call the session reports, times the list price of the model (input, output, cache read, cache write). It is the same number as in the top bar.
- **One page at a time**, at most one a minute in the whole office, over all sessions together. What is spent in between is added to the next ring: then every register that has something to print does so, and only one is heard.
- What was spent before you opened the office is simply there; nothing rings for it. With reduced motion the page just changes.

#### Things to use

What you can use lights up a little and gets a short hint ("click · cash register: $5.20, estimate") when you point at it with the mouse, the cross or, on a phone, when you stand before it. On foot it must be within about three metres; from above, go to an office first. A popup grows out of the thing and is kept up to date while it is open. Esc, × or a tap beside it closes it. In full screen the mouse is free while you read and taken again afterwards.

| Thing | What it shows |
|---|---|
| Book (library, a subagent's shelf) | its file: name, folder, what kind of file it is by its name, how often it was read and edited, by whom, lines added and removed, functions touched, last actions |
| Screen, or the wall in the boss room | what that Claude or subagent does right now: goal or task, current tool, the file or command, for how long, and its steps, the newest first |
| Machines in the print room | all searches; the machine prints a sheet |
| Board in the test lab | all test runs and how they ended |
| Drawer in the archive | it slides open; the commits in it with their files, or that it is empty and which drawers are not |
| Folder in an open drawer | one commit with its files |
| Telephones | the calls to the web and to connectors |
| Cash register | the cost, tokens, cost per prompt, who spent it and on what (a rougher estimate), the pages printed since you opened the office |
| Tank in the context room | how much context the session holds, its share of the window, every compaction |
| Lift | a choice of where to go: YOU, the lobby, any office |

The popups show only what the events hold: names, paths, commands, counts, commit titles, the goal line. Never what a file contains, and never the words of a reply.

People really hold what they carry: a hand closes on a paper before it moves, and whoever brings one hands it to Claude, who stands up to take it.

People walk a little behind the events and skip what is over before they would get there. The building, the furniture, the light and the walk itself are only the place. Of what was said, only the goal line (the first 140 characters of a prompt) stands there. The office is always live, so it has no replay slider. With reduced motion nobody walks: people simply are where their work is, and popups open at once. Without WebGL 2 it is drawn plainer, only from above.

#### Speed

- **What stands still is laid down once** on the graphics card: rooms, furniture, shelves, light. A picture only makes anew what moves, in about a dozen calls, and on foot it leaves out what the walls hide.
- **Pace.** Up to 60 pictures a second while something moves, four a second when nothing does, none in a hidden tab. A slow graphics card gets fewer pixels first, then loses the halos; nothing is ever left out.
- **New events are read a few ms at a time** between the pictures, and a new office is built behind the picture and appears when it is finished. The panels write only the tab you see.
- **The speed button** (in the row under the picture) opens a small panel: pictures a second, ms for each, the name of the graphics card, and what caused the last drop.
- **Drawing without the graphics card.** If the browser draws with software only, the office says so. In Chrome and Edge: Settings, System, "Use graphics acceleration when available". The page asks for the high-performance card; on a Windows computer with two, the system decides (Settings, System, Display, Graphics: set the browser to High performance).
- **Measuring** (in `relay/`): `node bench/office.mjs` (a picture, from above and on foot), `bench/long.mjs` (many minutes with events), `bench/ui.mjs` (opening menus, panels and lists), `bench/same.mjs` (is every picture still the same as another version's?). They use a test browser that draws with software: compare versions with each other, not with your screen.

### The session menu

The menu in the top bar lists the sessions that run, those that wait for you, the one you are looking at, and past sessions that cost **more than $10**. Each line has the date and time of its last event, its cost and its goal (its project on the board). The board's menu and its compare list follow the same rule. Past sessions are there for as long as the relay keeps their events (7 days); the [memory](#memory) still lists every session, whatever it cost. Costs are worked out from tokens at list prices. The limit is `LIST_USD` in the `OPENING` block of `viewer.html` and `chip.html`.

### Several Claudes at once (fleet)

Press **fleet** in the web, flat or in 3D (link: `/#v=fleet`).

- **Each Claude is a node with a number**, kept for as long as it runs. Beside it stand its goal line, what it does now, its project and its cost. Its subagents are `1.1`, `1.2` and so on.
- **What they share is one node.** A tool is one node by its name, a file by its project and path; the numbers after a name say who used it. With more than one project running, folder names carry the project.
- **Two rings and "1 and 2 both edit this"** mark a file that two Claudes edited within 90 seconds of each other. The mark goes 90 seconds after the later edit. It says what happened, not that the edits clash.
- Between two turns a Claude says "your turn"; "waiting on you" means a permission or a question is open.
- Tap a Claude or a subagent to open its session. Tap a file, a tool or a folder for its last five actions by all of them.
- What you gave (prompts, todos, approvals) stays in each session's own web. A project is the name of the session's folder, so two different folders with the same name count as one.
- A session counts as running when it sent an event in the last 10 minutes. The chip's board still shows one session; [docs/multi-claude.md](docs/multi-claude.md) is the proposal for it.

### Memory

Press **memory** (link: `/#v=memory`).

- **Days**: the cost of each day as a bar. Tap a day to see only its sessions; the list above picks one project.
- **Sessions**: per session what was asked, its cost, time, files, commits, pull requests and test runs. Its button opens it in the web as long as its events are still there.
- **Files**: which files were edited most, and in which sessions. The search looks through goal lines, files, commits and branches.
- **What is kept.** The relay writes one short note per session: goal lines (the first 140 characters of each prompt), file paths with their line counts, commit titles, pull request titles, the branch, the model, tool counts and token use. No replies, no file contents, no commands.
- **For how long.** Notes are kept for 400 days after the session's last event, much longer than the events (7 days). Set the variable `MEMORY_DAYS` on the worker to change that; `0` keeps a note only as long as its events. Sessions whose events were gone before 2.0 have no note.
- Costs are worked out from tokens at list prices, like everywhere else here. If you pay by subscription they are not your bill. Opening the memory adds sessions and days together; every other number stays per session.

### How the pages open

`/sessions` answers with a short head per session, and the page asks `/events` only for the session it shows and the ones that run. The rest is downloaded when you open it. On a made-up week of 40 sessions and 40,000 events, over a simulated 20 Mbit/s line, the web opened in 0.6 s instead of 2.3 s and the board in 1.3 s instead of 7.7 s (0.3 MB instead of 8 to 12 MB). The first call after the update reads the old events once, in steps, to write their notes.

Try it without Claude or Cloudflare:

```
cd relay && node dev-relay.mjs 8787                       # a local relay; open http://127.0.0.1:8787/#key=x
claude-brain demo-feed http://127.0.0.1:8787 --key x --speed 6   # the scripted demo with every node type below
claude-brain demo-feed http://127.0.0.1:8787 --key x --ultracode   # adds an ultracode session: a coordinator and a swarm of 16 parallel subagents
cd relay && node demo-more.mjs month                      # six weeks of finished sessions, for the memory
cd relay && node demo-more.mjs three                      # three Claudes at once, two of them in one project, for the fleet
cd relay && npm test                                      # tests of the viewer's logic (Node 20+, no dependencies)
```
`node dev-relay.mjs 8787 old=path/to/other-viewer.html` also serves another viewer file at `/old`, to compare versions on the same events.

## The chip view (`/chip`)

![The chip view: the hall while Claude thinks, the bank with its vault open, and the board with the live hexagon](screenshots/chip-3d-desktop.png)

![Before and after: the hall and the board](screenshots/chip-hall-desktop.png)

`relay/src/chip.html` shows the same session as an isometric circuit board: Claude is the raised chip in the middle, districts around it hold one block per file or tool, and every action is a streak of light along a trace. Colours mean the same as in the other views. Code map and decisions: [docs/chip-handoff.md](docs/chip-handoff.md).

- **Nothing is left out.** Every file and tool has a block; a full district divides itself more finely.
- **Subagents.** Each has a numbered chip with a sign: kind, task and what it does now. Its signals go straight from its chip to the block it uses. The **agents** tab begins with lanes: one line an agent on one clock, its calls as blocks in the colour of their room, a thin line from whoever started it. Below them every agent has a card, in this order: needs you, looks stuck, Claude, working, no news, finished. Tap an agent (lane or card) to **follow** it: the others step back on the board, on the map and in the lanes until you tap it again.
- **The box in the corner** (upper right; on a phone at the top of the board and at the bottom of a room) says in every view what goes on. Its left half is a **map of the whole chip**, turned as you turned the board: the rooms where they stand, Claude in the middle, subagents by number. A dashed line runs from whoever has a call running to its room, a white dot with a tail is a ball or truck under way, and a ring marks where it will arrive; a thin frame is the part your window shows, and a tap goes there. On the right: the goal, the last thing done, how long Claude has thought, then who does what, with a timer.
- **"Looks stuck" is a guess**: the same call with the same outcome 4 times in 15 minutes with nothing changed in between, or 5 minutes of silence in the middle of a task (15 while a call runs, never while it waits for you). Two agents editing one file within 90 s get a "same file" warning.
- **Rooms.** On the board each is a small closed house whose windows light up while it works. Zoom in, tap it or pick it from **rooms** in the bar, and it opens full screen: Claude's hall, engine room (shell), observatory (search), harbour (web), exchange (connectors), library (skills), records hall (files), front office (you), coin room (tokens), and a workshop in every subagent's chip with its task and last steps on the wall. The workers are small, very serious gnomes, solid from every side; you only meet them inside (on the board there are just the drivers of the trucks). Every job one does comes from a real event; without one nobody sits about, but does a chore (sweeps, oils, dusts, checks a gauge), which the card calls a chore and which is never counted. While Claude thinks, the whole crew of the hall works at the engine and the stations. Prompt and reply words never appear there.
- **The gnomes' movements.** Their feet stay planted as they walk, heavy loads make them waddle, and every job has its own motion: three hammer blows and a look at the work, a stamp that is inked first, a page turned under the reader's hand. Sparks, presses and pages follow the hands. Chores between jobs never mean a call. With reduced motion set they stand still.
- **Claude's chip and hall.** The chip sits in a socket with a spring contact in every slot; its lid is cut into teeth, channels and an island, and the channels glow brighter while Claude thinks. Inside, cables run through trenches under a walkable grating from the engine to every station, and a cable carries light only while its station works.
- **The screens in the hall.** Six on the two far walls, whichever way you turn: **goal** (one short line of your last request and the todo list; "ok, go on" keeps the goal before it), **now**, **just did**, **thinking** (this turn, the session, the longest, thinking tokens, a bar for each of the last twenty thoughts), **context** (how full, over time, cache, cost) and **this turn** beside the one before. Tap one to read it whole. A *thought* is the time from a prompt or a result to Claude's next step, so it includes the time the model needs to answer; waits of over an hour are left out. Small screens at the stations show their last jobs.
- **Claude's cylinder.** Every ball goes through the glass cylinder in the middle of the hall, by way of the floor. An answer is let go over a horn, which sucks it in; it slides down a chute that dips into the floor, pops up inside the glass through an iris that opens for it, and slowly melts into the mixture, where a thread of its colour winds upwards for a few seconds (one for each of the last three; blue is your prompt). A call gathers in the mixture, sinks through the floor and rolls down a gutter to a tube hand. The mixture whirls while Claude thinks and rises with the time of the thought: the two brass hoops round the glass mark 10 seconds and 1 minute, its highest level. The ring of ticks on the lid counts the seconds, white on the second lap, and the lamps round the foot light in the colour of each answer that comes in. Tube hands take balls two at a time and lay them on a rail, and a piston pushes them into the tube. Your prompt comes as packages, one for each phrase packet of the web view; they go from the truck to the belt three at a time and drop into a press that turns them into signals.

  ![Claude's cylinder before and after, on a desktop](screenshots/chip-chamber-desktop.png)

- **It goes where something happens.** When the session you look at has ended or gone quiet and another is at work, the web view and the chip move to that one; the chip says so and has a *back* button. A session you picked yourself is kept while you are looking round in it, while it waits for you, and for ten minutes in the middle of a turn.
- **The whip.** Tap a worker in the hall, a room or a workshop (or, on foot, the one in front of you, `E`): a rope cracks over them, they jump, run a round with their arms in the air, come back and work up to three times as fast for a while. Whoever stands near jumps too. A job they had goes on where it was. It is only a toy in the picture: Claude and your session notice nothing. No card opens; the **crew** tab says what each worker does. With reduced motion there is no rope, jump or run, only the hurry.
- **Houses.** Every room looks from outside like what is inside it: the observatory's great telescope sticks out of a dome and turns with the one in the room, the coin room is a bank with columns and a large $ coin, the harbour has its lighthouse and dish, the exchange its telephone, the engine room a saw-tooth roof, the generator's chimney and the top of its great wheel, the library a gable of books, the records hall is a filing cabinet, and your office has a garage for the trucks. Seen from far away the houses are drawn larger; as you come closer they shrink to the true size of the room.
- **Engine room and observatory.** Every shell command gets its own steam engine, in two ranks; when more than six run at once, more engines are set up and all stand closer together, so none waits. A belt goes from each engine up to one shaft that turns the great wheel, faster the more commands run. The gauge of an engine shows how long its command has been running (on a scale that slows down), its plate the command; one that failed turns red and has thrown its belt. Background commands have a fan each. The wall lists every running command with its time, the tokens written a second (an average over the last minute), what has just come in, how the last commands ended and which took longest. In the observatory all files of the session float in space; for a search the telescopes look for the matching ones, and their light bends down into a collector.
- **Slow chains.** Several balls on the same way within a moment travel in one glass capsule marked ×N.
- **Signals.** Work travels between Claude and the rooms as little balls in glass tubes, coloured by what they carry; errors are red. At the chip a small machine turns a ball into a wave that runs into the reactor, and an order into a ball on its way out. No ball starts by itself: a tube hand takes it out of the machine's funnel, carries it to the socket and puts it into the tube, and takes the answer out at the other end. Only messages between you and Claude go by road, as small trucks, one for each phrase of 2 to 5 words; in the hall the parcels run on belts to the loading bay where that same road begins. **?** opens the legend.
- **Coin room.** A bank. The tokens of each step come out of the tube, are struck at the hand press, weighed, tied into a bag, and when bags wait the vault guard unlocks the round door, pulls it open, takes them in and locks it again; the teller books the dollars. The boxes on the vault's wall show each room's share. It also has the session's token total, its dollars, and a chart of tokens per hour. The total and the times are exact. Which room a spike came from is an **estimate**: the events say how many tokens a message used, not what for, so each message's tokens are split evenly over the rooms Claude called since the message before (Claude's hall when it called none).
- **Walk.** Walk around as a visitor and see it through your own eyes: `W A S D` to walk, drag or the arrow keys to look round, `E` to use a door or look at what is in front of you, `T` to ride to another room through the inside of the glass tubes, `Esc` to stop. A click or tap on the floor or a house walks there. On a phone: the stick, a finger to look, and the buttons. It only looks; nothing in there steers Claude.
- **Name tags** (⚙): None (the default), Partial (only what is in use, waits for you or failed) or Full (every name), remembered on each device, for the board, the hall and the rooms. A tap on a machine, a drone or a hologram tells what it is.
- **More settings** (⚙), each remembered on the device except sound: Movement (Auto follows the device's reduced motion setting, Calm, Full), what finished drones do (Fly off or Stay), the words in the mixture, the task screens over machines, a soft glow round whatever gives light (screens, lamps, holograms; never at low detail), sound, turning slowly, the corner box, going to the session at work, and a budget shown beside the cost (shared with the web view; it stops nothing). *Reset the choices* brings back the defaults and keeps the budget and the repository.
- **Machines that say it themselves.** Every machine at work carries a small screen with its task, its time and how it ended; a fan's sign names the command running in the background. In Claude's cylinder single verbs drift in the mixture: what Claude does now, what you asked for (the verbs of the goal line, in blue) and, fainter, what it did just before. A light under the floor grating shows which station a call went to.
- **Watchtower.** A tower with a large magnifying glass in the middle of the files, in their colour. Its floodlight shines through the lens on every file being read or written, and the glass turns to the newest one; during a search it sweeps over all of them.
- **Detail** (⚙): Auto, Low, Medium or High, remembered on each device. It sets the drawing cost: how round and fine shapes are, pins, idle motion, whether walk mode shows the tube ride. It never hides anything. Auto follows how smoothly the page runs. With reduced motion set on the device, or Movement on Calm, tubes, trucks, waves and idle motion are calmed too.
- **Files on GitHub.** Tapping a file opens it on GitHub when the repository is known: from a `git push` or `git remote -v` in the session, from a pull request, or typed in under ⚙. Files outside the project, files not pushed yet and unknown repositories get no link, and the card says why. The link shows the pushed version, not the latest edits.
- **The factory**: commits wait on a freight train until you push, tests light a rack of lamps, the crew acts out what Claude does and a gnome of light does the same for each subagent: projected by its drone, it takes the task from Claude, works each call at its station beside the crew, brings the result to its drone (a changed file to its shelf), and at the end hands the answer in at Claude's cylinder and fades (the plate over its hat says the task and what it does now; with more than eight subagents only the number). Then the drone floats off; after two quiet minutes it waits dark on the rack, a bell rings while Claude waits for you, and the **crew** tab shows each worker and a shift report. Sound is off by default.
- **Replay**: the timeline at the bottom; drag it or press play. Pauses are shortened to 2 minutes.
- **Compare**: two sessions side by side, counted by the same code as the board. The difference is B compared with A; neither is called better, since different tasks can't be ranked this way. Unknown values are "—". Working time is the time inside turns; waiting time is an estimate, because a wait only ends when the allowed call returns.
- **5-hour gauge and limit warning**: estimates, by the same method as the prism, sharing its learned limit.
- **Alerts**: push notifications on an iPhone or a desktop, sent by the relay even when no page is open, when Claude waits for you, three tool calls fail in a row, a usage limit is hit or, if you turn it on, a turn ends. A push holds only a fixed sentence and the session id. On an iPhone (iOS 16.4 or later): open `/chip` in Safari, Share, *Add to Home Screen*, open it from there, enter the read key once, then *panels*, *alerts*, *turn on alerts*. Permission alerts need the `Notification`, `PermissionRequest` and `PermissionDenied` hooks: run `claude-brain install-cloud` again in repos set up before. The optional worker variable `PUSH_SUBJECT` sets the contact address that push services see (by default a neutral one).

## Factory prototypes (experimental, `relay/src/factory/`)

Five small, deliberately limited sketches of a different picture: instead of the node web, Claude's work runs a little factory that builds a computer. They share one feed (`feed.js`: a built-in demo session, or the relay's live events with `#key=…`) and the same colours (cyan read, amber write, blue prompts, pink replies). They don't touch `viewer.html`.

- **A · assembly line**: tool stations stamp parts onto a conveyor; an arm flings them into a pixel computer printed bottom-up, which boots, prints the reply packets and rolls off.
- **B · pipe works**: Claude is a boiler; droplets run through pipes to tool machines, fill a flask per file and paint scanlines on a pixel CRT.
- **C · pixel swarm**: Claude keeps a beat; each action sends a conga line of dancers that settle into a computer silhouette and bob as a wave; when it is full it boots in a rainbow and bursts.
- **D · pick & place**: a laptop from above; a gantry picks parts from tool reels and places a chip per file on the motherboard around the Claude CPU, joined by copper traces.
- **E · chip** (from a reference picture): an isometric circuit board in deep blue; Claude is the raised glowing chip with four bus lanes; districts around it (files, shell, search, web, connectors, skills, you) hold a small block per name or file, each joined to the chip by its own right-angled trace. Each action is a streak of light out along the trace and a fainter one back; a command on a file runs chip → command → file and back; prompts stream in from you, reply packets out to you in pink; faint gold streaks wander the other traces.

```
cd relay && node dev-relay.mjs 8787      # then open http://127.0.0.1:8787/factory/  (all five side by side)
```
Each page also opens straight from disk (demo only), `?speed=4` speeds the demo up, and `#key=x` on the dev relay plays live events.

## Added on top of PR #9

This is the history of the prism. Its layers and paths still hold; colours, straight lines, diamonds and the `+N` limits named here were replaced by the shared design above.

- **Tools and files as separate layers.** PR #9's middle layer is now two planes: **tools** above (shell command names, web domains, connectors, skills, repos, git branches) as small bright warm **diamonds** packed into small clumps near the centre, one clump per type (Bash, Grep/Glob, web, MCP and skills); **files** below as soft cool **circles** (a third smaller than at first, still bigger than a diamond with their halo), spread all around the layer with some randomness and drifting as before; tools are also spread evenly up and down their plane. Nodes fade much less: the dimmest keeps about half its brightness. A legend in the view shows the same shapes. Up to 300 nodes each on a desktop and 120 on an iPhone, then `+N`. Read/Edit/Write make no tool node (they go straight to the file), so they have no clump of their own.
- **Flag satellites.** Each shell command's flags are tiny satellites around its node, as written (`-abc` is one, `--name=value` gives `--name`, never the value). `python -abc x.py` lights Claude → `python` → `-abc` → `x.py` and back through the same nodes; one light per flag; a command with flags but no file goes Claude → command → flag and back.
- **Function, test case and commit satellites.** The functions an edit changed (found from `fn`, `def`, `function`, `func` and arrow functions in the edit) and, in a test file, its test cases (`#[test]`, `def test_`, `it("…")`, `func TestX`) hang on their file; test cases turn green or red from the next test run's output (cargo, pytest, jest, go) and the result returns test case → file → command → Claude. Each `git commit` adds the branch as a tool node and the commit (short hash and the first words of its message) as a satellite of it, with faint lines to the files it included (those staged with `git add`, or edited since the last commit for `-a` or when nothing is staged: a best guess). The path is Claude → `git` → branch → commit. Satellites appear with PR #9's timing for search-pattern satellites and never fade out. **Satellite groups:** a file or folder node holds up to 10 satellites and a tool node 5; further ones hang on an overflow node chained to it (10 or 5 more each, and so on), so nothing folds into `+N`.
- **Hop delay.** A light waits 0.1 s at every node (one constant, `HOP_DELAY`), which pulses as it arrives. Every signal travels along a straight line. A connection a light has passed blinks bright for 0.15 s, then fades out over about 6 s; each line runs from one end node's colour to the other's through hue (e.g. blue → purple → orange), never through grey. Your prompts go from their prompt node through "you" up to Claude. Each kind of node has its own area of its layer (tools by type, files by folder, you-layer nodes by kind), scattered inside it.
- **New you nodes**, among PR #9's ring and handed-over nodes without moving them: each **todo item** (dim when added, lit when Claude starts it, a laser when it ticks it; PR #9's single `todo 4/5` node is still there), each **prompt** (its phrase packets of 2 to 5 words rise from its node; the words are never shown), and Claude's **replies** go back the same way: each finished block of reply text becomes phrase packets from Claude down to a user node, in pink so they differ from your prompts' blue packets, each **permission** you answered (green allowed, red denied, a wave up to Claude), each **question** Claude asked (ringed while it waits, a laser down when asked and a wave up when answered), each **PR** the session opens (`#12 title`, a laser from Claude, then `· merged` or `· closed`), and the plan file, `CLAUDE.md`, `DESIGN.md`, `PLAN.md` as before. Caps (desktop; about half on iPhone): 30 todos, 20 prompts, 20 approvals, 10 questions, 10 PRs, newest kept.
- **Denied permissions.** `claude-brain install` now also hooks `PermissionDenied` (re-run it). An approval is a `PermissionRequest`; it is *allowed* when that tool's `PostToolUse` arrives and *denied* on a `PermissionDenied` event, a failure saying the user declined, or an interrupt or new prompt while it was open. A question is an `AskUserQuestion` call, answered when its result arrives. A PR comes from `gh pr create` output (or a GitHub connector's `create_pull_request`), merged or closed by `gh pr merge|close` or the connector.
- **Local dev relay** (`relay/dev-relay.mjs`) and tests (`relay/test`).
- **Speed with many nodes.** PR #9 never drew more than 31 nodes, so its line from Claude to each node is kept as is for up to 40 nodes per layer; beyond that only the 40 most recently used keep theirs (the new you nodes have none). The push-apart maths for files is unchanged but skips far pairs, and per-name hashing is cached.
- **Idle animations.** Every node bobs gently up and down (about 1% of the prism's height, each on its own phase, a 11 s cycle) and now and then twinkles softly, so a quiet session still looks alive. Positions, sizes and the slow turn are PR #9's; the bob is only a small offset on top. The phases are hashed once per node name and the bob is worked out once per node per frame, so it costs almost nothing.
- **Smooth on iPhone.** Bloom is drawn from a small cached glow sprite per colour instead of a new gradient for every node every frame, and only for the brightest 120 nodes of a frame (28 on an iPhone).

## Deploying the relay from a phone

`.github/workflows/deploy-relay.yml` runs the relay tests and `wrangler deploy` whenever a change to `relay/` lands on `main` (merge the PR in the GitHub app), or by hand: GitHub app or github.com › Actions › **Deploy relay** › **Run workflow**. It needs two repository secrets (Settings › Secrets and variables › Actions): `CLOUDFLARE_API_TOKEN` (a token made from Cloudflare's "Edit Cloudflare Workers" template) and `CLOUDFLARE_ACCOUNT_ID`. The relay's own `POST_KEY` and `READ_KEY` secrets stay in Cloudflare and are not touched.

## Panels (web viewer)

All in the same design, on desktop and iPhone, and all per session (keyed by `session_id`) except where noted.

- **Turn timeline** (under the goal): one tick per tool call of the current turn (prompt to `Stop`), placed by start time and as wide as the call took, coloured by layer (tools amber, files lilac, subagents green), red for a failure. The gaps between calls are thinking (dark) or waiting on you (a blue dotted line: from a permission prompt or a question until it is answered). The caption gives the turn's length, calls, failures and time spent waiting on you. Tap a tick to jump the replay slider to that moment (the slider covers the last hour; older moments clamp to an hour ago); **Live** returns.
- **Report** (shown once a turn stops or the session ends): duration (first event to the last, or to `SessionEnd`), tokens, dollars, files changed (+/− lines), test runs (green runs, tests passed and failed), failed tool calls, the longest thinking stretch (from a prompt or a finished tool to the next tool call or `Stop`, main agent), subagents, prompts and tool calls.
- **Stall detector**: during a running turn (a prompt with no `Stop` yet), when no event has arrived for 90 s, a faint `STALLED? no events 2m` tag shows at the top of the prism, naming the tool still running if there is one. It does not show while Claude waits on you (a permission prompt or a question). A long build that prints nothing can trip it: it is a hint, not an error.
- **Tool latency**: the 5 slowest finished calls (PreToolUse to PostToolUse), the average and longest time per tool, and a red `⚑` on calls over 30 s, including ones still running.
- **Cost by tool · agent** (an estimate; see below): what each tool cost, and each agent's share of the session's dollars.
- **Attention alerts**: when Claude waits on you (a permission prompt, a question, a permission notification), a usage limit is hit, or 3 tool calls fail in a row, the Alerts card shows it as a tag and the tab title gets a badge, `(2) waiting · claude-brain`. **Notify me** (off by default, remembered per browser) also sends a browser notification, once per new reason. The badge and notifications cover every running session, not only the one on screen, so you hear about a session you aren't watching (they are flags, not counts). iPhone Safari only allows notifications for a page added to the Home Screen (iOS 16.4 or later); elsewhere the button says so.
- **Search** (above the Activity ticker): filters the ticker and the conversation to the rows that contain the text (case ignored, 2 characters or more), marks each match, and briefly rings (3 s) every prism node whose name or recent actions match. Clearing the box shows everything again.
- **Export** (in the Report card): **Copy summary** puts a markdown summary of the session on the clipboard (goal, state, duration, model, tokens, dollars, files changed, tests, failures, longest thinking, subagents, slowest calls, cost by tool, the last prompts); **Save PNG** saves the prism as it is drawn now (on an iPhone it opens the share sheet, where *Save Image* puts it in Photos).
- **File history drawer**: tap a file node, then **history ▸** on its card: a drawer lists everything done to that file, newest first, with time and agent: reads, edits (+/−), writes, commands that named it, search hits and failures. It keeps the last 200 entries per file; the card itself still shows the last 5.

### How cost by tool is estimated

Hooks don't say which tool a dollar went to, so claude-brain attributes it. Each model call's cost (from the transcript's usage block, priced as in the Tokens & cost card) is charged to the tool calls that call asked for: the same agent's tool calls that start after it and before that agent's next model call, split evenly between them. A model call that asked for no tool (a reply, or thinking before the turn ends) is shown as `reply / thinking`. A tool's result is paid for as input by the *next* model call, so that cost lands on whatever the next step does; heavy reads therefore show up partly on the tool that follows them. Every dollar is attributed exactly once, so the column adds up to the session's total. **Cost by agent** is exact: the sum of each agent's own model calls.

### Security

The relay serves the viewer with a hash-based Content-Security-Policy: `script-src` lists only the SHA-256 of the viewer's own inline script (worked out from the served page when the worker starts, so it always matches the deployed viewer), with no `'unsafe-inline'` for scripts, `connect-src 'self'`, `frame-ancestors 'none'`, `base-uri 'none'` and `object-src 'none'`. The chip view also allows its own service worker (`worker-src 'self'`). The viewer has no inline event handlers, and everything from a session is escaped before it is shown. `relay/src/csp.mjs` builds the header for both the worker and the dev relay, and `npm test` checks it.

Not included (they would not fit PR #9's look, or were not asked for this time): packages and local servers as tool nodes, compaction and model-switch markers around the Claude node, nodes hidden until used, fixed seeded positions and vertical-only gravity, and the hover tooltip.

---

# claude-brain (the PC terminal view, frozen)

A terminal dashboard that runs beside Claude Code and shows, live, what Claude is doing:

- **Goal bar**: the latest prompt, the todo item in progress, todo progress and elapsed time. `g` shows goal history.
- **Agents**: the subagent tree (`●` working, `◐` waiting on a tool, `✓` done, `✗` failed, `○` queued) with tool counts. `Enter` filters the other panes to one agent.
- **Prism**: a slowly rotating hexagonal prism with three layers, built only from what the hooks send (tool names, file paths, commands):
  - **Top, Claude's own mind**: the neuron cluster, the thinking pulse and the subagent hexagon. It holds no nodes.
  - **Middle, everything Claude uses**: a node per GitHub repo it touches (`git push/pull`, `gh`), per connector **tool** (not per connector: `search_threads` and `get_thread` are two nodes), per skill it loads, per web domain fetched, one for searches, per local **file** (never per folder; files Claude creates are just another file node, and a file named on a command line such as `cargo test tests/a.rs` or `cat src/x.rs` gets its node too; the body of a heredoc is data, not commands, so only the line that starts it counts) and per shell command **name** (`git`, `cargo`, `npm`; the full command is what the node last did). The layer holds 40 nodes on the PC (20 on the phone) for the whole session; further ones fold into `+N`.
  - **No fixed shape.** Uses nodes are scattered loosely across the layer's band like a constellation, each starting where its name hashes to (near the direction of its kind, so files drift near files and web domains near web domains) and pushing apart so none overlap. They are small; only the busiest few carry a label, the rest show theirs on hover or tap.
  - **Gravity.** Nodes Claude uses often and recently drift slowly toward the Claude node, never closer than a set minimum distance and never out of the band. Nodes it hasn't used for a while (half-life 4 minutes) drift outward and dim very slightly. Movement is slow and smooth.
  - **Co-use lines.** When one action touches two uses nodes (a command and the file it names, two commands in one line, or a test run and the file Claude edited in the 3 minutes before) a faint line joins them. It fades with a half-life of 2.5 minutes and gets a little brighter each time the pair is used together again.
  - **Bottom, you**: a ring of 6 user nodes around a central `you` node. Things handed to you sit here as small nodes on an outer ring: artifacts, screenshots, files and messages sent to you. So do the things that carry what you want: `CLAUDE.md`, `DESIGN.md`, `PLAN.md` (any folder), the plan file from plan mode (anything under `.claude/plans/`), a `plan` node for `ExitPlanMode`, and the todo list (`TodoWrite`), labelled with its progress (`todo 4/7`). They are not in the middle layer, even when named on a command line (`cat CLAUDE.md`). When Claude **reads** one, a wave runs from the node up to Claude; when it **writes** it (an edit, a ticked todo, submitting a plan) a laser runs from Claude down to it. Hover or tap shows its last 5 reads and edits.
  - **Heights.** Every node on the middle and bottom layers sits a small fixed distance above or below its layer's plane (up to ±15% of the gap between layers), seeded from its name so it never jumps. The layers stay distinct but the nodes are not all on one flat sheet.
  - **Multi-step paths.** A light travels through 3 or 4 nodes in a row only when the action really passed through them, and never to look busy:
    - a shell command and a file named on its command line: Claude → `$ cargo` → `auth_test.rs` (each file hangs off its own command in the line);
    - a connector call whose input names a repo (`owner` + `repo`, or `owner/name`) or a page (`url`): Claude → connector tool → repo or page;
    - a web page whose address appeared in an earlier search result or fetched page: Claude → search → page → next page. claude-brain remembers the addresses in each result and the nodes they were reached through, so a page you fetch that no result listed is a plain one-step fetch;
    - a subagent's call of any of these starts at Claude and goes through the subagent's hexagon corner. A subagent that just reads a file stays corner → file, and a `git push`, a bare command, a plain read or a search stay single lines.
    A path shows at most 4 nodes; the oldest stops on the way are dropped first. The light moves one hop at a time along straight lines, 0.6 s per hop (it moves for 0.5 s and pauses 0.1 s at the node), and each node it reaches pulses (without counting as a use). Results come back along the same way in reverse. Direct one-step actions are unchanged.
  - **Error scars.** When a command or edit fails (`PostToolUseFailure`, not an interrupt), its node (the command or the edited file, not the files a command only named) keeps a faint red mark that fades in a straight line over 10 minutes. Hover or tap shows the first line of the error.
  - **Search trail.** The web pages Claude fetched in a session are joined by a dim line in the order it visited them (the last 40; a page visited twice in a row counts once), brighter toward the newest.
  - **Read → edit lines.** When Claude edits a file (an `Edit`/`Write`, or a ticked plan or CLAUDE.md), a line is drawn from each file it read in the 2 minutes before (up to 6, a `cat file` on a command line counts as a read) to the edited file, to show where the change came from. It is a slow light (4 s from end to end, against about 1 s for a tool path) in a dim warm white, so it is easy to tell from a tool path, and it fades away over 24 s. A file read and then edited gets no line to itself, and reads after the edit don't count.
  - **Error → fix lines.** When a command fails (not an interrupt) it waits for a fix: each file Claude edits before running that same command again (whitespace aside) gets a red line from the failed command's node. If the re-run passes, the lines flash green and fade (1.5 s green, gone after 4 s); if it fails again they stay red, and later edits link to the new failure. A line nobody resolves fades over 5 minutes. A different command running does not count as the re-run.
  - **Screenshot lines.** Each screenshot node on the you layer keeps a faint line to the central `you` node while it is visible. A light runs along it when the screenshot lands, and the line then fades with the node.
  - **Search pattern satellites.** Each `Grep` or `Glob` pattern is a small node clustered around its search tool's node, labelled with the pattern cut to 16 characters (shown when just used). A satellite is hidden until its pattern is used, and goes after a minute without use (full for 40 s, fading over the last 20). A tool shows up to 8 at once, each on its own spot; any more are counted as `+N` by the tool. When the pattern runs the light goes Claude → search tool → pattern, and when its result is in, on to each matched file that has a node (up to 8, a file with no node gets no line). The 4-node cap applies, so a subagent's path starts at its corner instead of at Claude.
  - **All these lines** are drawn only between nodes that are visible, only for something that really happened, and they dim with the nodes they join. The phone draws them thinner, dimmer and with fewer labels.
  - **Thinking depth.** The more thinking tokens Claude's last step used, the deeper the slow glow around its node, on a log scale (8,000 tokens is full depth). The count is the exact `thinking_tokens` from the transcript's usage block; if a transcript lacks it, it is an **estimate** (the thinking text at about 4 characters a token, or, when the transcript keeps only an empty thinking block, the output tokens the visible text and tool calls don't account for). The glow breathes slowly (a 6 s beat) and eases out with a half-life of 90 s once Claude stops thinking.
  - Each node shows a short label, its use count and the last thing done there (`edit +12 −3`, `push main`, `fetch docs.rs`). Repeat uses merge into one node. It pulses when used, glows brighter with heavier use and fades when idle.
  - Each node hangs on a thin line to whoever used it last (Claude or a subagent). Transfers are waves that travel along these lines, drawn no thicker than the line, tagged with what moved (a file name, `~1.2k tok`).
  - **Thinking**: from a prompt or a finished tool until the next tool call or Stop, the main Claude node pulses slowly and steadily, with a `> thinking 00:07` line and timer beside it, so the view never looks dead.
  - **Subagent hexagon**: when Claude starts a subagent, a line leaves the Claude node and draws a hexagon on the top face. Each corner is one subagent, labelled with its type, in start order. Past 6, a larger hexagon grows around the first (12 corners; after that a new subagent reuses the oldest finished corner). A corner pulses while it runs, dims when done and turns red if it fails, and fires its own lines to the nodes it uses.
  - **Ultracode**: when a prompt says `ultracode` or the session runs at `/effort ultracode` (Claude Code's mode where Claude plans the work and a coordinating script runs up to 16 subagents in parallel), a **coordinator** node appears just above Claude, ringed with a turning dashed circle and labelled `ultracode · 12/16 running`. Each subagent start goes Claude → coordinator → its hexagon corner, and a line from the coordinator to every running corner flares for a moment whenever that subagent makes a tool call, so the swarm visibly lights up in parallel. In ultracode the hexagon takes up to 18 corners (a third ring) before reusing finished ones; outside it, nothing changes. The coordinator shows while an ultracode turn runs (or any of its subagents is still running) and goes when it ends. It only knows the mode from the prompt or a `/effort ultracode` in the transcript.
  - **Your prompts and Claude's replies** travel between the two ends of a thin line joining `you` and Claude. The words are never shown, only their size:
    - A prompt is cut into phrase packets of 2 to 5 words. Each packet leaves a randomly chosen user node as its own wave and runs up to Claude, a fraction of a second after the last, so a prompt arrives as a short burst (a longer prompt means more waves, up to 12).
    - A reply (read from the transcript at `Stop`) comes back as a laser: a sharp, bright, straight beam that appears at once from Claude and fades as it lands on a random user node. Longer replies burn brighter.
    - **Approval gate**: when Claude asks you to approve something (a `PermissionRequest`, or a permission `Notification`), rings spread from `you` with an `approve? 0:42` timer until you answer. A plain "Claude is waiting for your input" notification does not count.
    - **Interrupt**: when you stop Claude mid-turn, the line between Claude and you snaps in red for a moment, with `✗ interrupted`. The prompt's time in the cost list turns red.
    - **Your turn**: once Claude finishes and you haven't sent anything, a dim `waiting on you 4m` counts up under `you`, and clears with your next prompt.
  - **Replies always reach you.** Claude's typed words are not in hook data, so they are read from the transcript. The terminal app's transcript tailer (polled every second, and poked after every tool call and at `Stop`) turns each new block of text Claude writes into a `Typed` event the moment it lands, and the cloud hook does the same on every hook run, sending the full text (up to 16,000 characters) instead of a word count. Each block fires its own laser, so text written between tool calls counts too. Reading the transcript only at `Stop`, as before, was racy: the hook can run before the last line is flushed to disk, so the reply was missed. A `Stop` always fires a laser too: a faint one when no text landed in the 2 seconds before it (the words follow as their own laser when they show up). Text already in a transcript when claude-brain first looks is history (the local backfill reads it) and fires nothing. Anything the hooks cannot see is left out: for example a screenshot taken by a tool whose name and command don't say "screenshot", files made by a script's side effects, and what a subagent typed.
- **Knowledge**: trees of files read, files changed (+/- lines), searches, web pages, commands (✓/✗) and tools used. `/` searches, `Enter` on a file jumps to its neuron.
- **Usage** (tokens & cost): tokens and USD per agent (main and each helper), read from the session transcripts because hooks don't carry token counts. Counts update after every tool call. The totals sit side by side as plain counters: the token count, and the dollar total (`$1.23 of $40` with `--budget`). A `+N` and a `+$0.03` fade out above them over a second whenever they go up.
  - **Per session.** Every number here (the token counter, the dollar counter, the `+N` and `+$0.03` gains, the cost-per-prompt list, the context bar) is keyed by `session_id` and follows the session being viewed; picking another session in active mode switches them, and the gains start afresh instead of showing the difference between sessions. The all-sessions total appears only in the fleet view's title. The 5-hour gauge and the limit warning also sum across sessions, on purpose.
  - **Cache meter** (beside the token counter: `cache 94%`, or `◔94%` when the pane is narrow, and red `▼12%←94%` for a flagged drop): the share of the last model call's input that came from the cache, `cache_read / (input + cache_creation + cache_read)`. A step whose share is 30 points or more below the average of the 3 steps before it (same agent), when that average was at least 50%, is a sudden drop: it shows in red as `▼12%←94%` for 90 seconds, because a cold cache re-sends the prompt at full price and explains a jump in cost. A first step is never flagged. The phone shows the same beside its token count.
  - **Cost per prompt**: the last 5 prompts you sent, each with its first few words and what it cost in tokens and USD from that prompt until the next one (subagents included). `⟲` marks a prompt during which the context was compacted.
  - **5-hour gauge**: tokens from every session claude-brain saw in the rolling last 5 hours, with a small bar (20 buckets of 15 minutes, oldest on the left). It is labelled "seen by claude-brain, 5h" because it undercounts: usage from claude.ai, the desktop app and anything else claude-brain can't see isn't in it, and sessions from before it started only count once their transcript is read. On the phone it sums every session the relay received.
  - **Learned ceiling** (an estimate): Anthropic doesn't publish plan limits as a token figure, so claude-brain learns one. Each time a session hits the usage limit (the limit message above), it records the tokens it had counted in the rolling 5 hours at that moment and keeps them in `~/.claude-brain/limits.json` (`CLAUDE_BRAIN_HOME` changes the folder), so they survive restarts. The median of the records is the estimated ceiling, and the 5-hour gauge fills against it: `~62% of est. limit`. Until a limit has been hit once it says `limit not learned yet` and shows no percentage. Because claude-brain only counts what it saw, the ceiling and the percentage are both underestimates of your real usage in the same way, so they are only as good as that. On the phone the records are kept in the browser's local storage and are also re-learned from every limit message the relay still holds.
  - **Limit warning** (an estimate; it only warns, it never blocks): when you send a prompt, claude-brain guesses what it will cost: the median token cost of your last 10 prompts, times a weight of up to 1.5 for a long prompt (above 200 characters, full at 1,200) and 1.5 more if it asks for broad work (`all`, `every`, `each`, `whole`, `entire`, `across`, `codebase`). If the 5-hour tokens plus that guess would pass the ceiling, the `you` layer flashes red and a `⚠ this ask may hit the 5-hour limit (~85% → ~110%)` banner shows for 12 seconds (the phone also buzzes: Android vibrates; iPhone Safari has no vibration API, so a haptic tick is tried instead, which only newer iOS versions allow). It needs a learned ceiling and at least one earlier prompt with a known cost.
  - **Bloom** (toggle in the top row, remembered per browser): a faint additive glow over every node and a larger one over the Claude cluster. Strength follows an *estimated* task difficulty (0 to 1): 10% base, plus the effort setting, the thinking tokens of the last step (log scale, decaying over ~90 s), how long Claude has been thinking since the last prompt (full at 5 min) and tool calls failing in a row (full at 4). It is a heuristic, not a measurement.
  - **Limit countdown**: when a transcript holds a usage-limit message ("limit reached, resets 4:20 PM"; also `resets 4pm`, `resets at 16:20`, `resets in 1h 42m`, or an epoch after a `|`), the goal bar shows `LIMIT · resets in 1h 42m`, counting down in your local time. If the reset time can't be read it shows `LIMIT REACHED`. It clears when the time passes or when Claude answers again.
- **Model badge** (goal bar, top right): the model of the main agent, from the transcript, plus the effort level **when the transcript records one**. Claude Code doesn't write the effort it started with into the transcript, so claude-brain only learns it from a `/effort` command run in the session; otherwise only the model is shown.
- **Git panel**: the session's branch, the number of uncommitted files and the open PR (`PR #12`). The PR line is left out when none is found or `gh` isn't installed or logged in. Local sessions: the HTTP hooks can't run commands, so claude-brain runs `git`/`gh` itself in the session's folder (at most every 8 s). Cloud sessions: the relay hook script runs them (at most every 20 s).
- **Node details**: hover a prism node with the mouse (the prism holds still while the mouse is over it), or press `2` and pick one with `↑↓`, to see its last 5 actions with times. On the phone, tap a node; tap it again or empty space to close.
- **Compaction flash**: on `PreCompact` the prism flashes, `CONTEXT COMPACTED` shows for a few seconds (at the bottom of the picture), and the prompt in the cost list gets a `⟲`.
- **Context meter** (third line of the goal bar, and on the phone): how full Claude's context is. It is read from the latest assistant message's usage in the transcript as `input_tokens + cache_read_input_tokens + cache_creation_input_tokens` (input tokens alone read near zero because of caching), divided by the model's window: 1M for a model id ending in `[1m]`, 200k otherwise. A session that has already held more than 200k tokens is treated as 1M, because real transcripts usually carry no `[1m]` suffix on the model id (this repo's own session sat at 311k with a plain `claude-sonnet-5-5`). It updates after every tool call and every `Stop`, with a history and a yellow `┃` at every compaction, and starts again from empty after a compaction. The bar turns yellow, then red, as it nears the point where Claude compacts (assumed at about 95% of the window, an estimate).
- **Heat map and tests** (left column, and on the phone): the files by reads and edits, hottest first and brightest (`◆` = edited; the web viewer lists all of them, the terminal the top 8); below it, the last 10 test runs (cargo test, npm test, pytest and similar) with ✓/✗ and pass/fail counts when the output has them.
- **Alerts**: a helper that keeps running the same command, re-reads a file without editing it, keeps failing, or hits its turn limit gets a `⚠` in the agent tree. A file that two agents edit within 3 minutes of each other turns into a red `!` neuron. `a` lists all alerts.
- **Session diff map**: when a session ends (or press `d`), the brain fades to only the files that changed, labelled with `+added -removed` lines.
- **Fleet and active mode**: each Claude Code session gets its own model (kept apart by the `session_id` the hooks send). `m` or `f` toggles the **fleet view**: a small three-layer prism for every session running now, sized by its dollar spend and lit by its activity. A session drops off after 10 minutes with no events. In **active mode** one session is shown full size; it follows the one you picked with `s`/`S` (or `Enter` in the fleet), and if that session stops running (SessionEnd or 10 idle minutes) it switches to the most recently active one by itself.
- **Conversation panel** (right edge on the PC, `t` toggles it, `[` `]` or the mouse wheel over it scroll; on the phone the **Chat** button opens it as a sheet over the view): your prompts (dimmer) and each block of text Claude wrote, newest at the bottom, each with a timestamp and the session's name (folder and the tail of its id), wrapped, the last 200 messages. A block is added at the moment its laser fires and glows for 5 seconds. It follows the session being viewed, and it is the only place message text is shown: the prism never shows words. It needs a terminal at least 110 columns wide.
- **Replay** (ambient mode): when no session is running (none has sent an event in 10 minutes, or the session ended) the prism slowly replays the busiest moments of the last 24 hours, dimmed, with a small `replay` label. It takes the 3 busiest 45-second windows of the session on screen (most events first, none overlapping, at least 3 events), plays each on a fresh prism at normal speed, and moves on after a 4 second pause. Any live event ends it at once. `claude-brain demo --idle` runs the demo for one episode, ends the sessions and goes quiet so you can see it (press `d` to leave the session diff map the end shows).
- **Highlight reel**: `R` (or `claude-brain reel`) renders the session's brain lighting up into a GIF, ending on the diff map.
- **Ticker** and timeline at the bottom.

It is read-only: it never steers Claude.

## Install

Needs Rust (https://rustup.rs). On Windows, use Windows Terminal for proper colours and Braille.

```
cargo install --path .
```

Or use the prebuilt `claude-brain.exe` if one sits next to this README (a 64-bit Windows console build, rebuilt from the current source). To rebuild it from Linux: `rustup target add x86_64-pc-windows-gnu`, install a MinGW linker (`apt-get install gcc-mingw-w64-x86-64`), then

```
CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=x86_64-w64-mingw32-gcc cargo build --release --target x86_64-pc-windows-gnu
```

and take `target/x86_64-pc-windows-gnu/release/claude-brain.exe`.

## Use

Try it without Claude (two fake sessions at once, one running 8 subagents, with demo events for every layer and a pretend $150 budget; press `m` for the fleet view):

```
claude-brain demo
claude-brain demo --idle   # one episode, then the sessions end and the prism replays the day
```

The demo shows every feature: ten search patterns (the satellites, with `+N`), reads then an edit (read → edit lines), a build that fails, is fixed and passes (error → fix lines, red then green), two screenshots (their lines to `you`), a subagent's command naming a file, connector calls naming a repo and a page, a search followed through two pages, failing test runs (red marks), steps that think hard, a cold-cache drop, text between tool calls, CLAUDE.md, a plan file, `PLAN.md` and the todo list on the you layer.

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

The relay keeps events for 7 days after they arrive. Pages carry an ETag, so a repeat visit downloads nothing unless the page changed. The prism asks for new events every 2 s, every 10 s in a hidden tab, and up to 30 s apart while the relay can't be reached; it catches up at once when you return. Prompts, file paths and edit snippets go to it (long strings cut to 2000 characters), so keep the read key private. Cloudflare's free plan covers this easily: usually one request per hook call or fewer; a long first transcript takes several.

If the relay can't be reached, events wait in a private folder in the temp directory (at most 8 MB and 3 days per session) and go first at the next hook, with their original times; what is left after a session's last hook is not sent. After updating claude-brain, copy `cloud/claude_brain_relay.py` over `.claude/hooks/claude_brain_relay.py` in each repo and push. Its tests: `python3 cloud/test_relay_hook.py` (about a minute).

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
| t / T | show or hide the conversation panel |
| [ ] / wheel | scroll the conversation panel |
| R | export a GIF of this session |
| g | goal history |
| ? | help |
| q | quit |

## Layout

```
src/
  main.rs        CLI, repo scan, event loop
  relay.rs       polls a cloud relay for `watch`
  tailer.rs      follows transcripts while live: token usage, and each block of Claude's text as it lands
  usage.rs       prices, per-agent and per-prompt cost, 5-hour window, limit/effort parsing, context size, thinking depth, cache meter
  gitinfo.rs     branch, uncommitted files and PR for the git panel
  alerts.rs      stuck detector and file conflicts
  reel.rs        GIF export
  collector.rs   localhost HTTP endpoint for hooks, JSONL log
  install.rs     adds/removes hooks in settings.json
  transcript.rs  turns transcripts (and subagent transcripts) into hook-shaped events
  demo.rs        scripted fake session
  event.rs       the event type and helpers
  model.rs       runs the reducers; keeps the conversation for the panel
  agents.rs      subagent tree
  goal.rs        goal, todos, history
  knowledge.rs   information trees
  insights.rs    file heat and test results
  brain.rs       neurons, synapses, flashes, waves, 3D hexagon layout, letter colours
  layers.rs      the three layers: classifies tool calls into nodes (incl. the plan/CLAUDE.md/todo nodes), multi-step paths and web leads, scars, drifting uses nodes, co-use lines, the subagent hexagon
  ceiling.rs     learned 5-hour ceiling, prompt cost estimate, limit warning
  talk.rs        prompt packets, reply lasers (one per block of text, and at Stop), the approval gate, interrupts and the wait for you
  app.rs         event store, playback clock, keys, per-session counters, the replay of the day
  ui.rs          ratatui rendering, three-layer prism, fleet view, conversation panel, usage and git panes
cloud/
  claude_brain_relay.py   hook script for cloud sessions: spools events, then sends them
  test_relay_hook.py      its tests
relay/
  src/worker.js    Cloudflare Worker + Durable Object
  src/store.mjs    storage, paging and retention (tested with node:sqlite)
  src/memory.mjs   the short note of each session: what the pages open with and what the memory shows
  src/offices.mjs  one office for each repository: its number, place, wings, books and commits, for good
  src/page.mjs     page headers, ETag and 304; src/csp.mjs the content security policy
  src/alerts.mjs   when to send a push, and to whom; src/webpush.mjs encryption and sending; src/sw.mjs manifest and service worker
  src/viewer.html  web, prism, brain, office, fleet, diff and memory
  src/chip.html    the chip view
  dev-relay.mjs    the same relay locally, in memory
  demo-more.mjs    made-up sessions for the memory and the fleet (sends to this machine only)
```

## Not done yet

- Goal summaries by a model (the goal is the prompt, truncated).
- Interrupts are not always seen live. Claude Code has no hook for Esc, so a break is detected two ways: from a failed tool call flagged `is_interrupt` (immediate), and from the `[Request interrupted by user]` line Claude Code writes to the transcript. The terminal app polls the transcript every second, so it catches both within about a second. A cloud session only reads its transcript when some hook runs, so an interrupt while Claude is writing text (no tool running) reaches the phone page only with the next hook, too late for the red flash; it still marks the prompt as interrupted in the cost list. If your Claude Code version words that line differently, only the transcript path stops working.
- Seeding synapses from imports, and a file watcher for edits made outside tool calls.
- Zooming into one brain region, and mouse selection.

## Spires, read/write colours, background processes, replay
Claude's four spire nodes carry every line in or out of Claude. Files flash cyan (read) or amber (write) and rest in a colour leaning toward what they get more; files used in one turn drift slowly together. Deleted files crack and fade; background commands pulse for as long as they run and then fade out. That covers commands that Claude Code moves to the background by itself, and those started with a single `&`; one started with `&` that ends by itself stays until the session is over, because no event tells of it. A `kill` with a process number nobody printed ends the only command it can be, and then says "probably stopped": that is a guess; satellites stay visible. The thinking word rotates through Claude Code's own verb list. The slider at the bottom replays the last hour (the lag stays fixed, so it plays at normal speed); Live jumps back. Only the prism rewinds, not the side panels.

## More nodes on the files plane
All sit in the files plane, with the same straight lines, hop delay, blink-then-fade, minimum brightness and grouping by kind, and are in the legend. Each kind holds up to 80 nodes (40 on iPhone) before folding into `+N`.
- **Folder hubs** (larger ringed circle): one per folder with touched files, plus up to two parent folders. It sits in the middle of what is inside it, with a thin line to each file and to its sub-folder hubs, and lights (cyan read, amber write) whenever a file inside is touched. Files at the project root have no hub.
- **Functions** (small dots off their file): from a `Read` with an offset or limit of at most 150 lines (the functions defined in that range), an `Edit`'s `old_string` and new text, and matched lines of a `Grep` that shows content. Flash cyan on read, amber on edit; up to 8 per file, `+N` for the rest.
- **Packages** (violet squares, inner area): libraries a read or edited code file imports (`import`, `require`, `use`, `from … import`, Go import blocks; relative paths are skipped), linked to every file that imports them. Light: Claude → file → package. Found from the code text, so only the first 12 per file; a heuristic.
- **Web pages** (rings on the outer edge, grouped by domain): each URL fetched by `WebFetch`, `curl`/`wget` and similar, or a browser tool, flashing cyan. Light: page → fetch tool → Claude.
- **Build outputs** (faint tan dots, outer ring): after a build command (`cargo build`, `npm run build`, `tsc`, `vite build`, `go build`, `make`, …) the paths it printed under `dist`, `build`, `target`, `out` and similar, its `-o`/`--outdir` argument, or cargo's `target/debug|release` once it says `Finished` (a guess). Linked to the command and fading out over about 2.5 minutes. Light: Claude → command → output.
