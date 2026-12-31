import { BUDGET_STOPS } from '../../shared/unattended';
import { addUsed, type Used } from '../../shared/dayLimit';
import path from 'node:path';
import { z } from 'zod';
import type { ImplementResult } from '../../shared/botImplement';
import { BotReportSchema } from '../../shared/bots';
import type { BotWish } from '../../shared/botStart';
import { jobKey, type BotTarget } from '../../shared/botTracker';
import { dayWindow } from '../dreams/limit';
import { JsonFileStore } from '../usage/JsonFileStore';

/** How many runs of one bot a project keeps. */
const KEEP = 200;
/** Setup failures in a row after which bots switch themselves off for the project. */
const SETUP_OFF_AFTER = 5;

const RunSchema = z.object({
  id: z.string(),
  botId: z.string(),
  /** The bot's name when it ran: what it made outlives a bot that is removed. Absent on older runs. */
  botName: z.string().optional(),
  /** The bot's kind; a run from before kinds were kept is a Triage's. */
  kind: z
    .enum(['triage', 'keeper', 'implementer', 'auditor', 'custom'])
    .optional(),
  itemId: z.number().int(),
  /** The repository `itemId` counts in (`BotTarget.repo`); absent on Azure DevOps, and on runs from before it was kept. */
  repo: z.string().nullable().optional(),
  itemTitle: z.string(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  /**
   * `posted`: the comment and tags are on the item. `tried`: a try, nothing posted. `lost-claim`: another computer
   * was first, or the item changed during the run. `stopped`: stopped by the person, a quit or sleep.
   */
  outcome: z.enum([
    'running',
    'posted',
    'tried',
    'failed',
    'lost-claim',
    'stopped',
  ]),
  /** Why it failed or stopped, in plain words. */
  reason: z.string().nullable(),
  /** The agent's session: how a ledger record is known as this run's, and how an OpenCode run's cost is found. */
  sessionId: z.string().nullable(),
  /** Every session of a run that made more than one call, `sessionId` too; absent on a run of one call. */
  sessions: z.array(z.string()).optional(),
  model: z.string(),
  /** It ran on the bot's second model: the first one, and what of that one's budget was used. */
  instead: z
    .object({ of: z.string().nullable(), why: z.enum(BUDGET_STOPS) })
    .optional()
    .catch(undefined),
  tokens: z.number().nullable(),
  eur: z.number().nullable(),
  report: BotReportSchema.extend({ dropped: z.number().int() }).nullable(),
  /**
   * What a Brain keeper's run came to: `skipped` when the item had nothing left to read (no model ran), `duplicate`
   * when its proposal was already there in other words.
   */
  keeper: z
    .object({
      result: z.enum([
        'skipped',
        'nothing',
        'proposal',
        'question',
        'duplicate',
      ]),
      /** The proposal or question in the brain's keeper file. */
      ref: z.string().nullable(),
    })
    .optional(),
  /** What an Implementer's run came to (`ImplementResult`). */
  implement: z
    .object({
      result: z.enum([
        'clear',
        'asked',
        'feature',
        'too-big',
        'person',
        'gave-up',
      ]),
      criteria: z.array(z.object({ text: z.string(), from: z.string() })),
      repositories: z.array(z.string()),
      approach: z.string().nullable(),
      ways: z
        .array(z.object({ page: z.string(), when: z.string() }))
        .optional(),
      questions: z.array(
        z.object({
          question: z.string(),
          why: z.string(),
          otherwise: z.string(),
        }),
      ),
      round: z.number().int(),
      asked: z.boolean(),
      picked: z.literal(true).optional(),
      waits: z.literal(true).optional(),
      given: z
        .object({
          comments: z.string(),
          assignedTo: z.string().nullable(),
          marks: z.array(z.string()).optional(),
          rev: z.number().optional(),
          content: z.string().optional(),
        })
        .optional(),
      notBuilt: z
        .object({
          why: z.enum(['ok', 'agent', 'limit', 'day', 'turn', 'other']),
          says: z.string().nullable(),
        })
        .optional(),
    })
    .optional() satisfies z.ZodType<ImplementResult | undefined>,
  /**
   * What a run of the Security auditor came to: the part it looked at (null: it made the plan), and how many findings
   * were new and gone. What they say is in the audit only.
   */
  audit: z
    .object({
      part: z.string().nullable(),
      found: z.number().int(),
      gone: z.number().int(),
    })
    .optional(),
  /** What a run of a bot made of blocks came to: nothing to say, or the tags of its own it set (or would set). */
  custom: z
    .object({ nothing: z.boolean(), tags: z.array(z.string()) })
    .optional(),
  /**
   * A run on a pull request: which one and which pushed version, and the comments on lines it left (or would
   * leave). `itemId` is then the pull request's number under `prKey`, `comment` the summary.
   */
  pr: z
    .object({
      id: z.number().int(),
      repo: z.string(),
      version: z.number().int(),
      url: z.string(),
      findings: z.array(
        z.object({
          file: z.string(),
          line: z.number().int(),
          says: z.string(),
        }),
      ),
    })
    .optional(),
  /**
   * A run on a failed build: the fix it made, which waits on this computer. `itemId` is then the build's number
   * under `buildKey`.
   */
  fix: z
    .object({
      buildId: z.number().int(),
      buildNumber: z.string(),
      pipeline: z.string(),
      repo: z.string(),
      repoId: z.string(),
      branch: z.string(),
      prId: z.number().int().nullable(),
      url: z.string(),
      step: z.string(),
      why: z.string(),
      base: z.string(),
      commit: z.string().nullable(),
      files: z.array(z.string()),
      left: z.array(z.string()),
      diff: z.string(),
      state: z
        .enum(['waiting', 'pushed', 'opened', 'discarded', 'stale'])
        .nullable(),
      opened: z.string().optional(),
    })
    .optional(),
  /**
   * A run on a merged pull request: which one, the wiki, and the one change it made there (or would make); null
   * when it found nothing to change. `itemId` is then the pull request's number under `prKey`, `comment` the reason.
   */
  wiki: z
    .object({
      pr: z.object({ id: z.number().int(), repo: z.string(), url: z.string() }),
      wiki: z.object({ id: z.string(), name: z.string() }),
      change: z
        .object({
          page: z.string(),
          kind: z.enum(['replace', 'append', 'new']),
          find: z.string().nullable(),
          text: z.string(),
          why: z.string(),
        })
        .nullable(),
      url: z.string().nullable(),
    })
    .optional(),
  /** The comment as it was, or would be, posted. */
  comment: z.string().nullable(),
  /** What the person should know about this run, such as a repo that could not be fetched. */
  notes: z.array(z.string()),
  /** What the agent opened, as the progress steps named it. */
  read: z.array(z.string()),
  posted: z.boolean(),
  /** A person started it to see what the bot does; told by `outcome` alone for a try from before this was kept. */
  try: z.boolean().optional(),
  /** A try with a draft of the bot, not the team's page: it is never posted. */
  draft: z.boolean().optional(),
  /** A run of a bot in shadow: on real work, found by its look, posting nothing (outcome `tried`). */
  shadow: z.boolean().optional(),
  /**
   * A try or a practice run that costs a customer nothing until someone posts it, however it ends. Absent on those from
   * before that rule: what the ledger has of one that failed or was stopped stays (owner, 2026-12-31).
   */
  unbilledUntilPosted: z.boolean().optional(),
  /** A limit of the day ended it, or left it no room: its target is still to be done, unless it is `tooBig`. */
  limited: z.boolean().optional(),
  /** With `limited`: the target needs more than the limit gives, so it counts as the target's own failure. */
  tooBig: z.boolean().optional(),
  /** No repository could be read, so nothing was checked: its target is still to be done, and it was no practice. */
  unread: z.boolean().optional(),
  /** A person started it on this item: the id of their `BotWish`. */
  wish: z.string().optional(),
  /** The item's revision right after this computer's claim: a claim on another revision is no longer this run's. */
  claimRev: z.number().int().optional(),
  /** The mark of that claim on a work item: a claim with it is this computer's. */
  claim: z.string().optional(),
  /** "Was this right?" Kept on this computer only. */
  feedback: z.object({ right: z.boolean(), note: z.string() }).nullable(),
});
export type BotRun = z.infer<typeof RunSchema>;

/** Failures in a row that are not a target's, and why they switched something off. */
const SetupSchema = z.object({
  failures: z.number().int(),
  lastAt: z.string().nullable(),
  off: z.string().nullable(),
});
export type ModelSetup = z.infer<typeof SetupSchema>;
export const noFailures = (): ModelSetup => ({
  failures: 0,
  lastAt: null,
  off: null,
});

const WishSchema = z.object({
  id: z.string(),
  botId: z.string(),
  bot: z.string(),
  itemId: z.number().int(),
  repo: z.string().nullable(),
  title: z.string(),
  at: z.string(),
  practising: z.boolean(),
  claim: z.string(),
  ended: z
    .object({
      at: z.string(),
      why: z.string().nullable(),
      runId: z.string().nullable(),
    })
    .optional(),
}) satisfies z.ZodType<BotWish>;
/** How long a wish that ended is kept for its row, and how many of them a project keeps. */
const WISH_KEPT_MS = 14 * 24 * 3_600_000;
const WISHES_KEPT = 50;

const ProjectSchema = z.object({
  runs: z.array(RunSchema).default([]),
  /** Items that failed on this computer, by their key (`jobKey`: the id on Azure DevOps). */
  items: z
    .record(
      z.string(),
      z.object({ count: z.number().int(), lastAt: z.string() }),
    )
    .default({}),
  setup: SetupSchema.default(noFailures),
  /** The same per model, for the failures of the agent a run went with. */
  models: z.record(z.string(), SetupSchema).default({}),
  lastLook: z.number().nullable().default(null),
  /**
   * The closed items the Brain keeper looked at here and left alone, untouched: everything closed before `mark`,
   * and the items in `passed` (key, `jobKey`, to closed date) from `mark` on.
   */
  keeper: z
    .object({
      mark: z.string().nullable(),
      passed: z.record(z.string(), z.string()),
      /** The bot's date the mark was made under: moved earlier, everything is looked at again. */
      since: z.string().optional(),
    })
    .default({ mark: null, passed: {} }),
  /**
   * What the project's runs reported themselves on one day (Claude Code's do), counted as each run ends. Apart from the runs, which keep
   * only the newest and lose a try that is thrown away. (OpenCode's use is read from OpenCode's own database.)
   */
  reported: z
    .object({
      day: z.string(),
      tokens: z.number(),
      eur: z.number().nullable(),
    })
    .nullable()
    .default(null),
  /**
   * What each bot's runs and tries used on one local day, counted as each ends. Apart from the runs for the
   * same reasons as `reported`.
   */
  used: z
    .object({
      day: z.string(),
      bots: z.record(z.string(), z.number()),
      /** The euros of the same runs; null for a bot with a run without a price. */
      eur: z.record(z.string(), z.number().nullable()).default({}),
    })
    .nullable()
    .default(null),
  /** The items a person started a bot on, oldest first: those that wait for their turn, and how the others ended. */
  wishes: z.array(WishSchema).catch([]).default([]),
});
type Project = z.infer<typeof ProjectSchema>;
const FileSchema = z.object({
  version: z.literal(1),
  projects: z.record(z.string(), ProjectSchema),
});
type BotFile = z.infer<typeof FileSchema>;

const usedIn = (
  day: { bots: Record<string, number>; eur: Record<string, number | null> },
  botId: string,
): Used => ({
  tokens: day.bots[botId] ?? 0,
  // A day counted by a Shellie that kept no euros starts at none.
  eur: botId in day.eur ? day.eur[botId]! : 0,
});

const keyOf = (t: number | BotTarget): string =>
  jobKey(typeof t === 'number' ? { repo: null, itemId: t } : t);

/** What bots did on this computer, per project (`<dataDir>/bots.json`). Nothing here leaves the computer. */
export class BotStore {
  private readonly store: JsonFileStore<BotFile>;
  private readonly listeners = new Set<() => void>();

  constructor(
    dataDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.store = new JsonFileStore(
      path.join(dataDir, 'bots.json'),
      FileSchema,
      () => ({ version: 1 as const, projects: {} }),
      0,
      // Runs can be megabytes. A change replaces a run or a list whole; in place it only changes what is copied here.
      (f: BotFile): BotFile => ({
        ...f,
        projects: Object.fromEntries(
          Object.entries(f.projects).map(([id, p]) => [
            id,
            { ...p, items: { ...p.items }, models: { ...p.models } },
          ]),
        ),
      }),
    );
  }

  load(): Promise<{ recovered: boolean; backup?: string }> {
    return this.store.load();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private project(project: string): Project | undefined {
    return this.store.value.projects[project];
  }

  private async write(
    project: string,
    mutate: (p: Project) => void,
  ): Promise<void> {
    await this.store.update((f) => {
      f.projects[project] ??= ProjectSchema.parse({});
      mutate(f.projects[project]);
    });
    for (const fn of this.listeners) fn();
  }

  keeperPassed(project: string): Project['keeper'] {
    return this.project(project)?.keeper ?? { mark: null, passed: {} };
  }

  setKeeperPassed(project: string, keeper: Project['keeper']): Promise<void> {
    return this.write(project, (p) => {
      p.keeper = keeper;
    });
  }

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  /** Newest first. */
  runs(project: string): BotRun[] {
    return this.project(project)?.runs ?? [];
  }

  run(project: string, id: string): BotRun | null {
    return this.runs(project).find((r) => r.id === id) ?? null;
  }

  private isKept: (project: string, runId: string) => boolean = () => false;
  /** Runs that never go, however old: something else still needs them. */
  keepRuns(isKept: (project: string, runId: string) => boolean): void {
    this.isKept = isKept;
  }

  start(project: string, run: BotRun): Promise<void> {
    return this.write(project, (p) => {
      // Counted per bot, so a busy one does not push out another's.
      let kept = 0;
      p.runs = [run, ...p.runs].filter(
        (r) =>
          r.botId !== run.botId || ++kept <= KEEP || this.isKept(project, r.id),
      );
    });
  }

  /** Changes a run. The first change that ends it adds what it used to its bot's day (`usedBy`). */
  finish(project: string, id: string, patch: Partial<BotRun>): Promise<void> {
    return this.write(project, (p) => {
      const run = p.runs.find((r) => r.id === id);
      if (run && run.endedAt === null && patch.endedAt) {
        const { day } = dayWindow(Date.parse(patch.endedAt));
        const { bots, eur } =
          p.used?.day === day ? p.used : { bots: {}, eur: {} };
        const more = {
          tokens: patch.tokens ?? run.tokens ?? 0,
          eur: patch.eur === undefined ? run.eur : patch.eur,
        };
        const now = addUsed(usedIn({ bots, eur }, run.botId), {
          tokens: more.tokens,
          // A run that used nothing has no price to miss.
          eur: more.tokens === 0 ? 0 : more.eur,
        });
        p.used = {
          day,
          bots: { ...bots, [run.botId]: now.tokens },
          eur: { ...eur, [run.botId]: now.eur },
        };
      }
      p.runs = p.runs.map((r) => (r.id === id ? { ...r, ...patch, id } : r));
    });
  }

  /** Throws a try away; any other run stays. */
  dropTry(project: string, id: string): Promise<void> {
    return this.write(project, (p) => {
      p.runs = p.runs.filter((r) => !(r.id === id && r.outcome === 'tried'));
    });
  }

  setFeedback(
    project: string,
    id: string,
    feedback: BotRun['feedback'],
  ): Promise<void> {
    return this.finish(project, id, { feedback });
  }

  /** A target's failures here; a bare number is an item without a repository (Azure DevOps). */
  itemFailures(
    project: string,
    target: number | BotTarget,
  ): { count: number; lastAt: string } | null {
    return this.project(project)?.items[keyOf(target)] ?? null;
  }

  /** Counts one more failure of the target on this computer; the new count. */
  async itemFailed(
    project: string,
    target: number | BotTarget,
  ): Promise<number> {
    const key = keyOf(target);
    let count = 0;
    await this.write(project, (p) => {
      count = (p.items[key]?.count ?? 0) + 1;
      p.items[key] = { count, lastAt: this.iso() };
    });
    return count;
  }

  clearItem(project: string, target: number | BotTarget): Promise<void> {
    const key = keyOf(target);
    return this.write(project, (p) => {
      delete p.items[key];
    });
  }

  /** The keys (`jobKey`) of the targets that failed here less than `withinMs` ago: left alone for now. */
  skippedItems(project: string, withinMs: number): string[] {
    const since = this.now() - withinMs;
    return Object.entries(this.project(project)?.items ?? {})
      .filter(([, v]) => Date.parse(v.lastAt) > since)
      .map(([key]) => key);
  }

  setup(project: string): Project['setup'] {
    return this.project(project)?.setup ?? noFailures();
  }

  /** One more failure that is not an item's fault (model, sign-in, Azure DevOps); the fifth in a row switches bots off. */
  setupFailed(project: string, reason: string): Promise<void> {
    return this.write(project, (p) => {
      const failures = p.setup.failures + 1;
      p.setup = {
        failures,
        lastAt: this.iso(),
        off: failures >= SETUP_OFF_AFTER ? reason : p.setup.off,
      };
    });
  }

  setupOk(project: string): Promise<void> {
    const s = this.setup(project);
    if (s.failures === 0 && s.lastAt === null) return Promise.resolve();
    return this.write(project, (p) => {
      p.setup = { failures: 0, lastAt: null, off: p.setup.off };
    });
  }

  clearOff(project: string): Promise<void> {
    return this.write(project, (p) => {
      p.setup = { failures: 0, lastAt: null, off: null };
    });
  }

  /** The failures in a row of the agent with this model, and why it is off here. */
  modelSetup(project: string, model: string): ModelSetup {
    return this.project(project)?.models[model] ?? noFailures();
  }

  /** One more failure of the agent with this model; the fifth in a row switches that model off. */
  modelFailed(project: string, model: string, reason: string): Promise<void> {
    return this.write(project, (p) => {
      const was = p.models[model] ?? noFailures();
      const failures = was.failures + 1;
      p.models[model] = {
        failures,
        lastAt: this.iso(),
        off: failures >= SETUP_OFF_AFTER ? reason : was.off,
      };
    });
  }

  /** Switches one model off at once, with the reason the person is shown. */
  modelOff(project: string, model: string, reason: string): Promise<void> {
    return this.write(project, (p) => {
      p.models[model] = {
        ...(p.models[model] ?? noFailures()),
        lastAt: this.iso(),
        off: reason,
      };
    });
  }

  /** The model answered: its failures are forgotten; one that is off stays off (`clearModel`). */
  modelOk(project: string, model: string): Promise<void> {
    const s = this.modelSetup(project, model);
    if (s.failures === 0 && s.lastAt === null) return Promise.resolve();
    return this.write(project, (p) => {
      p.models[model] = { ...noFailures(), off: p.models[model]?.off ?? null };
    });
  }

  /** Forgets everything about the model, also that it is off. */
  clearModel(project: string, model: string): Promise<void> {
    if (!this.project(project)?.models[model]) return Promise.resolve();
    return this.write(project, (p) => {
      delete p.models[model];
    });
  }

  /** What the bot's runs and tries that ended on `day` (a local `YYYY-MM-DD`) used, also of tries thrown away since. */
  usedBy(project: string, botId: string, day: string): Used {
    const used = this.project(project)?.used;
    return used?.day === day ? usedIn(used, botId) : { tokens: 0, eur: 0 };
  }

  /** What runs reported on `day` (a local `YYYY-MM-DD`): nothing when the count is of another day. */
  reportedOn(
    project: string,
    day: string,
  ): { tokens: number; eur: number | null } {
    const c = this.project(project)?.reported;
    return c && c.day === day
      ? { tokens: c.tokens, eur: c.eur }
      : { tokens: 0, eur: 0 };
  }

  /** Adds what one run reported to the count of `day`; a use without a price leaves the day's euros unknown. */
  addReported(
    project: string,
    day: string,
    used: { tokens: number; eur: number | null },
  ): Promise<void> {
    return this.write(project, (p) => {
      const c =
        p.reported && p.reported.day === day
          ? p.reported
          : { day, tokens: 0, eur: 0 as number | null };
      p.reported = {
        day,
        tokens: c.tokens + used.tokens,
        eur: c.eur === null || used.eur === null ? null : c.eur + used.eur,
      };
    });
  }

  /** What a person started here, oldest first: what waits for its turn, and how the rest ended lately. */
  wishes(project: string): BotWish[] {
    const since = this.now() - WISH_KEPT_MS;
    return (this.project(project)?.wishes ?? []).filter(
      (w) => !w.ended || Date.parse(w.ended.at) >= since,
    );
  }

  /** Those of every project that wait for their turn, in the order they go. */
  waiting(): { project: string; wish: BotWish }[] {
    return Object.entries(this.store.value.projects)
      .flatMap(([project, p]) =>
        p.wishes
          .filter((w) => !w.ended)
          .map((wish) => ({ project, wish: { ...wish } })),
      )
      .sort((a, b) => Date.parse(a.wish.at) - Date.parse(b.wish.at));
  }

  /** Puts the item in line; false when it is in line already. How an earlier start of it ended is forgotten. */
  async addWish(project: string, wish: BotWish): Promise<boolean> {
    let added = false;
    await this.write(project, (p) => {
      const key = jobKey(wish);
      added = !p.wishes.some((w) => !w.ended && jobKey(w) === key);
      if (!added) return;
      const since = this.now() - WISH_KEPT_MS;
      const others = p.wishes.filter(
        (w) =>
          jobKey(w) !== key && (!w.ended || Date.parse(w.ended.at) >= since),
      );
      const spare = others.filter((w) => w.ended).length - WISHES_KEPT;
      let left = 0;
      p.wishes = [
        ...others.filter((w) => !w.ended || (left += 1) > spare),
        wish,
      ];
    });
    return added;
  }

  endWish(
    project: string,
    id: string,
    o: { why: string | null; runId: string | null },
  ): Promise<void> {
    return this.write(project, (p) => {
      p.wishes = p.wishes.map((w) =>
        w.id === id && !w.ended ? { ...w, ended: { at: this.iso(), ...o } } : w,
      );
    });
  }

  dropWish(project: string, id: string): Promise<void> {
    return this.write(project, (p) => {
      p.wishes = p.wishes.filter((w) => w.id !== id);
    });
  }

  lastLook(project: string): number | null {
    return this.project(project)?.lastLook ?? null;
  }

  looked(project: string): Promise<void> {
    return this.write(project, (p) => {
      p.lastLook = this.now();
    });
  }

  bySession(sessionId: string): { project: string; run: BotRun } | null {
    for (const [project, p] of Object.entries(this.store.value.projects)) {
      const run = p.runs.find(
        (r) => r.sessionId === sessionId || r.sessions?.includes(sessionId),
      );
      if (run) return { project, run };
    }
    return null;
  }

  /** Every project's runs on this computer. */
  allRuns(): BotRun[] {
    return Object.values(this.store.value.projects).flatMap((p) => p.runs);
  }

  /** Runs still marked running: a quit or a crash left them so. */
  unfinished(): { project: string; run: BotRun }[] {
    return Object.entries(this.store.value.projects).flatMap(([project, p]) =>
      p.runs
        .filter((r) => r.outcome === 'running')
        .map((run) => ({ project, run })),
    );
  }
}
