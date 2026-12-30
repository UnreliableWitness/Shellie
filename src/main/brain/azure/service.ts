import fs from 'node:fs/promises';
import path from 'node:path';
import {
  azureReady,
  resourcePagesReady,
  runningReady,
  type Brain,
} from '../../../shared/brain';
import {
  AZURE_DIR,
  AZURE_OVERVIEW,
  AzureConfigSchema,
  isSubscriptionId,
  problemWords,
  TWO_IN_ONE_FOLDER,
  type AzureConfig,
  type AzureEnvironmentResult,
  type AzureProgress,
  type AzureReadResult,
  type AzureStatus,
} from '../../../shared/brainAzure';
import { readsTraffic, type ServicesView } from '../../../shared/running';
import type { TelemetryProps } from '../../../shared/telemetry';
import type { GitClient } from '../../services/GitClient';
import {
  AZURE_CONFIG_MESSAGE,
  SERVICES_ANSWERED_MESSAGE,
} from '../brainCommits';
import { azureReadProps } from '../brainTelemetry';
import type { BrainStore } from '../BrainStore';
import { withBrainGit } from '../gitMutex';
import {
  AzError,
  azAccount,
  azGroups,
  azSubscriptions,
  type AzRun,
} from './az';
import { readAzureConfig, writeAzureConfig } from './config';
import { readAzure } from './read';
import { checkAnswers, servicesView, writeRunningPages } from './traffic/disk';
import { recordRun, type RunRecorder } from '../runRecorder';

/** Who started a read, for telemetry. */
export type AzureReadBy = 'button' | 'scheduler';

/** `az account show` is asked at most once in this long per app run (the Azure section opens often). */
const ACCOUNT_TTL_MS = 60_000;
/** The last result keeps at most this many names per list: a large estate would bloat the brain store. */
const KEPT_NAMES = 50;
const CONFIG_FILE = 'brain/azure.json';
const ARCHIVED =
  'This brain is archived; restore it in Settings › Project › Brains first';
const NO_ENVIRONMENTS = 'This brain has no Azure environments yet';
/** Skills before v17 would fold the Azure files into wiki pages on `/sync`. */
const SKILLS_FIRST = "Update this brain's skills to read Azure";
const BAD_CONFIG =
  'Each environment needs a name, a subscription and at least one resource group, each a name Azure allows.';
const NOT_A_SUBSCRIPTION = 'That is not an Azure subscription id';
const SKILLS_FIRST_TRAFFIC =
  "Update this brain's skills to read what runs in an environment";
/** A read the person stopped is not started again by the daily read for this long. */
const STOPPED_HOLD_MS = 60 * 60 * 1000;

export type BrainAzureDeps = {
  brains: Pick<BrainStore, 'get' | 'patch'>;
  git: GitClient;
  /** Runs `az` (azRunner(platform)); tests pass a fake. */
  run: AzRun;
  /** The reader; tests pass a fake. Default: readAzure. */
  read?: typeof readAzure;
  /** Whether a brain job runs in the brain: its own commit rebuilds the index then, not the read's. */
  jobRunning: (id: string) => boolean;
  /** A brain's record or files changed: open views fetch it again (`brain:changed`). */
  changed: (id: string) => void;
  /** A read's progress, null when it ended (`brain:azure:progress`). */
  progress: (id: string, progress: AzureProgress | null) => void;
  event: (name: string, props?: TelemetryProps) => void;
  /** The brain's run log (createRunRecorder); absent in tests that log no runs. */
  runs?: Pick<RunRecorder, 'record'>;
  now?: () => Date;
  /** Asks Application Insights, for the environments whose traffic is read. Absent: none is read. */
  fetcher?: typeof fetch;
};

/** The last result as the brain record keeps it: counts and reasons whole, each list of names cut at KEPT_NAMES. */
function trimResult(r: AzureReadResult): AzureReadResult {
  const cut = (names: string[]) => names.slice(0, KEPT_NAMES);
  return {
    ...r,
    environments: r.environments.map((e): AzureEnvironmentResult => ({
      ...e,
      failed: cut(e.failed),
      notReadable: cut(e.notReadable),
      genericOnly: cut(e.genericOnly),
    })),
  };
}

