# Brain redesign, step 1b, part one: Home

A brain now opens on **Home**: the brain as a sky of pages with the project's repositories ("parts") in its middle, one box to find a page or ask a question, what waits for the person, and what changed. The tabs are now **Home, Project, Read, Add, Sources, Ontology**. Ask, Explore and History no longer have tabs of their own. Everything they did can be reached from Home.

- Design: `docs/superpowers/specs/2026-12-21-brain-redesign-design.md` ("Home", "Order of building", "Constraints", "Checking it").
- Plan: `docs/superpowers/plans/2026-12-21-brain-redesign-step-1b-home.md`.
- Mockups: `design/mockups/brain-redesign/Main.dc.html`, `HomeDark.dc.html`, `Answer.dc.html` (canvas: https://claude.ai/artifact/4kbfLSRgmPYqtrJWZ6yoMJ).

Part two, the links (the `link` job, skills that note the repository, `brain/page-links.json`, the "Connect your pages" card), has its own plan and pull request. It does not ship before it has run on a real brain the owner picks.

## Why

The brain page had eight tabs. Three of them (Ask, Explore, History) needed explaining before anyone used them. The sky was a separate place you had to go looking for. The spec puts the sky, the box and what waits on the first screen, so that a person sees the project and what it needs without choosing a tab first. The repositories stand in the middle because a project is made of them. The pages are about them.

## What a person sees

**Opening a brain.**
- A brain the person has not opened before opens on Home.
- A brain whose last view was Read or Add opens there, as before.
- Choosing Home is remembered too. Sources, Ontology and Project are never remembered.
- A remembered view that no longer exists (Ask, Explore, History) opens Home.

**Home.**
- **The sky** fills the page. Every star is a page, coloured by its kind, and the stars are grouped by chapter on a ring.
  - The project's repositories stand in the middle as cards with an icon for their role. There are at most eight cards: role `work` first, then by number of lines, then by name. The rest are counted behind "+ N more", which opens Project.
  - Lines are only recorded facts: links in page text, relations between repositories (`callsRepository` and the others), and `livesInRepository`.
  - The cards do not turn or scale. The chapters go round them. Choosing a star or a card lights it and what goes with it. The sky does not fly to it.
  - Under Reduce Motion the sky stands still. Without WebGL a flat map takes its place, with the parts in a row above it.
- **The box**: "What do you want to know about <brain>?"
  - Typing finds pages and sources without AI (titles and summaries, and from two characters `brain:search` over the text). It lights the stars it found.
  - Enter on one word (no space, no "?") takes the first result, a page or a source, or does nothing when nothing was found: one word never asks, as an answer costs money. Enter on a text with a space or a "?", "Ask", or the last row `Ask "…"` asks through today's `askBrain` and shows the answers inside Home, with "Back to Home".
  - "Your earlier questions" opens the answers view when there are threads.
  - "/", Mod+K and Mod+L put the cursor in the box.
- **The panel** for a chosen star or part shows its kind in words, its title and one line about it. It has "Open this page" (for a part, "See how it fits in", which opens Project) and "Goes with" (at most nine, most linked first, then "and N more"). It also says "Shellie has a question about this." with Answer when a conflict is about that page. Close, Escape and a click beside the stars go back.
- **Beside the sky**:
  - What waits, each row opening where it is answered: conflicts in Settle, the keeper's proposals in Bots, an ontology proposal in Ontology, files not read yet and the daily limit in Add.
  - The last three changes, in Home's own words, with Take back where History has it, and "See everything" (the full history inside Home).
  - "Tell it something" (opens Add).
- A file dropped anywhere on Home goes to Add's composer with the file.
- **States**: "There is nothing in here yet…" with "Add a first document" (and "Shellie is reading what you added." while a capture runs); "Add the parts of this project" when the project's parts are not described; the pages could not be read (today's words, Try again).

**The tabs and the old ways in.**

