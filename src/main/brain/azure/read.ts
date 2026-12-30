import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  AZURE_DIR,
  AZURE_OVERVIEW,
  environmentSlug,
  isAzureFile,
  type AzureConfig,
  type AzureEnvironment,
  type AzureEnvironmentResult,
  type AzureProblem,
  type AzureProgress,
  type AzureReadResult,
} from '../../../shared/brainAzure';
import { mapLimit } from '../../async';
import type { GitClient } from '../../services/GitClient';
import { isRunningPagePath } from '../../../shared/shelliePages';
import { AZURE_MESSAGE } from '../brainCommits';
import { withBrainGit } from '../gitMutex';
import { rebuildIndex } from '../indexPage';
import {
  AzError,
  azAccount,
  azResources,
  azRoleAssignments,
  azShow,
  type AzResource,
  type AzRun,
  type RoleAssignment,
} from './az';
import { redact, stripVolatile } from './clean';
import { identityLines } from './identity';
import { describeChanges } from './changes';
import { readerFor } from './readers';
import {
  fileNames,
  markNotRefreshed,
  parseOverview,
  parseResourceFile,
  renderOverview,
  trafficPartOf,
  type TrafficPart,
  renderResource,
} from './render';

import { readTrafficDir, writeRunningPages } from './traffic/disk';
import { parseTraffic, TRAFFIC_DIR } from './traffic/files';
import { isRunningPage } from './traffic/pages';
import { readTraffic } from './traffic/read';

export { AZURE_DIR };
const OVERVIEW = AZURE_OVERVIEW;

const problemOf = (e: unknown): AzureProblem =>
  e instanceof AzError ? e.problem : 'failed';

type Kept = { label: string; text: string; readOn: string };
type Previous = {
  /** File name → content, the environment folder's own `.md` files. */
  files: Map<string, string>;
  /** Resource id (lowercase) → file name, from the files' frontmatter. */
  byId: Map<string, string>;
};

/**
 * What one read gathers before anything is written: file contents by path under the brain, paths to remove, and what
 * changed in plain words (the commit body, for History).
 */
type Plan = { writes: Map<string, string>; removes: string[]; lines: string[] };

/** Shared across the environments of one read: once `az` says signed out, no more calls are made. */
type ReadState = { signedOut: boolean };

type Deps = {
  run: AzRun;
  git: GitClient;
  brainDir: string;
  config: AzureConfig;
  now: () => Date;
  onProgress?: (p: AzureProgress) => void;
  signal?: AbortSignal;
  concurrency?: number;
  /**
   * The brain's name, for index.md: a read that commits rebuilds the index in the same commit, unless `jobRunning()`
   * says at that moment that a job runs in the brain (its own commit rebuilds it). Absent: index.md is left alone.
   */
  index?: { brainName: string; jobRunning: () => boolean } | null;
  /** Asks the logs, for the environments whose traffic is read. Absent: no traffic (the brain's skills are too old). */
  fetcher?: typeof fetch;
  /** Apps, databases and the like have a page without a log telling of them (`resourcePagesReady`). */
  resourcePages?: boolean;
};

/** A file a read wrote for a resource: frontmatter with an ARM `id` and a `type`. A hand-written note is none. */
function isResourceFile(text: string): string | null {
  const parsed = parseResourceFile(text);
  return parsed &&
    parsed.res.id.startsWith('/subscriptions/') &&
    parsed.res.type !== ''
    ? parsed.res.id
    : null;
}

async function readPrevious(dir: string): Promise<Previous> {
  const files = new Map<string, string>();
  const byId = new Map<string, string>();
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return { files, byId };
  }
  for (const name of names.sort()) {
    if (!name.endsWith('.md')) continue;
    let text: string;
    try {
      text = await fs.readFile(path.join(dir, name), 'utf8');
    } catch {
      continue;
    }
    files.set(name, text);
    const id = name === OVERVIEW ? null : isResourceFile(text);
    if (id) byId.set(id.toLowerCase(), name);
  }
  return { files, byId };
}

