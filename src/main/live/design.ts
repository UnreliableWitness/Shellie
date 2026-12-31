import fs from 'node:fs/promises';
import path from 'node:path';
import { botModelLabel } from '../../shared/agentModel';
import {
  designReady,
  type Brain,
  type BrainJob,
  UNKNOWN_AGENT,
} from '../../shared/brain';
import type { AzureConfig } from '../../shared/brainAzure';
import { workModel } from '../../shared/brainWork';
import {
  LIVE_STEPS_FILE,
  recipeOf,
  sinceRecipe,
  STEPS,
  type LiveDesign,
} from '../../shared/liveSteps';
import { NO_ANSWER, secretSentence } from '../../shared/projectRelations';
import { PROJECT_PAGE } from '../../shared/shelliePages';
import type { TelemetryProps } from '../../shared/telemetry';
import { opencodeConfigFiles, opencodeRulePatterns } from '../brain/ask';
import { TRAFFIC_DIR } from '../brain/azure/traffic/files';
import { runningIn, type RunningHere } from '../brain/azure/traffic/disk';
import {
  LIVE_STEPS_KEPT_MESSAGE,
  LIVE_STEPS_OFF_MESSAGE,
} from '../brain/brainCommits';
import { PENDING } from '../brain/bookPass';
import { pageType } from '../brain/browse';
import { withBrainGit } from '../brain/gitMutex';
import type { BrainJobRunner, JobPrompt, JobRights } from '../brain/jobs';
import { linkOpencodePermission } from '../brain/links/linkHooks';
import { commitPaths } from '../brain/ontology/hooks';
import { readPages, splitFrontmatter } from '../brain/pages';
import { absPath } from '../brain/paths';
import { answerJson } from '../brain/project/relate';
import {
  readJson,
  isLocked,
  readTextIfExists,
  withRetry,
  writeJsonAtomic,
} from '../fsRetry';
import { findSecrets } from '../secrets/findSecrets';
import type { GitClient } from '../services/GitClient';
import { readRecipe } from './recipeFile';
import type { RunningReader } from './running';

/**
 * "Design this view": an agent says, once and when a person asks, which steps the project's app is made of. It has no
 * tools: what it needs comes over stdin, and it answers with JSON that Shellie checks. A design waits on this computer
 * until somebody keeps it; only then it is in the brain. See
 * `docs/superpowers/specs/2026-12-31-live-view-steps-design.md`.
 */

const NOTHING_RUNS =
  'The brain knows of nothing that runs in this project yet.';
const NO_DESIGN =
  'The agent found no steps in what runs here. Nothing was changed.';
const NOT_READY = 'Update the skills of the brain first.';
const GOES_ALREADY = 'An agent designs this view already.';
const GONE = 'That design is not there any more.';

const removeFile = (file: string) =>
  withRetry(() => fs.rm(file, { force: true }), isLocked);

/** What the agent is given at most, in characters. */
const MOST = { all: 80_000, page: 4_000, project: 8_000, words: 12_000 };
const MOST_SERVICES = 60;
const MOST_ROUTES = 40;

type Runner = Pick<BrainJobRunner, 'jobs' | 'enqueue' | 'stopJob'>;
export type LiveDesignDeps = {
  git: Pick<GitClient, 'run'>;
  /** The project's brain; null when it has none. */
  brain: (connectionId: string) => Brain | null;
  byId: (brainId: string) => Brain | undefined;
  config: (brainDir: string) => Promise<AzureConfig>;
  runner: () => Runner;
  /** Where the designs wait that nobody kept yet. */
  folder: string;
  event: (props: TelemetryProps) => void;
  changed: (brainId: string) => void;
  now?: () => Date;
  /** The OpenCode configs whose rule patterns a run's rules name; tests give none. */
  opencodeConfigs?: (brainDir: string) => string[];
  /** What runs, as the live view read it last; read fresh when not given. */
  runningHere?: RunningReader['read'];
};

type Service = {
  page: string;
  name: string;
  /** Requests a day, in the environment that has most of them. */
  routes: Map<string, number>;
  calls: Set<string>;
};

/** What runs in any environment, a service once: by its page. */
function servicesOf(here: RunningHere): Map<string, Service> {
  const out = new Map<string, Service>();
  const at = (page: string | null, name: string): Service | null => {
    if (page === null) return null;
    const s = out.get(page) ?? {
      page,
      name,
      routes: new Map<string, number>(),
      calls: new Set<string>(),
    };
    out.set(page, s);
    return s;
  };
  for (const env of here.environments) {
    for (const [file, t] of env.services) {
      const s = at(here.pageOf(env.slug, `${TRAFFIC_DIR}/${file}`), t.service);
      if (!s) continue;
      for (const r of t.routes)
        s.routes.set(
          r.name,
          Math.max(s.routes.get(r.name) ?? 0, Math.round(r.perDay)),
        );
      for (const c of t.calls) s.calls.add(c.to.name);
    }
    for (const [file, a] of env.apps) at(here.pageOf(env.slug, file), a.name);
  }
  return out;
}
const routesOf = (all: ReadonlyMap<string, Service>) =>
  new Map([...all].map(([page, s]) => [page, [...s.routes.keys()]] as const));

