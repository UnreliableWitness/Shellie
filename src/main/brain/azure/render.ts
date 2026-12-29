import { createHash } from 'node:crypto';
import {
  problemWords,
  type AzureEnvironment,
  type AzureProblem,
  type AzureEnvironmentResult,
} from '../../../shared/brainAzure';
import type { AzResource } from './az';
import { lastSegment } from './readers/common';
import type { SummaryLine } from './readers/types';

/**
 * Text from Azure for one line of markdown: one line, no `|` that could end a table cell, no raw `<`. Names stay as
 * written otherwise, because agents grep these files for them.
 */
export function esc(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\|<]/g, (c) => (c === '<' ? '&lt;' : `\\${c}`));
}

function unesc(text: string): string {
  return text.replace(/\\([\\|])|&lt;/g, (m, c) => c ?? '<');
}

export function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function baseName(res: AzResource): string {
  const shortType = slug(res.type.split('/').pop() ?? '') || 'resource';
  const name = slug(res.name) || 'unnamed';
  const full = `${shortType}-${name}`;
  if (full.length <= 80) return full;
  // Long names are cut and tagged with a hash of the id, so the file does not depend on the other resources.
  const hash = createHash('sha256').update(res.id.toLowerCase()).digest('hex');
  return `${full.slice(0, 71).replace(/-+$/, '')}-${hash.slice(0, 8)}`;
}

/**
 * '<short type>-<name>.md', lowercase, [a-z0-9-]; the short type is the ARM type's last segment. A name over 80
 * characters is cut and ends in '-' and the first 8 hex characters of a hash of the resource id.
 */
export function resourceFileName(res: AzResource): string {
  return `${baseName(res)}.md`;
}

function byId(a: AzResource, b: AzResource): number {
  const x = a.id.toLowerCase();
  const y = b.id.toLowerCase();
  if (x !== y) return x < y ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** File names for a whole environment: a clash gets '-2', '-3' in id order, so the mapping is stable. */
export function fileNames(resources: AzResource[]): Map<string, string> {
  const sorted = [...resources].sort(byId);
  // Every natural name is reserved first, so a '-2' suffix never takes another resource's own name.
  const reserved = new Set(sorted.map(baseName));
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const res of sorted) {
    if (out.has(res.id)) continue;
    const base = baseName(res);
    let name = base;
    if (used.has(name)) {
      let n = 2;
      while (used.has(`${base}-${n}`) || reserved.has(`${base}-${n}`)) n++;
      name = `${base}-${n}`;
    }
    used.add(name);
    out.set(res.id, `${name}.md`);
  }
  return out;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(o)
        .sort()
        .map((k) => [k, sortKeys(o[k])]),
    );
  }
  return value;
}

