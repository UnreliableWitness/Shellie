# System map, step 1: the map from the brain — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A System screen per brain that draws the brain's components, nested, with the flows between them, from structured lines in the component pages' headers.

**Architecture:** `pages.ts` parses new optional header lines into `WikiPage.system`. A pure assembler in main turns all pages into one `SystemMap` (components, parents, flows, environments, problems) served by `brain:system`. The renderer lays it out with a pure, stable layout and draws it with three.js (a flat DOM map when WebGL is missing, and an outline for keyboard and screen readers). Skills v12 teach capture, sync and tidy to write and repair the lines; the brain's own check reports broken ones as tidy findings.

**Tech Stack:** TypeScript, React, three.js 0.187 (already used by `components/brain/sky/`), `yaml` (already used by `pages.ts`), Vitest, oxlint/oxfmt.

**Spec:** `docs/superpowers/specs/2026-12-10-system-map-design.md` (step 1 of its three). Mock: https://claude.ai/artifact/WfJZCkiimsXcJrZHTCvuEG

## Global Constraints

- Opening the screen starts no agent and costs no AI.
- All new header lines are optional: a brain without them stays valid and gets no new finding.
- An inferred fact is drawn dashed; an unknown is absent, never guessed. `known` is `read` unless it says `inferred`.
- Nothing secret is read into the map: names and ids only.
- No file jargon on screen ("frontmatter", paths with `wiki/`); a component is called by its page title.
- Telemetry carries counts and choices only, never names of components, resources or groups; `docs/telemetry.md` in step.
- Skills version goes 11 → 12 once. A brain on older skills still shows the map from what its pages hold.
- Step 1 reads and shows `environments` when a page has them, and has the switch when the brain names at least one environment. Filling them from repositories and from Azure is steps 2 and 3: no repository or `az` access here.
- One parent per component.
- Checks before the PR: `npm test`, `npm run typecheck`, `npm run lint`; a note in `docs/changes/`.

## Review Focus

- A header written loosely by an agent (a flow as a plain string, `part_of` with or without `wiki/` and `.md`, a title instead of a file name, `environments` as a list): the map must take what it can and never throw; what it cannot read is a problem on that component, not a blank screen.
- A loop of parents (a part of b, b part of a) or a component that is its own parent: no endless loop in assembling, layout or roll-up; both show at top level with a problem.
- A large brain (300 components, 1000 flows): assembling and layout stay under a frame budget that keeps the screen usable (layout under 200 ms in a unit test), and the scene does not create one draw call per label.
- No WebGL (remote desktop, old driver): the flat map shows the same content and the same strip.
- A brain with no component pages, or with component pages that have none of the new lines: the screen explains what the map is made from; components without lines still appear as plain boxes (kind unknown, no flows).

---

### Task 1: The header lines and their types

**Files:** Create `src/shared/systemMap.ts`; Modify `src/main/brain/pages.ts`; Test `src/main/brain/pages.test.ts`, `src/shared/systemMap.test.ts`.

**Interfaces — Produces:**

```ts
// src/shared/systemMap.ts
export const SYSTEM_KINDS = ['system','website','api','function','container-app','app-service','database','storage','queue','cache','key-vault','monitoring','cms','erp','identity','external','person'] as const;
export type Known = 'read' | 'inferred';
export type PageFlow = { to: string; what: string | null; how: string | null; known: Known; sources: string[] };
export type PageEnvironment = { absent: true } | { absent: false; name: string | null; group: string | null; id: string | null; declared: string | null; known: Known };
export type PageSystem = { kind: string | null; kindKnown: Known; partOf: string | null; partOfKnown: Known; known: Known; flows: PageFlow[]; environments: Record<string, PageEnvironment>; unread: string[] };
/** `component-website`, from `wiki/component-website.md`, `component-website.md`, `component-website` or `Component-Website`. */
export function componentId(ref: string): string;
```

`WikiPage` gains `system: PageSystem | null` (null when the page has none of `kind`, `part_of`, `flows`, `environments`).

