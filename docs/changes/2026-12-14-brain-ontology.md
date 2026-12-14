# Ontologies in the brain

Date: 2026-12-14. Spec: `docs/superpowers/specs/2026-12-14-brain-ontology-design.md`. Plan:
`docs/superpowers/plans/2026-12-14-brain-ontology.md`. Mocks: `design/mockups/brain-ontology/Main.dc.html` and
`Proposal.dc.html` (canvas https://claude.ai/artifact/S1Vgthnr3N9NNUf6hFx8Wf). Stacked on the System map
(`2026-12-14-brain-system-map.md`), whose map canvas it shares.

## What it is

A brain describes what kinds of things it holds and how they relate, in plain YAML files under `ontology/`. The agent
follows them when it writes pages and uses them when it answers; Shellie checks the pages against them and shows the
result as a map on a new **Ontology** tab. A brain's own module is not written by anyone: Shellie proposes it from
the pages by itself, a person keeps or drops each proposed kind and accepts, and Shellie then tags the existing pages.
The markdown stays the source of truth; nothing of a proposal reaches `wiki/` or `ontology/` before Accept.

## How it works

- **Module files.** `ontology/core.yaml` ships with Shellie (templates v18), is updated with "Update skills", merges
  like the skills and is denied to the agent in `.claude/settings.json` and the OpenCode permissions.
  `ontology/<brain name as a slug>.yaml` is the brain's own; every `.yaml` directly in `ontology/` is in use.
  A module has `module`, `version`, `types` (each `kind: page` with a `file` pattern such as `meeting-*`, or
  `kind: record` with the front matter `list` that holds it and optional `in`), `fields` (`required`, `values`),
  `required`, `incoming`, an optional `icon` from a fixed generic set, `relations` (`from`, `to`, `cardinality`;
  `to` may be the word `text` for a role), and optional `questions` with a rule (`missing` or `incoming`). Parsed with
  Zod in `src/main/brain/ontology/modules.ts`; types in `src/shared/brainOntology.ts`. No domain word is in Shellie's
  code: type names live only in module files, fixtures and the core template.
- **Core** (`templates.ts`): page types `account`, `subject`, `scope`, `component`, `decision`, `meeting`, `lesson`,
  `glossary`, `digest` by their file patterns; record types `action`, `risk`, `question`, `request`; relations
  `decidedIn`, `about`, `supersedes`, `raisedBy`, `ownedBy`. It requires nothing, so an existing brain gets no finding.
- **Skills (v18).** `SCHEMA.md` has an Ontology section; `/capture`, `/sync`, `/retract`, `/tidy`, `/digest` and the
  others read the modules, write `type:` only when the file name does not give it, write records and relations as
  declared, never invent a type or value, and never edit `ontology/`. `/ask` uses front matter for structural
  questions. A new skill `/ontology` has `propose` (writes only `brain/ontology-proposal.json`) and `apply <JSON list
  of pages>` (front matter only, ends with an `UNSURE:` line), for Claude Code and OpenCode.
- **Validation** (`validate.ts`, pure, called from `checkBrain`): findings of kind `ontology` for an invalid module, an
  unknown type, a missing required field or relation, a value outside `values`, a relation to nothing or to the wrong
  type, a record list on a page type that may not hold it, a duplicate record id, an `incoming` nobody satisfies.
  Not in `TIDY_KINDS`. Health shows them in "Doesn't fit the ontology · N", one row per page with its findings in
  words; a row for a module file opens the Ontology tab.
- **The pass** (`pass.ts`, `hooks.ts`, job kind `ontology` through `BrainJobRunner`): the scheduler's tick (every 15
  minutes, not at launch) queues a proposal when the brain is on v18, has at least 20 pages, no own module, no proposal
  waiting, "Propose an ontology" is on, nothing else runs, and this machine runs the brain's automatic work (a local
  brain or the keeper of a shared one). After a module exists, a proposal of additions comes after 15 pages changed by
  jobs. The guards restore anything a job wrote outside its own output and refuse a run that adds a module file.
  `brain/ontology.json` keeps when it proposed, which pages were offered, which the agent was unsure of, failed pages
  and whether a back-fill runs; it merges on sync (later accept generation wins, union within one).
- **Accept** (`accept.ts`, no agent): writes or extends the own module from the kept candidates (a candidate that
  would redefine a name, or a relation to kinds not kept, is left out and said), removes the proposal, commits
  `Brain: ontology accepted`, then queues `/ontology apply` batches of 15 pages, one commit each
  (`Brain: ontology apply (n pages)`). A failed batch is retried one page at a time; a page that fails alone is left
  unsure. **Dismiss** removes the proposal; **Take back** (Health, asks first) puts the module, the pages and the
  proposal back as they were before the accept in one commit, and refuses with the pages' names when something else
  changed them since.
