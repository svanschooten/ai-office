# Design language

AI.Office's clients have two design languages, **Cyber** and **Retro**, each in a light and a dark mode: four themes. Every theme uses the same semantic tokens, so a screen is built once and looks right in all four. The design sheets ([`cyber.png`](cyber.png), [`retro.png`](retro.png)) show the tokens in use; they are rendered from [`sheets/`](sheets/) (see [Rendering the sheets](#rendering-the-sheets)).

The first versions of these sheets, made with an image generator, are kept as [`AI_Office_design_future.jpeg`](AI_Office_design_future.jpeg) and [`AI_Office_design_retro.jpeg`](AI_Office_design_retro.jpeg). Where they disagree with this page, this page wins.

## Philosophy

An office, not a server farm. Workers are hires with names, positions are job descriptions, teams are temporary project forces, the CEO governs and the user is the board of directors. The interface makes that tangible: people and paperwork, not processes and logs.

| | Cyber | Retro |
|---|---|---|
| Mood | Cybernetic high-tech: a telemetry HUD over a live operation | 70s–90s corporate: tactile bureaucracy, manila and Bakelite |
| Motifs | Data grids, HUD panels, glowing state indicators, sandboxed terminal nodes, node pipelines | Manila folders, paperclips, rubber stamps, ledger lines, dot-matrix indicators, beveled insets |
| Surfaces | Flat chassis panels with a hairline border; a glow in dark mode | Paper cards with a soft bevel; a faint paper grain |
| A worker that works | A pulsing neon ring | A blinking dot-matrix lamp |
| A refused item | A coral alert frame | A red **REJECTED** stamp |

## Themes

The root element carries both axes:

```html
<html data-style="cyber" data-mode="dark">
```

`data-style` is `cyber` or `retro`. `data-mode` is `light` or `dark`; it follows the system (`prefers-color-scheme`) until the user picks one, or picks the clock: light from 7:00 to 19:00, dark otherwise. Both choices are remembered per browser.

## Color

### How accents work

Every accent has two values:

- **fill**: the color as designed, for badges, icons, bars and backgrounds. Text on a fill uses the accent's **on** color.
- **fg**: a text-safe variant, at least 4.5:1 against both the background and the surface. Use it whenever the accent color is text: a link, a status word, a number.

A fill under 3:1 against the background (marked *) needs a 1px border in its fg color, so that the shape stays visible. A fill marked *surface only* is too close to the background for anything but large areas.

### Base tokens

| Token | Use | Cyber light | Cyber dark | Retro light | Retro dark |
|---|---|---|---|---|---|
| `--bg` | Page background | `#F3F6FA` Ice Cyber | `#0B0F19` Deep Void | `#F6F1EA` Manila Cream | `#14100C` Bakelite |
| `--surface` | Panels, cards | `#FFFFFF` Chassis White | `#121826` Slate Chassis | `#FAF7F2` Warm Linen | `#1C1712` Deep Walnut |
| `--sunken` | Inputs, code, wells | `#E6ECF3` | `#080B12` | `#EEE6D8` | `#0E0B08` |
| `--text` | Body text | `#0F172A` Deep Slate | `#F1F5F9` Glaze Silver | `#1C2229` Carbon Ink | `#F59E0B` Phosphor Amber |
| `--text-muted` | Secondary text | `#475569` | `#94A3B8` | `#5B5346` | `#C6B499` Muted Paper Tan |
| `--border` | Dividers, panel edges (decorative) | `#CBD5E1` | `#1E2938` Sub-Grid | `#D6CBB8` | `#382E22` Filing Rust |
| `--border-strong` | Form controls, focus-free outlines (≥ 3:1) | `#64748B` | `#5B6B82` | `#8A7B63` | `#7A6750` |

### Accents

Cyber:

| Accent | Light fill | Light fg | Light on | Dark fill | Dark fg | Dark on |
|---|---|---|---|---|---|---|
| `cyan` | `#0284C7` | `#0369A1` | dark | `#00F0FF` | `#00F0FF` | dark |
| `violet` | `#7C3AED` | `#6D28D9` | white | `#A855F7` | `#C084FC` | dark |
| `teal` | `#0D9488` | `#0F766E` | dark | `#14B8A6` | `#2DD4BF` | dark |
| `green` | `#059669` | `#047857` | dark | `#00FF99` | `#00FF99` | dark |
| `red` | `#DC2626` | `#B91C1C` | white | `#FF2E63` | `#FF5C7F` | dark |
| `amber` | `#D97706`* | `#B45309` | dark | `#FFB800` | `#FFB800` | dark |

Retro:

| Accent | Light fill | Light fg | Light on | Dark fill | Dark fg | Dark on |
|---|---|---|---|---|---|---|
| `navy` | `#1E3A60` Executive Navy | `#1E3A60` | white | `#1A2140` *surface only* | `#93A9D6` | white |
| `green` | `#255138` Ledger Green | `#255138` | white | `#10B981` Phosphor Green | `#10B981` | dark |
| `red` | `#B91C1C` Stamp Red | `#B91C1C` | white | `#DC2626` | `#F87171` | white |
| `amber` | `#D97706`* CRT Amber | `#92400E` | dark | `#F59E0B` | `#F59E0B` | dark |
| `memo` | `#FBE696` *surface only* | `#6B5B10` | dark | `#C9B458` | `#E9D58A` | dark |
| `brown` | `#8B5E34` Cork | `#6B4423` | white | `#7A5A3A`* | `#C9A27A` | white |

"dark" is the theme's darkest ink (`#0B0F19` in Cyber, `#1C2229` in Retro); "white" is `#FFFFFF`.

Changed from the first sheets: retro dark's Phosphor Green is `#10B981` (the first `DESIGN.md` said `#100981`, a dark blue at 1.2:1); text-safe fg variants were added wherever a fill is under 4.5:1; navy in retro dark and memo yellow in retro light are surfaces only.

### Semantic colors

Components use these, never an accent by name.

| Token | Cyber | Retro |
|---|---|---|
| `--accent` (primary action, links, focus) | `cyan` | `navy` |
| `--accent-2` (secondary emphasis) | `violet` | `amber` |
| `--ok` | `green` | `green` |
| `--warn` | `amber` | `amber` |
| `--danger` | `red` | `red` |
| `--info` | `teal` | `navy` |
| `--highlight` (notes, pinned, new) | `violet` | `memo` |
| `--paused` | `violet` | `brown` |

Each exists as `--ok-fill`, `--ok-fg` and `--ok-on`, and so on.

## Typography

| Role | Cyber | Retro | Used for |
|---|---|---|---|
| Display | Space Grotesk | IBM Plex Serif | Page titles, panel headings, names of people and projects |
| UI | Inter | IBM Plex Sans | Navigation, labels, body text, buttons |
| Mono | JetBrains Mono | Courier Prime | IDs, code, logs, JSON, token counts, budgets |

| Style | Size / line height | Weight | Font | Notes |
|---|---|---|---|---|
| H1 | 24 / 32 | 700 | Display | |
| H2 | 18 / 26 | 600 | Display | |
| H3 | 14 / 20 | 500 | Display | |
| Body | 13 / 20 | 400 | UI | |
| Label | 11 / 16 | 600 | UI | Uppercase, letter spacing 0.06em |
| Code | 12 / 18 | 400 | Mono | |
| Badge | 10 / 14 | 700 | Mono (Cyber), UI (Retro) | Uppercase, letter spacing 0.08em |

Fonts are bundled with the client (`@fontsource`), never loaded from a CDN: the office runs on localhost and offline.

## Spacing and shape