- [ ] **Step 1: failing tests** in `pages.test.ts`: the spec's example block parses to the exact `PageSystem`; `qa: absent` → `{absent:true}`; `kind: {value: database, known: inferred}` and `part_of: {page: x, known: inferred}` set the `*Known` fields; loose forms are taken (`flows: [component-ods]` → one flow with `what: null`; `flows: "x"` → `unread: ['flows']`; `environments: [prod]` → `unread: ['environments']`; a flow without `to` is dropped and `unread` has `'flows'`); `componentId` cases above. A page with only today's fields has `system: null`.
- [ ] **Step 2:** run `npx vitest run src/main/brain/pages.test.ts src/shared/systemMap.test.ts` — Expected: FAIL (no `system`, no module).
- [ ] **Step 3:** implement `componentId` and `parseSystem(data: Record<string, unknown>): PageSystem | null` in `pages.ts`, called from `parsePage`. Never throws; strings trimmed; keys of `environments` lower-cased.
- [ ] **Step 4:** run again — Expected: PASS.
- [ ] **Step 5:** commit `System map: the header lines`.

### Task 2: Assembling the map, and `brain:system`

**Files:** Create `src/main/brain/systemMap.ts`; Modify `src/shared/systemMap.ts`, `src/shared/ipc.ts`, `src/main/brain/brainHandlers.ts`; Test `src/main/brain/systemMap.test.ts`, `src/main/brain/brainHandlers.test.ts`.

**Interfaces — Consumes:** `WikiPage.system`, `componentId`. **Produces:**

```ts
export type SystemComponent = { id: string; page: string; title: string; summary: string; kind: string | null; known: Known; parent: string | null; children: string[]; depth: number; sources: string[]; environments: Record<string, PageEnvironment>; problems: string[] };
export type SystemFlow = { id: string; from: string; to: string; what: string | null; how: string | null; known: Known; sources: string[] };
export type SystemMap = { components: SystemComponent[]; flows: SystemFlow[]; environments: string[]; roots: string[] };
export function assembleSystemMap(pages: WikiPage[]): SystemMap;   // main
/** The flows to draw when only `visible` components are shown: each end lifted to its nearest visible ancestor, same-pair flows merged (what joined, inferred only if all are), self-flows dropped. */
export function visibleFlows(map: SystemMap, visible: ReadonlySet<string>): SystemFlow[];   // shared
```

IPC: `'brain:system': { args: [brainId: string]; result: SystemMap }`.

Rules: a component is every `wiki/component-*.md` page (with or without `system`). `parent` is `partOf` when it names a component and makes no loop, else null with a problem (`part of a page that is not there`, `is part of itself`). A flow whose `to` names no component is kept out of `flows` and is a problem on its source (`sends to a page that is not there: <ref>`). `unread` entries become problems (`could not read its <field>`). `environments` = union of keys, ordered dev, test, qa, acceptance, staging, production/prod first, then by name. `known` of a component is `inferred` when its page says so. Titles fall back as `pageRows` does today.

- [ ] **Step 1: failing tests**: nesting three deep with `children`, `depth`, `roots`; a two-page parent loop and a self-parent end at top level with the problems; a flow to a missing page is a problem and not a flow; the environment order; `visibleFlows` merges `fe→ods` and `api→ods` into `website→ods` when only roots are visible, drops a flow inside one root, and stays inferred only if all merged flows are; 300 components / 1000 flows assemble in under 200 ms; the handler returns the map for a scaffolded brain with two component pages.
- [ ] **Step 2:** run `npx vitest run src/main/brain/systemMap.test.ts src/shared/systemMap.test.ts` — Expected: FAIL.
- [ ] **Step 3:** implement; the handler reads with `readPages(brainOf(id).path)`.
- [ ] **Step 4:** run those and `src/main/brain/brainHandlers.test.ts` — Expected: PASS.
- [ ] **Step 5:** commit `System map: assembling, brain:system`.

### Task 3: The check and the tidy know the new lines