const bodyOf = (text: string, most: number): string =>
  splitFrontmatter(text).body.trim().slice(0, most);

/** The argument of the skill: the services with their figures and pages, and what the project says of itself. */
async function inputOf(
  brainDir: string,
  here: RunningHere,
  services: ReadonlyMap<string, Service>,
  wish: string,
): Promise<string> {
  const pages = await readPages(brainDir);
  const textOf = async (page: string, most: number) =>
    bodyOf((await readTextIfExists(absPath(brainDir, page))) ?? '', most);
  let words = MOST.words;
  const glossary: { title: string | null; text: string }[] = [];
  for (const p of pages)
    if (words > 0 && pageType(p.path, p.type) === 'glossary') {
      const text = await textOf(p.path, words);
      words -= text.length;
      if (text) glossary.push({ title: p.title, text });
    }
  const rest = {
    ...(wish ? { wish } : {}),
    project: await textOf(PROJECT_PAGE, MOST.project),
    glossary,
  };
  const useOf = (s: Service) =>
    [...s.routes.values()].reduce((n, r) => n + r, 0);
  const list = [...services.values()]
    .toSorted((a, b) => useOf(b) - useOf(a))
    .slice(0, MOST_SERVICES)
    .map((s) => ({
      page: s.page,
      name: s.name,
      routes: [...s.routes]
        .toSorted((a, b) => b[1] - a[1])
        .slice(0, MOST_ROUTES)
        .map(([name, perDay]) => ({ name, perDay })),
      calls: [...s.calls],
    }));
  // The names and routes always go; the words of the pages share what is left.
  const left = MOST.all - JSON.stringify({ ...rest, services: list }).length;
  const each = Math.min(
    MOST.page,
    Math.max(0, Math.floor(left / Math.max(1, list.length) / 1.2)),
  );
  return JSON.stringify({
    ...rest,
    services: list.map((s) => ({
      ...s,
      text: bodyOf(here.textOf(s.page), each),
    })),
  });
}

