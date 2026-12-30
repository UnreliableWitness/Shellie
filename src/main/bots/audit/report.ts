import {
  holds,
  type Finding,
  type FreshPart,
  type Weight,
} from '../../../shared/botAudit';
import { clip } from '../../../shared/text';
import { secretValues } from '../../secrets/findSecrets';
import { obj, text } from '../report';
import type { AuditFolder } from './prepare';

/** A finding as a look gives it: it has no id, state or dates yet. */
export type NewFinding = Omit<Finding, 'id' | 'state' | 'foundAt' | 'seenAt'>;
/** What a look said of a finding that was there already. */
export type Known = {
  id: string;
  still: boolean;
  /** The line where it is now. */
  line?: number;
  fits?: boolean;
  why: string;
};

export const PARTS_MAX = 30;
export const NEW_FINDINGS_MAX = 5;
/** Two findings in one file this many lines apart are one: a later look points a little higher or lower. */
const SAME_PLACE_LINES = 3;
/** `wrong` and `fix` have about twice the room the prompt names, so that a text a little too long stays whole. */
const CUT = { title: 100, wrong: 900, fix: 500, why: 200, name: 60 } as const;

/** A shorter value than this, or what is left of one, could blank ordinary words. */
const SHARED_SECRET_MIN = 6;

/**
 * The secrets of a text, each also without the punctuation around it: the full stop or bracket that ends a sentence
 * is taken along with a value, and the same value elsewhere stands without it.
 */
const secretsIn = (value: string): string[] =>
  secretValues(value).flatMap((secret) => {
    const bare = secret.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    return bare !== secret && bare.length >= SHARED_SECRET_MIN
      ? [secret, bare]
      : [secret];
  });

/** `also` are values that another text showed to be secrets. */
export const hideSecrets = (value: string, also: string[] = []): string =>
  // Longest first, over both lists: a value that holds another must go whole.
  [...secretsIn(value), ...also]
    .sort((a, b) => b.length - a.length)
    .reduce(
      (all, secret) => all.replaceAll(secret, () => '[secret taken out]'),
      value,
    );

/** Every string in a report. A list of what is left to read, not recursion: nesting has no end the stack can bear. */
function strings(raw: unknown): string[] {
  const found: string[] = [];
  const left = [raw];
  while (left.length) {
    const v = left.pop();
    if (typeof v === 'string') found.push(v);
    else if (typeof v === 'object' && v !== null)
      for (const inner of Object.values(v)) left.push(inner);
  }
  return found;
}

/** The secrets in any of the strings of `raw`, for `hideSecrets` to take out of the others too. */
export const secretsOf = (raw: unknown): string[] => [
  ...new Set(
    strings(raw)
      .flatMap(secretsIn)
      .filter((v) => v.length >= SHARED_SECRET_MIN),
  ),
];