**Files:** Modify `src/shared/brain.ts` (finding kind `map`, in `TIDY_KINDS`), `src/main/brain/check.ts`, `src/renderer/components/brain/findingWords.ts`; Test `check.test.ts`, `findingWords.test.ts`, `brain.test.ts`.

**Interfaces — Consumes:** `assembleSystemMap`. **Produces:** findings `{kind:'map', page, detail}` with details exactly the problems of Task 2.

- [ ] **Step 1: failing tests**: a page whose `part_of` names nothing gives one `map` finding; a brain with none of the new lines gives none; `findingSentence` says `"website: is part of a page that is not there"` style sentences without `wiki/` or `.md`; `TIDY_KINDS.has('map')`.
- [ ] **Step 2:** run — Expected: FAIL.
- [ ] **Step 3:** implement (the check calls the assembler once per run).
- [ ] **Step 4:** run `npx vitest run src/main/brain/check.test.ts src/renderer/components/brain/findingWords.test.ts src/shared` — Expected: PASS.
- [ ] **Step 5:** commit `System map: broken map lines are findings the tidy takes`.

### Task 4: Skills v12

**Files:** Modify `src/main/brain/templates.ts`, `src/shared/brain.ts` (`SYSTEM_TEMPLATES = 12`, `systemReady(brain)`); Test `templates.test.ts`, `scaffold.test.ts`, `brain.test.ts`.

