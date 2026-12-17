# Brain: Shellie tidies the brain by itself

Date: 2026-12-10. Status: waiting for the owner's approval.

## Why

The owner opened the Add page of a shared brain (IML HUB) and saw "21 findings", each a line like
`frontmatter wiki/component-canonical-order-model.md no frontmatter` with a button "Resolve in terminal". In his
words: "I don't know what to do with them. When I click on Resolve in Terminal, a terminal opens up, but I don't know
what to do with it. And also the terminal takes over Shellie and I cannot go back." He asked for the feature to be
"reworked, made simple for users to work with and automated as much as possible".

The same complaint about conflicts ("The terminal replaces Shellie") led to the Settle view on 2026-11-10
(`docs/changes/2026-11-10-brain-settle-conflicts.md`). This does the same for every other finding.

The owner chose: **Shellie fixes what it can fully by itself**, with no click, over a "Fix all" button.

## Goals

- A person never has to understand or act on a mechanical finding (a missing page header, a broken link, a stale
  page).
- Health says in plain words what Shellie is doing and lists only what needs a person.
- No finding sends anyone to a terminal.
- Every automatic change is visible afterwards and can be taken back.

## Not in this change

- Contradictions and scope changes: they keep the Settle view.
- Uncaptured sources and pictures: they keep Capture and Re-evaluate (a source can be uncaptured on purpose).
- Orphan pages: nothing finds them today (`/lint` stopped writing them in skills v9, and `index.md` lists every
  page).
- Editing a page inside Shellie: Read stays read-only.
- The brain's terminal as such: "Open terminal" under Run now stays, for people who want it.

## What would make it a failure

- A tidy that runs again and again on the same findings, spending tokens each time.
- A tidy that changes what a page says. It repairs the page's header and links; it does not rewrite its text, except
  for a stale page (below).
- Words in Health that a non-developer cannot read ("frontmatter").

## Approaches

1. **One background job run by the agent (chosen).** Covers every mechanical kind, including those that need the page
   read (a summary, the sources it rests on). Fits how captures, lint and settle already run.
2. **Fixes in Shellie's own code.** Free and instant, but it can only do the trivial part (a title from the first
   heading); most findings would stay.
3. **Both.** Two fix paths to maintain for a small saving per run.

The owner handed the how to Claude; 1 is Claude's pick.

## How it works

### The tidy job

- A new job kind `tidy` and a new skill `/tidy`: **skills v11** (`TEMPLATES_VERSION`), in `templates.ts` next to
  `/lint` and `/settle`. Shellie passes the findings to fix as the job's input (JSON, as `/settle` gets its decision).
- What `/tidy` does per kind:
  - `frontmatter` (no header, or `title`, `summary`, `sources` missing, or a value in the wrong form): writes or
    completes the header from the page itself: the title from its heading, a one or two sentence summary, the
    sources it links to under `sources/`. A page that rests on no source gets `sources: []` and `confidence: low`;
    `check.ts` accepts an empty `sources` list from now on (today it reports it as missing, so the finding would
    never clear). The text under the header is not touched.
  - `broken-link`: when the page it meant clearly exists under another name, points the link there; otherwise keeps
    the words and drops the link.
  - `stale` (a source the page cites arrived after the page was last updated): reads that source again, changes the
    page only where the source says something else, and sets `last_updated`.
- One job takes at most 25 findings; the rest go in the next run. One commit per job: `Brain: tidy (n fixed)`,
  a subject `parseJobSubject` knows, so a shared brain treats it as a job's commit. When it clashes with a
  colleague's change on sync, the tidy's side is dropped; the next run does it again on the new text.
- The job counts against the brain's daily token cap like any other job.
- `SHELLIE_FINDING_KINDS` and what `/lint` may write do not change.

### When it runs

- From the brain scheduler (`scheduler.ts`), with the same rules as its other passes: from the second check on, only
  when nothing is queued or running for the brain, never for an archived brain, and for a shared brain only on the
  keeper's computer (`automatic`).
