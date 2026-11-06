# UI reference — PowerCal app design

`Power Cal - App Design.figcraft` (408 KB) is the visual reference for future UI work.
It is a design file, not application code — nothing in `src/` reads or imports it.

## What is inside

A six-page FigCraft document (918 frames, 1852 text layers):

| Page | Contents |
|---|---|
| `00 Brand` | Logo lockups (mark, wordmark, app icon), brand statements, voice rules |
| `01 Foundations` | Colour, typography, spacing, elevation |
| `02 Components` | Buttons, inputs, cards, chips, list rows, navigation |
| `03 Desktop` | The desktop app: Plan · Today · Calendar · Queue · Tasks · Notes · Context |
| `04 Mobile` | The same product at phone width |
| `05 Flow` | Screen-to-screen flows |

It designs a calendar-first planner ("PowerCal") that also shows a connected social
account: a workspace switcher, `@powercal.studio`, `TikTok connected`, and a
"Post goes out · 19:00 · TikTok" entry on the day view.

## Palette (read from the document)

| Role | Value |
|---|---|
| Paper | `#fdfbf7` (surfaces `#f7f4ee`, `#efe9df`, `#fbf7f0`) |
| Ink | `#1f1b16`, `#141210` |
| Muted text | `#72695e`, `#5e554a`, `#7b7266` |
| Accent | `#c2410c` (burnt orange), tint `#f7e3d6` |
| Success | `#16a34a` |

Warm, low-chroma, a single accent, no gradients — the whole board is built from
these values.

## How to open it

- FigCraft CLI: `figcraft-cli --help`, then open the file.
- Craft MCP: `craft_apps` → `craft_tools { app: "figcraft" }` → `craft_call`.
- The file is a zip holding `document.json` (2.2 MB), `thumbnail.png` and a version
  index; use the tools above rather than hand-editing that JSON.

## How to use it

- Treat it as direction for layout, spacing, type scale, colour and component
  patterns when a UI task asks for this look.
- It carries its own product name and copy (`PowerCal`, `@powercal.studio`).
  Relate Social keeps its own identity unless the task says otherwise.
- Verify against the running app (`pnpm dev`), not the file alone: the reference
  has no bearing on publishing behaviour, data or routes.