export function jsonBlock(props: unknown): string {
  const body = JSON.stringify(sortKeys(props), null, 2) ?? 'null';
  const longest = Math.max(
    0,
    ...(body.match(/`+/g) ?? []).map((r) => r.length),
  );
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}json\n${body}\n${fence}`;
}

function frontmatter(
  res: AzResource,
  environment: string,
  group: string,
): string {
  const tags = Object.fromEntries(
    Object.keys(res.tags)
      .sort()
      .map((k) => [k, res.tags[k]]),
  );
  return [
    '---',
    `id: ${JSON.stringify(res.id)}`,
    `type: ${JSON.stringify(res.type)}`,
    `environment: ${JSON.stringify(environment)}`,
    `resource_group: ${JSON.stringify(group)}`,
    `location: ${JSON.stringify(res.location)}`,
    `tags: ${JSON.stringify(tags)}`,
    '---',
  ].join('\n');
}

/** The heading of what a deep reader read beyond the resource itself (child resources, sign-in, settings names). */
const DEEP_READ = '## Deep read';

const PROPERTIES = '## Properties';

export function renderResource(o: {
  res: AzResource;
  environment: string;
  group: string;
  lines: SummaryLine[];
  props: unknown;
  kept: { label: string; text: string; readOn: string }[];
  /** The deep reader's cleaned `extra`; written as `## Deep read` only when it holds something. */
  deep?: Record<string, unknown>;
  /** Keys of `deep` kept from an earlier read: named under the block. */
  deepKept?: string[];
}): string {
  const parts = [
    frontmatter(o.res, o.environment, o.group),
    `# ${esc(o.res.name)}`,
  ];
  if (o.lines.length) {
    parts.push(
      [
        '| Fact | Detail |',
        '| --- | --- |',
        ...o.lines.map((l) => `| ${esc(l.label)} | ${esc(l.text)} |`),
      ].join('\n'),
    );
  }
  if (o.kept.length) {
    parts.push(
      [
        '## Last read earlier',
        '',
        ...o.kept.map(
          (k) =>
            `- ${esc(k.label)}: ${esc(k.text)} (read on ${esc(k.readOn)}; not readable on the latest read)`,
        ),
      ].join('\n'),
    );
  }
  if (o.deep && Object.keys(o.deep).length > 0)
    parts.push(
      [
        `${DEEP_READ}\n\n${jsonBlock(o.deep)}`,
        ...(o.deepKept?.length
          ? [
              `Kept from an earlier read: ${[...o.deepKept].sort().map(esc).join(', ')}`,
            ]
          : []),
      ].join('\n\n'),
    );
  parts.push(`${PROPERTIES}\n\n${jsonBlock(o.props)}`);
  return `${parts.join('\n\n')}\n`;
}

// A table cell as `esc` writes it: no bare `|`, `\` only before an escaped character.
const ROW = /^\| ((?:[^\\|]|\\.)*) \| ((?:[^\\|]|\\.)*) \|$/;
const KEPT =
  /^- (.+?): (.*) \(read on (.*); not readable on the latest read\)$/;

/**
 * The inverse of what `renderResource` writes, for what a later read compares and carries: the listing entry from the
 * frontmatter and heading, the summary lines, the "Last read earlier" facts and the deep read (null when the file has
 * none, or it does not parse). Null when the text is not a resource file (no frontmatter `id`).
 */
export function parseResourceFile(text: string): {
  res: AzResource;
  group: string;
  lines: SummaryLine[];
  kept: { label: string; text: string; readOn: string }[];
  deep: Record<string, unknown> | null;
  /** The `## Properties` block: the cleaned `az resource show` answer (ARM `properties` sits under `properties`). */
  props: Record<string, unknown> | null;
} | null {
  const all = text.split('\n');
  if (all[0] !== '---') return null;
  const end = all.indexOf('---', 1);
  if (end < 0) return null;
  const front: Record<string, unknown> = {};
  for (const line of all.slice(1, end)) {
    const m = /^([a-z_]+): (.*)$/.exec(line);
    if (!m) continue;
    try {
      front[m[1]] = JSON.parse(m[2]) as unknown;
    } catch {
      // A hand edit that broke a value: that field is unknown.
    }
  }
  const asText = (v: unknown) => (typeof v === 'string' ? v : '');
  const id = asText(front.id);
  if (!id) return null;
  const body = all.slice(end + 1);
  const heading = body.find((l) => l.startsWith('# '));
  const tags =
    front.tags && typeof front.tags === 'object' && !Array.isArray(front.tags)
      ? (front.tags as Record<string, string>)
      : {};
  const lines: SummaryLine[] = [];
  const kept: { label: string; text: string; readOn: string }[] = [];
  const deepLines: string[] = [];
  const propLines: string[] = [];
  let part = '';
  for (const line of body) {
    if (line.startsWith('## ')) part = line;
    else if (part === DEEP_READ) deepLines.push(line);
    else if (part === PROPERTIES) propLines.push(line);
    else if (part === '') {
      const m = ROW.exec(line);
      if (m && !(m[1] === 'Fact' && m[2] === 'Detail') && m[1] !== '---')
        lines.push({ label: unesc(m[1]), text: unesc(m[2]) });
    } else if (part === '## Last read earlier') {
      const m = KEPT.exec(line);
      if (m)
        kept.push({
          label: unesc(m[1]),
          text: unesc(m[2]),
          readOn: unesc(m[3]),
        });
    }
  }
  return {
    res: {
      id,
      name: heading ? unesc(heading.slice(2)) : lastSegment(id),
      type: asText(front.type),
      location: asText(front.location),
      tags,
    },
    group: asText(front.resource_group),
    lines,
    kept,
    deep: parseJsonBlock(deepLines),
    props: parseJsonBlock(propLines),
  };
}

/** The object in a fenced JSON block as `jsonBlock` writes it; null when there is none or it does not parse. */
export function parseJsonBlock(
  lines: string[],
): Record<string, unknown> | null {
  const open = lines.findIndex((l) => /^`{3,}json$/.test(l));
  if (open < 0) return null;
  const fence = lines[open].slice(0, -'json'.length);
  const close = lines.indexOf(fence, open + 1);
  if (close < 0) return null;
  try {
    const v = JSON.parse(lines.slice(open + 1, close).join('\n')) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** 'yyyy-mm-dd HH:mm UTC' from an ISO time, so two machines write the same bytes. */
function utc(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return esc(at);
  return `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/** 'yyyy-mm-dd' (UTC) from an ISO time: a failed read is told to the day, so repeats that day change nothing. */
function utcDay(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return esc(at);
  return d.toISOString().slice(0, 10);
}

function section(title: string, items: string[]): string | null {
  if (!items.length) return null;
  const sorted = [...items].sort();
  return [`## ${title}`, '', ...sorted.map((i) => `- ${esc(i)}`)].join('\n');
}

export type TrafficPart = {
  services: { name: string; file: string }[];
  /** Why the figures are of an earlier read, or `off`; null when they are of this one. */
  old: AzureProblem | 'off' | null;
};

/** What an overview says of the traffic, as it stands there. */
export const trafficPartOf = (overview: string): string | undefined =>
  /^## Traffic\n[\s\S]*?(?=\n+## |\s*$(?![\s\S]))/m.exec(
    overview.replaceAll('\r\n', '\n'),
  )?.[0];

function trafficPart(t: TrafficPart, at: string): string {
  return [
    '## Traffic',
    t.old === null
      ? 'Measured by Application Insights, read with the rest.'
      : t.old === 'off'
        ? 'Not read any more: this is how it was.'
        : `These figures are of an earlier read. On ${utcDay(at)} the log gave no answer: ${problemWords(t.old)}.`,
    t.services.length
      ? t.services
          .map((s) => `- [${esc(s.name).replace(/[[\]]/g, '')}](${s.file})`)
          .join('\n')
      : 'No service was logged.',
  ].join('\n\n');
}

/**
 * `previousReadOn` is the 'yyyy-mm-dd HH:mm UTC' text `parseOverview` gave for the overview being replaced; it is
 * written below the "Not refreshed" line when the read failed as a whole.
 */
export function renderOverview(o: {
  environment: AzureEnvironment;
  at: string;
  resources: { res: AzResource; file: string }[];
  result: AzureEnvironmentResult;
  previousReadOn?: string | null;
  /** The services of its traffic, or that part as it was; absent when it has none and is not read. */
  traffic?: TrafficPart | string;
}): string {
  const env = o.environment;
  const head = [`# Azure: ${esc(env.name)}`];
  const when: string[] = [];
  if (o.result.notRefreshed) {
    when.push(
      `Not refreshed on ${utcDay(o.at)}: ${problemWords(o.result.notRefreshed)}`,
    );
    if (o.previousReadOn) when.push(`Read on ${esc(o.previousReadOn)}`);
  } else {
    when.push(`Read on ${utc(o.at)}`);
  }
  const info = [
    `Subscription: ${esc(env.subscriptionName || env.subscriptionId)}`,
    `Resource groups: ${env.resourceGroups.map(esc).join(', ')}`,
  ];

  const byType = new Map<string, { res: AzResource; file: string }[]>();
  for (const r of o.resources) {
    const key = r.res.type.toLowerCase();
    byType.set(key, [...(byType.get(key) ?? []), r]);
  }
  const resources = ['## Resources'];
  if (!byType.size) resources.push('', 'No resources.');
  for (const type of [...byType.keys()].sort()) {
    const items = byType
      .get(type)!
      .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
    resources.push(
      '',
      `### ${esc(type)}`,
      '',
      ...items.map((r) => `- [${esc(r.res.name)}](${r.file})`),
    );
  }

  const blocks = [
    head.join('\n'),
    when.join('\n'),
    info.join('\n\n'),
    resources.join('\n'),
    ...(typeof o.traffic === 'string'
      ? [o.traffic]
      : o.traffic
        ? [trafficPart(o.traffic, o.at)]
        : []),
    section("Not readable with the reader's rights", o.result.notReadable),
    section('Failed on the last read', o.result.failed),
    section('Only a general read', o.result.genericOnly),
  ].filter((b): b is string => b !== null);
  return `${blocks.join('\n\n')}\n`;
}

/**
 * An earlier overview, kept whole, for an environment this read could not list: only the "Not refreshed on <day>" line
 * is added above the "Read on" line, or replaces the one an earlier failed read wrote (the same text on the same day
 * with the same problem, so the file does not change).
 */
export function markNotRefreshed(
  previous: string,
  at: string,
  problem: AzureProblem,
): string {
  const line = `Not refreshed on ${utcDay(at)}: ${problemWords(problem)}`;
  const lines = previous.split('\n');
  const old = lines.findIndex((l) => l.startsWith('Not refreshed on '));
  if (old >= 0) lines[old] = line;
  else {
    const read = lines.findIndex((l) => l.startsWith('Read on '));
    // No "Read on" line (not an overview this renderer wrote): under the heading.
    if (read >= 0) lines.splice(read, 0, line);
    else lines.splice(1, 0, '', line);
  }
  return lines.join('\n');
}

/** The items of a `section` list in an overview, as written (already sorted); none when the section is missing. */
function listUnder(lines: string[], title: string): string[] {
  const start = lines.indexOf(`## ${title}`);
  if (start < 0) return [];
  let end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  if (end < 0) end = lines.length;
  return lines
    .slice(start + 1, end)
    .filter((l) => l.startsWith('- '))
    .map((l) => unesc(l.slice(2)));
}

/**
 * The inverse of what `renderOverview` writes: environment name, the last "Read on" text, the link count, whether
 * the last read could not refresh it (a "Not refreshed" line), the subscription, the resource groups and the "Not
 * readable" and "Failed" lists.
 */
export function parseOverview(text: string): {
  name: string;
  readOn: string | null;
  resources: number;
  notRefreshed: boolean;
  /** The subscription's name (or id) as written. */
  subscription: string;
  /** The `Resource groups:` list; empty when there is none. */
  groups: string[];
  notReadable: string[];
  failed: string[];
} | null {
  const lines = text.split('\n');
  const first = lines.find((l) => l.trim() !== '');
  if (!first || !first.startsWith('# Azure: ')) return null;
  const name = unesc(first.slice('# Azure: '.length).trim());
  const read = lines.find((l) => l.startsWith('Read on '));
  // Only the "Resources" part counts: a name in a later list may look like a link.
  const start = lines.indexOf('## Resources');
  let end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  if (end < 0) end = lines.length;
  const resources =
    start < 0
      ? 0
      : lines.slice(start, end).filter((l) => /^- \[.*\]\(.+\)$/.test(l))
          .length;
  return {
    name,
    readOn: read ? read.slice('Read on '.length).trim() : null,
    resources,
    notRefreshed: lines.some((l) => l.startsWith('Not refreshed on ')),
    subscription: unesc(
      (lines.find((l) => l.startsWith('Subscription: ')) ?? 'Subscription: ')
        .slice('Subscription: '.length)
        .trim(),
    ),
    groups: unesc(
      (lines.find((l) => l.startsWith('Resource groups: ')) ?? '')
        .slice('Resource groups: '.length)
        .trim(),
    )
      .split(', ')
      .filter((g) => g !== ''),
    notReadable: listUnder(lines, "Not readable with the reader's rights"),
    failed: listUnder(lines, 'Failed on the last read'),
  };
}
