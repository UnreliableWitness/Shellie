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
  jobs. Two failed proposals of its own in a row and Shellie proposes nothing by itself until a person asks (Propose
  again); a proposal a person stops counts as a dismissal. The guards restore anything a job wrote outside its own
  output and refuse a run that adds a module file or changes one that had no change before the run (a module already
  being edited is a person's work in progress and is not judged). An apply that only moved `last_updated` among the
  keys Shellie owns is kept with the old date put back. `brain/ontology.json` keeps when it proposed, which pages were
  offered, which the agent was unsure of, failed pages, failed proposals in a row and whether a back-fill runs; it
  merges on sync (later accept generation wins, union within one, the larger count of failed proposals).
- **Accept** (`accept.ts`, no agent): writes or extends the own module from the kept candidates (a candidate that
  would redefine a name, or a relation to kinds not kept, is left out and said), removes the proposal, commits
  `Brain: ontology accepted`, then queues `/ontology apply` batches of 15 pages, one commit each
  (`Brain: ontology apply (n pages)`). Accept and Continue queue the first batch at once; each next batch starts at the
  scheduler's next look, up to 15 minutes after the one before ends, so the daily token cap is checked against the
  tokens of the batch before (the cost ledger learns of a job's tokens a little after it ends). Accept names the proposal by a hash of its file, so a newer one is never
  accepted with choices made on another. A batch the guard refused, or that the agent itself failed on, is retried one
  page at a time a day later; a page that fails alone is left unsure. A batch that failed before the agent ran, ran
  out of time, hit a usage limit or found no agent only waits a day, its pages untouched. **Dismiss** removes the proposal; **Take back** (Health, asks first) puts the module, the pages and the
  proposal back as they were before the accept in one commit, and refuses with the pages' names when something else
  changed them since.
- **The tab** (`src/renderer/components/brain/ontology/`): three frames (core page kinds, core record kinds, the
  brain's own), cards with icon, count and amber "n missing", relations as dashed arrows whose names show when a card
  is selected, look inside (the pages that hold a kind, each with Open in the brain), the module's questions as a row
  of buttons that light what they run over and answer with exact counts, and a details bar. A waiting proposal is
  drawn on the same map as dashed cards with Keep, Drop or Same as, Dismiss and Accept in the header, and the tab is
  marked like Settle. Propose again takes up to five questions and leaves the waiting proposal in place, locked, until
  the new one is written (a new run that fails, is stopped or refused leaves it as it was). A back-fill shows its
  progress, Continue when it stopped, and during the day's wait after a failed batch "Tagging stopped after a
  problem" with Continue (which ends the wait) where this machine keeps the brain. The map is the modules plus the validator's result; no AI draws it.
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

After the coordinator's rulings on what the check left open:

- **The questions row** stood on the canvas and was wider than the map at 960 × 600 (the third question and the
  answer were cut off). It now stands in the map's scroll area above the canvas with the same look, wraps within the
  width the map shows, and the answer stands under it. The frames start at the margin with or without questions.
- **Pages written after the accept** (by a capture, which already follows the module) are not the back-fill's: the
  pass and the map's counts leave out pages whose file was first committed after the record's `acceptedAt` (author
  time of the adding commit, `pagesAddedSince` in `hooks.ts`). Before, the tab said "2 pages are not tagged yet" with
  Continue after the check's capture.
- **History** shows the ontology's commits in the words of its other rows: "proposed an ontology for the brain",
  "accepted the ontology", "tagged 15 pages against the ontology", "dismissed the ontology proposal", "asked for
  another ontology proposal", "took the ontology back". The record's own commits stay hidden.
- **A waiting proposal opens in view**: on opening the tab with one, or when one arrives while it is open, the map
  returns to the kinds, the first candidate is selected (details bar with "Shellie found" and Keep, Drop) and, until
  the person picks a card, the proposed frame is scrolled into view.
- **A module's `to: [text]`** (a list whose only entry is `text`) loads as `to: text`; a list mixing `text` with
  kinds is a problem on the module file: "The relation x mixes text with kinds; use one or the other".

## Departures from the mocks

The mocks are `Main.dc.html` and `Proposal.dc.html`; the tab differs from them in these ways, each decided during the
build or the reviews:

- Propose again stands in the header beside Dismiss and Accept (the mock had it below the candidates); before any
  proposal it reads "Propose an ontology".
- On Main nothing is selected when the tab opens (the mock showed a kind selected); with a proposal waiting, its first
  candidate is selected, as in the Proposal mock.
- The questions row stands above the map, in the map's scroll area (the mock drew it on the canvas), so it wraps
  within the width the map shows.
- Look inside works while a proposal waits, for the kinds already declared.
- A question's answer says what it counts ("15 of 23 mapping items have no decidedBy", "All 5 risk items have
  one.") instead of the mock's bare figure.
- Take back (in Health) asks first, in place.
- Frame labels are words put in capitals by the style; a disabled Accept 0 says "Keep at least one kind".

## Verified

- Unit and component tests for each part (modules, validator, map data, layout geometry at several widths and on
  random brains, proposal file and record, pass, hooks and guards, accept, take back, Health, the tab).
- Checks, macOS: `npm run typecheck` and `npm run lint` clean. The full `npm test` times out on this machine, so the
  tests ran in parts. On 2026-12-14 `npx vitest run src/main` had 4 failures in unrelated files (`pictures`, `scrub`,
  `custom` bots, `BrainSync`) that passed when run again alone. After the rulings (2026-12-15):
  `npx vitest run src/main` 319 files, 5,107 tests passed (7 files, 40 tests skipped); `npx vitest run src/renderer
  src/shared reader tools` 307 files, 4,267 tests passed. After the final wave (2026-12-15): `npx vitest run src/main` 319 files,
  5,150 tests passed (7 files, 40 skipped); `npx vitest run src/renderer src/shared reader tools` 307 files, 4,293
  tests passed; typecheck and lint clean. The final wave was not run in the app.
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
- Re-checked in the dev app after the rulings, no agent run (the same data folder, the same brain and a copy with a
  proposal waiting): the questions row with three questions at 1440 × 900 and 960 × 600, nothing cut off, the answer
  under it; the "not tagged yet" line gone after the capture's two pages; History with the proposal, the accept and
  both batches; a waiting proposal opened at both sizes with `fieldMapping` selected, Keep and Drop shown and its
  frame in view.
- **2026-12-15, tagging on pages with old dates**, with the real agent, after the final wave's `last_updated` fix: a
  copy of the check brain at its accepted state (before any tagging), every page's `last_updated` set back to
  2026-11-20 and `verified: 2026-11-21` added to three pages as a hand edit, then Update skills (the copy's
  `/ontology` skill now says apply never changes `last_updated` or `verified`), on a fresh data folder. Continue on the
  tab queued the back-fill; both batches were kept (`Brain: ontology apply (15 pages)`, then `(6 pages)`). In both
  commits no `last_updated`, `verified` or other key Shellie owns changed: all 21 pages still say 2026-11-20 and the
  three still say verified 2026-11-21; the diffs only add lines. Neither job's output says it moved a date (the
  second says its edits only inserted lines; the first left the verified page's mark and dates as they were), so
  whether the guard would have had to put one back was not seen. 17 pages were tagged, 3 were left unchanged as
  nothing on them fit (account, glossary, one component), 1 was unsure (the scope page, as in the first check).
  Tokens per batch from the run log: 671,872 and 412,726. The second batch started although the first had already
  passed the daily cap of 500,000; Add then said "877,462 of 500,000 tokens". This was found here and changed: a
  done batch no longer queues the next one itself, the scheduler's next look does, by which time the cost ledger holds
  the batch's tokens and the cap holds the next batch back.
- Screenshots of each step are in the session's scratch folder (not in the repository).

## Not verified

- Windows. A shared brain on two machines (the keeper's pass, a member's accept, the record's merge, a clash on a
  module). OpenCode running `/ontology` or the v18 skills.
- Dismiss, Propose again (with or without questions), Continue, Stop during a back-fill, a batch that fails and is
  retried page by page, and a proposal of additions after 15 changed pages: none ran in the app.
- A proposal arriving while the tab is open (unit test only; in the app the tab was opened on one already waiting).
- The History rows for a dismissal, a new proposal asked for and a take back (unit test only).
- A Take back that restores a renamed page.

## Known gaps

- **The first proposal is on by default and costs more as the brain grows.** One proposal on the 21-page sample brain
  used about 503,000 tokens (cache reads counted) against the default daily cap of 500,000, so tagging after Accept
  waits for the next day unless the brain's cap is raised. The tab says the job is paused at the daily token cap.
- A brain adopted from other tools whose pages already use `type:` or a list named like one of the core's (`actions`,
  `risks`, `questions`, `requests`) gets findings once the core module arrives with Update skills.
- **Tagging costs a lot of tokens.** One batch of 15 pages used 671,872 tokens, and a batch of 6 used 412,726 (the
  2026-12-15 re-check). With the default daily cap of 500,000, one batch runs per day: the batch that passes the cap
  still finishes, and the next waits for the next day.
- A failed tagging batch costs a day per try: Shellie tries again the next day, page by page when the pages were at
  fault, the whole batch again when they were not.
- What a refused or stopped run wrote is kept aside in the brain's git (a stash entry each); those entries are never
  cleaned up.
- Quitting the app while an ontology job runs leaves its half-done work in the folder; the next job commits it as an
  edit made outside a job, unchecked (as for tidy).
- Whether the check that a page's text is unchanged holds with Windows line endings is not verified.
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
- `changedSince` counts a tidy that touches 15 pages as 15 changed pages.
- A module file the agent commits itself during a run is not refused (the skills forbid it). There is no deny rule
  for the brain's own module (a person may ask the brain terminal to change it). A person's change to a module that
  had no change before a run, made while the run goes, is taken for the run's: set aside and the run refused.
- A page first written after the accept is never offered to the back-fill, also when the skill that wrote it did not
  tag it (an older skill on another machine of a shared brain).
- With a proposal waiting at 1440 × 900 the line "Shellie read … and proposes …" scrolls out of view as the frame is
  brought in.
- A non-string `type:` falls back to the file pattern silently; a duplicate record id shares an address.
- Health offers Take back after a later change, and then refuses it with the reason.
- An arrow's head entering a card from below is half under the card's shadow (as in the mock).
- Examples copied from a table keep the table's `|` characters.
- The question limits are duplicated in the renderer; the status counts a module file that does not load as a module
  of the brain's own, the map does not.
- The back-fill progress survives a restart only through `brain/ontology.json`; the scheduler waits a day after any
  failed ontology job. Between two batches, and after a restart until the next tick (up to 15 minutes), the tab shows
  the back-fill as tagging although no job runs; after the last batch it does so until the next tick ends it.
- A propose run that succeeds but finds nothing to add removes the waiting proposal it was asked to replace.
- A refused tidy Take back still sends its reason, which names pages, to telemetry.

## The final wave (2026-12-15)

After the whole-branch review, before release (one commit each):

- **`last_updated`**: apply's steps told the agent to date a changed page while the guard refused any change to a key
  Shellie owns, so every batch on pages not written today was refused. Apply now never changes `last_updated` or
  `verified` ("tagging changes no fact"), and the guard puts back an old `last_updated` the agent moved anyway.
- **Unattended spend**: failed proposals of its own are counted and stop after two until a person asks; a stopped
  proposal is a dismissal; the runner records where a job failed (`failedIn`: start, agent, output) and only a
  failure on the pages splits a batch; a proposal reads leniently (missing `sameAs`, `pages`, `questions`, too many
  examples, one name for a relation end).
- **Propose again** keeps the waiting proposal until the new one is written; the review is locked meanwhile; Dismiss
  waits for a running ontology job.
- **The brain's own module**: a run that changes a module that had no change before is refused and the module put back.
- **The back-fill's wait**: the map and status carry `waitingUntil`; `running` is a batch here (or, on a member's
  machine, the flag without a wait; since the next batch waits for the scheduler, the flag without a wait on any
  machine); the tab says tagging stopped, with Continue that ends the wait.
- **Answers** say what they count, from the question's rule.
- **Telemetry**: a failed `brain:ontology:*` call sends a fixed sentence (`PrivateMessageError`), never its reason.
- **Skills and schema**: type names in camel case, relation ends always lists, no record list named like a key Shellie
  owns, retract and sync fix front matter relations to a page they delete or rename.
- **Plain words and states**: help tip, left-out reasons, one sentence for an unreadable proposal, Activity rows,
  "Propose an ontology" before the first, a scroll once per proposal, who can propose again on a member's machine,
  focus after Continue, Hide and Take back, status roles, the Accept 0 reason, Health's "Nothing to do" with Take back
  offered, `<wbr>` only on the Ontology tab, Health's wrapping rule scoped to its ontology lists.
- **Main-process points**: renames followed and `.md` matched in any case after the accept, `unsureOf` with or without
  `wiki/`, the proposal's id a hash of its file, duplicated helpers merged, and the map and status read without the
  git lock.

### Left open by the re-review of that wave

The one re-review of the wave found nothing that blocks the release, and these four points, which were not fixed:

- **Unknown agent failures count against the pages.** Only failures Shellie recognises as "the agent never ran" (a
  failed pull, a usage limit it can read, a timeout) leave the pages alone. An expired sign-in, a network error or a
  limit message in other words splits the batch into single pages and, on a second failure, marks one page a day
  "Shellie could not tag this page". Such a page can be tagged by hand.
- **A batch that times out is tried again every day**, never split and never marked, for as long as it times out.
- **Propose again with a run that finds nothing removes the proposal that was waiting.** It is still in the brain's
  git history.
- **Page names can still reach telemetry through logged errors**, not through the refusals: when setting a refused
  run's files aside fails, git's message lists the pages; a file error while reading the map or Health can end in a
  page's file name; an unreadable proposal's logged reason can hold a proposed field name.

Smaller ones: a skills update that rewrites `ontology/core.yaml` at the very moment a run is judged is taken for the
run's change (the run is refused, the update is offered again); a page with invalid UTF-8 that gets its
`last_updated` put back is written with replacement characters; after a stopped first proposal the tab still says
"once this brain has 20 pages" although the next one comes after 15 changed pages; a sync with a stale record can
bring back "Shellie could not propose an ontology" after a good proposal.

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
