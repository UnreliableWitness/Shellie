import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  PAST,
  PAST_LIMITS,
  PastTestSchema,
  type PastItem,
  type PastTest,
  type PastVerdict,
  type PastView,
} from '../../../../shared/botPast';
import type { BotPage } from '../../../../shared/bots';
import { botItemKey, type BotItem } from '../../../../shared/botTracker';
import { errorMessage } from '../../../../shared/errors';
import { workItemSection } from '../../../../shared/naming';
import { clip, oneLine } from '../../../../shared/text';
import { workKey } from '../../../../shared/ways';
import { ideasOf } from '../../../brain/ways/offer';
import { readWays } from '../../../brain/ways/store';
import { brainGitConfig, unattendedConfig } from '../../../dreams/dreamGit';
import type { GitClient } from '../../../services/GitClient';
import type { ItemsPart } from '../../../trackers/Tracker';
import { JsonFileStore } from '../../../usage/JsonFileStore';
import { BotCallFailed } from '../../opencodeBot';
import { prDiff, prepareRun, sha } from '../../prepare';
import { obj, readReport, reportSaid, text } from '../../report';
import { setupReason, WRONG_MODEL, type RunDeps } from '../../run/driver';
import { readUnderstanding } from '../buildReport';
import type { WorkRepository } from '../look';
import { brainThen } from './brainThen';
import { keyOf, pickPast, type PastWork } from './pick';
import { approachPrompt, asGit, FILES, judgePrompt } from './prompts';

/** How long each of the two calls of an item may take. */
const CALL_MS = 15 * 60_000;

export const PAST_REFUSALS = {
  going: 'A test is going on already.',
  none: 'There is nothing to test on yet: no recently closed item has exactly one merged pull request of a person whose code is on this computer.',
  gone: 'The items of that test cannot be read any more. Test it on newer ones.',
} as const;

export type PastDeps = {
  git: Pick<GitClient, 'run' | 'fetch'>;
  baseBranch: (repo: { path: string }) => Promise<string>;
  /** `<userData>/bots/<project>`. */
  rootOf: (project: string) => string;
  brainOf: (project: string) => { dir: string } | null;
  /** What the project's tracker and repositories give. */
  world: (project: string) => Promise<{
    place: string;
    items: Pick<ItemsPart, 'recent' | 'forBot' | 'pullRequests' | 'details'>;
    repositories: WorkRepository[];
    link: (id: number, repo: string | null) => string;
  }>;
  /** A bot's locked-down call that only reads, within the limits of the day; made anew for each call. */
  agent: (project: string) => Pick<RunDeps, 'call' | 'usage'>;
  /** Gives the turn that runs take (`BotScheduler.alone`). */
  alone: (
    project: string,
    abort: AbortController,
    fn: () => Promise<void>,
  ) => Promise<void>;
  /** A test ended: counts only. */
  ended?: (test: PastTest) => void;
  changed: () => void;
  now: () => number;
};

type Going = { test: PastTest; title: string | null; abort: AbortController };
type Judged = Pick<PastItem, 'verdict' | 'why' | 'missed'>;

const FileSchema = z.object({
  version: z.literal(1),
  tests: z.array(PastTestSchema),
});

const isJudged = (r: Record<string, unknown>): boolean =>
  'verdict' in r && 'why' in r;

/** What the second agent said; null when it is no answer. */
export function readJudged(raw: unknown): Judged | null {
  const r = obj(raw);
  const verdict = text(r?.verdict);
  const why = text(r?.why);
  if (!r || !why || !['same', 'other', 'part', 'no'].includes(verdict ?? ''))
    return null;
  return {
    verdict: verdict as PastVerdict,
    why: clip(oneLine(why), PAST_LIMITS.why),
    missed: (Array.isArray(r.missed) ? r.missed : [])
      .flatMap((m) => {
        const said = text(m);
        return said ? [clip(oneLine(said), PAST_LIMITS.missed)] : [];
      })
      .slice(0, PAST_LIMITS.misses),
  };
}

