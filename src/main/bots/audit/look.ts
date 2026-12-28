import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  auditKey,
  dueAt,
  hasMore,
  isPlanNew,
  isRoundOver,
  nextParts,
  nextRound,
  PLAN_PART,
  type Audit,
  type AuditPart,
} from '../../../shared/botAudit';
import type { BotFound } from '../../../shared/botTracker';
import { withBrainGit } from '../../brain/gitMutex';
import { baseOf } from '../prepare';
import type { AuditDeps } from './audit';
import { namedRepos } from './prepare';
import { allPageMarks, oneMark, pageMarks, treesOf } from './trees';

/** A part that did not change is looked at again after this long all the same, and a plan is made again. */
const AGAIN_AFTER_MS = 90 * 86_400_000;
const DECISION_GONE = 'The decision in the brain is gone.';

/** The audit with one part changed. */
export const withPart = (
  a: Audit,
  n: number,
  change: (p: AuditPart) => AuditPart,
): Audit => ({ ...a, parts: a.parts.map((p) => (p.n === n ? change(p) : p)) });

type Passed = NonNullable<AuditPart['passed']>['why'];
/** The audit with a part passed over for this round. */
export const passOver = (a: Audit, n: number, why: Passed): Audit =>
  withPart(a, n, (p) => ({ ...p, passed: { round: a.round, why } }));

/**
 * The audit after git failed to read a part: that may pass, so the part keeps its turn once, and is passed over the
 * second time.
 */
export const readLater = (a: Audit, n: number): Audit =>
  a.parts.some((p) => p.n === n && p.unread)
    ? passOver(a, n, 'missing')
    : withPart(a, n, (p) => ({ ...p, unread: true }));

/** The next look waits its time from `at`. A plan dated later, by a clock that was ahead, would stay new for ever. */
export const waitFrom = (a: Audit, at: string): Audit => ({
  ...a,
  lastAt: at,
  plannedAt:
    a.plannedAt !== null && Date.parse(a.plannedAt) > Date.parse(at)
      ? at
      : a.plannedAt,
});

/** Whether no folder of a part is in the commit any more. */
export const allGone = (trees: Record<string, string>): boolean =>
  Object.values(trees).every((tree) => tree === '');

const same = (x: Record<string, string>, y: Record<string, string>) =>
  Object.keys(x).length === Object.keys(y).length &&
  Object.entries(x).every(([key, value]) => y[key] === value);

/** Only when the disk says there is no such file: one that is held or cannot be reached is not gone. */
export const isGone = (file: string): Promise<boolean> =>
  fsp.stat(file).then(
    () => false,
    (e: NodeJS.ErrnoException) => e.code === 'ENOENT',
  );

/** The decisions that are not in the brain any more, by the finding they are of. */
async function lostOf(
  brainDir: string,
  decided: [id: string, decision: string][],
): Promise<Map<string, string>> {
  const lost = new Map<string, string>();
  for (const [id, decision] of decided)
    if (await isGone(path.join(brainDir, decision))) lost.set(id, decision);
  if (!lost.size) return lost;
  // Asked last: a brain that is not there, or went just now, has no pages either.
  const readable = await fsp.readdir(brainDir).then(
    () => true,
    () => false,
  );
  return readable ? lost : new Map();
}

/** Opens each fine finding again whose decision was taken out of the brain. */
async function reopened(
  d: AuditDeps,
  project: string,
  a: Audit,
): Promise<Audit> {
  const decided = a.findings.flatMap((f): [string, string][] =>
    f.state === 'fine' && f.fine?.decision ? [[f.id, f.fine.decision]] : [],
  );
  if (!decided.length) return a;
  // In the queue of the brain's git: while a sync puts the pages in place, one can be away for a moment.
  const lost = await withBrainGit(d.brainDir, () =>
    lostOf(d.brainDir, decided),
  );
  if (!lost.size) return a;
  return d.audit.change(project, (now) => ({
    ...now,
    findings: now.findings.map((f) =>
      f.state === 'fine' &&
      f.fine?.decision &&
      lost.get(f.id) === f.fine.decision
        ? { ...f, state: 'open', reopened: DECISION_GONE }
        : f,
    ),
  }));
}