- [ ] **Step 1: failing tests**: `TEMPLATES_VERSION === 12`; the schema text names `kind`, `part_of`, `flows`, `environments`, `known: inferred`, the list of kinds and the rule "one `component-*` page per flow end, kind `external` for an outside system"; the capture and sync skills say to write these lines when a source says how parts connect, what a part is made of or what it is called in an environment, and never to write a secret; the tidy skill says for a `map` finding: repoint to the page that was meant, never remove the line, never make a stub page.
- [ ] **Step 2:** run `npx vitest run src/main/brain/templates.test.ts` — Expected: FAIL.
- [ ] **Step 3:** write the texts (the spec's "The data" block is the example to embed).
- [ ] **Step 4:** run with `scaffold.test.ts`, `brain.test.ts` — Expected: PASS.
- [ ] **Step 5:** commit `System map: skills v12`.

### Task 5: A stable layout

**Files:** Create `src/renderer/components/system/systemLayout.ts`; Test `systemLayout.test.ts`.

**Interfaces — Produces:**

```ts
export type Box = { id: string; x: number; y: number; w: number; h: number };
/** The children of `parent` (null = the roots), laid out in rows by flow order: a component sits to the right of what sends to it; ties by title. Same input, same output. */
export function layoutLevel(map: SystemMap, parent: string | null, flows: SystemFlow[]): Box[];
export type Route = { flowId: string; points: [number, number][] };
/** One straight or one-bend line per flow between box edges; two flows between the same pair run side by side. */
export function routeFlows(boxes: Box[], flows: SystemFlow[]): Route[];
```

- [ ] **Step 1: failing tests**: a chain a→b→c is left to right in that order; a cycle a→b→a does not hang and places both; no two boxes overlap for 1, 6, 30 and 300 components; adding one unconnected component moves no existing box; 300 components in under 200 ms; routes start and end on box edges and a↔b gives two separate routes.
- [ ] **Step 2:** run `npx vitest run src/renderer/components/system` — Expected: FAIL.
- [ ] **Step 3:** implement: longest-path layering with cycle edges ignored in visit order, rows wrapped at 6 per layer, fixed box 220×96 and gaps 150×194 (the mock's numbers).
- [ ] **Step 4:** run — Expected: PASS.
- [ ] **Step 5:** commit `System map: layout`.

### Task 6: The screen

**Files:** Create `src/renderer/screens/SystemScreen.tsx`, `src/renderer/components/system/{SystemScene.ts,SystemFlat.tsx,SystemOutline.tsx,SystemStrip.tsx,systemWords.ts}`, `src/renderer/styles/system.css`; Modify `src/renderer/store.ts` (view `{kind:'system'; brainId}`), the app's view switch, `src/renderer/screens/BrainScreen.tsx` (a "System" entry in the brain's switch that goes there), the project page's brain block (a "System" link); Tests beside each.

**Interfaces — Consumes:** `brain:system`, `visibleFlows`, `layoutLevel`, `routeFlows`. **Produces:** `SystemScene` with the same seam as `SkyScene` (constructed with a canvas and handlers, `set(view)`, `dispose()`), so tests fake it as `BrainSky.test.tsx` fakes `SkyScene`.

Behaviour (the mock is the reference):
- Header: brain name, a trail of the opened component's ancestors (each a button), the environment switch (`All` + the map's environments) only when the map has environments.
- Canvas: the children of the opened component (roots at first) as boxes with depth, flows as lines with a moving dash in the flow's direction, dashed and still when inferred; a faded box when the chosen environment says `absent`. Click selects; double click, Enter or "Look inside" opens a component that has children; Escape or the trail goes out. Reduced motion: no moving dash.
- Strip: title, kind in words (`systemWords.ts`), in an environment its name and group or "not known for <env>" / "Does not exist in <env>", what it sends and receives, "Known from n sources" with the sources as links that open in Read, problems in plain words, buttons "Look inside", "Open page", "Something is wrong here" (opens the brain's Add with the note prefilled `About <title>: `). No "Open in Azure" in step 1.
- A selected flow shows from, to, what, how, known or inferred, and its sources.
- Search: a field that filters by title, kind and environment names and opens the level of the first match.
- Outline: a tree (role `tree`) of the same components and flows, always in the DOM, visually shown by a "List" toggle.
- No WebGL: `SystemFlat` (absolutely placed DOM boxes and SVG lines from the same layout) with the same strip.
- Empty states: no component pages → "This brain knows no parts of the system yet. Add an architecture note or a diagram and they appear here." with a button to Add; components but none with lines and skills < 12 → the skills update offer used elsewhere.
- It re-reads `brain:system` when the brain's `brain:changed` event arrives.
- Telemetry: `trackScreen('system')`; `system.action` with `action` in `open-level`, `out`, `select`, `environment`, `search`, `list`, `open-page`, `wrong` and `depth` (number) only.

- [ ] **Step 1: failing tests** (`SystemScreen.test.tsx`, fake scene): shows the roots and no children; "Look inside" on a parent shows its children and the trail, the trail's root goes back; the switch appears only with environments and choosing QA puts "Does not exist in QA" in the strip of an absent component; an inferred flow's strip says "inferred"; the outline lists every component; with the scene failing to start the flat map shows the same boxes; both empty states; "Something is wrong here" calls `go` to the brain with the prefilled note; the tracked events carry no title.
- [ ] **Step 2:** run `npx vitest run src/renderer/screens/SystemScreen.test.tsx src/renderer/components/system` — Expected: FAIL.
- [ ] **Step 3:** implement. `SystemScene`: one instanced mesh for boxes, one line mesh for flows, labels as DOM overlays positioned from projected points (as the sky's labels), an orthographic-ish tilted camera, and an animated camera move on open/out.
- [ ] **Step 4:** run those, then `npx vitest run src/renderer` — Expected: PASS.
- [ ] **Step 5:** commit `System map: the screen`.

### Task 7: Seen for real, notes, checks

**Files:** Create `docs/changes/2026-12-10-system-map-step-1.md`; Modify `docs/telemetry.md`.

- [ ] **Step 1:** dev app on a fresh data folder (`SHELLIE_USER_DATA`, own CDP port, mock keychain): a brain seeded with the mock's Acme pages (six roots, Website's five parts, one inferred flow, environments, one absent). Check dark and light, open and out, the switch, the strip, the list, 911×512 and 1440×900, and a screenshot of each for the owner. Expected: what the mock shows; fix what differs.
- [ ] **Step 2:** write the change note (what it does, verified, known gaps: steps 2 and 3 not built, no real agent has written the lines, Windows unseen) and the telemetry rows.
- [ ] **Step 3:** `npm test`, `npm run typecheck`, `npm run lint` — Expected: all pass.
- [ ] **Step 4:** commit `System map: notes`.
