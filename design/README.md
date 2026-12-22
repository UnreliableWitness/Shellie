# MIAC design mockups

Copied from the design canvas on 2026-10-14: https://claude.ai/artifact/4kbfLSRgmPYqtrJWZ6yoMJ
The canvas is the source of truth; these are a snapshot for reference while building.

Each `mockups/*.dc.html` is one screen as HTML with inline styles plus a small `class Component` script
holding the sample data. They use the canvas's `<x-dc>` / `{{hole}}` / `<sc-for>` template format, so they
don't render standalone in a browser; read them for layout, copy, colors and data shapes, or open the canvas link to see them.
`mockups/canvas.json` lists the screens and their order.

| File | Screen |
|---|---|
| `Main.dc.html` | 1. Workspace: task list per repo, task header with AI cost, terminal tabs (Claude Code, PowerShell, dev) |
| `NewTask.dc.html` | 2. New task from a work item: pick item, repo, base, branch, setup and start options |
| `Setup.dc.html` | 3. Task setup running: step list plus live log (worktree, copy .env, npm ci, build) |
| `Done.dc.html` | 4. Finish task: safety checks, final AI usage to work item, clean up worktree/branch |
| `Settings.dc.html` | 5. Settings: repos and `.miac.yml`, Azure DevOps connection, rate table and currency (superseded by the 2026-11-02 Settings redesign, `docs/superpowers/specs/2026-11-02-settings-redesign-design.md`) |
| `Usage.dc.html` | 6. Task AI usage: per-session tokens and cost, custom fields and comment on the work item |
| `Invoicing.dc.html` | 7. AI cost per customer for invoicing, per period, with CSV export |

**Dreams** (2026-11-20), canvas "Shellie Dreams": https://claude.ai/artifact/UpRsPykwKeKdEo2iWdQoLn. Snapshot in
`mockups/dreams/`, same format, with its own `canvas.json`; spec `docs/superpowers/specs/2026-11-20-dreams-design.md`.

| File | Screen |
|---|---|
| `dreams/Main.dc.html` | 1. Home, the morning after: the While you were away band with a dream result to review |
| `dreams/Dreams.dc.html` | 2. Dreams: state, status strip, results waiting, repos with Dream now, journal |
| `dreams/Review.dc.html` | 3. Reviewing a dream: proposals, evidence quotes, changed lines, drop, Open as a task |
| `dreams/Setup.dc.html` | 4. Let Shellie dream: model and test, daily limit, when, repos and folders, the confirm panel |
| `dreams/States.dc.html` | 5. The dream status line in the navigation in each state, its panel, the switched-off notice |

Visual language (sub-project 6 replaces the mockups' greys): space-black ground `#090b10` (`#07080c` void,
`#0c0e14` panels), `#1d2230` hairlines, amber `#f0a443` as the one accent, cream `#f6e7c8` for highlights. Instrument
motifs: the Mind dial mark, ring gauges, bracketed values, tick rules and small spaced-out labels. IBM Plex Sans for UI,
JetBrains Mono for code, ids, paths and money, both bundled with the app (no font downloads).

**Quiet shell** (2026-11-23), canvas "Shellie Quiet Shell": https://claude.ai/artifact/WwAVSXyXiLq69UNZcWeskr. Snapshot in
`mockups/quiet-shell/`, same format, with its own `canvas.json`; spec `docs/superpowers/specs/2026-11-23-quiet-shell-design.md`.
The mockups show layout and wording in the instrument palette above; the app was built with its own tokens.

| File | Screen |
|---|---|
| `quiet-shell/Main.dc.html` | 1. Working: the nav (palette field, Home, tasks), the tab row with cost and the task menu, the terminal |
| `quiet-shell/Palette.dc.html` | 2. The palette: this task's actions and the places, by typing |
| `quiet-shell/Attention.dc.html` | 3. For you at the foot of the nav, a view opened as a tab, the task menu open |
| `quiet-shell/Home.dc.html` | 4. Home as the hub: what waits, Places, quiet links |