- **The tab** (`src/renderer/components/brain/ontology/`): three frames (core page kinds, core record kinds, the
  brain's own), cards with icon, count and amber "n missing", relations as dashed arrows whose names show when a card
  is selected, look inside (the pages that hold a kind, each with Open in the brain), the module's questions as a row
  of buttons that light what they run over and answer with exact counts, and a details bar. A waiting proposal is
  drawn on the same map as dashed cards with Keep, Drop or Same as, Dismiss and Accept in the header, and the tab is
  marked like Settle. Propose again takes up to five questions. A back-fill shows its progress, and Continue when it
  stopped. The map is the modules plus the validator's result; no AI draws it.
- **Sharing.** The proposal, the own module and `brain/ontology.json` sync like any brain file; `core.yaml` merges
  like the skills; the own module takes the server's version on a clash. Any member may review and accept.
- **Telemetry**: `brain.ontology` (`proposed`, `applied` with pages, `accepted` with kept and dropped, `dismissed`,
  `takenBack` with pages), `ontology` in `brain.job`, and `view-ontology`, `ontology-look-inside`,
  `ontology-question`, `ontology-open-page`, `ontology-from-health` on `brain.screen.action`; counts only
  (`docs/telemetry.md`).

## Fixed after the check in the real app

- A kind's relation to itself (core's `supersedes`) drew its label over its short loop: only the word showed. The
  label now stands below the loop.
- A relation's name could stand on a card (with the real proposal, "settled by" covered `glossary`). A label now takes
  the longest stretch of its arrow where its words touch no card.
- A camel-case kind name (`fieldMapping`, from the real proposal) broke inside the word on a card; it now breaks
  between the words.
- The proposal alone used the brain's 500,000 tokens for the day, so the first tagging batch was paused by the daily
  cap while the tab showed a moving bar. A paused proposal or batch now says it waits for the daily token cap.
- The real agent proposed two relations with `"to": ["text"]`. Accept copied the list, the module said `to: [text]`
  (a type named text) and after the back-fill every role on a decision or meeting was a finding (23 by the end). Accept
  now writes `to: text`; with that the same back-filled brain has no finding.
- Health's rows under "Doesn't fit the ontology" and "Not tagged, Shellie was unsure" spilled long page names past
  both edges of the column; they wrap now.

## Verified

- Unit and component tests for each part (modules, validator, map data, layout geometry at several widths and on
  random brains, proposal file and record, pass, hooks and guards, accept, take back, Health, the tab).
- Checks on 2026-12-14, macOS: `npm run typecheck` and `npm run lint` clean. The full `npm test` times out on this
  machine, so the tests ran in parts: `npx vitest run src/main` 5,099 passed and 4 failed in unrelated files
  (`pictures`, `scrub`, `custom` bots, `BrainSync`), which passed when run again alone (4 files, 110 tests); then
  `npx vitest run src/renderer src/shared reader tools` 307 files, 4,264 tests passed.
