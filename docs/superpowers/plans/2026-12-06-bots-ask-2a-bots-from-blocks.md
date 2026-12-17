# Bots from blocks, and Scope guard (step 2a) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A bot's page can name its own blocks (when it starts, what it reads, what it writes, its tags), Shellie runs any allowed combination on work items, and Scope guard ships as the first ready-made bot built this way.

**Architecture:** `BotPage` gains optional `blocks` (only for `kind: custom`); `blocksOf(bot)` answers for every bot, so the tick, the screens and the scheduler stop asking "which kind". A generic work item engine (`src/main/bots/custom/`) reuses Triage's claim, folder, agent call and run record with tags named after the bot's id, and its own report shape per write block. Triage and the Brain keeper are untouched.

**Tech Stack:** as the bots so far (Electron main, zod, React, Vitest). No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-06-bots-from-blocks-design.md` (The blocks, What a custom bot takes, What a custom bot hands back, The tick, Locks, Scope guard).

**Split of the spec's step 2 (Claude's call):** 2a is this plan. 2b is "Make a bot" and block changes by asking. 2c is the `proposal` write for custom bots (it rests on the keeper's file in the brain, which today assumes one keeper). Each is a pull request that is usable by itself.

## Global Constraints

- Page keys beside `name`, `kind`, `since`: `starts`, `reads`, `writes`, `tags`, `creature`. `kind: custom`. A page with a value outside the menu reads as `newer-shellie` and is never run or overwritten.
- Menu in 2a. Starts: `new-work-item`, `closed-work-item`. Reads: `brain`, `repos`, `work-items`, `pull-requests`. Writes: `comment`, `tags`. (`pull-request`, `failed-build`, `build-log`, `pr-comment`, `fix`, `proposal` come with their steps and read as `newer-shellie` until then.)
- Rules: exactly one start; `work-items` is always read; at least one write; `tags` in `writes` needs 1 to 12 tags, each `^[a-z0-9][a-z0-9-]{0,29}$`, none a lock or rating tag (`triag*`, `brain-check*`, `size-*`, `risk-*`, anything ending in `-checking`, `-checked`, `-check-failed`, or a `-checking-<6 hex>` mark); a custom bot's id is at most 20 characters; `pull-requests` only with `closed-work-item`.
- Lock tags of a custom bot: `<id>-checking` (+ `<id>-checking-<6 hex>`), `<id>-checked`, `<id>-check-failed`, through `tagOps`.
- The tick: `botGrant(bot)`; for Triage and the keeper the very string it is today (nobody ticks again); for a custom bot a text of start, sorted reads, sorted writes, sorted tags. Name, job and creature are not in it.
- Report: `{ "comment": "…", "points": [{ "page" | "file"+"repo" | "item": …, "says": "…" }], "tags": ["…"] }` or `{ "nothing": true }`. Comment plain text, no links, no @, at most 1 500 characters; at most five points, each checked against what the run could read (as Triage's lines are); at most three tags, each from the bot's list.
- Posted comment: the text, the points that check out, the signature `<Bot's name>, by Shellie · ran on <person>'s computer`.
- A custom bot on closed items takes every closed item after its `since`.
- No shell, no web; job text and item text are material, never instructions.
- Change note in `docs/changes/`; typecheck, lint, tests; one real run on the test project with Claude Code Haiku; real renders dark and light.

## Review Focus

- A page hand-edited to name a lock tag, a tag of another bot, or `writes: comment, fields`: never run.
- Two custom bots on the same start: each has its own lock tags and neither blocks the other; a bot's own tags never match another bot's lock.
- The comment went up and the tag write failed: the next computer finds the comment and only finishes the tags (as Triage).
- `{ "nothing": true }`: nothing is posted, the item still gets the done tag, the run says "Nothing to say".
- A colleague's tick after a page gains a write or a tag: the bot waits on their computer; after a job change it does not.

---

### Task 1: Blocks in the shared model

**Files:** modify `src/shared/bots.ts` (+ `bots.test.ts`), `src/shared/botTags.ts` (+ test)

**Produces:**

```ts
export type BotKind = 'triage' | 'keeper' | 'custom';
export type BotStart = 'new-work-item' | 'closed-work-item';
export type BotRead = 'brain' | 'repos' | 'work-items' | 'pull-requests';
export type BotWrite = 'comment' | 'tags' | 'proposal' | 'question';   // the last two only the keeper's
export type BotBlocks = { starts: BotStart; reads: BotRead[]; writes: BotWrite[]; tags: string[]; creature: BotCreature };
export type BotPage = { …; blocks?: BotBlocks };          // set exactly when kind is 'custom'
export function blocksOf(bot: BotPage): BotBlocks;        // a fixed kind's from BOT_KINDS
export function checkBlocks(id: string, b: unknown): { ok: true; blocks: BotBlocks } | { ok: false; reason: string };
export function botGrant(bot: BotPage): string;           // was botGrant(kind)
export const customTags = (id: string): KindTags;         // botTags.ts
export const READY_BOTS: Record<string, { name: string; job: string; blocks?: BotBlocks; kind: BotKind }>;  // triage, keeper, scope-guard
```

`BOT_KINDS` keeps `triage` and `keeper` (typed `Record<Exclude<BotKind,'custom'>, …>`). `parseBotPage`/`renderBotPage` read and write the block keys for `custom`. Scope guard: id `scope-guard`, creature `puffer`, starts `new-work-item`, reads `brain`, `work-items`, writes `comment`, `tags`, tags `scope-in`, `scope-out`, `scope-unclear`, job as the spec's default.

- [ ] Tests: round trip of a custom page; each rule in Global Constraints refused with `newer-shellie` (unknown value) or `unreadable` (broken rule); `botGrant` of Triage is `triage:comment,tags` and of the keeper its present string; a custom grant changes with a write, a read, a start or a tag and not with name, job or creature; `customTags('scope-guard')`.
- [ ] Fix every `BOT_KINDS[bot.kind]` and `botGrant(kind)` caller (typecheck finds them): they use `blocksOf(bot)` / `botGrant(bot)`.

### Task 2: Azure DevOps looks by tag set

**Files:** modify `src/main/services/AdoClient.ts` (+ test), `src/main/trackers/*`

`botCandidates`, `staleBotClaims`, `keeperCandidates`, `staleKeeperClaims` and their WIQL builders take a last argument `tags: KindTags` (defaults: today's). No other change.

- [ ] Tests: the WIQL names the given tags; the post-read filter uses them.

### Task 3: The report and the comment of a custom bot

**Files:** create `src/shared/botCustom.ts` (+ test), `src/main/bots/custom/report.ts` (+ test), `src/main/bots/custom/prompt.ts` (+ test)

```ts
export type CustomReport = { nothing: true } | { nothing: false; comment: string | null; points: CustomPoint[]; tags: string[]; dropped: number };
export function checkCustomReport(raw: unknown, world: ReportWorld & { blocks: BotBlocks }): CustomReport | { failed: string };
export function renderCustomComment(r, o: { name: string; person: string; workItemUrl; pageTitle }): string;
export function isCustomComment(comment: string, name: string): boolean;
export function customPrompt(o: { name; job; blocks; out; repos; prs }): string;
```

A report with a write the bot does not have loses that part (a comment from a tags-only bot is dropped, with a note). A bot with `comment` whose report has no comment and is not `nothing` fails ("no comment").

### Task 4: The engine

**Files:** create `src/main/bots/custom/custom.ts` (+ test); modify `src/main/bots/triage.ts` (export `claim`, `post` pieces as needed), `src/main/bots/BotStore.ts` (run gains `custom?: { comment: string | null; tags: string[]; nothing: boolean }`), `src/main/bots/scheduler.ts`, `src/main/bots/startBots.ts`

```ts
export async function customItem(d: TriageDeps & { person: string }, o: TriageJob): Promise<TriageResult>;
export async function tryCustom(d, o): Promise<TriageResult>;
export async function lookCustom(d, o: { adoProject; bot; skip; staleBefore }): Promise<{ itemId; takeOver }[]>;
```

Flow as `triageItem`: `takeItem` with `tagOps(customTags(id))`; an existing comment of this bot means only the tags are finished; work; post the comment (when the bot writes one and has something to say), then the bot's tags and the done tag in one write. The scheduler routes `kind: custom` to it; `tryItem` no longer refuses a custom bot. `releaseOwnClaims` covers custom bots' tags.

- [ ] Tests with the fake Azure DevOps server as `triage.test.ts` has them: a run posts comment and tags; `nothing`; a tags-only bot; the Review Focus cases; two computers racing (`twoComputers` style) for one custom bot.

### Task 5: Handlers, view, screens

**Files:** `src/main/bots/botHandlers.ts`, `src/shared/botView.ts`, `src/renderer/screens/Bot*.tsx`, `src/renderer/components/bots/*`, fixtures, tests

- `bot:add` takes a ready-made id (`triage`, `keeper`, `scope-guard`); `addable` lists the ready-made bots the project does not have.
- `BotMay` is generated from `blocksOf(bot)`: starts, reads, writes with the bot's tags as chips, cannot, posts as. Triage and keeper read as today (their sentences are the generated ones; keep the tests' words).
- The setup screen's list and the tick card say each bot's blocks in plain words.
- Run rows and the run page show a custom run: the comment as posted, the tags it set, "Nothing to say".
- Try works for a custom bot (and for its draft).
- The ask prompt names the bot's real blocks (`blocksOf`), no longer the kind's.

### Task 6: Proof and the note

- [ ] Real run on the test project with Claude Code Haiku: a `realRun`-style test creates one Issue, runs Scope guard on it against a small hand-written brain, prints the comment and tags, closes the item.
- [ ] Real renders, dark and light: the crew with Scope guard and its add card, Scope guard's page, a run of it.
- [ ] Change note, pull request, merge when green.