**System map in the brain** (2026-12-14), canvas "Brain Explore: the running system": https://claude.ai/artifact/KAmhwUQeqaVPuydbfqqp66.
Snapshot of the approved board in `mockups/brain-system-map/Flat.dc.html` (the canvas's second board, 3D spheres, was dropped);
spec `docs/superpowers/specs/2026-12-14-brain-system-map-design.md`.

**Ontology in the brain** (2026-12-14), canvas "Shellie brain ontology": https://claude.ai/artifact/S1Vgthnr3N9NNUf6hFx8Wf. Snapshot in
`mockups/brain-ontology/`, same format, with its own `canvas.json`; spec `docs/superpowers/specs/2026-12-14-brain-ontology-design.md`.

| File | Screen |
|---|---|
| `brain-ontology/Main.dc.html` | 1. The Ontology tab: the brain's kinds as cards in three frames, relations as arrows, the questions row, look inside, the details bar |
| `brain-ontology/Proposal.dc.html` | 2. Shellie's proposal, waiting for review: dashed candidate cards, Keep, Drop or Same as, Dismiss and Accept |

**Bot cockpit** (2026-12-21), canvas "Bot cockpit": https://claude.ai/artifact/QWJxgKqy3o4GZtYr9hCQrB. Snapshot in
`mockups/bot-cockpit/`, same format, with its own `canvas.json`; spec `docs/superpowers/specs/2026-12-21-bot-cockpit-design.md`.

| File | Screen |
|---|---|
| `bot-cockpit/Main.dc.html` | A, chosen: the Bots page; click a bot for its cockpit, or New bot |
| `bot-cockpit/Cockpit.dc.html` | A: a bot's cockpit |
| `bot-cockpit/Wide.dc.html` | A: the cockpit on a 1920 window, full width |
| `bot-cockpit/OneScreen.dc.html` | B, not chosen: list and cockpit on one screen |

**Implementer bot, release 1** (2026-12-22), canvas "Implementer bot, release 1": https://claude.ai/artifact/LeEVGhDcQkRZUznmBA4vu7. Approved.
Snapshot in `mockups/implementer-1/`, same format, with its own `canvas.json` and a picture of each board; spec `docs/superpowers/specs/2026-12-22-implementer-bot-design.md`.

| File | Screen |
|---|---|
| `implementer-1/Main.dc.html` | The run page: it asked, and waits for a reply |
| `implementer-1/Practising.dc.html` | The run page while practising: Post these questions |
| `implementer-1/Clear.dc.html` | The run page: the item is clear |
| `implementer-1/Person.dc.html` | The run page: left to a person |

**The brain, redesigned** (2026-12-21), canvas "Shellie brain, redesigned": https://claude.ai/artifact/3dJfFtNa3htnc9Hs15dvr4. Snapshot in
`mockups/brain-redesign/`, same format, with its own `canvas.json`; spec `docs/superpowers/specs/2026-12-21-brain-redesign-design.md`.

| File | Screen |
|---|---|
| `brain-redesign/Main.dc.html`, `HomeDark.dc.html` | Home: the project's parts in the middle of the star sky, the ask box, questions, what changed |
| `brain-redesign/Project.dc.html`, `ProjectDark.dc.html` | Project: every repository and how they fit, the chosen one beside the map |
| `brain-redesign/Structure.dc.html` | Structure (the ontology): kinds, must and may rules, connections, what is missing |
| `brain-redesign/Pages.dc.html`, `Answer.dc.html`, `Decide.dc.html` | Pages as a book or a sky; an answer with its pages lit; Shellie's questions |
| `brain-redesign/Sources.dc.html`, `Cost.dc.html`, `Settings.dc.html` | Sources; AI and cost; Settings |
| `brain-redesign/FirstTime.dc.html`, `FirstPages.dc.html`, `DayOne.dc.html` | No brain yet; the first document being read; an existing brain on day one |
| `brain-redesign/Task.dc.html`, `Help.dc.html` | The Brain tab of a task; How this works |
| `brain-redesign/Where.dc.html`, `SettingsMap.dc.html`, `Words.dc.html` | Tables: where every feature, setting and word of today goes |

**The brain's Project screen in plain words** (2026-12-21), canvas "Shellie brain project screen": https://claude.ai/artifact/MhRCKLVKtWA5tBkhoBFyiu.
Snapshot in `mockups/brain-project/`, same format, with its own `canvas.json`; spec `docs/superpowers/specs/2026-12-21-brain-project-screen-design.md`.

| File | Screen |
|---|---|
| `brain-project/Main.dc.html` | 1. Every day: what is left to set up on this computer, the parts of the project, the chosen part with its picture |
| `brain-project/Edit.dc.html` | 2. Change a part: the form in the same place, a suggestion as a yes/no question |
| `brain-project/FirstTime.dc.html` | 3. First time: tick the repositories that belong, say what you do with each, one button |
