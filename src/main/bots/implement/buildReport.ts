import path from 'node:path';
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

/** A path as git writes one: forward slashes, no `.` or `..` that can be resolved. */
const tidy = (p: string): string =>
  path.posix.normalize(p.replaceAll('\\', '/'));

/** The report file's text as an object, or why it is none. */
function parsed(report: string): Record<string, unknown> | string {
  if (report.trim() === '') return 'There is no report.';
  try {
    return obj(JSON.parse(report)) ?? 'The report is not an object.';
  } catch {
    return 'The report is not JSON.';
  }
}

type Said = Record<string, unknown>;

/** A sentence when one of the lists a report must have is not there: "nothing" is said with an empty list. */
const missingList = (r: Said, names: string[]): string | null => {
  const name = names.find((n) => !Array.isArray(r[n]));
  return name === undefined ? null : `The report has no list "${name}".`;
};

/** What is said of each criterion, in their order: at least one each. A sentence when one is skipped. */
function perCriterion(
  given: unknown,
  criteria: Build['criteria'],
): Said[][] | string {
  const said = list(given).flatMap((x): Said[] => {
    const o = obj(x);
    return o ? [o] : [];
  });
  const out = criteria.map((_, i) =>
    said.filter((x) => counted(x.criterion) === i + 1),
  );
  const skipped = out.findIndex((x) => x.length === 0);
  return skipped < 0 ? out : `The report skips criterion ${skipped + 1}.`;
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
  // A report may leave this list out: most rounds have nothing of a person's in them.
  if (r.leftAlone === undefined) r.leftAlone = [];
  const unnamed = missingList(r, ['leftAlone']);
  if (unnamed) return { failed: unnamed };
  const leftAlone = list(r.leftAlone)
    .flatMap((x) => {
      const f = obj(x);
      const repo = text(f?.repo);
      const file = text(f?.file);
      return repo && file ? { repo, file: tidy(file) } : [];
    })
    // Whole or not at all: a path that was cut would name another file.
    .filter((f) => Math.max(f.repo.length, f.file.length) <= BUILD_LIMITS.place)
    .slice(0, BUILD_LIMITS.leftAlone);
  if (r.result === 'stuck') {
    const reason = short(r.reason, BUILD_LIMITS.reason);
    if (!reason) return { failed: 'The report says stuck without a reason.' };
    return {
      result: 'stuck',
      reason,
      tried: short(r.tried, BUILD_LIMITS.tried),
      question: short(r.question, BUILD_LIMITS.question),
      leftAlone,
    };
  }
  if (r.result !== 'done')
    return { failed: 'The report says neither done nor stuck.' };

  const missing = missingList(r, [
    'criteria',
    'commands',
    'unchecked',
    'answers',
  ]);
  if (missing) return { failed: missing };
  const said = perCriterion(r.criteria, criteria);
  if (typeof said === 'string') return { failed: said };
  const done: Extract<BuildReport, { result: 'done' }>['criteria'] = [];
  for (const [i, [c, again]] of said.entries()) {
    if (again) return { failed: `The report names criterion ${i + 1} twice.` };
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
    leftAlone,
  };
}

/** The files the change touches, per repository, as git names them. */
export type ChangedFiles = Record<string, readonly string[]>;

type ReviewWorld = {
  changedFiles: ChangedFiles;
  /** The folder of each repository, by the same names: a reviewer may name a file by its whole path. */
  worktrees: Record<string, string>;
};
type Place = { repo: string; file: string; line: number | null };

const same = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase();

const isWhole = (p: string): boolean => /^(\/|[a-z]:\/)/i.test(p);