/**
 * Reads the chosen environments from Azure into `sources/azure/<environment>/` and makes one commit, `Brain: Azure
 * read`, when a file changed. A weaker read never removes or downgrades facts: an environment that cannot be listed
 * keeps its files, a resource whose read fails keeps its file, a fact this reader may not read keeps its last read
 * text. Everything is written at the end under the brain's git queue; an aborted `signal` before then writes nothing
 * and rejects.
 */
export async function readAzure(d: Deps): Promise<AzureReadResult> {
  const at = d.now().toISOString();
  const failed = (problem: AzureProblem): AzureReadResult => ({
    ok: false,
    problem,
    at,
    environments: [],
    committed: false,
  });
  d.signal?.throwIfAborted();
  try {
    if ((await azAccount(d.run, d.signal)) === null)
      return failed('signed-out');
  } catch (e) {
    d.signal?.throwIfAborted();
    return failed(problemOf(e));
  }

  const plan: Plan = { writes: new Map(), removes: [], lines: [] };
  const state: ReadState = { signedOut: false };
  const environments: AzureEnvironmentResult[] = [];
  for (const env of d.config.environments) {
    d.signal?.throwIfAborted();
    environments.push(await readEnvironment(d, env, at, state, plan));
  }
  d.signal?.throwIfAborted();

  let committed: boolean;
  try {
    committed = await withBrainGit(d.brainDir, async () => {
      d.signal?.throwIfAborted();
      return writeAndCommit(d, plan, at);
    });
  } catch (e) {
    if (d.signal?.aborted) throw e;
    console.error('Azure read: writing or committing failed', e);
    return { ok: false, problem: 'failed', at, environments, committed: false };
  }
  return { ok: true, problem: null, at, environments, committed };
}

/**
 * Writes the read's files, then commits only what this read wrote or removed, plus what an earlier read left
 * uncommitted when it was cut off (resource files and overviews; never a person's own file in the folder), and
 * index.md rebuilt when something is committed. True when a commit was made.
 */