- It runs when there is at least one fixable finding that is not set aside (below).
- A brain option **Tidy by itself**, on by default, in the card "What runs by itself". Off: nothing runs by itself and
  Health offers **Tidy now**.
- A brain on skills older than v11: nothing runs. Health shows one button, **Update skills and tidy**, which does both.
  Shellie does not update skills by itself (a shared brain's skills are everyone's).
- A member of a shared brain who is not the keeper sees "The keeper's Shellie tidies this brain" and **Tidy now**.

### No loops: `brain/tidy.json`

Shellie's own file, like `brain/conflicts.json`. Per finding (keyed by kind, page and detail):

- how many tidy runs had it in their input and left it standing. A run that failed, timed out or was stopped counts
  for every finding in its input. After **two**, it is set aside.
- whether it was taken back by a person (below): set aside at once.

A set-aside finding is never sent to a tidy again and asks nothing of anyone: Health shows one quiet, folded line,
"Shellie left n things as they are", with the sentences inside and one **Try again** for all of them (which clears
them from the file). It leaves the file when the finding itself is gone.

### Take back

A finished tidy in Activity and in History has **Take back**: Shellie puts the wiki pages of that one commit back as
they were, in a new commit (`Brain: tidy taken back`; nothing is rewritten, so a shared brain syncs it like any
other). `log.md` is left alone: every job writes its top line, so reverting it would clash at once. The findings the
tidy had fixed are set aside. When a page changed since, Shellie says so and changes nothing.

### Health, in plain words

The findings list and every "Resolve in terminal" button go. The card becomes:

```
HEALTH
Last check   9 Dec 2026, 20:30        Wiki   66 pages   …

Tidying                                         (only when there is something)
  Shellie is fixing 21 small things · started 14:17        [Stop]
  or: 21 small things to tidy · Shellie does this by itself, next in a few minutes
  or: Tidied 21 things today, 14:22 · [What changed] [Take back]
  ▸ Show them
      component-canonical-order-model has no title or summary
      order-flow links to a page that does not exist (ax-mapping.md)

Needs you · 2                                   (only when there is something)
  Two pages disagree on the delivery window                 [Settle]
  1 source not read yet: workshop-notes.docx                [Capture]

▸ Shellie left 3 things as they are                         [Try again]
```

- Each kind gets one plain sentence; the page is named by its title or file name without `wiki/` and `.md`.
- "What changed" opens History at the tidy's commit.
- With nothing to tidy and nothing that needs a person: one line, "Nothing to do".
- The Add tab's badge (waiting sources today) also counts open conflicts; things left as they are never count.

### The terminal that covers Shellie

With the buttons gone, only "Open terminal" opens it. The owner's report that he could not get back is not
reproduced yet. The builder reproduces it on a small window (1366 × 768 at 150 % scaling, the owner's HP laptop is
close to that) and fixes what he finds; whatever the cause, the terminal must never be taller than half the page and
its bar with **Close** must always be in view.

## Left to the builder

- The exact sentences per finding kind and detail, in the calm, plain voice of the Settle view.
- How the scheduler learns the fixable findings cheaply (the check reads every page; the other passes wait one tick
  for the same reason).
- The shape of `brain/tidy.json` and how a shared brain merges it (see how `conflicts.json` is merged in
  `share/jsonMerge.ts`).
- Telemetry names (`docs/telemetry.md`), tests, the change note in `docs/changes/`.

## Claude's calls, not the owner's

- The option is on by default, also for brains that exist today.
- Stale pages are part of the tidy although that changes text; the limit is "only where the source says something
  else".
- Two failed runs before a finding is set aside; 25 findings per run.
- Take back exists (the owner was told a tidy "can be undone"; History has no undo today).
- Orphans are out; set-aside findings ask nothing of anyone (Shellie has no page editor to send a person to); a
  failed run counts toward the two; Take back touches wiki pages only; a clashed tidy is dropped on sync.
- A missing header on a page with no sources gets `confidence: low` rather than being left as a finding.
