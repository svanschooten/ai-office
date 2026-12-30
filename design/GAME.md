# The office building (gamified client)

**Status:** built, as a preview. Proposed 2026-12-10; every floor and the day and night cycle are there since 2026-12-25. What is still to come is in [phase 8 of the roadmap](../docs/archive/phases-0-to-9.md#phase-8-the-other-floors). See [The building so far](#the-building-so-far).

An isometric pixel-art office building. You watch the workers walk, chat and work, and you run your projects by clicking the things in the rooms. It is a calm thing to leave open, and a lightly gamified project management tool.

## Decided

- A view in the existing web UI (`clients/web`), not a new client.
- Pixel-art sprites, colored by the app's themes: Cyber is a neon office, Retro an 80s one.
- Only the management actions the office has today.
- Desktop only. A phone keeps the existing pages.
- Every floor below is in the design. They were built in waves, after the building, the elevator and one floor worked.

## Principles

1. **State is real, leisure is decoration.** Where a worker is and what it is doing come from the API. Coffee, games and strolling are ambient, and only happen to workers who are idle. No invented chat text, no fake progress.
2. **Everything opens something.** Objects are the menu: click a worker, a whiteboard or the post box.
3. **Calm.** Slow walks, little flashing, nothing that demands attention except what truly waits for you.
4. **The admin pages stay.** The building opens panels with the same components; it replaces nothing.

Not goals: scores, levels, achievements, a map editor in the app.

## The building

One floor is on screen at a time. An elevator panel at the side lists the floors, each with a head count and a mark when something there waits for you. The mouse wheel, `PgUp`/`PgDn` or a click moves between floors; with Ctrl (or a pinch) the wheel zooms. Zoomed all the way out, or after `Esc`, the building is a stack of thin floors with tiny figures, and a click zooms into one.

```text
┌──────────────────────────────┐
│ Roof terrace   a break       │  wave 3
│ Penthouse      CEO, you      │  wave 1
│ Accounting     money         │  wave 2
│ HR             positions     │  wave 2
│ Library        knowledge     │  wave 4
├──────────────────────────────┤
│ Project C                    │
│ Project B                    │  one floor per project, newest on top; wave 1
│ Project A                    │
├──────────────────────────────┤
│ Test lab       checks        │  wave 4
│ Lounge         idle workers  │  wave 1
│ Lobby          arrivals      │  ground floor; wave 1
├──────────────────────────────┤
│ Archive        audit         │  wave 2
│ Engine room    backends      │  wave 3
└──────────────────────────────┘
```

A floor your token may not use shows a locked elevator button.

### Floors

| Floor            | In the room                                                                  | Click           | Opens                                                                       | Needs                       |
| ---------------- | ---------------------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------- | --------------------------- |
| **Roof terrace** | Plants, benches, a parasol, the city                                         | Worker          | The same worker panel: one in three takes their break here, others each day |                             |
| **Penthouse**    | CEO at the desk, its lamp on while it thinks                                 | CEO             | Chat; its queue                                                             | `interact`                  |
|                  | Your tray, filling with paper                                                | Tray            | Inbox: team, plan and staff decisions                                       | `approve`                   |
|                  | A notebook open on a stand, with a slip in it while a suggestion waits       | Notebook        | What the office remembers of you: read, approve, add, edit, remove          | `read`, `approve` to change |
|                  | Blank blueprint on a drafting table                                          | Blueprint       | New project                                                                 | `approve`                   |
| **Accounting**   | A meter per project on the wall, a calculator, the ledger                    | Meter           | That project's usage and budget                                             | `read`, `approve` to change |
|                  |                                                                              | Ledger          | All usage and cost                                                          | `read`                      |
| **HR**           | Filing drawers, one per position; a pinboard of open requests                | Drawer          | The position template and who holds it                                      | `admin`                     |
|                  |                                                                              | Pinboard        | Staff requests                                                              | `approve`                   |
| **Library**      | Shelves with a book per playbook                                             | Book            | Read the playbook                                                           | `admin`                     |
|                  | Shelves with a binder per project whose workers wrote something down         | Binder          | Read their notes                                                            | `read`                      |
|                  | A shelf of lessons, with a tray for the proposals                            | Lessons shelf   | The lessons page: read, approve, edit, remove                               | `read`, `approve` to change |
| **Project**      | Whiteboard with notes and lines                                              | Whiteboard      | Description, status, plan, task board                                       | `read`                      |
|                  | Post box                                                                     | Post box        | The project's message board                                                 | `read`                      |
|                  | Workers at desks, in a cluster per workstream; the manager by the board      | Worker          | Chat, state, history, pause, resume, terminate, reload                      | `approve`                   |
|                  | Meeting room: the team gathers there while the plan is made or waits for you | Table           | The plan                                                                    | `read`                      |
|                  | Stack of boxes, one per finished task                                        | Boxes           | Done tasks                                                                  | `read`                      |
|                  | Floor sign by the elevator                                                   | Sign            | Pause, resume, budget, whether it uses the memory                           | `read`, `approve` to change |
| **Test lab**     | Benches where handed-in work is checked                                      | Bench           | Check results                                                               | `read`                      |
|                  | A board with how models compare                                              | Benchmark board | The benchmarks page                                                         | `read`                      |
| **Lounge**       | Coffee machine, arcade cabinet, sofas                                        | Worker          | The same worker panel                                                       |                             |
| **Lobby**        | Reception with a directory board of all floors                               | Directory       | Office status, counts per floor                                             | `read`                      |
|                  | Front door where hires arrive                                                | Door            | New project                                                                 | `approve`                   |
|                  | Mail room in a corner; a red bin for undeliverable mail                      | Mail room       | All messages; dead letters                                                  | `read`                      |
|                  | A delivery table, with a parcel per completed project you didn't accept yet  | Delivery table  | Accept the result, or ask for a change                                      | `read`, `approve` to decide |
|                  | A calendar on the wall, with a note on it when the office stopped a routine  | Calendar        | Routines: what comes up, history, add, run, pause, change, remove           | `read`, `approve` to change |
|                  | A plaque per completed project                                               | Plaque          | That project, read-only                                                     | `read`                      |
| **Archive**      | Filing cabinets and boxes                                                    | Cabinet         | Audit log and its verification                                              | `admin`                     |
|                  |                                                                              | Box             | Archived projects                                                           | `read`                      |
| **Engine room**  | A server rack per backend, red when unavailable                              | Rack            | Backend state, models, test, resume, change, remove                         | `admin`                     |
|                  | Control panel                                                                | Panel           | Doctor, daemon log, settings, tokens and signed-in browsers, restart        | `admin`                     |

The lobby's lights go out when the daemon can't be reached, and come back on with the stream.

The engine room opens the backends, tools, settings and health of the settings page (see [SETTINGS.md](SETTINGS.md)); position templates are in HR, and the message templates stay on that page. Six racks fit, with those that aren't used first; one shows its backend's name while you point at it, and why it isn't used. Workers' tools that need a key are on the workbench, with a card on it while one isn't set up.

In accounting ten meters fit on the wall; with more projects, those near or past their budget stay. A meter goes by the limit that runs out first, with more lamps lit the more is used, so color isn't all that tells them apart. Its project's name shows while you point at it. The panel lists every project.

HR has 24 drawers, by name; with more positions, those someone holds stay, and the panel lists them all. The pinboard shows up to six cards. Staff requests also stay in the tray, as HR takes the `admin` scope and deciding on them only `approve`.

The library has room for 27 playbooks and 27 binders; the panels list them all. A project without notes has no binder; one whose notes can't be loaded does, and the panel says why. The tray on the lessons shelf has paper in it while a draft waits for you.

The test lab has 12 benches, one per project. A bench's screen has a cross while a task that isn't done fails a check it must pass; else it goes by the last task that was checked: a check mark, or an exclamation mark when some of its checks failed or didn't run, or the project's tasks can't be loaded. With more projects, those with something that fails stay, then those with checks.

The archive has room for 18 boxes, those of the projects archived last; the panel lists them all. Its floor is open to whoever may read; only the cabinets take the `admin` scope.

A tool that needs something of the user, such as a key, is set up in the settings under Tools, and a notice about it in the tray leads there.

### Waves

| Wave | Floors                                                             | Why then                                                    |
| ---- | ------------------------------------------------------------------ | ----------------------------------------------------------- |
| 0    | The building, elevator, one floor drawn from data, placeholder art | Everything else stands on it                                |
| 1    | Project floors, lounge, lobby, penthouse                           | The daily loop: watch work, answer the tray, start projects |
| 2    | Accounting, HR, archive                                            | Admin pages that already exist, given a place               |
| 3    | Engine room, roof terrace; day and night cycle                     | Nice to have                                                |
| 4    | Test lab, library                                                  | Waited for roadmap phases 2, 4 and 5, which are done        |

### Workers

| State        | Where and what                                                                | Marker                                                               |
| ------------ | ----------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `hired`      | Comes in at the lobby, rides up, walks to its desk                            | Dashed outline                                                       |
| `working`    | Types at its desk, screen lit                                                 | Pulsing ring or blinking lamp                                        |
| `waiting`    | At the desk, hand raised                                                      | `?` for `reply`, hourglass for a slot, a sandbox or `room` on the PC |
| `paused`     | Chair turned away                                                             | Pause bar                                                            |
| `idle`       | After a minute, takes the elevator to the lounge, or one in three to the roof | Steady ring                                                          |
| `terminated` | Walks out through the lobby; the desk stays empty                             | none                                                                 |

The delay on `idle` matters: workers flip between idle and working between turns, and without it they would bounce between floors. A worker with new work leaves the lounge at once. Labels and colors are those of [DESIGN.md](DESIGN.md#worker-states).

Project managers stay on their floor, by the whiteboard.

### What events look like

| Event                                          | On screen                                                                                                                 |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `message.sent`                                 | On the same floor the sender walks over and a speech bubble shows the subject; otherwise an envelope goes to the post box |
| `tool.call`                                    | The tool's icon over the worker; red when it failed                                                                       |
| `task.updated`                                 | A note moves on the whiteboard; a finished task adds a box                                                                |
| `staff.requested`, `team.proposed`             | Paper lands in your tray                                                                                                  |
| `turn.started` with `actor: ceo`               | The CEO's lamp is on until `turn.finished`                                                                                |
| `message.failed` with `dead`                   | A crumpled letter in the mail room's red bin                                                                              |
| `backend.unavailable`                          | The rack turns red; its workers show the pause bar                                                                        |
| `budget.warning`, `budget.exceeded`            | The project's meter in accounting turns amber or red; so does its floor sign                                              |
| `project.created`                              | A floor is added, and the team gathers in its meeting room                                                                |
| `project.completed`                            | A plaque appears in the lobby, and a parcel on its delivery table                                                         |
| `project.accepted`, `project.change_requested` | The parcel goes; after a change is asked for, the plaque too                                                              |
| `project.archived`                             | The floor goes; its boxes go to the archive                                                                               |

Nothing animates while old events are replayed after a reconnect, or under `prefers-reduced-motion`. At most one bubble per worker.

### Chat

A worker's panel has a chat: your messages to `worker:<id>` and its replies, from `GET /messages` and sent with `POST /messages`.

It is mail, not instant messaging. The worker answers in a later turn, which costs tokens, it may not answer at all, and a paused worker won't. The panel says whether the message is queued, taken or answered.

### While you were away

On opening, a note on the lobby's reception desk: what finished, what failed and what waits for you since your last visit, from the event log. One click opens the tray.

## Look

Concept art: [`concepts/`](concepts/), rendered from [`sheets/office.html`](sheets/office.html) (see [Rendering the concepts](#rendering-the-concepts)). It is drawn in code to show palette, layout and mood, not final sprites.

|                            | Cyber                                                    | Retro                                       |
| -------------------------- | -------------------------------------------------------- | ------------------------------------------- |
| Room                       | Dark glass and steel; a neon trim along floors and walls | Carpet, wood paneling, cream walls          |
| Desks                      | Slim slabs with a glowing edge, flat screens             | Walnut desks, beige CRT monitors            |
| Whiteboard                 | A glass board with glowing notes and lines               | A cork board with memo notes and red string |
| Post box                   | A cyan drop slot                                         | A brass mail chute                          |
| Screens of working workers | Cyan or green                                            | Green phosphor (light), amber (dark)        |
| Night                      | Neon and screens light the room                          | Desk lamps and CRT glow                     |

Labels, badges, bubbles and panels are HTML in the app's own fonts and components, so text stays sharp and themed.

### Day and night

Light mode is day and dark mode is night: windows, sky and lighting follow `data-mode`. The theme switch has four choices, for the whole app:

| Choice       | Mode                                                   |
| ------------ | ------------------------------------------------------ |
| Light        | Day                                                    |
| Dark         | Night                                                  |
| System       | Follows `prefers-color-scheme`, as today               |
| By the clock | Day from 07:00 to 19:00 by your clock, night otherwise |

Dusk and dawn transitions could come later.

### One sprite set, four themes

Rooms and furniture are drawn with a small set of material ramps (floor, wall, trim, wood, metal, screen, paper, glow), a few shades each. At load the game recolors them per theme, from a palette next to the tokens. So the art is drawn once and Cyber and Retro still look different; dark mode also lights lamps and screens. Characters keep their own colors.

This narrows the art: a bought pack must be recolorable, with few colors per material, or be repainted to the ramps.

## Technology

### Renderer: Phaser 4, not PixiJS

PixiJS would still work. It was the better pick for a single floor drawn in code. With pixel art, designed rooms, walking characters and several floors, Phaser ships what PixiJS would leave to write.

| Need                                                            | Phaser 4 (MIT)                                                          | PixiJS 8 (MIT)                      |
| --------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------- |
| Rooms designed in [Tiled](https://www.mapeditor.org), isometric | Built-in loader (CPU tilemap layer; the GPU layer is orthographic only) | Own loader                          |
| Characters from Aseprite                                        | Loads the JSON; animations from its tags                                | Own converter                       |
| Camera, tweens, a scene per floor                               | Built in                                                                | `pixi-viewport` and own code        |
| Path finding, depth sorting                                     | Own code                                                                | Own code                            |
| Size, gzipped, whole library                                    | about 350 kB                                                            | about 255 kB, less when tree-shaken |

The extra size only affects the lazy-loaded building. Phaser 4 is young (April 2026), so the spike proves the setup before anything depends on it.

Under the web server's `script-src 'self'` policy, set `loader.imageLoadType: 'HTMLImageElement'`: the default loads images as `blob:` URLs, which `img-src 'self' data:` refuses. Keep the policy as it is.

### Structure

```text
clients/web/src/office/
  rooms.ts        the kinds of floor, and what each is for        (pure)
  model.ts        snapshot, inbox, staff requests → Building      (pure)
  stack.ts        the building from outside: floors, lit windows  (pure)
  wheel.ts        turns of the wheel → steps                      (pure)
  seats.ts        who sits where, remembered per browser          (pure)
  whereabouts.ts  where each belongs, and how they get there       (pure)
  poses.ts        someone's state → pose and marker               (pure)
  things.ts       the objects that open a panel
  signs.ts        what the tray, the lamp, the meters… show       (pure)
  away.ts         what happened while the user was away
  behaviour.ts    who has a break, what an event looks like       (pure)
  path.ts         ways across a floor, around its furniture       (pure)
  breaks.ts       who is on a break now
  floor-signs.ts  asks for what the things of the floor shown say
  happenings.ts   events → bubbles, walks, who passes the lobby
  bubbles.ts      what shows over people for a moment
  keyboard.ts     PgUp, PgDn and Esc
  palette.ts      theme tokens → material ramps                   (pure)
  game/           Phaser: a scene for the building, one for a floor
  ElevatorPanel.vue, FloorPanel.vue   the floors; who is there
  FloorLabels.vue   the names and bubbles over the drawing
  panels/         what a click opens, from the existing components
clients/web/src/views/OfficeView.vue   queries → model → game
clients/web/public/office/   maps (.tmj), tiles, sprite sheets
```

The game holds no office state: it is told what each floor looks like and reports clicks. Reconnecting is just telling it again. `onEvent` in `api/live.ts` passes on events as they happen.

### Maps

One hand-designed map per kind of floor, and one for project floors. Each has an object layer naming what is clickable, the seats and the doors, so layout changes need no code. A project floor has 10 desks; for a bigger team there are maps with 16 and 22, each the one before with another row of desks.

## Art

**Spec:** 2:1 isometric, 64×32 tiles, characters about 64 px tall, integer zoom with nearest-neighbour scaling.

- **Characters:** walk, sit and type, sit idle, stand with a mug, talk. People walk along the grid, so four directions are enough, and two of those can be mirrored. Varied clothes and hair tell people apart.
- **Furniture:** desk, chair, screen, whiteboard, post box, tray, drafting table, coffee machine, arcade cabinet, sofa, meeting table, filing drawers and cabinets, boxes, shelves, server rack, elevator, reception desk, plants.

### Where it comes from

The art drawn by code stays for now (decided 2026-12-25). Should bought art replace it later, it must be isometric (top-down packs don't fit), have sitting and typing poses, and be recolorable. Checked 2026-12-10, from the store pages; read the license file before buying.

| Pack                                                                                         | Has                                                     | Lacks                                                                    | License on the page                       |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------- |
| [Khaleeji office character](https://othman737.itch.io/khaleeji-office-character), $7.99–9.99 | 8 directions, walk, sit, type, talk; props and tiles    | Variety: one character style plus a winter one; no manual pixel clean-up | No reselling; animations come from Mixamo |
| [Meru Stack office characters](https://merustack.itch.io/office-characters), name your price | 12 characters, 8 directions, walk, drink, Aseprite JSON | Sit and type                                                             | No redistributing the assets              |
| [ThirdAngle office pack](https://thirdangle.itch.io/office-pack), $4.99                      | Furniture on a 64×32 grid                               | Characters                                                               | No redistributing the sprites             |

The repository is public, so bought sprites can't be committed to it unless their author permits that. They would have to stay outside it, and the code would then find art by name from one manifest, with plain placeholder blocks when a file is missing. That manifest is not built yet.

## What the daemon should add

Both are done:

1. `role` on every worker, in the snapshot and in `GET /workers`. Before, it came from `GET /positions`, which needs `admin`.
2. `ceo` in the snapshot: its name, model, `status` and `queueDepth`. Its events carry `actor: ceo` and no `worker_id`, and it is not in `workers`. A token limited to projects doesn't get it, so its penthouse stays dark.

## Build plan

One pull request per step.

| #   | Step                                 | Done when                                                                                                                     | Size         |
| --- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ------------ |
| 1   | `role` and CEO state in the snapshot | In the contract and docs, with tests                                                                                          | S, done      |
| 2   | Spike: Phaser in the web UI          | One Tiled floor recolored per theme and one walking Aseprite character, in the built app under its security policy            | S, done      |
| 3   | Building model and elevator          | `/office` on desktop lists floors and who is on them; zoomed-out building; pure code tested                                   | M, done      |
| 4   | Project floor                        | Seated workers by state; whiteboard, post box and worker panels open                                                          | L, done      |
| 5   | Worker chat and actions              | Message, pause, resume, terminate, reload from a desk                                                                         | M, done      |
| 6   | Life                                 | Walking, lounge, event reactions; reduced motion respected                                                                    | M, done      |
| 7   | Lobby and penthouse                  | Directory, arrivals, while-you-were-away; CEO, tray, blueprint                                                                | M, done      |
| —   | Wave 2, 3, 4                         | A pull request per floor, in the order of [phase 8 of the roadmap](../docs/archive/phases-0-to-9.md#phase-8-the-other-floors) | M each, done |

After step 5, use it for a week before adding more.

## The building so far

`/office` shows the whole building, `/office?floor=project-<id>` or `?floor=penthouse` one floor. Everyone in it is real: they come from the snapshot and follow the event stream.

![The building in the four themes](building/building-themes.png)

![A project's floor, with someone's panel open](building/project-floor.png)

![The whiteboard, opened](building/whiteboard.png)

![Chatting with a worker who has a question](building/worker-chat.png)

![A worker walks over to tell another about the port](building/visit.png)

![The lounge, and someone leaving it for work](building/lounge.png)

![A team that was just hired comes in through the lobby](building/lobby.png)

![The penthouse, with the CEO thinking about a question](building/penthouse.png)

- **Floors:** one per project, newest on top, until it is archived (every ended project can be). Some are locked without the `admin` scope; the elevator passes them.
- **View options:** three buttons under the elevator say how much of the screen the building gets. _Normal_ has the app's menu beside it. _Theatre_ folds that menu away behind a button in the top bar, and is remembered per browser (`aio.office.view`). _Fullscreen_ leaves only the building, its elevator and its panels, and a note when the office restarts or is offline; it ends when you leave the page. `Esc` first closes what is open, then the floor, and only then fullscreen, where the browser lets the page have that key (Chrome and Edge, on https or localhost; there, holding `Esc` always leaves). In other browsers `Esc` leaves fullscreen at once and closes nothing.
- **People:** a project's workers are on its floor, except on a break; the CEO is in the penthouse, and the lounge also has workers without a project.
- **Desks:** a project's workers sit at desks, managers stand by the whiteboard. A workstream sits together, the next one in another row. Nobody moves when someone else comes or goes, also not when the team outgrows its floor and the next map takes over, which keeps the view too; each browser remembers who sits where (`aio.office.seats`). Past 22 desks, the list beside the floor still has everyone.
- **States** show in pose and marker, as under [Workers](#workers): typing with the screen on, a hand raised with `?` or an hourglass, the chair turned away, or sitting before a dark screen. A manager at work writes on the board. Under `prefers-reduced-motion` nothing types or blinks.
- **The whiteboard and the boxes** show real work: a note per task in to do, under way and done (12 per column), and a box per finished task (up to 6).
- **Panels** open over the drawing and leave the rest of the page usable: the whiteboard (tasks, plan, brief), the meeting table (the same, at the plan), the post box (messages) and the boxes (finished tasks), made of the project page's own components. Someone's panel has their card, with pause, resume, reload and terminate, and their open tasks; a chat; and their history. All of them also open from buttons beside the floor. `PgUp` and `PgDn` scroll what is open, and `Esc` goes back one step at a time: out of a text, the panel, the floor. A message being written waits, per project, until it is sent, the page is reloaded or you sign out.
- **Chat:** you _ask_ (a `request`, which the worker always answers), leave a _note_ (an `inform`, which it reads and may not answer) or _answer_ the question it waits with, which went through the CEO. Each message of yours says how far it has come: queued, being read, read or answered. It opens by itself for someone who has something in your inbox, also from "Waits for you" beside the floor; _Clear_ takes what you read out of the inbox. What you are writing is kept per worker, like the post box's drafts, and stays an ask, a note or an answer to that one question, whatever comes in meanwhile; if its question is gone, you choose again.
- **The lobby:** whoever is hired walks in from the front door to the elevator, one after another, and whoever is terminated walks out. The directory says how the office is doing, who is on which floor and who came and went; the mail room has the latest 100 messages of the whole office with how far each has come, those that are still open, of which yours can be dismissed or opened there, and those that could not be delivered, which also fill the red bin until you have looked at them (`aio.office.undeliverable`, per browser: the daemon keeps them for good). A plaque hangs there per completed project, until it is archived (10 on the wall, all in the panel). Across from the elevator is the delivery table: a parcel (three fit) for each completed project whose result you didn't accept yet. Its panel lists every completed project, to accept the result, ask for a change, or go to what it made; the finished work on the project's own floor has the same buttons. The lights go out while the daemon can't be reached.
- **The penthouse:** the CEO at its desk, with a lamp that is on while it thinks. You can only _ask_ it something: it answers a `request` in a turn of its own, and does nothing with a note. Your tray holds paper for what waits for you, and opens the inbox, where an answer you are writing waits as in a chat; a team or plan to approve opens at its project's meeting table. It is dark for a token that doesn't show the CEO.
- **A new project** is described at the front door or on the blueprint, as on the projects page, and you go to its floor. What you typed stays until it is sent. In an office without any project they show the first steps of the web UI: a model, the sandbox, a folder, the project.
- **Small jobs:** the reception desk's panel also has a form to have one worker do something, which comes first when there is no note. The job gets a floor as a project does, without a plan on its meeting table.
- **While you were away:** a card on the reception desk, also told of beside the building, when something happened since you were last there: what finished, what went wrong, who came and went. Each line leads to where it is. "There" is the building open in a tab you look at, with the daemon reachable; less than a minute doesn't count as away, and a computer that slept does. It is kept per browser (`aio.office.seen`, the last event seen) until you read it, and reads the first 2,000 events since, and after more the latest 200 of each kind too.
- **History** shows what the worker was given and did, turn by turn, the latest first (`GET /workers/{id}/history?last=`).
- **Coming and going:** people walk, around the furniture, from and to the elevator in the wall. Whoever is hired comes out of it, and whoever is terminated leaves by it. A person's panel stays open when they go to another floor.
- **Breaks:** a worker who is idle for a minute goes to the lounge, to a sofa, an arcade cabinet or with a mug, and comes back at once when there is work. One in three goes to the roof instead, to a bench, the railing or the parasol; others each day. Their desk stays theirs, and the list beside their floor has them under "In the lounge" or "On the roof". Managers stay. The daemon doesn't say how long someone is idle: the page counts from when it saw them stop or leave the meeting table, and on opening looks in the latest events before it draws anyone.
- **Meetings:** while the plan is made or waits for you, those with nothing else to do stand around the meeting table, up to eight.
- **Events:** for a message to someone on the same floor the sender walks over and says its subject, or its first words when the subject is only "Note" or the like. A click on the bubble opens the message, and it stays while the pointer is on it. Up to three walk at a time; any other message is a letter to or from the post box. A tool shows as an icon over who used it, red when it failed. Notes slide over the whiteboard, and boxes are set down on the pallet.
- **Nothing is acted out twice:** events sent again after a reconnect are skipped, told apart by the pace they come in, as the clocks may differ. Nor is anything while the page is in the background. Under `prefers-reduced-motion` everyone is simply where they belong, and bubbles still show.
- **The floor sign** hangs between the window and the elevator: a play sign while the project goes on, two bars while it is paused and a square before it starts or once it has ended, over a bar that fills as its budget goes, amber when it runs low and red when it is gone. It opens why the project is paused, _Pause_ or _Resume_, what it used and its limits.
- **From outside** each person lights a window: standing at work, a raised hand when waiting, the blind half down when paused, sitting when idle. Those at work come first, up to ten per floor.
- **What waits for you** is marked on its project's floor, and all of it on the penthouse.
- **Below 1280 px** the list of people goes under the drawing, so that a floor still fits beside the elevator.
- **The wheel** takes one step at a time and then rests for a moment, as a trackpad goes on turning (`wheel.ts`).

## What the spike showed

The spike drew one project floor with three made-up workers on fixed routes.

![The floor in the four themes](spike/office-floor-themes.png)

![Zoomed in, after clicking the post box](spike/office-floor-zoom.png)

- **Phaser 4.3 works under the page's security policy as it is.** With `loader.imageLoadType: 'HTMLImageElement'` the built app, served by `server/serve.mjs`, draws with WebGL and logs no policy violations. Canvas stays the fallback.
- **Size:** Phaser is its own chunk, loaded only by `/office`: 1.55 MB, 411 kB gzipped (more than the 350 kB estimated). The rest of the app didn't grow.
- **One set of art, four themes.** The art is drawn in key colors, one per material and shade (`src/office/palette.ts`); the game copies it into canvas textures recolored from the theme's ramps, and redraws them in place when the theme changes, without restarting the scene. Characters are recolored per outfit the same way.
- **Aseprite:** the walk cycle loads from Aseprite's JSON, with `createFromAseprite` making the animations local to each worker, so outfits can share tag names. Two directions are drawn and two mirrored.
- **Tiled:** the floor and walls are tile layers (the CPU layer, as isometric maps need). Phaser draws a tile taller than the grid from its top where Tiled draws it from the bottom, and `addTilesetImage` ignores its offset argument for a tileset the map already names, so the game sets `tileset.tileOffset` itself. Furniture and people are sprites, not tiles, so they sort with the people walking among them. One depth per sprite isn't enough for that, as someone beside a wide table can stand higher on screen than its front corner: `drawOrder` in `iso.ts` draws each thing after all that is behind its footprint, which each furniture frame carries with its anchor.
- **Zoom:** whole steps keep pixels square. The floor shows at the largest zoom that fits, or one step more when that crops no more than 30%: 2x in a window from about 1760 pixels wide, now that panels stand beside it. Dragging looks around.
- **Placeholder art** comes from `clients/web/scripts/office-art.ts` (`npm run office-art` in `clients/web`), which writes the tilesets, the furniture and building atlases, the worker's sheet and the maps to `public/office/`. Bought art replaces those files; the map stays editable in Tiled.

Left for later steps: the asset manifest with placeholder blocks for missing files.

## Phones and accessibility

- The building opens at 1024 px and wider with a mouse; below that the link is hidden and `/office` says it needs a wider screen.
- The elevator and panels are HTML and work from the keyboard. The side panel lists who is on the floor, and the admin pages remain the full non-visual way in.
- States differ by pose and marker, not color alone.
- `model`, `seats`, `poses`, `behaviour`, `path` and `palette` are unit-tested with Vitest. `OfficeView` is tested with a fake game, since happy-dom can't render.

## Rendering the concepts

```bash
node design/sheets/render.mjs office
```

It writes `design/concepts/<view>-<style>-<mode>.png`, with the same Chromium as the design sheets.