async function writeAndCommit(
  d: Deps,
  plan: Plan,
  at: string,
): Promise<boolean> {
  for (const [rel, text] of plan.writes) {
    const file = path.join(d.brainDir, rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  }
  for (const rel of plan.removes)
    await fs.rm(path.join(d.brainDir, rel), { force: true });

  const own = new Set([...plan.writes.keys(), ...plan.removes]);
  // The pages of what runs, from the figures that are in the folder now. Here and not earlier: a person may have said
  // something on them while Azure was read. When they fail, the figures are still kept.
  if (d.fetcher || d.resourcePages)
    try {
      for (const p of await writeRunningPages(
        d.brainDir,
        d.config,
        at.slice(0, 10),
        undefined,
        { resources: d.resourcePages === true },
      ))
        own.add(p);
    } catch (e) {
      console.error(
        'Azure read: pages of the services not written',
        e instanceof Error ? e.name : '',
      );
    }
  const status = await d.git.run(d.brainDir, [
    'status',
    '--porcelain',
    '-z',
    '--no-renames',
    '--untracked-files=all',
    '--',
    AZURE_DIR,
    'wiki',
  ]);
  const paths: string[] = [];
  for (const entry of status.split('\0')) {
    if (entry.length < 4) continue;
    const rel = entry.slice(3);
    if (own.has(rel) || (await leftByARead(d, rel))) paths.push(rel);
  }
  if (paths.length === 0) return false;
  // The index lists the environments: rebuilt here, so a read makes one commit. Not while a job runs (its own commit
  // rebuilds it), and a failed rebuild never stops the Azure files' commit.
  if (d.index && !d.index.jobRunning()) {
    try {
      if (await rebuildIndex(d.brainDir, d.index.brainName))
        paths.push('index.md');
    } catch (e) {
      console.error(
        'Azure read: index not rebuilt',
        e instanceof Error ? e.name : '',
      );
    }
  }

  // The paths go through a file: hundreds of them would not fit on a Windows command line.
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-azure-'));
  const list = path.join(tmp, 'paths');
  try {
    await fs.writeFile(list, paths.map((p) => `${p}\0`).join(''));
    const from = [`--pathspec-from-file=${list}`, '--pathspec-file-nul'];
    await d.git.run(d.brainDir, ['add', '-A', ...from]);
    // The subject stays fixed (History knows a read by it); the body says what changed.
    const body = plan.lines.length ? ['-m', plan.lines.join('\n')] : [];
    await d.git.run(d.brainDir, [
      'commit',
      '-q',
      '-m',
      AZURE_MESSAGE,
      ...body,
      ...from,
    ]);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
  return true;
}

/** An uncommitted change a read made and could not commit: an overview, or a resource file (on disk or as committed). */
async function leftByARead(d: Deps, rel: string): Promise<boolean> {
  const running = isRunningPagePath(rel);
  if (!running && !isAzureFile(rel)) return false;
  if (path.posix.basename(rel) === OVERVIEW) return true;
  if (!rel.endsWith('.md')) return false;
  const onDisk = await fs
    .readFile(path.join(d.brainDir, rel), 'utf8')
    .catch(() => null);
  const text =
    onDisk ??
    (await d.git.run(d.brainDir, ['show', `HEAD:${rel}`]).catch(() => null));
  if (running) return text !== null && isRunningPage(text);
  return (
    text !== null &&
    (isResourceFile(text) !== null || parseTraffic(text) !== null)
  );
}

async function readEnvironment(
  d: Deps,
  env: AzureEnvironment,
  at: string,
  state: ReadState,
  plan: Plan,
): Promise<AzureEnvironmentResult> {
  const rel = `${AZURE_DIR}/${environmentSlug(env.name)}`;
  const previous = await readPrevious(path.join(d.brainDir, rel));
  const result: AzureEnvironmentResult = {
    name: env.name,
    resources: 0,
    changed: 0,
    added: 0,
    removed: 0,
    notRefreshed: null,
    failed: [],
    notReadable: [],
    genericOnly: [],
  };
  const put = (file: string, text: string) => {
    if (previous.files.get(file) !== text)
      plan.writes.set(`${rel}/${file}`, text);
  };

  // Every group must list, or nothing of this environment is touched but the overview's "Not refreshed" line.
  const listed: { res: AzResource; group: string }[] = [];
  // An environment with no group (a config written by hand) lists nothing: that is no reason to remove its files.
  let problem: AzureProblem | null = state.signedOut
    ? 'signed-out'
    : env.resourceGroups.length === 0
      ? 'failed'
      : null;
  for (const group of env.resourceGroups) {
    if (problem) break;
    try {
      const found = await azResources(
        d.run,
        env.subscriptionId,
        group,
        d.signal,
      );
      for (const res of found) listed.push({ res, group });
    } catch (e) {
      d.signal?.throwIfAborted();
      problem = problemOf(e);
    }
    d.signal?.throwIfAborted();
  }
  if (problem) {
    if (problem === 'signed-out') state.signedOut = true;
    result.notRefreshed = problem;
    const old = previous.files.get(OVERVIEW);
    put(
      OVERVIEW,
      old === undefined
        ? renderOverview({ environment: env, at, resources: [], result })
        : markNotRefreshed(old, at, problem),
    );
    return result;
  }

  // Role assignments once per group. No rights to them: the resources keep their earlier `May` lines. Any other
  // failure: the group's resources keep their files as they were.
  const assignments = new Map<string, RoleAssignment[] | AzureProblem>();
  for (const group of env.resourceGroups) {
    if (state.signedOut) break;
    try {
      assignments.set(
        group,
        await azRoleAssignments(
          d.run,
          `/subscriptions/${env.subscriptionId}/resourceGroups/${group}`,
          d.signal,
        ),
      );
    } catch (e) {
      d.signal?.throwIfAborted();
      const p = problemOf(e);
      if (p === 'signed-out') state.signedOut = true;
      assignments.set(group, p);
    }
    d.signal?.throwIfAborted();
  }

  const all = listed.map((l) => l.res);
  const names = fileNames(all);
  const dates = new Map<string, Promise<string>>();
  // The date of the last commit that wrote a file: when a fact carried into "Last read earlier" was read.
  const lastRead = (file: string) => {
    if (!dates.has(file))
      dates.set(
        file,
        d.git
          .run(d.brainDir, [
            'log',
            '-1',
            '--format=%cs',
            '--',
            `${rel}/${file}`,
          ])
          .then(
            (out) => out.trim() || at.slice(0, 10),
            () => at.slice(0, 10),
          ),
      );
    return dates.get(file)!;
  };

  const written: { res: AzResource; file: string }[] = [];
  const generic = new Set<string>();
  const total = listed.length;
  let done = 0;
  d.onProgress?.({ environment: env.name, done, total });

  await mapLimit(listed, d.concurrency ?? 4, async ({ res, group }) => {
    d.signal?.throwIfAborted();
    const file = names.get(res.id)!;
    const prevFile = previous.byId.get(res.id.toLowerCase());
    const reader = readerFor(res.type);
    if (!reader) generic.add(res.type.toLowerCase());
    const groupAssignments = assignments.get(group) ?? [];
    // Signed out, or the group's assignments failed other than "no rights": the previous file stays as it is.
    const skip =
      state.signedOut ||
      (typeof groupAssignments === 'string' &&
        groupAssignments !== 'forbidden');
    try {
      if (skip) throw new Error('not read');
      const props = await azShow(d.run, res.id, d.signal);
      const deep = reader
        ? await reader.read(d.run, res, props, d.signal)
        : { extra: {}, notReadable: [] };
      const identity = identityLines(
        res,
        props,
        Array.isArray(groupAssignments) ? groupAssignments : [],
        all,
      );
      const lines = [
        ...(reader ? reader.summary(res, props, deep.extra) : []),
        ...identity,
      ];
      const notReadable = [...new Set(deep.notReadable)];
      // Without the group's assignments, a resource with an identity cannot say what it may do.
      if (
        groupAssignments === 'forbidden' &&
        identity.some((l) => l.label === 'Identity' && l.text !== 'none')
      )
        notReadable.push('may');

      // A fact this reader may not read keeps its last read text, never "not readable".
      const old = prevFile
        ? parseResourceFile(previous.files.get(prevFile)!)
        : null;
      const kept: Kept[] = [];
      for (const label of notReadable) {
        result.notReadable.push(`${res.name}: ${label}`);
        const same = (l: { label: string }) => l.label.toLowerCase() === label;
        if (!old || lines.some(same)) continue;
        const fromTable = old.lines.filter(same);
        if (fromTable.length > 0) {
          const readOn = await lastRead(prevFile!);
          kept.push(...fromTable.map((l) => ({ ...l, readOn })));
        }
        kept.push(...old.kept.filter(same));
      }
      d.signal?.throwIfAborted();

      // The deep read, cleaned again. When the deep reader itself was refused a call, the parts of the last read that
      // this one lacks are kept, cleaned again and named; the reader cannot say which key a refused call fills, so
      // every key it did not give is kept. Role assignments refused (`may`) are no reason: a part Azure dropped goes.
      const deepRead = redact(stripVolatile(deep.extra));
      const deepKept: string[] = [];
      if (deep.notReadable.length > 0 && old?.deep)
        for (const [k, v] of Object.entries(old.deep)) {
          if (k in deepRead) continue;
          // `<key>More` belongs to its list: read now, the list says itself whether there is more.
          if (k.endsWith('More') && k.slice(0, -'More'.length) in deepRead)
            continue;
          deepRead[k] = redact(v);
          deepKept.push(k);
        }

      const text = renderResource({
        // Tags are a person's free text: a key pasted into one is written by name only, as in the properties.
        res: { ...res, tags: redact(res.tags) },
        environment: env.name,
        group,
        lines,
        props: redact(stripVolatile(props)),
        kept,
        deep: deepRead,
        deepKept,
      });
      if (prevFile === undefined) result.added++;
      else if (prevFile !== file || previous.files.get(file) !== text)
        result.changed++;
      put(file, text);
      written.push({ res, file });
    } catch (e) {
      if (d.signal?.aborted) throw e;
      if (problemOf(e) === 'signed-out') state.signedOut = true;
      result.failed.push(res.name);
      // The previous file stays, under its own name.
      if (prevFile) written.push({ res, file: prevFile });
    }
    done++;
    d.onProgress?.({ environment: env.name, done, total });
  });

  // Every group listed: a resource file no resource maps to is gone from Azure. A file that only moved to a new name
  // (a name clash came or went) is counted as changed, not removed.
  const inUse = new Set(written.map((o) => o.file));
  const moved = new Set(
    listed
      .map((l) => previous.byId.get(l.res.id.toLowerCase()))
      .filter((f): f is string => f !== undefined),
  );
  for (const file of previous.byId.values()) {
    if (inUse.has(file)) continue;
    plan.removes.push(`${rel}/${file}`);
    if (!moved.has(file)) result.removed++;
  }

  // The files as this read leaves them say where each resource answers.
  const files = new Map(previous.files);
  for (const [p, text] of plan.writes)
    if (p.startsWith(`${rel}/`)) files.set(p.slice(rel.length + 1), text);
  for (const p of plan.removes)
    if (p.startsWith(`${rel}/`)) files.delete(p.slice(rel.length + 1));
  const read = d.fetcher
    ? await readTraffic({ ...d, fetcher: d.fetcher }, env, all, files, at)
    : null;
  if (read) {
    for (const [file, text] of read.writes)
      plan.writes.set(`${rel}/${file}`, text);
    for (const file of read.removes) plan.removes.push(`${rel}/${file}`);
    result.traffic = {
      logs: read.logs,
      services: read.services.size,
      notRefreshed: read.problem,
    };
  }
  const services = read?.unreadable
    ? null
    : (read?.services ??
      (await readTrafficDir(d.brainDir, environmentSlug(env.name)).catch(
        () => null,
      )));
  // Figures that cannot be read now are still there: what the overview says of them stays.
  const traffic: TrafficPart | string | undefined =
    services === null
      ? await fs
          .readFile(path.join(d.brainDir, rel, OVERVIEW), 'utf8')
          .then(trafficPartOf, () => undefined)
      : read?.logs || services.size
        ? {
            services: [...services].map(([file, s]) => ({
              name: s.service,
              file: `${TRAFFIC_DIR}/${file}`,
            })),
            old: read?.logs ? read.problem : ('off' as const),
          }
        : undefined;

  result.resources = total;
  result.failed.sort();
  result.notReadable.sort();
  result.genericOnly = [...generic].sort();
  const overview = (when: string) =>
    renderOverview({
      environment: env,
      at: when,
      resources: written,
      result,
      traffic,
    });
  if (!quietDay(previous, rel, plan, at, overview)) put(OVERVIEW, overview(at));

  plan.lines.push(
    ...describeChanges(env.name, previous.files, files),
    ...(read?.lines ?? []),
  );
  return result;
}

/**
 * Freshness to the day is enough: the overview is left as it is when no resource file of the environment changed, the
 * earlier overview was read the same UTC day, and with its own read time the new one would be the same text (same
 * resources, same failed, not readable and general-read lists, and it was refreshed then too).
 */
function quietDay(
  previous: Previous,
  rel: string,
  plan: Plan,
  at: string,
  overview: (when: string) => string,
): boolean {
  const old = previous.files.get(OVERVIEW);
  if (old === undefined) return false;
  const inFolder = (p: string) => p.startsWith(`${rel}/`);
  if ([...plan.writes.keys()].some(inFolder) || plan.removes.some(inFolder))
    return false;
  const readOn = parseOverview(old)?.readOn;
  // 'yyyy-mm-dd HH:mm UTC', as renderOverview writes it.
  const m = readOn
    ? /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) UTC$/.exec(readOn)
    : null;
  if (!m || m[1] !== at.slice(0, 10)) return false;
  return overview(`${m[1]}T${m[2]}:00.000Z`) === old;
}
