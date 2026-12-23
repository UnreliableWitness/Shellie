import {
  BUILD_LIMITS,
  type Build,
  type BuildReport,
  type Finding,
  type ReviewReport,
} from '../../../shared/botBuild';
import { clip, oneLine } from '../../../shared/text';
import { obj, text } from '../report';

/** Why a report was not taken, in plain words. */
export type Unread = { failed: string };

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const short = (v: unknown, max: number): string | null => {
  const t = text(v);
  return t === null ? null : clip(oneLine(t), max);
};
const shorts = (v: unknown, max: number, most: number): string[] =>
  list(v)
    .flatMap((x) => short(x, max) ?? [])
    .slice(0, most);

/** A number counted from 1, also when a model wrote it as text; else null. */
function counted(v: unknown): number | null {
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 1 ? n : null;
}

/** The report file's text as an object, or why it is none. */
function parsed(report: string): Record<string, unknown> | string {
  if (report.trim() === '') return 'There is no report.';
  try {
    return obj(JSON.parse(report)) ?? 'The report is not an object.';
  } catch {
    return 'The report is not JSON.';
  }
}

/** What is said of each criterion, in their order; of two on the same one the first. A sentence when one is skipped. */
function perCriterion(
  given: unknown,
  criteria: Build['criteria'],
): Record<string, unknown>[] | string {
  const said = list(given).map(obj);
  const out: Record<string, unknown>[] = [];
  for (let n = 1; n <= criteria.length; n += 1) {
    const c = said.find((x) => counted(x?.criterion) === n);
    if (!c) return `The report skips criterion ${n}.`;
    out.push(c);
  }
  return out;
}

/**
 * What the builder handed back at the end of a round: the text of its report file. It only says what the builder
 * claims; Shellie's own check and the review come after it.
 */
export function readBuildReport(
  report: string,
  criteria: Build['criteria'],
): BuildReport | Unread {
  const r = parsed(report);
  if (typeof r === 'string') return { failed: r };
  if (r.result === 'stuck') {
    const reason = short(r.reason, BUILD_LIMITS.reason);
    if (!reason) return { failed: 'The report says stuck without a reason.' };
    return {
      result: 'stuck',
      reason,
      tried: short(r.tried, BUILD_LIMITS.tried),
      question: short(r.question, BUILD_LIMITS.question),
    };
  }
  if (r.result !== 'done')
    return { failed: 'The report says neither done nor stuck.' };

  const said = perCriterion(r.criteria, criteria);
  if (typeof said === 'string') return { failed: said };
  const done: Extract<BuildReport, { result: 'done' }>['criteria'] = [];
  for (const [i, c] of said.entries()) {
    const did = short(c.did, BUILD_LIMITS.did);
    const proof = short(c.proof, BUILD_LIMITS.proof);
    if (!did || !proof)
      return {
        failed: `The report does not say what was done for criterion ${i + 1} and what shows it.`,
      };
    done.push({ criterion: i + 1, did, proof });
  }
  const summary = text(r.summary);
  if (!summary)
    return { failed: 'The report does not say what changed and why.' };
  return {
    result: 'done',
    criteria: done,
    commands: shorts(r.commands, BUILD_LIMITS.command, BUILD_LIMITS.commands),
    unchecked: shorts(
      r.unchecked,
      BUILD_LIMITS.unchecked,
      BUILD_LIMITS.uncheckeds,
    ),
    summary: clip(summary, BUILD_LIMITS.summary),
    answers: list(r.answers)
      .flatMap((x) => {
        const a = obj(x);
        const finding = short(a?.finding, 40);
        const reason = short(a?.reason, BUILD_LIMITS.answer);
        return finding && reason ? { finding, reason } : [];
      })
      .slice(0, BUILD_LIMITS.answers),
  };
}

/** The files the change touches, per repository, as git names them. */
export type ChangedFiles = Record<string, readonly string[]>;

/** Where in the change a finding is; null when it is outside of it. */
function placeOf(
  f: Record<string, unknown>,
  changed: ChangedFiles,
): { repo: string; file: string } | null {
  const names = Object.keys(changed);
  // With one repository there is nothing to mistake it for.
  const repo = text(f.repo) ?? (names.length === 1 ? names[0] : null);
  const file = text(f.file)?.replaceAll('\\', '/').replace(/^\.\//, '');
  if (!repo || !file || !Object.hasOwn(changed, repo)) return null;
  const files = changed[repo];
  if (files.includes(file)) return { repo, file };
  // As a diff names it (`b/src/x.ts`), or with its repository before it.
  for (const before of ['b/', 'a/', `${repo}/`])
    if (file.startsWith(before) && files.includes(file.slice(before.length)))
      return { repo, file: file.slice(before.length) };
  return null;
}

/**
 * What a reviewer handed back: the text of its report file, checked against the change. `round` counts from 1 over
 * all rounds of the build and makes the findings' ids. A criterion that is not met becomes a finding to fix, so
 * everything that asks for another round can be answered in the same way.
 */
export function readReview(
  report: string,
  o: {
    criteria: Build['criteria'];
    changedFiles: ChangedFiles;
    round: number;
  },
): ReviewReport | Unread {
  const r = parsed(report);
  if (typeof r === 'string') return { failed: r };
  const said = perCriterion(r.criteria, o.criteria);
  if (typeof said === 'string') return { failed: said };

  const criteria: ReviewReport['criteria'] = [];
  const found: Omit<Finding, 'id'>[] = [];
  for (const [i, c] of said.entries()) {
    const criterion = i + 1;
    if (typeof c.met !== 'boolean')
      return {
        failed: `The review does not say whether criterion ${criterion} is met.`,
      };
    const says = short(c.says, BUILD_LIMITS.finding);
    criteria.push({
      criterion,
      met: c.met,
      says,
      shows: list(c.shows)
        .flatMap((x) => {
          const s = obj(x);
          const repo = short(s?.repo, BUILD_LIMITS.place);
          const file = short(s?.file, BUILD_LIMITS.place);
          return repo && file ? { repo, file, line: counted(s?.line) } : [];
        })
        .slice(0, BUILD_LIMITS.places),
    });
    if (!c.met)
      found.push({
        kind: 'must-fix',
        criterion,
        repo: null,
        file: null,
        line: null,
        says: says ?? 'It is not met; the review does not say why.',
      });
  }

  const given = list(r.findings);
  const inCode = given.flatMap((x): Omit<Finding, 'id'>[] => {
    const f = obj(x);
    const says = short(f?.says, BUILD_LIMITS.finding);
    const place = f && placeOf(f, o.changedFiles);
    if (!f || !says || !place) return [];
    return [
      {
        // Anything but a plain note is looked at again: a misspelled kind must not let a fault through.
        kind: f.kind === 'note' ? 'note' : 'must-fix',
        criterion: null,
        ...place,
        line: counted(f.line),
        says,
      },
    ];
  });
  // What must be fixed first, so that notes are what a long list loses.
  const kept = [
    ...inCode.filter((f) => f.kind === 'must-fix'),
    ...inCode.filter((f) => f.kind === 'note'),
  ].slice(0, BUILD_LIMITS.findings);
  return {
    criteria,
    findings: [...found, ...kept].map((f, i) => ({
      id: `r${o.round}-${i + 1}`,
      ...f,
    })),
    dropped: given.length - kept.length,
  };
}