/**
 * A config the section sent, checked; fixed words of what is wrong otherwise, the shape first. Never a value: an
 * error's message may reach telemetry.
 */
function checkConfig(input: unknown): AzureConfig {
  const parsed = AzureConfigSchema.safeParse(input);
  if (parsed.success) return parsed.data;
  const shape = parsed.error.issues.some(
    (i) => i.message !== TWO_IN_ONE_FOLDER,
  );
  throw new Error(shape ? BAD_CONFIG : TWO_IN_ONE_FOLDER);
}

/** An `az` failure in plain words, for the section's choices. */
const azFailure = (e: unknown): Error =>
  e instanceof AzError
    ? new Error(`Azure: ${problemWords(e.problem)}`)
    : (e as Error);

/**
 * A brain's Azure environments from main: the section's status, choices and save, and the read (the button and the
 * daily read share it, one per brain at a time). A read stores its result on the brain record (machine-local), never
 * in the brain; a stopped read stores nothing. No AI run follows a read.
 */
export function createBrainAzure(d: BrainAzureDeps) {
  const now = d.now ?? (() => new Date());
  const read = d.read ?? readAzure;
  const reads = new Map<string, Promise<AzureReadResult | null>>();
  const controllers = new Map<string, AbortController>();
  const progress = new Map<string, AzureProgress>();
  // brain id -> when the person last stopped its read (this app run).
  const stoppedAt = new Map<string, number>();
  // Brains whose read was stopped before it had its controller (while its config was read).
  const stopping = new Set<string>();
  let account: {
    at: number;
    value: Promise<Pick<AzureStatus, 'az' | 'account'>>;
  } | null = null;

  const brainOf = (id: string): Brain => {
    const b = d.brains.get(id);
    if (!b) throw new Error(`Unknown brain ${id}`);
    return b;
  };
  const live = (id: string): Brain => {
    const b = brainOf(id);
    if (b.archived) throw new Error(ARCHIVED);
    return b;
  };
  /** A live brain whose skills know the Azure files. */
  const ready = (id: string): Brain => {
    const b = live(id);
    if (!azureReady(b)) throw new Error(SKILLS_FIRST);
    return b;
  };

  /** Whether `az` is here and signed in, asked at most once a minute while it is; an answer that it is not is not kept. */
  const signIn = (): Promise<Pick<AzureStatus, 'az' | 'account'>> => {
    const at = now().getTime();
    if (account && at - account.at < ACCOUNT_TTL_MS) return account.value;
    const value = azAccount(d.run).then(
      (a): Pick<AzureStatus, 'az' | 'account'> => {
        if (a) return { az: 'ok', account: a.user || null };
        // Signed out is not kept: the section's Check again after `az login` must see the new sign-in.
        if (account?.value === value) account = null;
        return { az: 'signed-out', account: null };
      },
      (e: unknown): Pick<AzureStatus, 'az' | 'account'> => {
        // Not kept either: missing (installed meanwhile), or neither missing nor signed out (a timeout, a hiccup: a
        // read will say what it is).
        if (account?.value === value) account = null;
        if (e instanceof AzError && e.problem === 'missing')
          return { az: 'missing', account: null };
        return { az: 'ok', account: null };
      },
    );
    account = { at, value };
    return value;
  };

  /** The environment folders that hold an overview, by slug. */
  const overviewsOf = async (dir: string): Promise<string[]> => {
    const root = path.join(dir, AZURE_DIR);
    const entries = await fs
      .readdir(root, { withFileTypes: true })
      .catch(() => []);
    const out: string[] = [];
    for (const e of entries)
      if (
        e.isDirectory() &&
        (await fs.stat(path.join(root, e.name, AZURE_OVERVIEW)).then(
          (st) => st.isFile(),
          () => false,
        ))
      )
        out.push(e.name);
    return out.sort();
  };

  /** `askAz`: ask `az` even for a brain with no environments (the section's Add environment or Check again). */
  const status = async (id: string, askAz = false): Promise<AzureStatus> => {
    const b = brainOf(id);
    const [config, overviews] = await Promise.all([
      readAzureConfig(b.path),
      overviewsOf(b.path),
    ]);
    const az: Pick<AzureStatus, 'az' | 'account'> =
      config.environments.length > 0 || askAz
        ? await signIn()
        : { az: 'unknown', account: null };
    return {
      ...az,
      config,
      overviews,
      last: b.azureLast,
      reading: progress.get(id) ?? null,
    };
  };

  const choices = async (id: string, subscriptionId: string | null) => {
    brainOf(id);
    if (subscriptionId !== null && !isSubscriptionId(subscriptionId))
      throw new Error(NOT_A_SUBSCRIPTION);
    try {
      const [subscriptions, groups] = await Promise.all([
        azSubscriptions(d.run),
        subscriptionId ? azGroups(d.run, subscriptionId) : [],
      ]);
      return { subscriptions, groups: [...groups].sort() };
    } catch (e) {
      throw azFailure(e);
    }
  };

  /** Writes `brain/azure.json` and commits it alone, when it changed. */
  const save = async (id: string, input: unknown): Promise<AzureStatus> => {
    const config = checkConfig(input);
    const b = ready(id);
    if (config.environments.some(readsTraffic) && !runningReady(b))
      throw new Error(SKILLS_FIRST_TRAFFIC);
    await withBrainGit(b.path, async () => {
      await writeAzureConfig(b.path, config);
      await d.git.run(b.path, ['add', '--', CONFIG_FILE]);
      const staged = await d.git.run(b.path, [
        'diff',
        '--cached',
        '--name-only',
        '--',
        CONFIG_FILE,
      ]);
      if (!staged.trim()) return;
      await d.git.run(b.path, [
        'commit',
        '-q',
        '-m',
        AZURE_CONFIG_MESSAGE,
        '--',
        CONFIG_FILE,
      ]);
    });
    d.changed(id);
    return status(id);
  };

  /** The services with what a person said of their code, and what Shellie would say. Files only: never runs `az`. */
  const services = async (id: string): Promise<ServicesView> => {
    const b = brainOf(id);
    return servicesView(b.path, await readAzureConfig(b.path));
  };

  /** Keeps what a person said of the services' code, on their pages, in one commit. */
  const answer = async (
    id: string,
    input: Record<string, unknown>,
  ): Promise<ServicesView> => {
    const b = live(id);
    if (!runningReady(b)) throw new Error(SKILLS_FIRST_TRAFFIC);
    const config = await readAzureConfig(b.path);
    const count = await withBrainGit(b.path, async () => {
      const answers = checkAnswers(await servicesView(b.path, config), input);
      const paths = await writeRunningPages(
        b.path,
        config,
        now().toISOString().slice(0, 10),
        answers,
        { resources: resourcePagesReady(b) },
      );
      if (!paths.length) return 0;
      await d.git.run(b.path, ['add', '-A', '--', ...paths]);
      await d.git.run(b.path, [
        'commit',
        '-q',
        '-m',
        SERVICES_ANSWERED_MESSAGE,
        '--',
        ...paths,
      ]);
      return answers.size;
    });
    if (count > 0) {
      d.event('brain.services.answered', { services: count });
      d.changed(id);
    }
    return services(id);
  };

  /**
   * A read in the brain's run log, under the read's own time: the same read saved again is still one run. A stopped
   * read (not ok, no problem) is logged as stopped, without counts.
   */
  const logRun = (id: string, by: AzureReadBy, result: AzureReadResult) => {
    const stopped = !result.ok && result.problem === null;
    const sum = (key: 'changed' | 'added' | 'removed') =>
      result.environments.reduce((n, e) => n + e[key], 0);
    recordRun(d.runs, {
      id: `azure-${result.at}`,
      brainId: id,
      channel: 'azure',
      outcome: stopped
        ? 'stopped'
        : !result.ok
          ? 'failed'
          : result.committed
            ? 'changed'
            : 'nothing',
      startedAt: result.at,
      byHand: by === 'button',
      counts: stopped
        ? {}
        : {
            changed: sum('changed'),
            added: sum('added'),
            removed: sum('removed'),
          },
    });
  };

  /** The stopped result: nothing was written, and nothing is kept as the last read. */
  const stoppedResult = (id: string, at: string): AzureReadResult => {
    stoppedAt.set(id, now().getTime());
    return { ok: false, problem: null, at, environments: [], committed: false };
  };

  /** One read; null when the brain has no environments (nothing asked of `az`). */
  const run = async (
    id: string,
    by: AzureReadBy,
  ): Promise<AzureReadResult | null> => {
    const b = ready(id);
    // No environments: nothing is asked of `az`, and no progress is sent (the section would show a read starting).
    const config = await readAzureConfig(b.path);
    // A stop while the config was read is not lost.
    const stopEarly = stopping.delete(id);
    if (config.environments.length === 0) return null;
    if (stopEarly) return stoppedResult(id, now().toISOString());
    const controller = new AbortController();
    controllers.set(id, controller);
    const started = Date.now();
    const at = now().toISOString();
    let result: AzureReadResult;
    try {
      stoppedAt.delete(id);
      result = await read({
        run: d.run,
        git: d.git,
        brainDir: b.path,
        config,
        now,
        signal: controller.signal,
        // The index lists the environments; a running job's own commit rebuilds it, asked at commit time.
        index: { brainName: b.name, jobRunning: () => d.jobRunning(id) },
        fetcher: runningReady(b) ? d.fetcher : undefined,
        resourcePages: resourcePagesReady(b),
        onProgress: (p) => {
          progress.set(id, p);
          d.progress(id, p);
        },
      });
    } catch (e) {
      if (controller.signal.aborted) return stoppedResult(id, at);
      // Not its own error's words: they may be raw az output. Kept as a failed read, so the hour's wait applies.
      console.error(
        '[brain] Azure read failed',
        e instanceof Error ? e.name : '',
      );
      result = {
        ok: false,
        problem: 'failed',
        at,
        environments: [],
        committed: false,
      };
    } finally {
      controllers.delete(id);
      progress.delete(id);
      d.progress(id, null);
    }
    // A read that found `az` missing or signed out says more than the cached answer.
    account = null;
    d.event(
      'brain.azure.read',
      azureReadProps(result, Date.now() - started, by),
    );
    await d.brains.patch(id, { azureLast: trimResult(result) });
    d.changed(id);
    return result;
  };

  /** The brain's read, or the one already running for it. */
  const pass = (id: string, by: AzureReadBy) => {
    const pending = reads.get(id);
    if (pending) return pending;
    const p = run(id, by)
      .then((r) => {
        if (r) logRun(id, by, r);
        return r;
      })
      .finally(() => {
        reads.delete(id);
        stopping.delete(id);
      });
    reads.set(id, p);
    return p;
  };

  return {
    status,
    /** The environment folders that hold an overview (files only; no `az`). */
    overviews: (id: string) => overviewsOf(brainOf(id).path),
    choices,
    save,
    services,
    answer,
    /** The button's read: the running one when there is one; refuses a brain without environments. */
    read: async (id: string): Promise<AzureReadResult> => {
      const r = await pass(id, 'button');
      if (!r) throw new Error(NO_ENVIRONMENTS);
      return r;
    },
    /**
     * The daily read (scheduler): null when the brain has no environments, its skills are older than v17, or a read of
     * it was stopped within the hour.
     */
    pass: async (id: string) => {
      if (!azureReady(brainOf(id))) return null;
      const stopped = stoppedAt.get(id);
      if (stopped !== undefined && now().getTime() - stopped < STOPPED_HOLD_MS)
        return null;
      return pass(id, 'scheduler');
    },
    stop: (id: string) => {
      const controller = controllers.get(id);
      if (controller) controller.abort();
      else if (reads.has(id)) stopping.add(id);
    },
    running: (id: string) => reads.has(id),
  };
}

export type BrainAzure = ReturnType<typeof createBrainAzure>;