/**
 * Whether the plan is made next, or by itself the next round begun with the plan there is (`lookAudit`). A new one gets
 * its looks first; when nothing of it is left, a person who asks gets the next one at once, unless they left all of it
 * out.
 */
const isPlanNext = (a: Audit, byHand: boolean): boolean =>
  a.plannedAt === null ||
  (isRoundOver(a) &&
    (!isPlanNew(a) || (byHand && a.parts.some((p) => !p.leftOut))));

/**
 * Why nothing would start when a person asks now, in plain words; null when something would, as far as the audit alone
 * can tell: whether the code of a part is there shows at the look.
 */
export async function whyNoLook(
  d: Pick<AuditDeps, 'audit' | 'repos' | 'store' | 'now'>,
  o: { project: string; skip: (itemId: number) => boolean },
): Promise<string | null> {
  if (d.repos().length === 0)
    return 'This project has no repository on this computer.';
  const a = await d.audit.read(o.project);
  const isPlan = isPlanNext(a, true);
  if (!isPlan && a.parts.length === 0)
    return 'The plan found no code to look at.';
  if (!isPlan && a.parts.every((p) => p.leftOut))
    return 'All parts are left out. Put one back to have it looked at.';
  const left = isPlan ? [PLAN_PART] : nextParts(a, d.now()).map((p) => p.n);
  if (left.length === 0 || !left.every((n) => o.skip(auditKey(n)))) return null;
  const isOne = left.length === 1;
  const what = isPlan
    ? 'The plan'
    : isOne
      ? 'The last part that is left'
      : 'The parts that are left';
  const rests = `less than an hour ago, so ${isOne ? 'it rests' : 'they rest'} for now.`;
  // "Try again" is on a run that failed, and on no other.
  const runs = d.store.runs(o.project);
  const hasFailed = left.some(
    (n) => runs.find((r) => r.itemId === auditKey(n))?.outcome === 'failed',
  );
  return hasFailed
    ? `${what} failed ${rests} “Try again” at ${isOne ? 'that' : 'such a'} run does it at once.`
    : `${what} ${isOne ? 'was' : 'were'} stopped ${rests} Try later.`;
}

type Repo = { name: string; path: string };

/** What the project's code is now, as far as git can say. */
function codeNow(d: AuditDeps) {
  const repos = namedRepos(d.repos());
  /** One fetch for each repository, however many of its parts are asked about. */
  const bases = new Map<string, ReturnType<typeof baseOf>>();
  const treesIn = async (
    repo: Repo,
    folders: string[],
  ): Promise<Record<string, string> | null> => {
    try {
      if (!bases.has(repo.name))
        bases.set(
          repo.name,
          d.baseBranch(repo).then((b) => baseOf(d.git, repo.path, b)),
        );
      const base = await bases.get(repo.name);
      return base ? await treesOf(d.git, repo.path, base.sha, folders) : null;
    } catch {
      return null;
    }
  };
  return {
    repos,
    /** The trees of a part's folders: `gone` when none is there or the project has no such repository, null when git failed. */
    async treesOfPart(
      p: AuditPart,
    ): Promise<Record<string, string> | 'gone' | null> {
      const repo = repos.find((r) => r.name === p.repo);
      if (!repo) return 'gone';
      const trees = await treesIn(repo, p.folders);
      return trees && allGone(trees) ? 'gone' : trees;
    },
    /** The tree of a whole repository; null when git failed. */
    rootOf: async (repo: Repo): Promise<string | null> =>
      (await treesIn(repo, ['']))?.[''] ?? null,
  };
}

/** Whether what was seen at `at` may still stand. Dated ahead, by a clock that was wrong, it says nothing of its age. */
const isRecent = (at: string, now: number): boolean =>
  Date.parse(at) <= now && now - Date.parse(at) < AGAIN_AFTER_MS;