An 8px grid: 4px for fine adjustments, 8px between small items and inside small cards, 16px panel padding, 24px between panels, 32px page gutters. On a phone, gutters drop to 16px.

| Token | Cyber | Retro |
|---|---|---|
| `--radius` | 6px | 3px |
| `--radius-badge` | 6px | 2px |
| `--panel-border` | 1px solid `--border` | 1px solid `--border` |
| `--panel-shadow` | none (light), 0 0 0 1px `--border` and a 12px `--accent` glow at 8% (dark) | 1px 1px 0 white inset, 2px 2px 0 `--border` (a bevel) |
| `--texture` | A 24px grid at 4% `--border` | Paper grain at 3% |

## Agents

### Roles

The code knows three roles (`ceo`, `project_manager`, `worker`). A badge's color comes from the role; its icon comes from the position.

| Role | Color | Cyber icon | Retro icon |
|---|---|---|---|
| CEO | `amber` | Crown | Gold crown seal |
| Project manager | `--accent` (cyan, navy) | Crosshair | Rosette |
| Worker | `green` | Per position | Per position |

Position icons, the same in both styles (Lucide names): coder `code`, tester `bug`, architect `blocks`, designer `pen-tool`, researcher `search`, analyst `chart-line`, writer `feather`, proofreader `spell-check`, marketer `megaphone`, legal `scale`, hr `users`, economist `landmark`, manager `briefcase`, math `sigma`, physicist `atom`, civil-engineer `construction`, mechanical-engineer `cog`. A custom position without one gets `user`.

There is no auditor agent. The audit log (`GET /events/log`, `GET /events/verify`) has its own view, marked with a shield in `red`.

### Worker states

The states come from the worker lifecycle (`packages/core/src/lifecycle/worker.ts`).

| State | Label | Color | Cyber | Retro |
|---|---|---|---|---|
| `working` | ACTIVE | `--ok` | Pulsing ring | Blinking lamp |
| `idle` | IDLE | `--info` | Steady ring | Unlit lamp, "resting" stamp |
| `hired` | HIRED | `--info` | Dashed ring | Paperclipped card |
| `waiting` | WAITING | `--warn` | Bracketed pulse `< >` | Queue bracket `[ ]` |
| `paused` | PAUSED | `--paused` | Ring with a pause bar | "On hold" tab |
| `terminated` | TERMINATED | `--text-muted` | Hollow ring | Strikethrough tag |

**BLOCKED** (`--danger`) is not a worker state: it marks a blocked task on the board, a faulted backend and a dead message.

A badge never relies on color alone: it always carries its label, and its icon differs per state.

### Motion

Pulses and glows run at most once a second and stop under `prefers-reduced-motion`, leaving the static state.

## Components

The sheets show each of these in both styles:

- **App shell**: sidebar (Inbox, Projects, Workers, Activity, Usage, Audit), top bar with the office status, the theme switch and the user.
- **Inbox item**: the question, who asks and why, with **Approve** (`--ok`) and **Reject** (`--danger`) or an answer field.
- **Task board**: columns per task status; a card shows the title, the owner's badge and the time in the column.
- **Worker card**: name, position, role badge, state badge, current task.
- **Message**: sender badge, subject, markdown body; the user's own on the right.
- **Event row**: time (mono), type, subject, a link to what it concerns.

The office visualization ("gamified client") is a later client; see [the proposal](GAME.md). It uses these tokens and has none of its own.

## Accessibility

- Text at least 4.5:1; large text (18px+, or 14px+ bold), icons, form control borders and focus rings at least 3:1. The token tables above meet this; a test in the web client checks every theme.
- Focus is always visible: a 2px `--accent-fg` ring, offset 2px.
- Every state has a label and an icon, not only a color.

## Rendering the sheets

The sheets are HTML using the tokens above. To render them again after changing a token:

```bash
node design/sheets/render.mjs
```

It needs a Chromium; it uses Playwright's if installed (`npx playwright install chromium`).
