import path from 'node:path';
import { ASK_LIMITS } from '../../../shared/botAsked';
import {
  BUILD_LIMITS,
  type Build,
  type BuildIdea,
  type BuildReport,
  type Evidence,
  type Finding,
  type PlanPart,
  type Understanding,
  type ReviewReport,
} from '../../../shared/botBuild';
import { clip, clipWords, oneLine } from '../../../shared/text';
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

/** The files the agent found and did not touch, a person's. */
const leftAloneOf = (
  r: Said,
  repositories: Build['repositories'],
): BuildReport['leftAlone'] =>
  list(r.leftAlone)
    .flatMap((x) => {
      const f = obj(x);
      const file = text(f ? f.file : x);
      if (!file) return [];
      const repo =
        text(f?.repo) ?? (repositories.length === 1 ? repositories[0] : null);
      return [
        {
          repo: repo && clip(repo, BUILD_LIMITS.place),
          file: clip(tidy(file), BUILD_LIMITS.place),
        },
      ];
    })
    .slice(0, BUILD_LIMITS.leftAlone);

/**
 * The files of a person that the agent found while it tidied up. Its report says nothing else that is needed: what it
 * did, Shellie sees for itself. Null for one that cannot be read: the agent did not get to its end.
 */
export function readTidyReport(
  report: string,
  repositories: Build['repositories'],
): BuildReport['leftAlone'] | null {
  const r = parsed(report);
  return typeof r === 'string' ? null : leftAloneOf(r, repositories);
}

/** What was run and what was seen, only where both are said. */
const evidenceOf = (v: unknown): Evidence[] =>
  list(v)
    .flatMap((x) => {
      const e = obj(x);
      const ran = short(e?.ran, BUILD_LIMITS.command);
      const saw = short(e?.saw, BUILD_LIMITS.saw);
      return ran && saw ? [{ ran, saw }] : [];
    })
    .slice(0, BUILD_LIMITS.evidence);

const fileName = (page: string): string => page.split(/[\\/]/).at(-1) ?? '';

/** The idea an agent names, as `ideaName` gave it or by its page; null for none, and for one it was not given. */
function ideaOf(v: unknown, ideas: readonly BuildIdea[]): BuildIdea | null {
  const said = text(v)?.replace(/^[`\s]+|[`\s]+$/g, '');
  if (!said) return null;
  const n = /^W(\d+)$/i.exec(said)?.[1];
  return (
    (n
      ? ideas[Number(n) - 1]
      : // Agents leave the folder out, or put the brain's before it.
        ideas.find((i) => fileName(i.page) === fileName(said))) ?? null
  );
}