/** The ways to read a file as it was named: as it is, and without the line at its end (`src/x.ts:12`, `src/x.ts#L12`). */
function readings(named: string): { file: string; line: number | null }[] {
  const m = /^(.+?)(?::(\d+)(?:[:-]\d+)*|#L(\d+)(?:-L?\d+)?)$/.exec(named);
  return [
    { file: tidy(named), line: null },
    ...(m ? [{ file: tidy(m[1]), line: counted(m[2] ?? m[3]) }] : []),
  ];
}

/** The repository whose worktree a whole path is in, and the path inside it. */
function inWorktree(
  file: string,
  worktrees: ReviewWorld['worktrees'],
): { repo: string; file: string } | null {
  for (const [repo, dir] of Object.entries(worktrees)) {
    const root = `${tidy(dir).replace(/\/$/, '')}/`;
    if (same(file.slice(0, root.length), root))
      return { repo, file: file.slice(root.length) };
  }
  return null;
}

/** The changed file of the repository that `file` names, as git names it: also as a diff or a run folder has it. */
function changedFile(
  repo: string,
  file: string,
  changed: ChangedFiles,
): string | null {
  for (const before of ['', 'b/', 'a/', `${repo}/`, `repos/${repo}/`]) {
    if (!same(file.slice(0, before.length), before)) continue;
    const inside = file.slice(before.length);
    if (changed[repo].includes(inside)) return inside;
    const alike = changed[repo].filter((c) => same(c, inside));
    if (alike.length === 1) return alike[0];
  }
  return null;
}

/**
 * Where in the change a finding is. `outside`: it clearly names another file. Null when it cannot be told: no file, no
 * path, a part of a changed file's path, or a file two repositories changed.
 */
function placeOf(f: Said, world: ReviewWorld): Place | 'outside' | null {
  const { changedFiles: changed, worktrees } = world;
  const named = text(f.file);
  if (!named) return null;
  const names = Object.keys(changed);
  const said = text(f.repo);
  const known = names.find((n) => said !== null && same(n, said));
  /** Where a path may be: everywhere when no repository is named. */
  const repos = known ? [known] : said === null ? names : [];

  const read = readings(named);
  for (const { file, line } of read) {
    const at = isWhole(file) ? inWorktree(file, worktrees) : null;
    const found = (at ? names.filter((n) => n === at.repo) : repos).flatMap(
      (repo) => {
        const c = changedFile(repo, at?.file ?? file, changed);
        return c === null ? [] : [{ repo, file: c }];
      },
    );
    if (found.length > 1) return null;
    if (found.length === 1)
      return { ...found[0], line: counted(f.line) ?? line };
    if (at && file === read.at(-1)?.file) return 'outside';
  }

  const file = read[read.length - 1].file;
  if (!/^(?:[a-z]:)?[^\s<>:"|?*]+$/i.test(file) || !/[/.]/.test(file))
    return null;
  if (file.split('/').includes('..')) return null;
  // Not in the repository it names, and yet much like a file that changed: dropping it could lose a fault.
  const alike = (
    known ? changed[known] : names.flatMap((n) => changed[n])
  ).some(
    (c) =>
      same(c, file) ||
      `/${c}`.toLowerCase().endsWith(`/${file}`.toLowerCase()) ||
      (isWhole(file) && file.toLowerCase().endsWith(`/${c}`.toLowerCase())),
  );
  return alike ? null : 'outside';
}

/** A place that shows a criterion; it may be in a file that did not change. Null without a repository or a file. */
function shownAt(x: unknown, world: ReviewWorld): Place | null {
  const s = obj(x);
  const named = text(s?.file);
  if (!s || !named) return null;
  const place = placeOf(s, world);
  if (place !== null && place !== 'outside') return place;
  const names = Object.keys(world.changedFiles);
  const read = readings(named).at(-1);
  if (!read) return null;
  const at = inWorktree(read.file, world.worktrees);
  const repo =
    at?.repo ?? text(s.repo) ?? (names.length === 1 ? names[0] : null);
  return repo === null
    ? null
    : {
        repo: clip(oneLine(repo), BUILD_LIMITS.place),
        file: clip(oneLine(at?.file ?? read.file), BUILD_LIMITS.place),
        line: counted(s.line) ?? read.line,
      };
}

/**
 * What a reviewer handed back: the text of its report file, checked against the change. `round` counts from 1 over
 * all rounds of the build and makes the findings' ids. A criterion that is not met becomes a finding to fix, so
 * everything that asks for another round can be answered in the same way.
 *
 * A review that lets a change through is what nobody looks at again, so one that is not whole is refused: without its
 * lists, with a criterion nothing is said of, or with something to fix in a place that cannot be told.
 */
export function readReview(
  report: string,
  o: ReviewWorld & { criteria: Build['criteria']; round: number },
): ReviewReport | Unread {
  const r = parsed(report);
  if (typeof r === 'string') return { failed: r };
  const missing = missingList(r, ['criteria', 'findings']);
  if (missing) return { failed: missing.replace('report', 'review') };
  const said = perCriterion(r.criteria, o.criteria);
  if (typeof said === 'string') return { failed: said };

  const criteria: ReviewReport['criteria'] = [];
  const unmet: Omit<Finding, 'id'>[] = [];
  for (const [i, judged] of said.entries()) {
    const criterion = i + 1;
    if (judged.some((c) => typeof c.met !== 'boolean'))
      return {
        failed: `The review does not say whether criterion ${criterion} is met.`,
      };
    // Judged twice: "not met" wins.
    const c = judged.find((x) => x.met === false) ?? judged[0];
    const met = c.met === true;
    const says = short(c.says, BUILD_LIMITS.finding);
    const shows = list(c.shows)
      .flatMap((x) => shownAt(x, o) ?? [])
      .slice(0, BUILD_LIMITS.places);
    const noLines = shows.every((s) => s.line === null);
    if (met && !says && noLines)
      return {
        failed: `The review does not say what shows criterion ${criterion}.`,
      };
    criteria.push({ criterion, met, says, shows, noLines });
    if (!met)
      unmet.push({
        kind: 'must-fix',
        criterion,
        repo: null,
        file: null,
        line: null,
        says: says ?? 'It is not met; the review does not say why.',
      });
  }

  const faults: Omit<Finding, 'id'>[] = [];
  const notes: Omit<Finding, 'id'>[] = [];
  const dropped = { mustFix: 0, notes: 0 };
  for (const [i, x] of list(r.findings).entries()) {
    const f = obj(x) ?? {};
    const says = short(f.says, BUILD_LIMITS.finding);
    const place = placeOf(f, o);
    if (f.kind === 'note') {
      if (!says || !place || place === 'outside') dropped.notes += 1;
      else notes.push({ kind: 'note', criterion: null, ...place, says });
      continue;
    }
    // Anything but a plain note is looked at again: a misspelled kind must not let a fault through.
    if (!place)
      return {
        failed: `The review does not say in which changed file must-fix finding ${i + 1} is.`,
      };
    if (place === 'outside') dropped.mustFix += 1;
    else
      faults.push({
        kind: 'must-fix',
        criterion: null,
        ...place,
        says: says ?? 'The review does not say what goes wrong here.',
      });
  }
  // What must be fixed first, so that notes are what a long list loses.
  const keptFaults = faults.slice(0, BUILD_LIMITS.findings);
  const keptNotes = notes.slice(0, BUILD_LIMITS.findings - keptFaults.length);
  dropped.mustFix += faults.length - keptFaults.length;
  dropped.notes += notes.length - keptNotes.length;
  return {
    criteria,
    findings: [...unmet, ...keptFaults, ...keptNotes].map((f, i) => ({
      id: `r${o.round}-${i + 1}`,
      ...f,
    })),
    dropped,
  };
}