| Way in | Opens |
| --- | --- |
| `focus: 'ask'` (Ask on a project's brain card, an answer that ended while nobody looked) | Home's answers, with the cursor in their box |
| Mod+L on Read, Add, Sources, Ontology or Project | the same |
| Mod+L on Home | Home's box (or the open answers' box, as in Task 4) |
| `focus: 'explore'`, `focus: 'home'` | Home |
| `focus: 'wiki'` (Browse) | Read |
| `focus: 'drop'` (Add, "pages changed" links, long reads' activity) | Add |
| `focus: 'sources'`, `'ontology'`, `'project'`, and `open` | as before |
| The header's "<who> added N pages" chip | Home's history, marked as seen |
| Health's "History" link while Shellie tidies | the same |
| The sky on Read's front page ("See the brain on Home", "Home ›") | Home |
| The palette's "Explore <brain>" | Home (`focus: 'explore'`), whatever view was last chosen |

- The palette keeps "Explore <brain>" with its words. It now opens Home. "Brain: <brain>" opens the view last chosen, which is Read for anyone who chose Read last, so Explore stays the way to Home from the palette.
- Read keeps "Recent changes" and "Log" in its tree.
- The history reads one way wherever it shows. Home's side column, "See everything" and the arrived chip all use Home's sentences (`homeActivityText`).
- The header keeps its chips (shared status, arrived, project offer) and its buttons. BrainScreen now draws its own header, so the name and the chips can be one group:
  - The brain's name always shows in full.
  - No chip is ever cut. When the chips (with the project name) do not fit beside the name, they go together to a line of their own under it. A name too long for the line wraps.
  - Share and ⋯ stay at the right of the first line.
  - When the name, the chips and the tabs fit on one line, they stay on one line. Otherwise the tabs go to a line of their own under them.
  - A span in the header with a tooltip is no drag region, so macOS shows the tooltip. The project offer's tooltip is its own words, "Describe the project".
  - This is plain CSS (flex-wrap), with no measuring.
- The Home tab shows how many questions wait (conflicts, the keeper's proposals, an ontology proposal), as the mockup does, so they are seen at 960 × 600 when the list is below the fold. Its name says it: "Home, 3 questions".

## How it works

1. **Page rows** (`src/main/brain/browse.ts`, `src/shared/brain.ts`).
   - `BrainPageRow` gains `repositories` (the repository pages a page is about, from `livesInRepository`) and `repository` (role and relations of a repository page), read from front matter only.
   - Targets that are missing, not a repository page, the page itself, or listed twice are left out. An unknown role is null.
   - `RELATIONS` moved to `src/shared/shelliePages.ts`.
2. **The layout** (`sky/parts.ts`, `sky/skyLayout.ts`).
   - Repository and project pages are no stars. They come back as `Sky.parts`, with `partLinks`, `moreParts` and `Star.parts`.
   - `partColumns` puts reference and sample parts right, work parts that others depend on in the middle, and the rest left. A column holds at most four cards. More go to a second column.
   - The chapters lie on a ring around the parts. A brain without repository pages keeps the earlier layout exactly.
3. **The scene** (`sky/SkyScene.ts`, `sky/SkyView.tsx`, `sky/PartCard.tsx`, `sky/skyCamera.ts`, `sky/skyNames.ts`, `sky/cardTitles.ts`).
   - The camera looks down on the ring and circles the middle.
   - Cards are HTML buttons placed from the middle each frame. Lines to stars start at a card's place on the plane through the middle.
   - Chapter names move off cards and off each other. Long card names are cut in the middle, and a start that all cards share is dropped.
   - `three` is still imported only in `SkyScene.ts`, through `import()`. The ring around a star in doubt uses the token `--sky-ring`.
4. **Home** (`components/brain/home/`).
   - `BrainHome` holds the inner views `sky | ask | history`. It reuses `BrainAsk` and `BrainHistory`.
   - `HomeAsk`, `HomePanel`, `HomeSide`, `HomeLegend`, `homeWaiting`, `homeResults`, `homeWords` and `kindWords` make the parts of the page. `useBrainSearch`, `keys.ts` and `useFileDrop` are shared with Read and Add.
   - The answers view stays mounted once opened, so a follow-up being typed survives a look at the sky.
   - The scene runs only while Home's sky is in front. The box and the column show before the scene has loaded: three.js is loaded and the scene made only when the browser is idle after the first paint (`sky/afterPaint.ts`: the next frame, then `requestIdleCallback` with a 500 ms timeout, or a task after the frame where there is none).
  - A sky without parts has "Add the parts of this project" as a card in its middle (`SkyView`'s `addParts`), so the chapter names stay off it as they stay off the parts. The flat map lies between the box and the legend from the `room` the sky gets.
5. **The tabs** (`screens/BrainScreen.tsx`).
   - The views are `home | project | read | add | sources | ontology`. `FOCUS_VIEW` maps every old `focus` value to one of them.
   - `BrainHome` takes `show: { view: 'ask' | 'history'; n }` from the route, Mod+L, the arrived chip and Health. Another `n` asks again.
   - `BrainSky` (the Explore view) is deleted, and so is what only it used: `SkyView`'s `candidate` and `flyToStar`/`flyToOverview`, the scene's `flyToStar`/`flyToOverview` and the `candidate` focus, `useBrainNav`'s `origin`, and Explore's CSS (search, trail, panel, glance, facts). `SkyView`, `SkyScene`, `skyLayout` and `SkyPreview` stay.
   - Also gone: `skyFacts`' counts of pages changed in 14 days and untouched for 120 days (Explore's glance), and `BrainAsk`'s `focusBox`. BrainAsk lives only in Home now and takes the cursor each time it shows.
   - The header is BrainScreen's own markup (`.brain-head`): `.brain-head-main` wraps `.brain-head-line` (the name, then `.brain-head-chips` with the project and the chips, which wraps as one item) and the tabs, and the command bar sits beside it.
   - Read is mounted the first time it is chosen, and then stays (hidden), like Project and Ontology. A page asked for (`openRequest`: from Home's panel, Add, a route) chooses Read, so Read is made with the request and opens it.
   - The keeper's proposals are read by the screen (`useKeeperProposals`, while the brain is shown) for the Home tab's count, and handed to Home.
6. **Telemetry** (`docs/telemetry.md`).
   - `view-home` is sent whenever Home shows: chosen, opened by a route or Mod+L, or as the view a brain opens on.
   - `view-ask`, `view-explore` and `view-history` are no longer sent, and `open-page` no longer carries `origin: sky`.
   - New with Home: `home-choose` {what, from}, `home-kind`, `home-waiting` {row}, `home-history`, and `settle-open` `from: home`. The `home-*` words now sit together after the `view-*` list.

## Rulings made while building (unattended)

- BrainSky was kept compiling on top of `SkyView` until the tabs changed, so every commit builds. The cost was a short-lived adapter.
- The sky does not fly to a chosen star on Home, as in the mockup. The parts in the middle must stay readable.
- A column of cards holds at most four. More go to a second column beside it. Eight parts without relations were 592 units high, which is too tall for a 600 px window. The cost is a wider middle.
- Long names are cut in the middle. A start that all shown cards share is dropped on the card. If that leaves a card too short, the cut moves back to an earlier separator ("name-1"). The title and the accessible name keep the full name.
- Home's own choices (Task 4), all open to the owner:
  - A result row chooses the star; it does not open Read.
  - Asking from Home starts a new thread.
  - "Your earlier questions" was added.
  - The box ignores type names.
  - The heading counts only questions.
  - "What changed" uses Home's own words ("read X and updated N pages", "brought N pages up to date").
- Task 5's choices:
  - Mod+L on Home keeps Task 4's behaviour (Home's own box), and does what the `ask` route does everywhere else.
  - Choosing Home is remembered, so after a look at Read a person who goes back to Home opens on Home next time.
- Explore stays in the palette, with its words, and opens Home. Every old link keeps working (the spec), and "Brain: <brain>" may open Read.
- One wording for the history. BrainHistory takes Home's sentences, so one entry never reads two ways (Home's column and the full history show the same entries).
- The header wraps:
  - The name stays whole (a very long one wraps).
  - Chips are never cut (the final review's ruling; the 180 px cap is gone). When they do not fit beside the name, they go together to a line of their own.
  - When they all do not fit on one line, the tabs go to a line of their own under the name and the chips.
  - Share and ⋯ stay at the right of the first line.
  - The cost is a taller header in narrow windows, and with long names or many chips: up to four lines with a long name and three chips at 960 px.

## Tests moved or dropped with Ask, Explore and History

Moved:
- BrainScreen's Ask tests (starting questions, an answer in place without a terminal, the cursor in the box for the `ask` route and in the follow-up box when a thread is open, the list of questions with a task's thread read-only, Cmd+K in another field) now open through `focus="ask"`, which is Home's answers view.
- "History that cannot be read" now has two homes. BrainHistory's own test checks "The history could not be read." with Try again. BrainScreen checks that Home says "The changes could not be read." and not that nothing was added.
- The arrived chip's test now ends in Home's history, in Home's words ("read plan.md and updated 2 pages").
- New: Health's "What changed" after a tidy opens Home's history.
- From BrainSky's tests:
  - "Search lights the matches, Enter opens the best", "the keys leave typing alone, Escape clears first", "Open in Read" and "a brain that changes… the open page disappearing" were already covered by Home's tests (box, Enter on a word, arrows and Escape, Open this page, a page that left closes the panel).
  - "Leaves a key that a menu or a dialog already took" and "leaves Ctrl+K to a terminal" moved to BrainHome's tests.
  - "Makes no scene until it is in front, runs only while it is, and disposes on unmount" and "waits for the pages before the first sky" (with "keeps the camera when the brain changes") moved to SkyView's tests.
  - "Without WebGL the flat map" and "a scene that loses its graphics gives way to the flat map" were already SkyView's.
- BrainScreen's "Open in Read from the sky" is covered by the Home test "a chosen page opens in Read, and Home is as it was on the way back".
- BrainScreen's "opens on Explore when the route asks" became "a route with focus explore opens Home".

Dropped, with the reason:
- **The brain at a glance** (pages in clusters, links, changed in 14 days, untouched for 4 months, most linked) and "an empty brain shows zeros". Home has no such panel. Its side column shows what waits and what changed, as in the mockups. `skyFacts` stays for Read's sky preview.
- **The trail of visited pages, and the flight to a picked star** ("a picked star opens its page in the panel, flies to it and joins the trail"). Home shows a chosen page in its panel, and the sky does not fly, by the spec.
- **The page's text in the sky's panel**: "a link in the page to another page flies there; a link to a source opens it" and "a long read goes to the Read view". Home's panel shows a page's line and Goes with, not its text. The text is read in Read.
- **Left and Right to step to a neighbour star**, Enter to open it, and "forgets the picked neighbour…". Home's keys are the box's (arrows over the results, Enter, Escape). The sky's content is reached by keyboard through the box, the legend, the cards and the panel, as the spec says.
- **The Explore tab's own tests** ("has an Explore tab… does not change the remembered view", "does not load the sky until Explore is chosen"). There is no Explore tab. They are replaced by "the six tabs, Home first" and "the sky waits until Home shows".
- **`SkyView` hands out flights** (`flyToStar`, `flyToOverview`) and the `candidate` star. Nothing asks for them now.

## What was verified

- Focused tests:
  - `npx vitest run src/renderer/components/brain src/renderer/screens/BrainScreen.test.tsx src/renderer/styles src/renderer/components/TaskNav.test.tsx`: 80 files, 1,384 tests pass at the end of Task 5.
  - The main side: `npx vitest run src/main/brain/browse.test.ts` (Task 1).
- `npm run -s typecheck` is clean. `npm run -s lint` shows no problem in the files touched.
- The full suite (`npm test`) after the final review's fixes: 762 files pass, 8 skipped (770); 11,810 tests pass, 41 skipped (11,851).
- In the dev app (stand-in agents, no AI), on the scratch brains with 65 pages and 7 repositories, no repositories, no pages, and 2,000 pages, at 1440 × 900 and 960 × 600, light and dark:
  - The first open of each brain lands on Home.
  - Routes walked through the store's `go`: `ask` (Home's answers, cursor in the follow-up box), `explore` (Home), `home`, `wiki` (Read), `drop` (Add) and `project`.
  - A remembered Read opens on Read.
  - Mod+L from Read opens Home's answers with the cursor in the follow-up box. Mod+L on Home's sky puts it in Home's box.
  - The sky on Read's front page opens Home.
  - The header, with no chip, one chip and three chips, at 960, 1200 and 1440 px, light and dark, for a short name ("Shop") and a long one ("Shop without repositories").
    - The name was never cut, and ⋯ stayed at the right of the first line.
    - The tabs went to their own line whenever they did not fit.
    - The chips were laid into the real header by hand, because the scratch brains are not shared and have no connection.