/** What a dot stands behind without ending a sentence: `e.g.`, `i.e.` and other letters with dots, and these. */
const SHORTENED =
  /(?:^|[\s(])(?:(?:\p{L}\.){2,}|(?:etc|vs|cf|approx|incl|resp|nr|fig|mr|mrs|ms|dr|st)\.)$/iu;
const MORE = ' …';

/**
 * `s` cut at the end of the last whole sentence that fits, with a mark that there was more; as `clip` does when that
 * would lose over half of it.
 */
function clipSentences(s: string, max: number): string {
  if (s.length <= max) return s;
  let end = 0;
  // A dot with no space behind it is in a name or a number.
  for (const m of s.matchAll(/[.!?]["'”’)\]]*(?=\s)/g)) {
    const after = m.index + m[0].length;
    if (after + MORE.length > max) break;
    // Room enough for the longest of them.
    if (!SHORTENED.test(s.slice(Math.max(0, after - 12), after))) end = after;
  }
  return end >= max / 2 ? `${s.slice(0, end)}${MORE}` : clip(s, max);
}

/**
 * How the texts of one report are kept. A secret is known by the words around it, and another text may repeat the
 * value alone: so every text of the report, dropped ones too, is read for secrets first. A text is masked before it
 * is cut, for half a secret is no longer known as one. Null when empty.
 */
function keeper(raw: unknown) {
  const secrets = secretsOf(raw);
  return (v: unknown, max: number, cut = clip): string | null => {
    const t = text(v);
    return t === null ? null : cut(hideSecrets(t, secrets), max);
  };
}
type Keep = ReturnType<typeof keeper>;

/** No repository's name is longer; a much longer text could keep the pattern below busy for minutes. */
const REPO_MAX = 1000;
/** A repository's folder name, also when written as a path from the run folder. */
const repoName = (v: unknown): string | null =>
  text(v)
    ?.slice(0, REPO_MAX)
    .replaceAll('\\', '/')
    .replace(/^(\.\/)*(repos\/)?/, '')
    .replace(/\/+$/, '') || null;

/**
 * A path as git spells it, from the ways an agent writes one; `under` is the folder it stands in, seen from the run
 * folder. `..` is left as it is, for the check to refuse.
 */
function spelledPath(v: string, under: string): string {
  let p = v
    .trim()
    .replaceAll('\\', '/')
    .replace(/^(\.\/)+/, '');
  if (holds(under, p)) p = p.slice(under.length + 1);
  // Only after a name: `/` alone is no way to write the repository itself, and stays to be refused.
  p = p.replace(/(?<=[^/])\/+$/, '');
  return p === '.' ? '' : p;
}

const list = (v: unknown): unknown[] | null => (Array.isArray(v) ? v : null);

const WEIGHTS: Record<Weight, number> = { high: 0, normal: 1, low: 2 };
export const SEVERITIES: Record<Finding['severity'], number> = {
  high: 0,
  medium: 1,
  low: 2,
};
const isWeight = (v: unknown): v is Weight =>
  typeof v === 'string' && Object.hasOwn(WEIGHTS, v);
const isSeverity = (v: unknown): v is Finding['severity'] =>
  typeof v === 'string' && Object.hasOwn(SEVERITIES, v);

/** The parts of a plan that point at code that is there; `dropped` counts the parts and folders refused. */
export function checkPlan(
  raw: unknown,
  f: Pick<AuditFolder, 'repos' | 'hasFolder'>,
): { parts: FreshPart[]; dropped: number } | { failed: string } {
  const given = list(obj(raw)?.parts);
  if (!given) return { failed: 'no list of parts' };
  let dropped = 0;
  const kept = keeper(raw);
  const taken = new Set<string>();
  const parts: FreshPart[] = [];
  for (const x of given) {
    const p = obj(x);
    const name = kept(p?.name, CUT.name);
    const repo = repoName(p?.repo);
    const named = list(p?.folders) ?? [];
    if (!name || !repo || !f.repos.includes(repo) || !named.length) {
      dropped += 1;
      continue;
    }
    const folders: string[] = [];
    for (const v of named) {
      const folder =
        typeof v === 'string' ? spelledPath(v, `repos/${repo}`) : null;
      const key = JSON.stringify([repo, folder]);
      if (folder === null || taken.has(key) || !f.hasFolder(repo, folder)) {
        dropped += 1;
        continue;
      }
      taken.add(key);
      folders.push(folder);
    }
    if (!folders.length) continue;
    parts.push({
      name,
      repo,
      folders,
      weight: isWeight(p?.weight) ? p.weight : 'normal',
      why: kept(p?.why, CUT.why) ?? '',
    });
  }
  if (!parts.length) return { failed: 'no part that could be used' };
  // The sort keeps the agent's order between equals.
  parts.sort((a, b) => WEIGHTS[a.weight] - WEIGHTS[b.weight]);
  return { parts: parts.slice(0, PARTS_MAX), dropped };
}

/** Whether `line` is one of a file of `count` lines. */
const isLine = (line: unknown, count: number | null): line is number =>
  typeof line === 'number' &&
  Number.isInteger(line) &&
  line >= 1 &&
  count !== null &&
  line <= count;

/** One new finding, or null when it does not say enough or points at nothing. */
function newFinding(
  x: unknown,
  f: Pick<AuditFolder, 'hasPage' | 'fileLines'>,
  kept: Keep,
): NewFinding | null {
  const r = obj(x);
  if (!r) return null;
  const title = kept(r.title, CUT.title);
  const wrong = kept(r.wrong, CUT.wrong, clipSentences);
  const fix = kept(r.fix, CUT.fix, clipSentences);
  const repo = repoName(r.repo);
  if (!title || !wrong || !fix || !repo || typeof r.file !== 'string')
    return null;
  const file = spelledPath(r.file, `repos/${repo}`);
  const { line } = r;
  if (!isLine(line, f.fileLines(repo, file))) return null;
  const page =
    typeof r.page === 'string' ? spelledPath(r.page, 'brain') : undefined;
  return {
    title,
    severity: isSeverity(r.severity) ? r.severity : 'medium',
    repo,
    file,
    line,
    wrong,
    fix,
    ...(page && f.hasPage(page) ? { page } : {}),
  };
}

type Place = Pick<Finding, 'repo' | 'file' | 'line'>;
const apart = (a: Place, b: Place) => Math.abs(a.line - b.line);
const samePlace = (a: Place, b: Place) =>
  a.repo === b.repo && a.file === b.file && apart(a, b) <= SAME_PLACE_LINES;

/** What is said of the findings that were given. Silence, or no reason, leaves a finding as it was. */
function saidOfKnown(
  v: unknown,
  f: Pick<AuditFolder, 'fileLines'>,
  known: Finding[],
  kept: Keep,
): Map<string, Known> {
  const said = new Map<string, Known>();
  for (const x of list(v) ?? []) {
    const k = obj(x);
    const id = text(k?.id);
    const old = known.find((o) => o.id === id);
    if (!k || !id || said.has(id) || !old) continue;
    const why = kept(k.why, CUT.why) ?? '';
    const still = !(k.still === false && why);
    said.set(id, {
      id,
      still,
      ...(still && isLine(k.line, f.fileLines(old.repo, old.file))
        ? { line: k.line }
        : {}),
      ...(typeof k.fits === 'boolean'
        ? { fits: !(k.fits === false && why) }
        : {}),
      why,
    });
  }
  return said;
}

/**
 * Checks a look line by line. `known` are the findings the agent was given, `others` the project's other open ones. A
 * new finding at the place of a known one the agent did not answer for, or of one of the others, is that one, told in
 * other words: `taken` counts those. One it answered for says nothing of the new one, which may be another weakness
 * beside it. `isLeftOut`: whether a place is in a part a person left out, where nothing new is reported. `dropped`
 * counts what was refused, not what did not fit.
 */
export function checkLook(
  raw: unknown,
  f: Pick<AuditFolder, 'hasPage' | 'fileLines'>,
  known: Finding[],
  others: Finding[],
  isLeftOut: (at: Place) => boolean = () => false,
):
  | {
      findings: NewFinding[];
      known: Known[];
      pages: string[];
      more: boolean;
      dropped: number;
      taken: number;
    }
  | { failed: string } {
  const r = obj(raw);
  const given = list(r?.findings);
  if (!r || !given) return { failed: 'no list of findings' };
  let dropped = 0;
  const kept = keeper(raw);
  const said = saidOfKnown(r.known, f, known, kept);

  const silent = known.filter((o) => !said.has(o.id));
  let taken = 0;
  const fresh: NewFinding[] = [];
  /** The pages that new findings name, kept or not: the look rested on them too. */
  const named: string[] = [];
  for (const x of given) {
    const found = newFinding(x, f, kept);
    if (!found) {
      dropped += 1;
      continue;
    }
    if (found.page) named.push(found.page);
    const [old] = [...silent, ...others]
      .filter((o) => samePlace(o, found))
      .sort((a, b) => apart(a, found) - apart(b, found));
    if (!old) {
      if (isLeftOut(found)) dropped += 1;
      else fresh.push(found);
      continue;
    }
    taken += 1;
    if (silent.includes(old))
      said.set(old.id, { id: old.id, still: true, why: '' });
  }

  fresh.sort((a, b) => SEVERITIES[a.severity] - SEVERITIES[b.severity]);
  const findings: NewFinding[] = [];
  for (const found of fresh)
    if (!findings.some((o) => samePlace(o, found))) findings.push(found);

  const pages = new Set<string>();
  for (const v of list(r.pages) ?? []) {
    const page = typeof v === 'string' ? spelledPath(v, 'brain') : '';
    if (page && f.hasPage(page)) pages.add(page);
    else dropped += 1;
  }
  for (const page of named) pages.add(page);

  return {
    findings: findings.slice(0, NEW_FINDINGS_MAX),
    known: [...said.values()],
    pages: [...pages],
    more: r.more === true || findings.length > NEW_FINDINGS_MAX,
    dropped,
    taken,
  };
}

/**
 * Which of `count` findings, numbered from 1, the second read let stand: only those it says so of. A read that says
 * nothing of any of them broke, which is not the same as none standing.
 */
export function checkSecond(
  raw: unknown,
  count: number,
): { stands: boolean[] } | { failed: string } {
  const checks = list(obj(raw)?.checks);
  if (!checks) return { failed: 'no list of checks' };
  const said = checks.flatMap((x) => {
    const c = obj(x);
    const n = c?.n;
    return typeof n === 'number' &&
      Number.isInteger(n) &&
      n >= 1 &&
      n <= count &&
      typeof c?.stands === 'boolean'
      ? [{ n, stands: c.stands }]
      : [];
  });
  if (count > 0 && !said.length)
    return { failed: 'no check that could be used' };
  return {
    stands: Array.from({ length: count }, (_, i) =>
      said.some((c) => c.n === i + 1 && c.stands),
    ),
  };
}
