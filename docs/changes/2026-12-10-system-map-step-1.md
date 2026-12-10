# System map, step 1: the map from the brain

Spec: `docs/superpowers/specs/2026-12-10-system-map-design.md`. Plan: `docs/superpowers/plans/2026-12-10-system-map-step-1.md`. Mock: https://claude.ai/artifact/WfJZCkiimsXcJrZHTCvuEG

## What it does

A brain has a **System** screen: the parts of the system as boxes, the flows between them as lines with something moving along them in the flow's direction. It opens on the big blocks (website, e-commerce, ERP). A block that has parts can be opened ("Look inside", or a double click) to see what it is made of; the trail at the top leads out again. An environment switch (All, Dev, QA, Production: whatever the brain knows) shows each part's name there, fades a part that does not exist there, and says "Not known for QA" when nothing is recorded. A strip at the bottom says in words what the selected part or line is, what it sends and gets, and which sources say so. "Something is wrong here" opens Add with the part named, so a correction goes into the brain the normal way. "List" shows the same map as an outline, which is also what a screen reader gets.

Opening the screen starts no agent and costs nothing: the map is put together from the brain's pages each time, and follows the brain as it changes.

## How it works

- **The facts live in the component pages' headers** (`wiki/component-*.md`): `kind`, `part_of` (one parent), `flows` (`to`, `what`, `how`), `environments` (`name`, `group`, or `absent`), and `known: inferred` on anything no source states. `parseSystem` in `src/main/brain/pages.ts` reads them loosely: a header written badly never throws, the field is listed as unread.
- **`assembleSystemMap`** (`src/main/brain/systemMap.ts`) turns pages into a `SystemMap` (`src/shared/systemMap.ts`), served by `brain:system`. What does not add up (a part of itself, a parent loop, a line to a page that is not there, an unread field) becomes a problem on the part.
- **Those problems are Health findings** of kind `map` (`check.ts`), and the tidy takes them: it repoints a line or a parent to the page that was meant, never removes a line and never makes a stub page.
- **Skills v12** (`templates.ts`): SCHEMA has a section on the map lines; capture and sync write them when a source says what a part is, what it belongs to and what it sends where; inferred lines are marked. `systemReady(brain)` tells whether a brain's skills know the map.
- **The screen** (`src/renderer/screens/SystemScreen.tsx`, `src/renderer/components/system/`) is drawn as the design has it: flat cards with an icon per family of kinds (`SystemIcon.tsx`), arrows at right angles whose dashes move in the flow's direction, inferred ones dotted and still (`SystemFlat.tsx`, DOM and SVG, made smaller to fit the window). `visibleFlows` lifts a flow between parts of two blocks to the blocks; inside a block a frame names it, and what its parts send out of it (or get from outside) stands in the frame as a dashed "outside" card. `layoutLevel` places a level in rows in flow order; `routeFlows` leads every line along the gaps between rows and columns, so none crosses a card.
- A first version drew the map in three.js as leaning slabs. The owner preferred the design, so that scene was removed before merging; the map uses no WebGL.
- Reached from the brain page's view switch (System, after Explore). Colours are tokens (`--system-*`).

## Verified

- Unit tests for the header reading, the assembling (loops, missing ends, 300 parts and 1000 flows well under 200 ms), the findings, the skills, the layout and routes, and the screen (levels, environments, strip wording, list, flat fallback, empty brain, the draft that "Something is wrong here" leaves alone, telemetry without names).
- In a dev app on a fresh data folder with a hand-written Acme brain (six blocks, Website's five parts, one inferred line, three environments, one part absent in QA): dark and light, 1440×900 and 911×512, opening and leaving a level, the switch, the strip, the list, "Something is wrong here", the System entry on the brain page.

## Known gaps

- **No real agent has written map lines yet.** The skills ask for them; the check brain's pages were written by hand. What a real capture writes is unseen.
- **Steps 2 and 3 are not built**: the `/map` pass that reads the repositories (infrastructure files, environments), and reading names from Azure with the signed-in `az`. Until then the map knows only what sources added to the brain say.
- "Open in Azure" from the mock waits for step 3.
- Windows unseen.
- In a crowded level several lines share a gap and lie close together; labels can touch.
- No zoom or pan: a level too large for the window scrolls.
- Brains with skills older than v12 show their component pages as boxes without lines, with a hint to update the skills.