export function createLiveDesign(d: LiveDesignDeps) {
  const now = d.now ?? (() => new Date());
  const configs = d.opencodeConfigs ?? ((dir) => opencodeConfigFiles(dir));
  const prepared = new Map<
    string,
    { rights: JobRights; known: ReadonlyMap<string, readonly string[]> }
  >();
  const waitsAt = (brainId: string) =>
    path.join(d.folder, `${encodeURIComponent(brainId)}.json`);
  const madeOf = async (brainId: string) =>
    recipeOf(await readJson(waitsAt(brainId)).catch(() => null), null);
  const brainOf = (connectionId: string): Brain => {
    const b = d.brain(connectionId);
    if (!b) throw new Error('This project has no brain.');
    return b;
  };
  /** The newest one: the runner has its jobs newest first. */
  const jobOf = (brainId: string) =>
    d
      .runner()
      .jobs(brainId)
      .find((j) => j.kind === 'steps');
  const going = (brainId: string) =>
    d
      .runner()
      .jobs(brainId)
      .find((j) => j.kind === 'steps' && PENDING.has(j.status));
  const shared = d.runningHere ?? runningIn;
  const read = async (b: Pick<Brain, 'path'>, fresh = false) =>
    (fresh ? runningIn : shared)(b.path, await d.config(b.path));

  return {
    /** Null for a project without a brain. */
    view: async (connectionId: string): Promise<LiveDesign | null> => {
      const b = d.brain(connectionId);
      if (!b) return null;
      const [kept, made] = await Promise.all([
        readRecipe(b.path),
        madeOf(b.id),
      ]);
      const job = going(b.id);
      const last = jobOf(b.id);
      const model = workModel(b.options, 'structure');
      return {
        ready: designReady(b),
        runsOn: b.options.newerAgent
          ? UNKNOWN_AGENT
          : model
            ? botModelLabel(model)
            : 'OpenCode',
        work: !job ? null : job.status === 'running' ? 'running' : 'waiting',
        problem: !job && last?.status === 'failed' ? last.error : null,
        kept,
        made,
        since: kept
          ? sinceRecipe(kept, routesOf(servicesOf(await read(b))))
          : { services: 0, routes: 0 },
      };
    },

    /** The services the kept and the waiting design name, by their pages. */
    wanted: async (b: { id: string; path: string }): Promise<Set<string>> =>
      new Set(
        (await Promise.all([readRecipe(b.path), madeOf(b.id)])).flatMap(
          (r) => r?.steps.flatMap((s) => s.parts.map((p) => p.service)) ?? [],
        ),
      ),

    start: async (connectionId: string, wish: unknown): Promise<void> => {
      const b = brainOf(connectionId);
      if (!designReady(b)) throw new Error(NOT_READY);
      if (servicesOf(await read(b)).size === 0) throw new Error(NOTHING_RUNS);
      // Judged in the turn that queues.
      if (going(b.id)) throw new Error(GOES_ALREADY);
      const said =
        typeof wish === 'string' ? wish.trim().slice(0, STEPS.wish) : '';
      d.runner().enqueue(b.id, 'steps', null, {
        byHand: true,
        ...(said ? { input: said } : {}),
      });
      d.event({ action: 'asked', wish: said ? 1 : 0 });
    },

    stop: (connectionId: string): void => {
      const b = brainOf(connectionId);
      const job = going(b.id);
      if (job) d.runner().stopJob(b.id, job.id);
    },

    /** The waiting design goes in the brain. `at`: the one that was looked at. */
    keep: async (connectionId: string, at: unknown): Promise<void> => {
      const b = brainOf(connectionId);
      const made = await madeOf(b.id);
      if (!made || made.at !== at) throw new Error(GONE);
      await withBrainGit(b.path, async () => {
        await writeJsonAtomic(absPath(b.path, LIVE_STEPS_FILE), made);
        await commitPaths(
          d.git,
          b.path,
          [LIVE_STEPS_FILE],
          LIVE_STEPS_KEPT_MESSAGE,
        );
      });
      await removeFile(waitsAt(b.id));
      d.event({ action: 'kept', steps: made.steps.length });
      d.changed(b.id);
    },

    /** The waiting design goes. */
    drop: async (connectionId: string): Promise<void> => {
      await removeFile(waitsAt(brainOf(connectionId).id));
      d.event({ action: 'dropped' });
    },

    /** The kept design goes: the view is as it was before any. */
    off: async (connectionId: string): Promise<void> => {
      const b = brainOf(connectionId);
      await withBrainGit(b.path, async () => {
        await removeFile(absPath(b.path, LIVE_STEPS_FILE));
        await commitPaths(
          d.git,
          b.path,
          [LIVE_STEPS_FILE],
          LIVE_STEPS_OFF_MESSAGE,
        );
      });
      d.event({ action: 'off' });
      d.changed(b.id);
    },

    /** The job's hooks, for the runner. */
    hooks: {
      promptFor: async (job: BrainJob): Promise<JobPrompt> => {
        if (job.kind !== 'steps') return undefined;
        const b = d.byId(job.brainId);
        if (!b) throw new Error(GONE);
        // What the agent is given is read anew.
        const here = await read(b, true);
        const services = servicesOf(here);
        if (services.size === 0) throw new Error(NOTHING_RUNS);
        prepared.set(job.id, {
          known: routesOf(services),
          rights: {
            claudeTools: '',
            claudeFlags: [],
            opencodePermission: linkOpencodePermission(
              await opencodeRulePatterns(configs(b.path)),
            ),
          },
        });
        return `/steps ${await inputOf(b.path, here, services, job.input ?? '')}`;
      },
      rights: (job: BrainJob): JobRights | undefined =>
        job.kind === 'steps' ? prepared.get(job.id)?.rights : undefined,
      /** Instead of a commit: the answer is checked, and waits for a yes. */
      commit: async (job: BrainJob): Promise<void> => {
        const answer = job.result;
        // It can quote what the agent read.
        job.result = null;
        const known = prepared.get(job.id)?.known;
        const secret = findSecrets(answer ?? '')[0];
        if (secret) throw new Error(secretSentence(secret.kind));
        const raw = answerJson(answer);
        if (raw === null || !known) throw new Error(NO_ANSWER);
        const made = recipeOf(raw, { known, at: now().toISOString() });
        if (!made) throw new Error(NO_DESIGN);
        await writeJsonAtomic(waitsAt(job.brainId), made);
        job.result = `Designed the live view in ${made.steps.length} steps. It waits there for your yes.`;
        d.event({
          action: 'made',
          steps: made.steps.length,
          services: known.size,
        });
      },
      afterJob: (job: BrainJob): void => {
        prepared.delete(job.id);
      },
    },
  };
}
export type LiveDesigns = ReturnType<typeof createLiveDesign>;
