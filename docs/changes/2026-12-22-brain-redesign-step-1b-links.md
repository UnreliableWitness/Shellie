# Brain redesign, step 1b, part two: which repository a page is about

Pages now say which of the project's repositories ("parts") they are about, in `livesInRepository` in their front matter. Agents note it when they write a page, and a person can have Shellie note it once on the pages a brain already has: "Connect your pages to the parts" on Home. Home draws those lines (part one did that already) and now says why each one is there.

- Design: `docs/superpowers/specs/2026-12-21-brain-redesign-design.md`, section "Which repository a page is about".
- Plan: `docs/superpowers/plans/2026-12-22-brain-redesign-step-1b-links.md`.
- Mockup: `design/mockups/brain-redesign/DayOne.dc.html`.

## What a person sees

- **On Home, beside the sky**, when a brain has parts and pages that are not connected yet: "Connect your pages to the parts", how many parts and pages, "About N tokens" with the share of today's limit and a help tip saying how the figure is worked out, "Connect them" and "Not now".
  - While it runs: "Connecting your pages", how far it is, Stop. The lines appear in the sky after each batch.
  - When it is done: how many pages belong with a part, how many are about something else, how many Shellie was unsure about with "Look at them", Undo and Close.
  - "Not now" hides the offer on this computer until ten more pages or another part are waiting.
  - On a shared brain where another computer is connecting the pages: one line saying so, no buttons.
  - On a brain whose skills are older than v21: in place of the offer, "Update the brain's skills to connect your pages to the parts." and Update skills (it opens Settings › Project › Brains, as the Project and Ontology views' Update skills do).
  - When something fails: main's own sentence. One of Shellie's fixed refusals (nothing to ask, another computer runs it, the page's front matter cannot be read, answered already, old skills and the like) has Close; anything else has Try again.
- **The questions**: "N questions about which part a page belongs with" in what waits; the Home tab counts them. Each says the page, the part and why Shellie was unsure, with "Yes, it is" and "No".
- **The panel** of a chosen star or part: each line to or from a part that comes from the page's front matter says why it is there ("Noted when this page was written" when Shellie has no reason), with Remove. Links in page text are as before.

## How it works

- **Skills v21.** `SCHEMA.md` has a section "Which repository a page is about": add `livesInRepository` when the source shows the page is about a repository, never as a guess, never remove a value; name each one added in the closing lines with a reason. `capture`, `sync`, `lessons` and `settle` point to it. A finished task's session digest now lists the task's repositories, by repository page path where the brain has one, so `lessons` can note them.
- **The `link` job** (new job kind, skill `link`). Shellie builds its input: the repository pages (path, name, line, role) and one batch of page texts (front matter left out, 6,000 characters each, batches of at most 12 pages or 24,000 characters). The agent runs on Haiku on Claude Code whatever the brain's model, with **no tools at all** (`--tools=`, one argument so Windows' PowerShell cannot drop an empty one); on OpenCode every permission is denied. Its input goes over stdin. It answers `{"links":[…],"unsure":[…]}`.
- **Shellie checks the answer** (`src/main/brain/links/`): a run that changed the record or a page of its batch is put back and refused; any secret in the answer refuses it; each link must name a page of the batch and a repository page, with a quote of at least 12 characters that is on the page; reasons and quotes become one plain line of at most 200 characters. What fails is dropped, the rest kept. Shellie writes only the `livesInRepository` line of each page (every other byte stays; `last_updated` is not touched) and `brain/page-links.json`, one commit per batch (`Brain: links noted`).
- **`brain/page-links.json`** (Shellie only; denied to agents) keeps the reasons, what a person removed or said no to, which pages were asked, the open questions and the passes (with the computer that ran them). It is read leniently (a bad entry is dropped, the rest kept) and merged on shared brains (`share/jsonMerge.ts`). The links themselves are on the pages, so an older Shellie that loses the file loses only reasons.
- **Left out of a pass:** repository and project pages, digests, the glossary, pages that already have the relation, pages already asked, pairs a person removed or said no to.
- **Undo** takes out only what the pass added (a hand edit since stays), and only on the brain's own wiki pages whatever the record names, drops its questions and makes its pages askable again; they are offered again at once. Remove and "No" are remembered so no pass puts the link back.
- The links view is read only for a brain with parts (a repository page among the page rows). It says whether the skills can run a pass (`ready`, by `linkReady`, the check Start makes).
- A page that starts with a byte order mark has no front matter for the app (`splitFrontmatter`), so a pass never asks about it and Shellie never writes to it.
- IPC: `brain:links:view|start|stop|undo|remove|answer`. Telemetry: `brain.links` (offered, started, batch, stopped, undone, removed, answered), counts only.

## The run before release (owner's ruling, 2026-12-22: "generate a sample brain and keep going")

The spec asked for one run on a real brain the owner picks; the owner chose a generated sample brain instead. "Harbor Goods": a made-up webshop with 6 repositories (storefront, API, payment service, warehouse sync, design system, checkout sample) and 38 short pages (decisions, meetings, lessons, scopes, subjects), with an answer key of which repositories each page is about.

- **The skill's first wording** linked only pages that name a repository by its name: 12 right, 0 wrong, 16 missed. Rewritten to link what a page talks about in any words, with unsure kept for real doubt: 36 right, 2 debatable, 0 missed (run by hand, three times).
- **In the app** (dev app, real Claude Code, Haiku): 74 seconds, 4 batches; 24 pages linked, 10 about something else, 13 questions on 10 pages. Against the key: 36 links right, none missed, 3 extra: the security page to the payment service (it is about its webhook key: fair), the article-number decision to the storefront ("in the shop": debatable) and the go-live retrospective to the warehouse sync (wrong). The 13 questions were real doubts, each with a reason a person can follow. I read every link and reason.
- **Cost**: about 57,900 tokens for 38 pages (about 1,500 a page, the 8-page demo brain gave 1,700). The estimate (8,000 a batch, characters ÷ 2.5, 400 a page) said 52,000. In euros it is about half a cent: Haiku 5.5 is $0.10 a million input tokens in Shellie's price table.
- **Walked in the app**: the offer, running, done, the panel's reasons, Remove, Yes and No, Undo, connecting again (the removed and refused pairs stayed out), light and dark, 1440 × 900 and 960 × 600. The view takes about 90 ms on a 2,000-page brain (6 ms on 38); it is read at most every 400 ms while things change.

## Rulings (Claude's calls, unreviewed by the owner)

- The waiting row counts questions (one per page and part), as the badge does; the card counts pages.
- Link commits are `Brain: links noted` (a batch), `Brain: links asked`, `Brain: links ended`, `Brain: links taken back`, `Brain: link removed` and `Brain: link answered`. They start with `Brain:` like all of Shellie's commits, so Health's "Edited outside the brain" and `/sync` never take linked pages for hand edits; none is a job subject `parseJobSubject` reads back, so after a clash a batch is not run again (a re-run would have no input); and none counts towards the next ontology proposal (`NOT_A_JOB`). History shows a batch, Undo, Remove and an answer as a change to their pages; asked and ended are housekeeping. (The first version had no colon, and Health listed every linked page as edited outside the brain.)
- Link commits are "person-free": after a clash a lost Remove or No comes back on the page, but the record keeps it, so no pass adds it again.
- A pass that says it runs on another computer counts as running there for two hours; after that it is taken as abandoned.
- The links view is read on the brain screen, not only on Home, so the Home badge counts the questions on every tab.
- Stopped or failed passes: the remaining pages are offered again at once, not after ten; so are the pages of a pass taken back with Undo.
- On skills older than v21 the offer is still worked out, and the card shows "Update the brain's skills…" with Update skills in its place (the view's `ready`), rather than a Connect them that would be refused.
- A failure shows main's sentence; Shellie's fixed refusals (`isLinkRefusal`, `src/shared/pageLinks.ts`) get Close rather than Try again, since asking again changes nothing. Besides the five the review named (unreadable page, nothing to ask, running elsewhere, answered already, old skills), that covers already running, no parts, not in this brain, a pass gone and stop first.

## Known gaps

- `--tools=` is checked on macOS with the real CLI and in Windows' command line tests, not on a Windows computer.
- Pages are short in the sample brain; real brains with long pages are unmeasured (the estimate uses the real length).
- A page a person answered "Yes" for keeps only that link: a later pass does not ask about it again, so its other parts are not added.
- After Undo on a shared brain, a colleague's copy of the record can mark the pages as asked again when the files merge.
- "What changed" on Home does not mention a pass; the card does.
- Long part names that share no prefix with all others are cut in the middle on the cards ("harb… ents").
- OpenCode's `link` run is not tried for real.
- A link lost in a clash on the same page is not asked about again: the record keeps the page as answered, so no later pass looks at it.
- A pass held up by the daily token limit on another computer for more than 2 hours counts as abandoned there, so two computers may connect overlapping pages.
