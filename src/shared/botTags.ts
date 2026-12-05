/**
 * The work item tags bots read and write. Azure DevOps keeps tags as one string, `a; b`, and matches
 * them whatever their case; people type them by hand, so nothing here trusts case or spacing.
 */
export const BOT_TAGS = {
  /** A computer is working on the item. */
  claim: 'triaging',
  done: 'triaged',
  /** Tried and left alone; no computer takes the item until a person asks. */
  failed: 'triage-failed',
} as const;

export type BotSize = 's' | 'm' | 'l';
export type BotRisk = 'low' | 'medium' | 'high';

const same = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

export function parseTags(field: unknown): string[] {
  if (typeof field !== 'string') return [];
  return field
    .split(';')
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

export function formatTags(tags: string[]): string {
  return tags.join('; ');
}

export function hasTag(tags: string[], tag: string): boolean {
  return tags.some((t) => same(t, tag));
}

const without = (tags: string[], tag: string) =>
  tags.filter((t) => !same(t, tag));
const withTag = (tags: string[], tag: string) =>
  hasTag(tags, tag) ? tags : [...tags, tag];

function valueOf<T extends string>(
  tags: string[],
  prefix: string,
  values: readonly T[],
): T | null {
  for (const t of tags) {
    const lower = t.trim().toLowerCase();
    if (!lower.startsWith(prefix)) continue;
    const v = values.find((x) => x === lower.slice(prefix.length));
    if (v) return v;
  }
  return null;
}

export function sizeOf(tags: string[]): BotSize | null {
  return valueOf(tags, 'size-', ['s', 'm', 'l']);
}

export function riskOf(tags: string[]): BotRisk | null {
  return valueOf(tags, 'risk-', ['low', 'medium', 'high']);
}

export function withClaim(tags: string[]): string[] {
  return withTag(tags, BOT_TAGS.claim);
}

export function withoutClaim(tags: string[]): string[] {
  return without(tags, BOT_TAGS.claim);
}

/** The tags of a triaged item. A size or risk that is already there was set by a person and stays. */
export function withTriage(
  tags: string[],
  r: { size: BotSize; risk: BotRisk },
): string[] {
  let out = withTag(withoutFailed(withoutClaim(tags)), BOT_TAGS.done);
  if (sizeOf(out) === null) out = [...out, `size-${r.size}`];
  if (riskOf(out) === null) out = [...out, `risk-${r.risk}`];
  return out;
}

export function withFailed(tags: string[]): string[] {
  return withTag(withoutClaim(tags), BOT_TAGS.failed);
}

export function withoutFailed(tags: string[]): string[] {
  return without(tags, BOT_TAGS.failed);
}