/**
 * Whether the plan there is would be made again from the same: no repository came, went or changed, and no page of the
 * brain. A repository that cannot be read is no change, as its parts are not looked at either.
 */
async function isPlanGood(
  d: AuditDeps,
  a: Audit,
  code: ReturnType<typeof codeNow>,
): Promise<boolean> {
  const { basis } = a;
  if (a.plannedAt === null || !basis || !isRecent(basis.at, d.now()))
    return false;
  if (basis.pages !== oneMark(await allPageMarks(d.brainDir))) return false;
  const names = code.repos.map((r) => r.name);
  if (!Object.keys(basis.trees).every((name) => names.includes(name)))
    return false;
  for (const repo of code.repos) {
    const root = await code.rootOf(repo);
    if (root !== null && root !== basis.trees[repo.name]) return false;
  }
  return true;
}

/**
 * What the auditor is to do now: make the plan, or look at one part; null when nothing is due. Parts there is nothing
 * to look at in are passed over on the way, and a round that is over is followed by one with the same plan while
 * nothing changed. `byHand`: a person asked, so neither the date nor "nothing changed" holds.
 * `skip`: what failed just now, by its key. The auditor waits for it, for a model that fails at every part must not go
 * through all of them in a row; by hand the next part goes first.
 */
export async function lookAudit(
  d: AuditDeps,
  o: {
    project: string;
    byHand: boolean;
    skip?: (itemId: number) => boolean;
  },
): Promise<BotFound | null> {
  const now = d.now();
  const skipped = (n: number) => o.skip?.(auditKey(n)) ?? false;
  const found = (n: number): BotFound => ({
    itemId: auditKey(n),
    takeOver: false,
  });
  const before = await d.audit.read(o.project);
  if (!o.byHand && dueAt(before, now) > now) return null;
  let a = await reopened(d, o.project, before);
  const code = codeNow(d);
  const plan = () => (skipped(PLAN_PART) ? null : found(PLAN_PART));
  if (isPlanNext(a, o.byHand)) {
    if (o.byHand || !(await isPlanGood(d, a, code))) return plan();
    a = await d.audit.change(o.project, (current) =>
      isPlanNext(current, false) ? nextRound(current) : current,
    );
  }

  const open = nextParts(a, now);
  if (!o.byHand && open.some((p) => skipped(p.n))) return null;

  const unchanged = async (p: AuditPart, trees: Record<string, string>) =>
    p.look !== undefined &&
    !hasMore(a, p) &&
    isRecent(p.look.at, now) &&
    same(p.look.trees, trees) &&
    same(p.look.pages, await pageMarks(d.brainDir, Object.keys(p.look.pages)));

  const passed = new Map<number, Passed>();
  const unread: AuditPart[] = [];
  let next: AuditPart | null = null;
  for (const p of open) {
    if (skipped(p.n)) continue;
    const trees = await code.treesOfPart(p);
    if (trees === 'gone') passed.set(p.n, 'missing');
    else if (!trees) unread.push(p);
    else if (!o.byHand && (await unchanged(p, trees)))
      passed.set(p.n, 'unchanged');
    else {
      next = p;
      break;
    }
  }
  // By hand one keeps its turn the first time: the person can ask again at once.
  const later = unread.filter((p) => !o.byHand || p.unread);
  if (passed.size > 0 || later.length > 0 || (!next && !o.byHand)) {
    const passedBy = await d.audit.change(o.project, (current) => {
      let after = current;
      for (const [n, why] of passed) after = passOver(after, n, why);
      for (const { n } of later) after = readLater(after, n);
      // Nothing to look at now: not again before the next moment. By hand the plan follows.
      return o.byHand || next || nextParts(after, now).some((p) => !p.unread)
        ? after
        : waitFrom(after, new Date(now).toISOString());
    });
    if (!next && o.byHand && isPlanNext(passedBy, true)) return plan();
  }
  const waits = unread.find((p) => !later.includes(p));
  if (!next && waits)
    throw new Error(
      `Git could not read the code of “${waits.name}” just now. Try again later.`,
    );
  return next && found(next.n);
}
