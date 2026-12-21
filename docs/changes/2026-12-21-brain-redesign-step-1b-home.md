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
  - Enter on a word chooses the page whose title starts with it. "Ask", or the last row `Ask "…"`, asks through today's `askBrain` and shows the answers inside Home, with "Back to Home".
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
  - Each chip is at most 180 px wide and is cut with an ellipsis. Its tooltip holds the whole text. The project name beside the brain's name is cut the same way.
  - Share and ⋯ stay at the right of the first line.
  - When the name, the chips and the tabs fit on one line, they stay on one line. Otherwise the tabs go to a line of their own under the name and the chips.
  - The chips shorten only when the name and the chips alone do not fit.
  - This is plain CSS (flex-wrap), with no measuring.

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
   - The scene runs only while Home's sky is in front. The box and the column show before the scene has loaded.
5. **The tabs** (`screens/BrainScreen.tsx`).
   - The views are `home | project | read | add | sources | ontology`. `FOCUS_VIEW` maps every old `focus` value to one of them.
   - `BrainHome` takes `show: { view: 'ask' | 'history'; n }` from the route, Mod+L, the arrived chip and Health. Another `n` asks again.
   - `BrainSky` (the Explore view) is deleted, and so is what only it used: `SkyView`'s `candidate` and `flyToStar`/`flyToOverview`, the scene's `flyToStar`/`flyToOverview` and the `candidate` focus, `useBrainNav`'s `origin`, and Explore's CSS (search, trail, panel, glance, facts). `SkyView`, `SkyScene`, `skyLayout` and `SkyPreview` stay.
   - Also gone: `skyFacts`' counts of pages changed in 14 days and untouched for 120 days (Explore's glance), and `BrainAsk`'s `focusBox`. BrainAsk lives only in Home now and takes the cursor each time it shows.
   - The header is BrainScreen's own markup (`.brain-head`): `.brain-head-main` wraps a no-wrap `.brain-head-line` (name, project, chips) and the tabs, and the command bar sits beside it.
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
  - The name stays whole.
  - Chips are at most 180 px, with the whole text in the tooltip.
  - When they all do not fit on one line, the tabs go to a line of their own under the name and the chips.
  - Share and ⋯ stay at the right of the first line.
  - The cost is a taller header in narrow windows, and with long names or many chips.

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
- The full suite has not been run on this branch yet. It runs once before the pull request.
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

## Not verified, known gaps

- **Never seen in the app**:
  - The arrived chip opening Home's history: there are no colleague arrivals in the scratch data, so only the test covers it.
  - Health's History link, which shows only while Shellie tidies.
  - The rows "N files are not read yet", the daily limit, the keeper's proposals and the ontology proposal.
  - A ringed part.
  - The flat map and Reduce Motion on Home itself.
  - Windows, touch, and a real loss of the graphics context.
- **A real answer**: no AI ran. The answers view was seen only with the stand-in's failure.
- **The palette** shows no brain commands for the scratch brains, because their connection is not the active project. Only the test checks that "Explore <brain>" opens Home.
- **The header**:
  - With a long name and three chips at 960 or 1200 px, the chips are cut to about 70 to 150 px each. The tooltips hold their text.
  - A Teams brain's folder line was not seen in the new header. It still shortens first, up to 260 px (380 px from 1280 px). The old rule that cut the name to 30 % beside the folder line was dropped, because the name now stays whole.
  - The project offer's tooltip ("See what Shellie found of the project") is not its own text. "Describe the project" is never cut, and `components/brain/project/` is not touched in this step.
- **Layout**:
  - At 960 × 600 in the narrow layout, side chapters touch the left edge of the 420 px sky.
  - "Add the parts of this project" sits over chapter names in a brain without repositories.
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
    - A name measuring 0 wide is measured again each frame.
    - The item "an ancestor of .sky with overflow hidden could scroll on Tab" is moot: `.sky` and Explore are gone, and Home's cards sit in `.sky-over`, which clips.
    - The item "Enter after a card in Explore" is moot too.
  - Task 4:
    - The files-not-read and limit rows are seen in tests only.
    - The flat map and Reduce Motion are not seen on Home.
    - Side chapters touch the edge at 960 × 600.
    - "Add the parts of this project" lies over chapter names in a brain without repositories.
  - Task 4's telemetry words sat in the middle of the project words. That is done: they now follow the `view-*` list.
- **Leftovers**: `skyMatches` still matches type names, which Explore used and Home filters out. Its tests pin this.