- **The real app with the real agent** (Claude Code on the owner's subscription), a fresh data folder, the sample
  brain of the spec (six made-up sources, 21 pages by real `/capture` runs) added as a brain from its folder:
  - **Update skills** brought the v17 brain to v18 (applied with the same call as Settings' Apply, `brain:updateTemplates`:
    the check brain had no Azure DevOps project, so its Settings card was not reachable). `ontology/core.yaml`
    arrived; Health said "Nothing to do": no new finding, no page changed.
  - **The proposal arrived by itself**: the app was restarted (book pass and tidy switched off so nothing else would
    run) and left alone; the scheduler's tick 15 minutes after launch started `/ontology propose` (70 s). It read 21
    pages and proposed three record kinds (`fieldMapping`, `gap`, `change`) and five relations; the tab got its mark.
  - **The tab** at 1440 × 900 and 960 × 600, dark and light, before and after the proposal; a card selected, look
    inside, a question chosen (three questions were then added to the module by hand, as a person would).
  - **Keep, Drop, Accept**: `change` dropped (faded, Accept 3 became Accept 2), accepted; `ontology/customer-sync.yaml`
    written and committed.
  - **Back-fill**: two batches (15 and 6 pages), each its own commit, after the daily cap was raised (see above). The
    page bodies were unchanged (checked against the commit before); names in the sources became roles
    (`ownedBy: HQ finance controller`). One page was left unsure with a reason, shown in Health.
  - **A `/capture`** of a new made-up meeting note wrote a meeting and a decision page with `decidedIn`, `decidedBy`,
    `about`, `attendedBy`, actions and risks with `ownedBy`, questions with `status`, `fieldMappings` with `mapsTo`
    and `gaps` with `missingIn`, and added records to four existing pages. It wrote no `type:` because both new file
    names give the type, as the skill says.
  - **A `/ask`** "Which risks in this brain have no owner, and which field mappings point at a component?" answered
    from the records (two risks without an owner, all eleven mappings with their component) and listed both module
    files among what it read.
  - **Take back**: on the brain after the capture it was refused, naming the four pages the capture changed. On a copy
    of the brain taken right after the back-fill it put the module, all 16 tagged pages and the proposal back exactly
    as before the accept (no difference to the commit before the accept); the proposal waited again.
- Screenshots of each step are in the session's scratch folder (not in the repository).

## Not verified

- Windows. A shared brain on two machines (the keeper's pass, a member's accept, the record's merge, a clash on a
  module). OpenCode running `/ontology` or the v18 skills.
- A proposal of additions after 15 changed pages, a proposal with questions from Propose again, Dismiss, Continue,
  a batch that fails and is retried page by page, and Stop during a back-fill: none ran with the real agent.
- A Take back that restores a renamed page.

## Known gaps

- Whether a record's list entry and the page's text say the same is not checked; only the agent keeps them in step.
- A proposal is the agent's reading of the pages: its counts are its own tally, and the view says "about".
- Renaming or removing a type of an accepted module is done in the file; pages tagged with a removed type then show
  findings. There is no screen to edit a module.
- A record repeated on several pages counts once per page: the question "Which risks have no owner?" said 6 of 8
  while `/ask` found two distinct risks without an owner.
- The record's merge has no base version: a stale third machine can put a page back into `offered` after a clash
  took it out, or turn a stopped back-fill on again; a page can be in `failed` and `offered` at once (one extra try).
- A member who takes back while the keeper's batch runs: the batch lands after, and its pages keep tags of a module
  that is gone (shown as findings).
- Pages a capture writes after the accept count as "not tagged yet" and are offered to `/ontology apply` by Continue,
  although the capture already followed the module.
- `changedSince` counts a tidy that touches 15 pages as 15 changed pages.
- A module file the agent commits itself during a run is not refused (the skills forbid it). There is no deny rule
  for the brain's own module (a person may ask the brain terminal to change it).
- A hand-written `to: [text]` (a word inside a list) loads without a problem and is checked as type names.
- A non-string `type:` falls back to the file pattern silently; a duplicate record id shares an address.
- Nothing is pre-selected when the tab opens; with a proposal at 1440 × 900 the proposed frame is below the fold.
- At 960 × 600 the questions row is wider than the map: the third question and the answer are cut off.
- History shows no ontology commits (proposal, accept, batches, take back).
- Health offers Take back after a later change, and then refuses it with the reason.
- An arrow's head entering a card from below is half under the card's shadow (as in the mock).
- Examples copied from a table keep the table's `|` characters.
- The question limits are duplicated in the renderer; the status counts a module file that does not load as a module
  of the brain's own, the map does not.
- The back-fill progress survives a restart only through `brain/ontology.json`; the scheduler waits a day after any
  failed ontology job.

## Repeating the app check

1. Copy a brain of 20 or more pages (the spec's sample brain) to a scratch folder; never use the original.
2. `SHELLIE_USER_DATA=<scratch>/data npm start -- -- --remote-debugging-port=<own free port> --use-mock-keychain`.
3. Over CDP on that port: `window.shellie.invoke('brain:create', {name, connectionId: 'c1', project: 'Sample', path:
   <copy>, wiki: null, agent: 'claude'})`; open it with `(await import('/src/renderer/store.ts')).useStore.getState()
   .go({kind: 'brain', brainId, focus: 'ontology'})`; bring the skills to v18 with `brain:templateDiff` and
   `brain:updateTemplates`.
4. To let only the ontology pass run: `brain:update` with `tidyByItself: false`; quit the app, set the brain's
   `bookPass` to `{attempts: 2}` and its `picturePass.finishedAt` in `<scratch>/data/brains.json`, start it again
   and wait for the tick 15 minutes after launch. Raise `dailyTokenCap` before the back-fill, then
   `brain:resumeQueue`.
5. Screenshots with `Emulation.setDeviceMetricsOverride` in the same CDP connection as `Page.captureScreenshot`
   (1440 × 900 and 960 × 600; the map scrolls in `.brain-system-map`). Theme by `settings:save` with `theme`.
6. Quit by the Electron process's pid and check the port is free.
