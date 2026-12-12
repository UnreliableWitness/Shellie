import { createHash } from 'node:crypto';
import {
  problemWords,
  type AzureEnvironment,
  type AzureEnvironmentResult,
} from '../../../shared/brainAzure';
import type { AzResource } from './az';
import type { SummaryLine } from './readers/types';

/**
 * Text from Azure for one line of markdown: one line, no `|` that could end a table cell, no raw `<`. Names stay as
 * written otherwise, because agents grep these files for them.
 */
function esc(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\|<]/g, (c) => (c === '<' ? '&lt;' : `\\${c}`));
}

function unesc(text: string): string {
  return text.replace(/\\([\\|])|&lt;/g, (m, c) => c ?? '<');
}

function slug(text: string): string {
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

/** '<short type>-<name>.md', lowercase, [a-z0-9-]; the short type is the ARM type's last segment. */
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

function jsonBlock(props: unknown): string {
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

export function renderResource(o: {
  res: AzResource;
  environment: string;
  group: string;
  lines: SummaryLine[];
  props: unknown;
  kept: { label: string; text: string; readOn: string }[];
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
  parts.push(`## Properties\n\n${jsonBlock(o.props)}`);
  return `${parts.join('\n\n')}\n`;
}

/** 'yyyy-mm-dd HH:mm UTC' from an ISO time, so two machines write the same bytes. */
function utc(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return esc(at);
  return `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function section(title: string, items: string[]): string | null {
  if (!items.length) return null;
  const sorted = [...items].sort();
  return [`## ${title}`, '', ...sorted.map((i) => `- ${esc(i)}`)].join('\n');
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
}): string {
  const env = o.environment;
  const head = [`# Azure: ${esc(env.name)}`];
  const when: string[] = [];
  if (o.result.notRefreshed) {
    when.push(
      `Not refreshed on ${utc(o.at)}: ${problemWords(o.result.notRefreshed)}`,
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
    section("Not readable with the reader's rights", o.result.notReadable),
    section('Failed on the last read', o.result.failed),
    section('Only a general read', o.result.genericOnly),
  ].filter((b): b is string => b !== null);
  return `${blocks.join('\n\n')}\n`;
}

/** The inverse of what `renderOverview` writes: environment name, the last "Read on" text and the link count. */
export function parseOverview(
  text: string,
): { name: string; readOn: string | null; resources: number } | null {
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
  };
}
