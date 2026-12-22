# A calmer sky on the brain's Home

Date: 2026-12-22. Owner's choice: option A "Quiet sky" of the canvas https://claude.ai/artifact/RGCQBPgRSPaQcCDQFNhTYD, built by calming the existing three.js sky (approach 1 below).

## Why

On a real brain (DXP: 13 chapters, ~170 pages, 6 parts) the owner found Home "very busy", "really hard to understand what's being seen". Their three complaints:

1. Too many lines: every link between pages is drawn, plus every line from a part to a page. Well over a thousand threads, a hairball.
2. The part cards "are jumping left to right really quickly as long as the map is rotating".
3. Part names are cut: "LCNX.... late", "DXP.... hema". Nobody can tell the parts apart.

Chapter names also sit among the stars and lines and are hard to read.

The sky itself stays: the owner said users love it and the repositories in the middle are paramount (see the brain redesign spec, `docs/superpowers/specs/2026-12-21-brain-redesign-design.md`). This change makes it quiet, not smaller.

## Goals

- At rest the sky reads in a second: a ring of named chapters around the parts, nothing crossing the middle.
- What a part touches shows only when someone asks for it (points at it or chooses it).
- The cards never move unless the window or the layout changes.
- Every part card shows a name a person can tell apart from the others.

## Non-goals

- Choosing which kind of page sits in the middle (people instead of parts). The owner's own idea, parked for later on purpose.
- A 2D redraw of the sky. Turning, zooming and flying to a star stay.
- Any change to the Project screen, the Read sky preview (`SkyPreview`) or the flat map shown without WebGL, beyond what shared code changes bring along.
- New data: no new jobs, no new fields in the brain.

## Anti-goals

- A sky that looks empty or dead. Stars keep their glow and gentle twinkle; chapters still look like groups of stars.
- Losing what a click on a star does today (its links, its page beside the sky).

## Approaches considered

1. **Calm the 3D sky we have (chosen).** Keep `SkyScene` and change its behaviour: no drift, no page-to-page lines at rest, threads per chapter on demand, labels outside the clusters, cards pinned. Keeps the tested code and the interactions people like.
2. **Replace it with a flat 2D drawing**, like the canvas mock. Calmest and simplest to lay out, but loses turning, zoom and the fly to a star, and rewrites about 2,000 tested lines. Rejected for those reasons.

## The design