- Covered by tests only, not walked in the app:
  - The routes `sources` and `ontology`, and `open`.
  - The palette's Explore command.
  - The arrived chip.
  - Health's History link.
  - The route from an answer that ended while nobody looked (it uses `focus: 'ask'`, which was walked).
  - The remembered views that are gone (`ask`, `explore`, `history`).
- Earlier tasks looked in the app at:
  - Typing and lighting, a chosen star and part, the legend, See everything and Back to Home.
  - A question that the stand-in could not answer.
  - The empty and no-repository states, and 2,000 pages.
  - A full turn of the sky with no name over a card, and Reduce Motion standing still in Explore.

## The final review's fixes

The whole-branch review's findings, with the controller's rulings:

1. **Enter on one word started a paid question.** Ruling: one word (no space, no "?") never asks. Enter takes the marked row, else the first result, else nothing. Only a text with a space or a "?", the Ask button or the `Ask "…"` row asks (`enterTakes` in `homeResults.ts`, replacing `opensFirst`).
2. **Opening a brain on Home must not be slower than on Read** (the spec). Ruling: the scene waits until the browser is idle after the first paint, and Read is not mounted until it is first chosen. An open request to Read and the open page kept across views still work (tests).
3. **The header cut its chips** ("Anna and Bram added 1…", "Describe the p…", the newer-Shellie warning with no tooltip), and a span in the drag region showed no tooltip on macOS. Ruling: chips are never cut; they wrap together onto their own line; Share and ⋯ stay right of the first line; the 180 px cap is gone; a span with a title is `-webkit-app-region: no-drag` (`.pagehead span[title]` in `shell.css`, beside the header's buttons); the offer chip's title is its own words.
4. **Walks the spec asks for** (below), and the flat map's fixed inset under a box that can grow: it now takes its top and bottom from the sky's `room`.
5. `SkyScene.dispose()` calls `renderer.forceContextLoss()` (after its listeners are removed), so remounts over hours do not pile up GPU contexts.
6. A ringed card says so to a screen reader: "api, we work on it, Shellie has a question about it".
7. Ruling: the Home tab shows the number of questions waiting, named "Home, 3 questions".
8. "Add the parts of this project" stands in the sky's middle as one of its cards, and the chapter names stay off it.
9. The box's `aria-controls` is there only while the list is.
10. A name that measures 0 wide while the scene has a size is measured once, not each frame.

**Measurements** (dev app, macOS, 1440 × 900, scratch brains of 65 and 2,000 pages, five runs each, median and range in ms). Measured from `go({kind: 'brain', …})` to the frame after the one in which the first look is laid out: on Home the box and the side column, on Read its search box and its tree. Main is `a0b2a96e`, started the same way on port 9473 with a copy of the same data folder; main has no Home, so Read is its first look.

| | b65 | b2000 |
| --- | --- | --- |
| This branch, Home | 19 (17–22) | 20 (16–22) |
| This branch, Read | 23 (15–27) | 25 (20–37) |
| Main, Read | 20 (18–25) | 18 (14–25) |
| This branch, Home's scene made (for reference) | 78 (66–84) | 112 (102–144) |

- Home's first look is as quick as Read's was on main, within the noise of a few ms. The scene follows about 60 to 90 ms later.
- These are dev builds (Vite, unbundled), with DevTools open. In both, the first look shows before the pages are read, so this measures the first look, not the pages.
- The branch before these fixes was not measured, so this does not show what the idle wait and the later Read saved.
- While main was measured, the branch's Electron was still open but idle: its Vite server was gone.
- **Windows was not measured.**

**Walked in the dev app** (stand-in agents, no AI; screenshots in the session's scratchpad, `walk/w2-*`, `w3-*`, `w4-*`, `w5-*`):

- The header at 960, 1200 and 1440 px, light and dark, with no, one and three chips laid into the real header by hand, for "Shop" and for a very long name:
  - No chip was cut. The only overflow found was the arrival spark's ring, which is meant to spill.
  - The chips went together under the name when they did not fit beside it, and wrapped among themselves at 960 px.
  - ⋯ stayed on the first line, and the long name wrapped before the command bar.
  - The span with a title computed `no-drag`.
- Home under Reduce Motion (CDP `prefers-reduced-motion: reduce`, set before the reload so the scene is made with it), light and dark: two screenshots 2 s apart were the same pixels, and no CSS animation ran. With motion on, the same two screenshots differed.
- The flat map on Home, after the WebGL context was lost with `WEBGL_lose_context` and not given back (the `onLost` path), at 1440 × 900, 1200 × 800, 1100 × 640 and 960 × 600, light and dark. It lies between the box and the legend; what is taller is in its own scroll (`overflow: auto`, not scrolled in the walk). At 960 × 600 the narrow layout's own inset applies.
- A part card with a question ring: a second conflict about the `api` repository page. `web` and `api` were ringed, and their names said "…, Shellie has a question about it".
- The rows "1 file is not read yet" and "Today's limit is reached. Shellie goes on tomorrow.":
  - Why the hand-written source was not listed: its front matter had `sha256: 0`, a number, and `parseSourceFrontmatter` drops a source whose `sha256` is not a string.
  - Quoting it showed the file. For the limit, the brain's `dailyTokenCap` was set to 1 and a 10-token record for the brain today was added to the ledger. A capture of a second source then paused ("cap"), while the first stayed unread.
  - The scratch data was put back afterwards.
- The Home tab's count at 960 × 600 ("Home 2", named "Home, 2 questions") while the list was below the fold.
- Enter on "zebra" (nothing found) did nothing and asked nothing. Enter on "carrier" opened the first result, a source, in Read. The box's `aria-controls` was there only while the list was.
- "Add the parts of this project" in the brain without repositories, at 1440, 1200 and 960 px, light and dark: over 6 s of turning, no chapter name lay over it.

## Not verified, known gaps

- **Never seen in the app**:
  - The arrived chip opening Home's history: there are no colleague arrivals in the scratch data, so only the test covers it.
  - Health's History link, which shows only while Shellie tidies.
  - The keeper's proposals and the ontology proposal rows (the files and limit rows, a ringed part, the flat map and Reduce Motion on Home were walked in the final review's fixes).
  - Windows, touch, and a loss of the graphics context that is not forced (the walk forced one with `WEBGL_lose_context`).
  - `forceContextLoss` in `dispose()`: jsdom has no WebGL, so no test covers it.
- **A real answer**: no AI ran. The answers view was seen only with the stand-in's failure.
- **The palette** shows no brain commands for the scratch brains, because their connection is not the active project. Only the test checks that "Explore <brain>" opens Home.
- **The header**:
  - With a long name and three chips at 960 px the header takes four lines (name in two, chips, tabs), and the sky gets that much less height.
  - A Teams brain's folder line was not seen in the new header. It is the one thing in the chips that still shortens, first, up to 260 px (380 px from 1280 px): it was left as it was. The old rule that cut the name to 30 % beside the folder line was dropped, because the name now stays whole.
  - The real shared-status, arrived and offer chips were laid in by hand: the scratch brains are not shared and have no connection.
- **Layout**:
  - At 960 × 600 in the narrow layout, side chapters touch the left edge of the 420 px sky.
  - At 600 × 520 a side chapter goes partly over the edge.
  - Stars of side chapters can lie behind an outer card.
- **Deferred minors from the reviews** (everything still open in the step's ledger):
  - Task 1:
    - No test for a relation value of the wrong type (number, map, null).
    - Comments are missing on why `../` targets are ignored and why relations are grouped by kind.
    - The `ROLES` cast.
  - Task 2:
    - Empty chapters are filtered only when there are parts.
    - `ring` is shadowed.
    - Lines count hidden parts when cards are ordered.
    - No tests for `max` with `apart`, nor for a part without a role in the middle column.
  - Task 3:
    - The hover is tagged with `now.current.sky` for one pointer move.
    - The item "an ancestor of .sky with overflow hidden could scroll on Tab" is moot: `.sky` and Explore are gone, and Home's cards sit in `.sky-over`, which clips.
    - The item "Enter after a card in Explore" is moot too.
  - Task 4:
    - Side chapters touch the edge at 960 × 600.
  - Task 4's telemetry words sat in the middle of the project words. That is done: they now follow the `view-*` list.
- **Leftovers**: `skyMatches` still matches type names, which Explore used and Home filters out. Its tests pin this.

### Left after the final review (parked)

- A single long chip (a long project name, or "Held: possible secret in" a long path) can run past the header at 960 px: chips no longer cut, and one chip has no cap.
- After asking with Enter on the list's `Ask "…"` row, the list stays open; a click closes it.
- Every titled span in any screen's header is now no-drag, so the window's drag area is a little smaller app-wide.
- The flat map (no WebGL) still has its own legend in type names ("subject", "scope", "component") and a fixed height that can cut the map at its foot.
- The Home and Add badges both count open conflicts, so they can read "Home 2" and "Add 3" at once.
- The Brain keeper's proposals are read on every brain view, throttled, not only while Home is in front: local reads only, no AI.
