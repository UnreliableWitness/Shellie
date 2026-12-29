import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AZURE_DIR,
  AZURE_OVERVIEW,
  environmentSlug,
  type AzureEnvironment,
  type AzureProblem,
} from '../../../../shared/brainAzure';
import { readsTraffic } from '../../../../shared/running';
import type { AzResource } from '../az';
import { parseOverview } from '../render';
import { askTraffic, LogFailed, openLog, type LogDeps } from './ask';
import { readTrafficDir } from './disk';
import { ownNames, renderTraffic, TRAFFIC_DIR } from './files';
import { measure } from './measure';
import type { ServiceTraffic } from './model';
import { targetKey } from './model';
import { resourcesOf } from './resources';
import { settle } from './settle';

/** What one read of an environment's traffic came to. */
export type TrafficRead = {
  /** How many logs it has; none: nothing was asked. */
  logs: number;
  /** Why nothing was read, and nothing changed; null when it was. */
  problem: AzureProblem | null;
  /** What is known could not be read either. */
  unreadable?: true;
  /** The services after it, by file name in the `traffic` folder. */
  services: Map<string, ServiceTraffic>;
  /** Files of the `traffic` folder to write, and to remove. */
  writes: Map<string, string>;
  removes: string[];
  lines: string[];
};

const isLog = (r: AzResource) =>
  r.type.toLowerCase() === 'microsoft.insights/components';

/** The day the environment was read before this, as its overview says; null when it was not. */
const lastReadDay = async (folder: string): Promise<string | null> => {
  const text = await fs
    .readFile(path.join(folder, AZURE_OVERVIEW), 'utf8')
    .catch(() => null);
  return (
    /^\d{4}-\d{2}-\d{2}/.exec(
      (text !== null && parseOverview(text)?.readOn) || '',
    )?.[0] ?? null
  );
};

const MAX_LINES = 6;

/** What changed in words, for History. The first read says only how many there are. */
export function trafficChanges(
  environment: string,
  before: readonly ServiceTraffic[],
  after: readonly ServiceTraffic[],
): string[] {
  if (!before.length)
    return after.length
      ? [
          `${environment}: ${after.length === 1 ? '1 service runs' : `${after.length} services run`}, by its traffic`,
        ]
      : [];
  const was = new Map(before.map((s) => [s.logged, s]));
  const now = new Map(after.map((s) => [s.logged, s]));
  const out: string[] = [];
  for (const s of before)
    if (!now.has(s.logged)) out.push(`${environment}: ${s.service} is gone`);
  for (const s of after) {
    const old = was.get(s.logged);
    if (!old) {
      out.push(`${environment}: ${s.service} now runs`);
      continue;
    }
    if (s.quiet && !old.quiet)
      out.push(`${environment}: ${s.service} is quiet`);
    if (!s.quiet && old.quiet)
      out.push(`${environment}: ${s.service} is seen again`);
    const called = new Set(old.calls.map((c) => targetKey(c.to)));
    const calls = new Set(s.calls.map((c) => targetKey(c.to)));
    for (const { to } of s.calls)
      if (!called.has(targetKey(to)))
        out.push(
          `${environment}: ${s.service} now ${to.is === 'service' ? 'calls' : 'uses'} ${to.name}`,
        );
    for (const { to } of old.calls)
      if (!calls.has(targetKey(to)))
        out.push(
          `${environment}: ${s.service} no longer ${to.is === 'service' ? 'calls' : 'uses'} ${to.name}`,
        );
  }
  return out.length <= MAX_LINES
    ? out
    : [...out.slice(0, MAX_LINES), `and ${out.length - MAX_LINES} more`];
}

/**
 * Reads the traffic of one environment and says what to write; it writes nothing itself. Null when nobody said yes to it.
 * `files` are the environment's resource files as they are after this read. A log that gives no answer, or half of one,
 * changes nothing.
 */
export async function readTraffic(
  d: LogDeps & { brainDir: string; signal?: AbortSignal },
  env: AzureEnvironment,
  listed: readonly AzResource[],
  files: ReadonlyMap<string, string>,
  at: string,
): Promise<TrafficRead | null> {
  if (!readsTraffic(env)) return null;
  const logs = listed.filter(isLog);
  const out: TrafficRead = {
    logs: logs.length,
    problem: null,
    services: new Map(),
    writes: new Map(),
    removes: [],
    lines: [],
  };
  const folder = path.join(d.brainDir, AZURE_DIR, environmentSlug(env.name));
  let known: Map<string, ServiceTraffic>;
  let lastRead: string | null;
  try {
    known = await readTrafficDir(d.brainDir, environmentSlug(env.name));
    lastRead = await lastReadDay(folder);
  } catch {
    // What is known cannot be read now (a file is held): what would be written over it is not known to be right.
    out.problem = 'failed';
    out.unreadable = true;
    return out;
  }
  out.services = known;
  if (!logs.length) return out;
  let after: ServiceTraffic[];
  const before = [...known.values()];
  try {
    const answers = await Promise.all(
      logs.map(async (log) =>
        askTraffic(await openLog(d, env.subscriptionId, log.id, d.signal)),
      ),
    );
    d.signal?.throwIfAborted();
    const resources = resourcesOf(files);
    after = settle({
      known: before,
      measured: measure({
        environment: env.name,
        answers,
        resources,
        known: before,
        at,
      }),
      files: new Set(resources.map((r) => r.file)),
      at,
      before: lastRead,
    });
  } catch (e) {
    if (d.signal?.aborted) throw e;
    out.problem = e instanceof LogFailed ? e.problem : 'failed';
    // Its name only: the words of an error may hold what a log answered.
    if (!(e instanceof LogFailed))
      console.error('Azure traffic not read', e instanceof Error ? e.name : '');
    return out;
  }
  const own = ownNames(
    after.map((s) => ({ key: s.logged, name: s.service })),
    new Map([...known].map(([f, s]) => [s.logged, f.slice(0, -3)])),
  );
  out.services = new Map(after.map((s) => [`${own.get(s.logged)!}.md`, s]));
  for (const [file, s] of out.services) {
    const old = known.get(file);
    const text = renderTraffic(s, env.name);
    if (!old || renderTraffic(old, env.name) !== text)
      out.writes.set(`${TRAFFIC_DIR}/${file}`, text);
  }
  out.removes = [...known.keys()]
    .filter((f) => !out.services.has(f))
    .map((f) => `${TRAFFIC_DIR}/${f}`);
  out.lines = trafficChanges(env.name, before, after);
  return out;
}