Code lives in `src/renderer/components/brain/sky/` (`SkyScene.ts` three.js, `SkyView.tsx` the view and overlays, `skyLayout.ts` pure layout, `cardTitles.ts`, `PartCard.tsx`) and `src/renderer/styles/sky.css`. Applies to the sky around parts (Home with a project's repositories). A sky without parts (no repository pages) keeps today's behaviour except the drift and the chapter label change, which apply to both.

### 1. The sky stands still

- No turning by itself, ever: the idle drift (`TURN`, restarted `REST_MS` after the last touch) goes away.
- Dragging still turns it, scrolling still zooms, clicking a star still flies to it. The opening fly-in stays.
- Stars keep their twinkle (if they have one today; if not, none is added in this change).

### 2. No page-to-page lines at rest

- At rest (nothing hovered, chosen or searched) the scene draws only **constellation lines inside each chapter**: for each cluster, a spanning set of its own internal links (at most one fewer than its stars, picked from real links between two stars of the same chapter, shortest first). A chapter with no inner links shows no lines. Computed in `skyLayout.ts` as a new field on `Sky` so it is tested without WebGL.
- Links between pages of different chapters, and lines from parts to pages, are not drawn at rest.
- When a **star** is hovered or chosen: as today, its own links light (`hotLines`) and its neighbours are named.
- When **searching**: as today, matches stay bright and the rest dims; no extra lines.

### 3. Threads from a part, on demand

- When a part card is pointed at (hover or keyboard focus) or chosen, the view draws **one thread per chapter** that has pages linked with that part: a soft curve from the card to the chapter's centre on screen, in the chapter's colour, thicker the more of its pages are linked (about 1 px + 0.8 px per page, capped near 6 px).
- Drawn as an SVG layer in `SkyView`, between the scene and the cards, from the cluster centres the scene projects each frame (the frame handler already sends the middle; it also sends the cluster centres). Not as three.js lines: WebGL lines are always 1 px wide.
- Chapters with no link to that part fade (stars and label to about a quarter); chapters with links stay bright, and their label's second line says how many pages: "12 pages · 4 about Template".
- The part-to-part lines (`heartLines`) show only while a part is pointed at or chosen, between that part and the parts it relates to. At rest they are gone too.
- **These replace what a focused part shows today** (Claude's call, following the approved mock): no `hotLines` from the card to each linked star and no moving dots along them; no page names for the part's pages. Fading is per chapter: every star of a linked chapter keeps its normal brightness, every star of an unlinked one fades. Chapter labels (with the count line) stay visible while a part is focused, instead of being hidden as today. A focused star keeps today's behaviour.
- Moving the pointer away from a part that is not chosen removes its threads; a chosen part keeps them until something else is chosen or the choice is cleared, as choosing works today.

### 4. Chapter names outside the stars

- Each chapter's name stands just outside its cluster, on the side away from the sky's middle (to the right of a cluster right of the middle, to the left of one left of it, above or below for ones near the top or bottom), so names never sit on top of the cards or the stars.
- Two lines: the name (13.5 px, may wrap to two lines, max about 170 px wide) and a smaller dim line with the page count ("12 pages").
- The existing overlap avoidance (`placeNames`) still decides which names get a place when they would collide; it now starts from the outside anchor.
- Page names shown on hover or choice work as today.

### 5. Cards that stay put

- The cause of the jumping is to be confirmed in the dev app before the fix (systematic debugging, not a guess). What the code shows: `frameWriter` in `SkyView.tsx` moves the card box every frame to the projected scene middle, rounded to a whole pixel. Orbiting the camera around its target should keep that point fixed, so the wobble may come from the target not being exactly at the origin (the "around parts" check accepts `target.lengthSq() < 1`), from the view offset for the side panel, or from the rounding itself.
- The fix, whatever the cause: the card box is placed from the host's size, the side panel and `offsetY` alone, and moves only when those change, never because the camera turned. When the camera has flown to a star the cards stay where they are (today they follow the middle; the builder checks how that looks and keeps whichever reads better, noting the choice).
- The ends of part threads and the "behind each card" points (`cardPoints`) follow the cards' fixed place.

### 6. Part names that can be read

Changes to `cardTitles.ts` and `PartCard.tsx`:

- **Shared start per group, not over all parts.** Parts whose titles share a start up to a separator (`.`, `-`, `_`, `/`, space), with at least two parts in the group and a remainder of at least 2 characters each, form a group. When starts overlap, the longest start shared by at least two parts wins (Claude's call): `LCNX.Platform.Template` and `LCNX.Platform.Core` group under "LCNX Platform"; `LCNX.Sema`, sharing only "LCNX." with them, joins no group and keeps its whole title. A part is in at most one group. The shared start (without its last separator, separators shown as spaces: "LCNX.Platform." becomes "LCNX Platform") moves to the card's small second line. A part alone keeps its whole title.
- **Wrap, never cut in the middle.** The name may take two lines; past two lines it is cut at the end with an ellipsis. The full title stays in the tooltip and the accessible name, as today.
- **Small line:** the group start and the role words, joined by " · " ("LCNX Platform · we work on it"); either alone when the other is missing; nothing when both are.
- Cards grow to fit two lines (about 58 px high). The card layout in `skyLayout.ts` (`COLUMN_STEP`, `ROW_STEP`) adapts so cards never overlap.

### 7. Look

- Thread colours: the chapter's star colour at about 55% opacity.
- Faded chapters: about 22% for stars, 35% for labels.
- All colours through `--sky-*` tokens in both theme blocks (`tokens.test.ts` forbids colour literals in stylesheets).
- Light theme and dark theme both checked.
- Reduced motion: no change needed for the drift (it is gone); thread and fade transitions are instant under reduced motion.

## Constraints

- `three` stays imported only in `SkyScene.ts`, reached through `import()`.
- No colour literals in stylesheets.
- The flat fallback (no WebGL) keeps working; it gets the new card names (shared code) and nothing else is required.
- Performance: a brain of 2,000 pages must not get slower. Not drawing the base lines at rest should make it faster.

## Verification

- Unit tests for the pure parts: constellation lines in `skyLayout`, the new `cardTitles` grouping and wrapping rules, the thread list (part → chapters with counts).
- Dev app with a seeded brain of DXP's shape (13 chapters, ~170 pages, 6 parts with long dotted names sharing starts): screenshots at rest, part pointed at, star chosen, searching, both themes, narrow window, side panel open. The card jump checked by recording card positions over a few seconds of dragging.
- The change note `docs/changes/2026-12-22-calm-sky.md` lists what was verified and the gaps (Windows at 150% scaling not seen).

## Left to the builder

- Exact curve shape and thickness scale of threads.
- How labels avoid the screen edge on narrow windows.
- Whether the cards follow the sky after a fly to a star (see 5).
- Test fixtures and how the frame handler passes cluster centres.