/** A report that says the agent cannot go on. */
function stuckOf(
  r: Said,
  leftAlone: BuildReport['leftAlone'],
): Extract<BuildReport, { result: 'stuck' }> | Unread {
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

/** The parts of a plan; empty when it has none. */
const planOf = (v: unknown, ideas: readonly BuildIdea[]): PlanPart[] =>
  list(v)
    .flatMap((x) => {
      const p = obj(x);
      const part = short(p ? p.do : x, BUILD_LIMITS.part);
      return part
        ? [{ do: part, idea: ideaOf(p?.idea, ideas)?.page ?? null }]
        : [];
    })
    .slice(0, BUILD_LIMITS.parts);

/** What the builder found before it builds: what it says of the cause, with what it saw, and its plan. */
export function readUnderstanding(
  report: string,
  repositories: Build['repositories'],
  ideas: readonly BuildIdea[],
):
  | ({ result: 'understood' } & Pick<Understanding, 'cause' | 'saw' | 'plan'>)
  | Extract<BuildReport, { result: 'stuck' }>
  | Unread {
  const r = parsed(report);
  if (typeof r === 'string') return { failed: r };
  if (r.result === 'stuck') return stuckOf(r, leftAloneOf(r, repositories));
  if (r.result !== 'understood')
    return { failed: 'The report says neither understood nor stuck.' };
  const cause = text(r.cause);
  if (!cause) return { failed: 'The report does not say what you found.' };
  const saw = evidenceOf(r.saw);
  if (saw.length === 0)
    return { failed: 'The report does not say what you looked at and saw.' };
  const plan = planOf(r.plan, ideas);
  if (plan.length === 0) return { failed: 'The report has no plan.' };
  return {
    result: 'understood',
    cause: clip(oneLine(cause), BUILD_LIMITS.cause),
    saw,
    plan,
  };
}

/** What a person decided while they had the build, as the builder took it in, and its plan from there. */
export function readDirection(
  report: string,
  ideas: readonly BuildIdea[],
):
  | { result: 'steered'; direction: string | null; plan: PlanPart[] }
  | Extract<BuildReport, { result: 'stuck' }>
  | Unread {
  const r = parsed(report);
  if (typeof r === 'string') return { failed: r };
  if (r.result === 'stuck') return stuckOf(r, []);
  if (r.result !== 'steered')
    return { failed: 'The report says neither steered nor stuck.' };
  // "Nothing" is said with null: one that is left out may be a decision that is lost.
  if (r.direction !== null && typeof r.direction !== 'string')
    return { failed: 'The report does not say what the person decided.' };
  const direction = text(r.direction);
  const plan = planOf(r.plan, ideas);
  if (plan.length === 0) return { failed: 'The report has no plan.' };
  return {
    result: 'steered',
    direction: direction && clipWords(direction, BUILD_LIMITS.direction),
    plan,
  };
}

/**
 * What the builder handed back at the end of a round: the text of its report file. It only says what the builder
 * claims; Shellie's own check and the review come after it.
 *
 * `repositories` are the build's: with one, a file left alone is in that one. Else a file named without its repository
 * has no `repo`: it is not known. `ideas` are the ways it was given: no other is taken for the source of a part.
 */
export function readBuildReport(
  report: string,
  criteria: Build['criteria'],
  repositories: Build['repositories'],
  ideas: readonly BuildIdea[] = [],
  /** How many comments on the pull request it is to answer. */
  asks = 0,
): BuildReport | Unread {
  const r = parsed(report);
  if (typeof r === 'string') return { failed: r };
  // A report may leave this list out: most rounds have nothing of a person's in them.
  if (r.leftAlone === undefined) r.leftAlone = [];
  const unnamed = missingList(r, ['leftAlone']);
  if (unnamed) return { failed: unnamed };
  const leftAlone = leftAloneOf(r, repositories);
  if (r.result === 'stuck') return stuckOf(r, leftAlone);
  if (r.result !== 'done')
    return { failed: 'The report says neither done nor stuck.' };

  const missing = missingList(r, [
    'criteria',
    // A session from before `evidence` was asked was told of `commands`.
    Array.isArray(r.commands) ? 'commands' : 'evidence',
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
  const asked = list(r.asked).flatMap((x) => {
    const a = obj(x);
    const ask = counted(a?.ask);
    const says = short(a?.says, ASK_LIMITS.says);
    return ask && ask <= asks && says ? [{ ask, says }] : [];
  });
  for (let n = 1; n <= asks; n++)
    if (!asked.some((a) => a.ask === n))
      return { failed: `The report does not answer comment ${n}.` };
  const summary = text(r.summary);
  if (!summary)
    return { failed: 'The report does not say what changed and why.' };
  const evidence = evidenceOf(r.evidence);
  return {
    result: 'done',
    criteria: done,
    // An older Shellie knows only these.
    commands: Array.isArray(r.commands)
      ? shorts(r.commands, BUILD_LIMITS.command, BUILD_LIMITS.commands)
      : evidence.map((e) => e.ran),
    evidence,
    route: list(r.route)
      .flatMap((x) => {
        const p = obj(x);
        const did = short(p ? p.did : x, BUILD_LIMITS.part);
        return did
          ? [
              {
                did,
                idea: ideaOf(p?.idea, ideas)?.page ?? null,
                instead: short(p?.instead, BUILD_LIMITS.part),
              },
            ]
          : [];
      })
      .slice(0, BUILD_LIMITS.parts),
    leftOut: list(r.leftOut)
      .flatMap((x) => {
        const l = obj(x);
        const idea = ideaOf(l?.idea, ideas);
        const step = counted(l?.step);
        const why = short(l?.why, BUILD_LIMITS.part);
        return idea?.as === 'rule' && step && why
          ? [{ idea: idea.page, step, why }]
          : [];
      })
      .slice(0, BUILD_LIMITS.leftOut),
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
    asked: asked.filter(
      (a, i) => asked.findIndex((x) => x.ask === a.ask) === i,
    ),
    leftAlone,
  };
}

/**
 * The files the change touches, per repository, as git names them. A deleted file is one of them, and a renamed file is
 * two, its old name and its new one: `git diff --name-only --no-renames -z`.
 */
type ChangedFiles = Record<string, readonly string[]>;

type ReviewWorld = {
  changedFiles: ChangedFiles;
  /** Every file git has at HEAD, per repository of the task, also one without a change: `git ls-files -z`. */
  trackedFiles: Record<string, ReadonlySet<string>>;
  /** The folder of each repository, by the same names: a reviewer may name a file by its whole path. */
  worktrees: Record<string, string>;
};
type Place = { repo: string; file: string; line: number | null };

type Reading = { file: string; line: number | null };
type InRepo = { repo: string; file: string };

const same = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase();

const isWhole = (p: string): boolean => /^(\/|[a-z]:\/)/i.test(p);

/** A line after a file's name: `x.ts (line 12)`, and `x.ts:12,15`, `x.ts#L12C3`, `x.ts(12,3)`. */
const LINES = [
  /^(.+?)[\s,;([]+(?:at |on )?lines?[\s:]*(\d+)[\d\s,;:–-]*[)\]]?$/i,
  /^(.+?)\s*(?::\s*L?|#L?|\()(\d+)[\dLC\s,;:–-]*\)?$/i,
];
const AROUND = ['``', '""', "''", '()', '[]', '<>', '**'];

/** The ways to read a file as it was named: as it is, and each time with one thing less around it. The last is bare. */
function readings(named: string): Reading[] {
  const out: Reading[] = [];
  let bare = named.trim();
  let line: number | null = null;
  for (let next = bare; ; bare = next) {
    out.push({ file: tidy(bare).replace(/(.)\/$/, '$1'), line });
    const around = AROUND.some(
      ([a, b]) => bare.length > 2 && bare.startsWith(a) && bare.endsWith(b),
    );
    const m = LINES.map((l) => l.exec(bare)).find((x) => x !== null);
    if (around) next = bare.slice(1, -1).trim();
    else if (m) {
      next = m[1].trim();
      line ??= counted(m[2]);
    } else next = bare.replace(/(.)[\s.,;:]+$/, '$1');
    if (next === bare) return out;
  }
}

const rootOf = (dir: string): string => `${tidy(dir).replace(/\/$/, '')}/`;

/** The repository whose worktree a whole path is in, and the path inside it. */
function inWorktree(
  file: string,
  worktrees: ReviewWorld['worktrees'],
): InRepo | null {
  if (!isWhole(file)) return null;
  for (const [repo, dir] of Object.entries(worktrees)) {
    const root = rootOf(dir);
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

/** The repositories a finding or a place can be meant for: the one its path or its name tells, else every changed one. */
function reposOf(said: unknown, at: InRepo | null, changed: ChangedFiles) {
  const names = Object.keys(changed);
  const name = at?.repo ?? text(said);
  return name === null ? names : names.filter((n) => same(n, name));
}

/** The changed files a finding names in so many words. */
function exactly(
  read: Reading[],
  repos: (at: InRepo | null) => string[],
  world: ReviewWorld,
): Place[] {
  for (const { file, line } of read) {
    const at = inWorktree(file, world.worktrees);
    const found = repos(at).flatMap((repo) => {
      const c = changedFile(repo, at?.file ?? file, world.changedFiles);
      return c === null ? [] : [{ repo, file: c, line }];
    });
    if (found.length > 0) return found;
  }
  return [];
}

/** Whether a text names a changed file: its whole path is in it, or it is a part of that path, as a folder is. */
function fits(named: string, changed: string): boolean {
  const [n, c] = [named.toLowerCase(), changed.toLowerCase()];
  if (`/${c}/`.includes(`/${n}/`) || `/${c}`.includes(`/${n}.`)) return true;
  for (let i = n.indexOf(c); i >= 0; i = n.indexOf(c, i + 1))
    if (
      !/[\w.-]$/.test(n.slice(0, i)) &&
      !/^(?:[\w/-]|\.\w)/.test(n.slice(i + c.length))
    )
      return true;
  return false;
}

/**
 * Whether a text is exactly the path of a file git has that did not change: in the repository it names, or in the only
 * one that has such a file.
 */
function isUnchanged(named: string, said: unknown, world: ReviewWorld) {
  const { changedFiles, trackedFiles, worktrees } = world;
  const names = Object.keys(trackedFiles);
  const has = (repo: string, file: string) => trackedFiles[repo].has(file);
  // As it stands too: a backslash or a slash at its end is only taken for something else after that.
  return [{ file: named.trim() }, ...readings(named)].some(({ file }) => {
    const at = inWorktree(file, worktrees);
    const inside = at?.file ?? file;
    const name = at?.repo ?? text(said);
    const own = names.filter(
      (n) => name !== null && same(n, name) && has(n, inside),
    );
    const having =
      own.length > 0 || at ? own : names.filter((n) => has(n, inside));
    return (
      having.length === 1 &&
      !(
        Object.hasOwn(changedFiles, having[0]) &&
        changedFiles[having[0]].includes(inside)
      )
    );
  });
}

/**
 * Where in the change a finding is. How a model spells a file is not judged: it names one changed file, or it is to the
 * letter a file git has (`outside`). Null for all else: then nothing may be concluded from it.
 */
function placeOf(f: Said, world: ReviewWorld): Place | 'outside' | null {
  const named = text(f.file);
  if (!named || named.length > 2000) return null;
  const read = readings(named);
  const { file, line } = read[read.length - 1];
  const at = inWorktree(file, world.worktrees);
  const p = at?.file ?? file;
  const all = Object.keys(world.changedFiles);
  // First in the repository it names, then in any: a reviewer can mistake one for the other.
  const own = (x: InRepo | null) => reposOf(f.repo, x, world.changedFiles);
  const parts = (repos: string[]): Place[] =>
    repos.flatMap((repo) =>
      world.changedFiles[repo]
        .filter((c) => fits(p, c))
        .map((c) => ({ repo, file: c, line })),
    );

  const [exact] = [exactly(read, own, world), exactly(read, () => all, world)]
    // The first that finds any says it, also when it finds too many.
    .filter((found) => found.length > 0);
  if (exact?.length === 1)
    return { ...exact[0], line: counted(f.line) ?? exact[0].line };
  // Before a part of a path is looked for: the name of one file can be the end of another's.
  if (isUnchanged(named, f.repo, world)) return 'outside';
  if (exact) return null;
  const [part] = [parts(own(at)), parts(all)].filter(
    (found) => found.length > 0,
  );
  if (part?.length !== 1) return null;
  const [place] = part;
  // A line said of a folder is no line of the file in it.
  const whole = `/${place.file}`.toLowerCase();
  const folder =
    `${whole}/`.includes(`/${p}/`.toLowerCase()) &&
    !whole.endsWith(`/${p}`.toLowerCase());
  return { ...place, line: folder ? null : (counted(f.line) ?? place.line) };
}

/** A place that shows a criterion; it may be in a file that did not change. Null without a repository or a file. */
function shownAt(x: unknown, world: ReviewWorld): Place | null {
  const s = obj(x);
  const named = text(s?.file);
  if (!s || !named || named.length > 2000) return null;
  const read = readings(named);
  const { changedFiles: changed } = world;
  const found = exactly(read, (at) => reposOf(s.repo, at, changed), world);
  if (found.length === 1)
    return { ...found[0], line: counted(s.line) ?? found[0].line };
  const { file, line } = read[read.length - 1];
  const at = inWorktree(file, world.worktrees);
  const names = Object.keys(changed);
  const repo =
    at?.repo ?? text(s.repo) ?? (names.length === 1 ? names[0] : null);
  return repo === null
    ? null
    : {
        repo: clip(oneLine(repo), BUILD_LIMITS.place),
        file: clip(oneLine(at?.file ?? file), BUILD_LIMITS.place),
        line: counted(s.line) ?? line,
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
  const odd = list(r.criteria).some((x) => {
    const c = obj(x);
    const n = counted(c?.criterion);
    return c?.met !== true && (n === null || n > o.criteria.length);
  });
  if (odd)
    return { failed: 'The review judges a criterion that is not there.' };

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
    if (!place) {
      const named = short(f.file, 120);
      return {
        failed: `The review does not say in which changed file must-fix finding ${i + 1} is${named ? `: "${named}"` : ''}.`,
      };
    }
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
  const question = short(
    Array.isArray(r.question) ? r.question[0] : r.question,
    BUILD_LIMITS.question,
  );
  return {
    ...(question ? { question } : {}),
    criteria,
    findings: [...unmet, ...keptFaults, ...keptNotes].map((f, i) => ({
      id: `r${o.round}-${i + 1}`,
      ...f,
    })),
    dropped,
  };
}