/** The Implementer's tests on the past, one at a time in a project. They write nothing outside the bots' folder. */
export function createPast(d: PastDeps) {
  const going = new Map<string, Going>();
  const stores = new Map<
    string,
    Promise<JsonFileStore<z.infer<typeof FileSchema>>>
  >();
  const storeOf = (project: string) => {
    const have = stores.get(project);
    if (have) return have;
    const made = (async () => {
      const s = new JsonFileStore(
        path.join(d.rootOf(project), 'past.json'),
        FileSchema,
        () => ({ version: 1 as const, tests: [] }),
      );
      await s.load();
      return s;
    })();
    stores.set(project, made);
    // Not read now is not "none": the next look tries again.
    made.catch(() => stores.delete(project));
    return made;
  };
  const keep = async (project: string, test: PastTest): Promise<void> => {
    await (
      await storeOf(project)
    ).update((f) => {
      // One that came to nothing takes no place of one that did.
      f.tests = [
        test,
        ...f.tests.filter((t) => t.id !== test.id && t.items.length > 0),
      ].slice(0, PAST.kept);
    });
    d.changed();
  };

  /** One agent call: what it reported, and what it used. */
  const ask = async (
    project: string,
    o: {
      runId: string;
      model: string;
      work: string;
      out: string;
      prompt: string;
      signal: AbortSignal;
      is: (r: Record<string, unknown>) => boolean;
      used: (u: { tokens: number; eur: number | null }) => void;
    },
  ): Promise<unknown> => {
    const { call, usage } = d.agent(project);
    const since = d.now();
    let said: unknown = null;
    try {
      const { others } = await call({
        runId: o.runId,
        model: o.model,
        work: o.work,
        out: o.out,
        prompt: o.prompt,
        timeoutMs: CALL_MS,
        signal: o.signal,
        onLine: (line) => {
          said = reportSaid(line, o.is) ?? said;
        },
      });
      if (others.length > 0) throw new BotCallFailed(WRONG_MODEL);
      return (await readReport(o.out)) ?? said;
    } finally {
      o.used(await usage(since, d.now()));
    }
  };

  const changedFiles = async (
    r: WorkRepository,
    base: string,
    head: string,
  ): Promise<string[] | null> => {
    const has = async () =>
      (await sha(d.git, r.path, base)) !== null &&
      (await sha(d.git, r.path, head)) !== null;
    if (!(await has())) {
      const branch = await d.baseBranch(r).catch(() => null);
      if (branch === null) return null;
      await d.git
        .fetch(r.path, `origin/${branch}`, { unattended: true })
        .catch(() => undefined);
      if (!(await has())) return null;
    }
    const out = await d.git
      .run(r.path, ['diff', '--name-only', '--no-renames', '-z', base, head])
      .catch(() => null);
    return out === null ? null : out.split('\0').filter(Boolean);
  };

  /** The bot's approach to one item, and what it comes to. Throws for what stands in the way of the whole test. */
  const testItem = async (
    project: string,
    w: PastWork,
    o: {
      bot: BotPage;
      model: string;
      id: string;
      world: Awaited<ReturnType<PastDeps['world']>>;
      signal: AbortSignal;
      used: (u: { tokens: number; eur: number | null }) => void;
    },
  ): Promise<PastItem> => {
    const { item, pr } = w;
    const base = {
      itemId: item.id,
      repo: item.repo,
      title: item.title,
      url: o.world.link(item.id, item.repo),
      pr: { id: pr.id, repo: pr.repo },
      missed: [],
      cause: '',
      plan: [],
      ways: [],
      files: null,
    };
    const brain = d.brainOf(project);
    if (!brain) throw new Error('The project has no brain');
    const root = path.join(d.rootOf(project), 'past');
    const hooks = path.join(root, 'no-hooks');
    await fs.mkdir(hooks, { recursive: true });
    const then = path.join(root, 'brain-then');
    await brainThen(d.git, {
      brainDir: brain.dir,
      dest: then,
      at: item.createdDate,
      work: workOfItem(item),
      config: brainGitConfig(unattendedConfig(hooks)),
    });
    const details = await o.world.items.details(
      botItemKey(o.world.place, item.repo, item.id),
    );
    // What people wrote under it tells how it was done.
    const asked = { ...details, comments: [] };
    const folder = await prepareRun(
      { git: d.git, baseBranch: d.baseBranch },
      {
        root,
        item: asked,
        itemId: item.id,
        brainDir: then,
        repos: [{ name: w.repository.name, path: w.repository.path }],
        recent: [],
        at: pr.base,
        signal: o.signal,
      },
    );
    if (folder.repos.length === 0)
      return {
        ...base,
        verdict: 'failed',
        why: folder.notes[0] ?? 'The code could not be read.',
      };
    const ideas = ideasOf(
      await readWays(then, undefined, { seen: false }),
      folder.ways,
    );
    const raw = await ask(project, {
      runId: `past-${o.id}-${item.id}-a`,
      model: o.model,
      work: folder.work,
      out: folder.out,
      prompt: approachPrompt({
        job: o.bot.job,
        out: folder.out,
        repos: folder.repos,
        brain: folder.brain,
        ideas,
      }),
      signal: o.signal,
      is: (r) => 'result' in r,
      used: o.used,
    });
    const said = readUnderstanding(
      raw === null ? '' : JSON.stringify(raw),
      [w.repository.name],
      ideas,
    );
    if ('failed' in said)
      return { ...base, verdict: 'failed', why: said.failed };
    if (said.result === 'stuck')
      return { ...base, verdict: 'asked', why: said.question ?? said.reason };
    const files = (obj(raw)?.files ?? []) as unknown;
    const named = new Set(
      (Array.isArray(files) ? files : []).flatMap((f) => {
        const name = text(f);
        // Some name the folder they read it in too.
        return name
          ? [asGit(name), asGit(name).replace(/^repos\/[^/]+\//, '')]
          : [];
      }),
    );
    const approach = {
      ...base,
      cause: said.cause ?? '',
      plan: said.plan.map((p) => p.do),
      ways: [
        ...new Set(
          said.plan.flatMap(
            (p) => ideas.find((i) => i.page === p.idea)?.when ?? [],
          ),
        ),
      ],
      files:
        named.size > 0
          ? {
              changed: w.files.length,
              named: w.files.filter((f) => named.has(f)).length,
            }
          : null,
    };

    const judge = path.join(root, 'judge');
    const [work, out] = [path.join(judge, 'work'), path.join(judge, 'out')];
    await fs.rm(judge, { recursive: true, force: true, maxRetries: 5 });
    await fs.mkdir(work, { recursive: true });
    await fs.mkdir(out, { recursive: true });
    const diff = await prDiff(d.git, [w.repository.path], pr);
    if (diff === null)
      return {
        ...approach,
        verdict: 'failed',
        why: 'The change could not be read.',
      };
    await fs.writeFile(
      path.join(work, FILES.item),
      `# Work item ${item.id}\n\n${workItemSection(asked, asked.url)}\n`,
    );
    await fs.writeFile(
      path.join(work, FILES.approach),
      `# What it found\n\n${said.cause}\n\n# Its plan\n\n${approach.plan.map((p, i) => `${i + 1}. ${p}`).join('\n')}\n`,
    );
    await fs.writeFile(
      path.join(work, FILES.change),
      `# ${oneLine(pr.title)}\n\n${pr.description.trim()}\n\n\`\`\`\`diff\n${diff}\n\`\`\`\`\n`,
    );
    const judged = readJudged(
      await ask(project, {
        runId: `past-${o.id}-${item.id}-b`,
        model: o.model,
        work,
        out,
        prompt: judgePrompt({ out }),
        signal: o.signal,
        is: isJudged,
        used: o.used,
      }),
    );
    return judged
      ? { ...approach, ...judged }
      : {
          ...approach,
          verdict: 'failed',
          why: 'The agent that compares gave no answer.',
        };
  };

  /** Takes away what the test read: the code is worktrees of the project's own repositories, which would stay listed. */
  const clear = async (project: string, works: PastWork[]): Promise<void> => {
    await fs
      .rm(path.join(d.rootOf(project), 'past'), {
        recursive: true,
        force: true,
        maxRetries: 5,
      })
      .catch(() => undefined);
    for (const repo of new Set(works.map((w) => w.repository.path)))
      await d.git.run(repo, ['worktree', 'prune']).catch(() => undefined);
  };

  /** Runs the test to its end; each item is a turn of its own, so the bots' own work goes on in between. */
  const run = async (
    project: string,
    g: Going,
    o: { bot: BotPage; model: string; keys: string[] | null },
  ): Promise<void> => {
    const { signal } = g.abort;
    const turn = async (fn: () => Promise<void>) => {
      if (!signal.aborted)
        await d.alone(project, g.abort, async () => {
          if (!signal.aborted) await fn();
        });
    };
    const used = (u: { tokens: number; eur: number | null }) => {
      g.test.tokens += u.tokens;
      g.test.eur =
        g.test.eur === null || u.eur === null ? null : g.test.eur + u.eur;
    };
    let end: Pick<PastTest, 'state' | 'reason'>;
    let works: PastWork[] = [];
    try {
      const world = await d.world(project);
      works = await pickPast(
        {
          items: world.items,
          repositories: world.repositories,
          changed: changedFiles,
        },
        { place: world.place, keys: o.keys, signal },
      );
      if (works.length === 0 && !signal.aborted)
        throw new Error(o.keys ? PAST_REFUSALS.gone : PAST_REFUSALS.none);
      g.test.keys = works.map(keyOf);
      for (const w of works)
        await turn(async () => {
          g.title = w.item.title;
          d.changed();
          const item = await testItem(project, w, {
            ...o,
            id: g.test.id,
            world,
            signal,
            used,
          }).catch((e: unknown): PastItem => {
            // A limit, the sign-in, a model that is gone: the next item would meet the same.
            if (signal.aborted || setupReason(e) !== null || !isOwn(e)) throw e;
            return {
              itemId: w.item.id,
              repo: w.item.repo,
              title: w.item.title,
              url: world.link(w.item.id, w.item.repo),
              pr: { id: w.pr.id, repo: w.pr.repo },
              verdict: 'failed',
              why: errorMessage(e),
              missed: [],
              cause: '',
              plan: [],
              ways: [],
              files: null,
            };
          });
          g.test.items.push(item);
          await keep(project, structuredClone(g.test));
        });
      end = signal.aborted
        ? { state: 'stopped', reason: null }
        : { state: 'done', reason: null };
    } catch (e) {
      end = signal.aborted
        ? { state: 'stopped', reason: null }
        : { state: 'failed', reason: setupReason(e) ?? errorMessage(e) };
    }
    await clear(project, works);
    Object.assign(g.test, end);
    going.delete(project);
    await keep(project, g.test).catch(() => d.changed());
    d.ended?.(g.test);
  };

  return {
    async view(project: string): Promise<PastView> {
      const g = going.get(project);
      const { tests } = (await storeOf(project)).value;
      return {
        tests: tests.map((t) =>
          t.state === 'going' && t.id !== g?.test.id
            ? { ...t, state: 'stopped' as const }
            : t,
        ),
        going: g
          ? { id: g.test.id, title: g.title, stopping: g.abort.signal.aborted }
          : null,
      };
    },
    /** `again`: on the items of the last test that had any, so the two say something of each other. */
    async start(
      project: string,
      o: { bot: BotPage; model: string; again: boolean },
    ): Promise<void> {
      const last = o.again
        ? (await storeOf(project)).value.tests.find((t) => t.keys.length > 0)
        : undefined;
      if (going.has(project)) throw new Error(PAST_REFUSALS.going);
      const g: Going = {
        test: {
          id: d.now().toString(36),
          at: new Date(d.now()).toISOString(),
          bot: o.bot.id,
          model: o.model,
          state: 'going',
          reason: null,
          keys: [],
          items: [],
          tokens: 0,
          eur: 0,
        },
        title: null,
        abort: new AbortController(),
      };
      going.set(project, g);
      d.changed();
      void run(project, g, { ...o, keys: last?.keys ?? null });
    },
    stop(project: string): void {
      going.get(project)?.abort.abort();
      d.changed();
    },
  };
}
export type Past = ReturnType<typeof createPast>;

/** Whether a failure is of this item alone: the call took too long. */
const isOwn = (e: unknown): boolean =>
  e instanceof BotCallFailed && e.reason.startsWith('timed out');

/** `workKey` for an item without a task: a GitHub issue's project is its repository. */
export const workOfItem = (item: Pick<BotItem, 'id' | 'repo' | 'project'>) =>
  workKey({
    workItem: { id: String(item.id), project: item.repo ?? item.project },
    branch: '',
    slug: '',
  } as Parameters<typeof workKey>[0]);
