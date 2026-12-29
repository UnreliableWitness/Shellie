import { AZURE_OVERVIEW } from '../../../../shared/brainAzure';
import { esc, jsonBlock, parseJsonBlock, slug } from '../render';
import { RECENT_DAYS } from './ask';
import {
  ServiceTrafficSchema,
  type Part,
  type ServiceTraffic,
  type SystemKind,
  type Target,
} from './model';
import { oneDigit } from './settle';

/** The folder of an environment's figures, beside its resource files. */
export const TRAFFIC_DIR = 'traffic';
const DATA = '## Data';

const n = (v: number) => v.toLocaleString('en-US');

/** How often, in the unit that reads best: `5 a second`, `700 an hour`, `30 a day`, `2 a week`. */
export function rateWords(perDay: number): string {
  if (perDay <= 0) return 'now and then';
  for (const [unit, days] of [
    ['a second', 1 / 86_400],
    ['an hour', 1 / 24],
    ['a day', 1],
    ['a week', 7],
  ] as const)
    if (perDay * days >= 0.95) return `${n(oneDigit(perDay * days))} ${unit}`;
  return 'less than once a week';
}

export const timeWords = (ms: number | null): string =>
  ms === null
    ? 'not known'
    : ms < 1000
      ? `${n(ms)} ms`
      : `${n(oneDigit(ms / 1000))} s`;

export const failWords = (fails: number): string =>
  fails > 0 ? `${n(fails)}%` : 'none';

const A_SYSTEM: Record<SystemKind, string> = {
  database: 'a database',
  cache: 'a cache',
  queue: 'a queue',
  storage: 'storage',
  'key vault': 'a key vault',
  search: 'a search service',
  'AI model': 'an AI model',
  'app without a log': 'an app that logs nothing here',
  'Azure resource': 'an Azure resource',
  'outside system': 'an outside system',
};
export const systemWords = (kind: SystemKind): string => A_SYSTEM[kind];

const targetWords = (t: Target) =>
  t.is === 'service' ? t.name : `${t.name} (${systemWords(t.kind)})`;

function table(head: string, rows: { name: string; part: Part }[]): string[] {
  const seen = rows.filter((r) => !r.part.quiet);
  const quiet = rows.filter((r) => r.part.quiet);
  return [
    ...(seen.length
      ? [
          [
            `| ${head} | Usually | Takes | Fails |`,
            '| --- | --- | --- | --- |',
            ...seen.map(
              ({ name, part }) =>
                `| ${esc(name)} | ${rateWords(part.perDay)} | ${timeWords(part.ms)} | ${failWords(part.fails)} |`,
            ),
          ].join('\n'),
        ]
      : []),
    ...(quiet.length
      ? [
          [
            `Quiet (not seen for ${RECENT_DAYS} days or more):`,
            '',
            ...quiet.map(
              ({ name, part }) => `- ${esc(name)}, last seen ${part.quiet}`,
            ),
          ].join('\n'),
        ]
      : []),
  ];
}

/** A service's file: what is usual, to read, and the same as data. It says nothing that changes from day to day. */
export function renderTraffic(s: ServiceTraffic, environment: string): string {
  const others = (count: number, what: string) =>
    count > 0 ? [`About ${n(count)} other ${what}, not named.`] : [];
  return `${[
    '---',
    `service: ${JSON.stringify(s.service)}`,
    `environment: ${JSON.stringify(environment)}`,
    '---',
    '',
    `# ${esc(s.service)} in ${esc(environment)}`,
    '',
    [
      `Measured by Application Insights over the last ${RECENT_DAYS} days, rounded. The [overview](../${AZURE_OVERVIEW}) says when it was last read.`,
      ...(s.quiet
        ? [`Quiet: ${esc(s.service)} was last seen ${s.quiet}.`]
        : []),
      ...(s.logged === s.service ? [] : [`It logs as ${esc(s.logged)}.`]),
      ...(s.file ? [`It runs in [this resource](../${s.file}).`] : []),
      '## Routes',
      ...table(
        'Route',
        s.routes.map((part) => ({ name: part.name, part })),
      ),
      ...(s.routes.length ? [] : ['None is asked often enough to be named.']),
      ...others(s.otherRoutes, 'routes'),
      '## Calls',
      ...table(
        'What it calls',
        s.calls.map((part) => ({ name: targetWords(part.to), part })),
      ),
      ...(s.calls.length ? [] : ['None was logged.']),
      ...others(s.otherSystems, 'outside systems'),
      `${DATA}\n\n${jsonBlock(s)}`,
    ].join('\n\n'),
  ].join('\n')}\n`;
}

/** Whether a file is one that `renderTraffic` writes, also one whose data this Shellie cannot read. */
export const isTraffic = (text: string): boolean =>
  /^---\r?\nservice: /.test(text) && /^## Data\s*$/m.test(text);

/**
 * Whether the data in a file is no data at all, by a hand edit or a clash: it can be written again. Data that reads but
 * does not fit is a newer Shellie's, and is left alone.
 */
export function isBroken(text: string): boolean {
  const lines = text.split(/\r?\n/);
  return parseJsonBlock(lines.slice(lines.lastIndexOf(DATA) + 1)) === null;
}

/** The data in a service's file; null for a file that is none, or that somebody broke. */
export function parseTraffic(text: string): ServiceTraffic | null {
  const lines = text.split(/\r?\n/);
  const at = lines.lastIndexOf(DATA);
  if (at < 0) return null;
  return (
    ServiceTrafficSchema.safeParse(parseJsonBlock(lines.slice(at + 1))).data ??
    null
  );
}

/** A file or page name out of a service's or system's: `Shop.Api` is `shop-api`. */
export const nameSlug = (name: string): string =>
  slug(name).slice(0, 60).replace(/-+$/, '') || 'unnamed';

/**
 * A name of its own for each, the same every time: `taken` holds what each has already, by key, and a name that is
 * taken gets `-2`, `-3`.
 */
export function ownNames(
  names: readonly { key: string; name: string }[],
  taken: ReadonlyMap<string, string>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const { key } of names) {
    const has = taken.get(key);
    if (has) out.set(key, has);
  }
  const used = new Set(taken.values());
  for (const { key, name } of names.toSorted((a, b) =>
    a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
  )) {
    if (out.has(key)) continue;
    const base = nameSlug(name);
    let own = base;
    for (let i = 2; used.has(own); i++) own = `${base}-${i}`;
    used.add(own);
    out.set(key, own);
  }
  return out;
}
