import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  auditKey,
  hasMore,
  holds,
  mergePlan,
  partOf,
  PLAN_PART,
  type Audit,
  type AuditPart,
  type Finding,
  type FreshPart,
} from '../../../shared/botAudit';
import type { GitClient } from '../../services/GitClient';
import { BotWentQuiet } from '../opencodeBot';
import {
  ItemFailure,
  RepositoryUnread,
  runBot,
  type BotJob,
  type BotPath,
  type BotResult,
  type RunDeps,
} from '../run/driver';
import type { Lock } from '../run/lock';
import type { createAuditStore } from './AuditStore';
import { allGone, passOver, readLater, waitFrom, withPart } from './look';
import { namedRepos, type AuditFolder } from './prepare';
import { lookPrompt, planPrompt, secondPrompt } from './prompts';
import {
  checkLook,
  checkPlan,
  checkSecond,
  type Known,
  type NewFinding,
} from './report';
import { allPageMarks, oneMark, treesOf, uncovered } from './trees';

export { lookAudit, whyNoLook } from './look';

/**
 * The Security auditor: it makes a plan of a project's parts, then looks at one part a run. What is next is
 * `lookAudit`'s; a run is the driver's (`run/driver.ts`), on one of two paths:
 *
 *   plan  the agent names the parts; they go over the old plan and start the next round
 *   look  the agent reads one part; a second one tries to prove each new finding wrong; what stands is kept
 *
 * All a run comes to is written in one change of the audit, over what is there by then: a person may have answered a
 * finding or left a part out while it ran. What a finding says goes nowhere else, not into the run's record either.
 */

/** How long each call may take. The longest on real models took 4 minutes (2026-12-28); a slow day takes more. */
export const AUDIT_TIMEOUT_MS = 15 * 60_000;
/** After this many failures a part is passed over for the round, and a plan waits for the next moment. */
const FAILURES_MAX = 2;

export type AuditDeps = RunDeps & {
  audit: ReturnType<typeof createAuditStore>;
  git: GitClient;
  brainDir: string;
  repos: () => { name: string; path: string }[];
  baseBranch: (repo: { path: string }) => Promise<string>;
  /** Makes the run folder (bound to the project's brain and repos). */
  prepare: (o: {
    texts: string[];
    /** Pages of the brain that are not to count. */
    without?: string[];
    signal: AbortSignal;
  }) => Promise<AuditFolder>;
};

/** Never throws: how the run ended stands, and the next run empties the folder too. */
async function emptied(dir: string): Promise<void> {
  try {
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 });
    await fsp.mkdir(dir, { recursive: true });
  } catch {
    // Such as a file another program holds.
  }
}

const iso = (ms: number) => new Date(ms).toISOString();

/** Only one computer runs a project's auditor, so there is nobody to claim against. */
const localLock = (
  failed: (count: number) => Promise<unknown>,
): Lock<unknown> => ({
  jitterMs: 0,
  claim: async () => ({
    release: async () => undefined,
    failed: async (count) => {
      // Never throws, as the driver asks: a count that is lost costs one more try.
      await failed(count).catch(() => undefined);
    },
  }),
});

/** The report of any of the three calls: the driver asks the same question of each. */
const isReport = (r: Record<string, unknown>) =>
  'parts' in r || 'findings' in r || 'checks' in r;

const useful = <T extends object>(checked: T | { failed: string }): T => {
  if ('failed' in checked)
    throw new ItemFailure(`The bot handed back ${checked.failed}`);
  return checked;
};

const droppedNote = (dropped: number): string[] =>
  dropped > 0
    ? [
        `${dropped} ${dropped === 1 ? 'line was left out: it' : 'lines were left out: they'} pointed at something that is not there, or at a part that is left out`,
      ]
    : [];

const takenNote = (taken: number): string[] =>
  taken > 0
    ? [
        taken === 1
          ? '1 finding was taken for one that is already known'
          : `${taken} findings were taken for ones that are already known`,
      ]
    : [];

/** What the agent plans from, marked: a change made while it reads counts as one made after. */
type PlanFolder = AuditFolder & { basis: NonNullable<Audit['basis']> };
type PlanMade = {
  notes: string[];
  basis: NonNullable<Audit['basis']>;
  parts: FreshPart[];
  /** The project's repositories the plan was made without. */
  unread: string[];
  uncovered: Audit['uncovered'];
};

function planPath(
  d: AuditDeps,
  project: string,
): BotPath<{ before: AuditPart[] }, PlanFolder, PlanMade> {
  return {
    find: async () => ({ before: (await d.audit.read(project)).parts }),
    gone: 'There is no plan to make',
    lock: localLock(async (count) => {
      // Else a plan that always fails would be tried every hour, at a cost.
      if (count >= FAILURES_MAX)
        await d.audit.change(project, (a) => waitFrom(a, iso(d.now())));
    }),
    about: () => ({ title: 'The plan' }),
    async prepare(_target, job) {
      const at = iso(d.now());
      const pages = oneMark(await allPageMarks(d.brainDir));
      const folder = await d.prepare({ texts: [], signal: job.signal });
      if (!folder.repos.length)
        throw new RepositoryUnread(
          'No repository of this project could be read on this computer',
        );
      const trees: Record<string, string> = {};
      for (const { name, path: repo } of namedRepos(d.repos()))
        if (folder.repos.includes(name))
          // Without it the repository counts as changed: the plan is made once more, no worse.
          await treesOf(d.git, repo, folder.commits[name], ['']).then(
            (tree) => (trees[name] = tree['']),
            () => undefined,
          );
      return { folder: { ...folder, basis: { at, trees, pages } } };
    },
    prompt: (folder, { before }) =>
      planPrompt({
        out: folder.out,
        repos: folder.repos,
        brain: folder.brain,
        before,
      }),
    isReport,
    timeoutMs: AUDIT_TIMEOUT_MS,
    async decide(report, folder, _target, job) {
      const { parts, dropped } = useful(checkPlan(report, folder));
      const notes = droppedNote(dropped);
      const now = await d.audit.read(project);
      const repos = namedRepos(d.repos());
      const read = repos
        .filter((r) => folder.repos.includes(r.name))
        .map((r) => ({ ...r, commit: folder.commits[r.name] }));
      const unread = repos
        .map((r) => r.name)
        .filter((name) => !folder.repos.includes(name));
      // By the project's own name for each, as the other notes do.
      const kept = d
        .repos()
        .filter(
          (_, i) =>
            unread.includes(repos[i].name) &&
            now.parts.some((p) => p.repo === repos[i].name),
        )
        .map((r) => r.name);
      if (kept.length)
        notes.push(
          `The parts of ${kept.join(', ')} were kept as they were: ${kept.length === 1 ? 'it' : 'they'} could not be read`,
        );
      // With the parts left out, which cover too. Nice to know: the plan is good without it.
      const rest = await uncovered(
        d.git,
        read,
        mergePlan(now, parts, iso(d.now()), unread).parts,
        job.signal,
      ).catch(() => {
        notes.push('The code that no part covers could not be listed');
        return [];
      });
      return {
        notes,
        basis: folder.basis,
        parts,
        unread,
        uncovered: rest,
      };
    },
    record: () => ({ audit: { part: null, found: 0, gone: 0 } }),
    // `lastAt` stays, so the first look follows at once. One dated ahead goes: the plan would not count as new, and
    // with nothing to look at in it be made again and again.
    async post(_target, made) {
      const at = iso(d.now());
      await d.audit.change(project, (a) => ({
        ...mergePlan(a, made.parts, at, made.unread),
        lastAt:
          a.lastAt !== null && Date.parse(a.lastAt) > Date.parse(at)
            ? null
            : a.lastAt,
        uncovered: made.uncovered,
        basis: made.basis,
      }));
      return {};
    },
  };
}

type Target = {
  part: AuditPart;
  /**
   * What the agent is asked about: the open and fine findings of this part, and those of its repository in a file no
   * part covers, which nobody else would ask about.
   */
  known: Finding[];
  /** The project's other findings that are open or fine: the agent is told of them. */
  elsewhere: Finding[];
  /** Folders beneath this part's that a person left out. */
  leftOut: string[];
  /** Whether a place is in any part a person left out. */
  isLeftOut: (at: { repo: string; file: string }) => boolean;
  /**
   * The decisions of findings that are open again. Their pages still say that it is on purpose, which would be a reason
   * to call the finding gone, so the agent does not get them.
   */
  overruled: string[];
};
/** Each page of the brain by `pageKey`: its own name, and the mark of its text. */
type Marks = Map<string, [page: string, mark: string]>;
/** The code and the brain as the agent got them: a change made while it reads is seen the next time. */
type LookFolder = AuditFolder & { trees: Record<string, string>; marks: Marks };
type Looked = {
  findings: NewFinding[];
  known: Known[];
  pages: string[];
  more: boolean;
  trees: Record<string, string>;
  marks: Marks;
};
/** `looked` is null when the part's code was not there; `isGone` then says that git told so, and did not just fail. */
type LookMade = {
  part: string;
  notes: string[];
  looked: Looked | null;
  isGone?: boolean;
};

/** An agent may write a page's name in another case, or with a `//`; some disks open it all the same. */
const pageKey = (page: string) => path.posix.normalize(page).toLowerCase();

async function marksOf(brainDir: string): Promise<Marks> {
  const marks = await allPageMarks(brainDir);
  return new Map(Object.entries(marks).map((m) => [pageKey(m[0]), m]));
}

/** The pages a look rests on, with their marks. Not the index: nearly every change of the brain changes it. */
const restedOn = ({ pages, marks }: Looked) =>
  Object.fromEntries(
    pages
      .filter((p) => pageKey(p) !== 'index.md')
      // No mark: the page came while the folder was made, and counts as changed the next time.
      .map((p) => marks.get(pageKey(p)) ?? [p, '']),
  );

/** A known finding after what the look said of it. */
function answered(f: Finding, said: Known, at: string): Finding {
  if (!said.still) return { ...f, state: 'gone', gone: { why: said.why, at } };
  const seen = { ...f, line: said.line ?? f.line, seenAt: at };
  return f.state === 'fine' && said.fits === false
    ? { ...seen, state: 'open', reopened: said.why }
    : seen;
}

/** The audit as it is now, with what a look came to. `known`: the findings as the agent got them. */
function afterLook(
  a: Audit,
  n: number,
  o: { looked: Looked; known: Finding[]; found: Finding[]; at: string },
): Audit {
  const { looked, at } = o;
  const findings = a.findings.map((f) => {
    const was = o.known.find((k) => k.id === f.id);
    const said = looked.known.find((k) => k.id === f.id);
    // Not another part's, which its own look answers for; and where a person answered since, theirs stands.
    const asRead = was?.state === f.state && was.fine?.at === f.fine?.at;
    return said && asRead ? answered(f, said, at) : f;
  });
  const after = withPart(a, n, (p) => {
    const next: AuditPart = {
      ...p,
      look: {
        at,
        round: a.round,
        trees: looked.trees,
        pages: restedOn(looked),
        more: looked.more,
      },
      ...(hasMore(a, p) ? { againIn: a.round } : {}),
    };
    delete next.failures;
    delete next.unread;
    return next;
  });
  return { ...waitFrom(after, at), findings: [...findings, ...o.found] };
}

function lookPath(
  d: AuditDeps,
  project: string,
  n: number,
): BotPath<Target, LookFolder, LookMade> {
  return {
    async find() {
      const a = await d.audit.read(project);
      const part = a.parts.find((p) => p.n === n && !p.leftOut);
      if (!part) return null;
      const isKnown = (f: Finding) => {
        const of = partOf(a, f);
        return f.state !== 'gone' && (of ? of.n === n : f.repo === part.repo);
      };
      return {
        part,
        known: a.findings.filter(isKnown),
        elsewhere: a.findings.filter((f) => f.state !== 'gone' && !isKnown(f)),
        leftOut: a.parts
          .filter((p) => p.leftOut && p.repo === part.repo)
          .flatMap((p) => p.folders)
          .filter((folder) => part.folders.some((own) => holds(own, folder))),
        isLeftOut: (at) => partOf(a, at)?.leftOut === true,
        overruled: a.findings.flatMap((f) =>
          f.state === 'open' && f.fine?.decision ? [f.fine.decision] : [],
        ),
      };
    },
    gone: 'The part is gone',
    // Counted in the audit: the driver's own count goes on into the next round.
    lock: localLock(() =>
      d.audit.change(project, (a) => {
        const failures = (a.parts.find((p) => p.n === n)?.failures ?? 0) + 1;
        const counted = withPart(a, n, (p) => ({ ...p, failures }));
        // The next part waits its time too: with a model that fails at all of them, each would cost two tries.
        return failures >= FAILURES_MAX
          ? waitFrom(passOver(counted, n, 'failed'), iso(d.now()))
          : counted;
      }),
    ),
    about: ({ part }) => ({ title: part.name }),
    async prepare({ part, overruled }, job) {
      // Before the pages are copied: one rewritten in between must not pass for the one that was read.
      const marks = await marksOf(d.brainDir);
      const folder = await d.prepare({
        texts: [part.name, [part.why, ...part.folders].join('\n')],
        without: overruled,
        signal: job.signal,
      });
      const repo = namedRepos(d.repos()).find((r) => r.name === part.repo);
      const trees =
        repo && folder.repos.includes(part.repo)
          ? await treesOf(
              d.git,
              repo.path,
              folder.commits[part.repo],
              part.folders,
            ).catch(() => null)
          : null;
      if (!trees || allGone(trees)) {
        const isGone = !repo || trees !== null;
        return {
          made: {
            part: part.name,
            notes: [
              ...folder.notes,
              isGone || part.unread
                ? 'This part was passed over: its code could not be read on this computer'
                : 'The code of this part could not be read on this computer. It is tried once more, and then passed over for this round',
            ],
            looked: null,
            isGone,
          },
        };
      }
      return {
        folder: {
          ...folder,
          notes: marks.size
            ? folder.notes
            : [
                ...folder.notes,
                'The brain has no pages, so only general checks were done',
              ],
          trees,
          marks,
        },
      };
    },
    prompt: (folder, { part, known, elsewhere, leftOut }, job) =>
      lookPrompt({
        job: job.bot.job,
        out: folder.out,
        part,
        repos: folder.repos,
        brain: folder.brain,
        known,
        elsewhere,
        leftOut,
      }),
    isReport,
    timeoutMs: AUDIT_TIMEOUT_MS,
    async decide(report, folder, { part, known, elsewhere, isLeftOut }) {
      // No open one may be kept a second time; near a fine one there may be another weakness.
      const others = elsewhere.filter((f) => f.state === 'open');
      const { dropped, taken, ...look } = useful(
        checkLook(report, folder, known, others, isLeftOut),
      );
      return {
        part: part.name,
        notes: [...droppedNote(dropped), ...takenNote(taken)],
        looked: {
          ...look,
          trees: folder.trees,
          marks: folder.marks,
        },
      };
    },
    second: {
      prompt: ({ looked }, folder) =>
        looked?.findings.length
          ? secondPrompt({
              out: folder.out,
              repos: folder.repos,
              brain: folder.brain,
              findings: looked.findings,
            })
          : null,
      decide(report, made) {
        const { looked } = made;
        if (!looked) return made;
        const { stands } = useful(checkSecond(report, looked.findings.length));
        return {
          ...made,
          looked: {
            ...looked,
            findings: looked.findings.filter((_, i) => stands[i]),
          },
        };
      },
    },
    record: ({ part, looked }) => ({
      audit: {
        part,
        found: looked?.findings.length ?? 0,
        // Counted by the post: a person may have answered one since.
        gone: 0,
      },
    }),
    async post({ part, known }, { looked, isGone }) {
      const at = iso(d.now());
      const found = (looked?.findings ?? []).map((f): Finding => ({
        ...f,
        id: d.newId(),
        state: 'open',
        foundAt: at,
        seenAt: at,
      }));
      const goneIn = (a: Audit) =>
        a.findings.filter((f) => f.state === 'gone').length;
      let gone = 0;
      await d.audit.change(project, (a) => {
        if (!looked)
          return isGone || part.unread
            ? passOver(a, n, 'missing')
            : waitFrom(readLater(a, n), at);
        const after = afterLook(a, n, { looked, known, found, at });
        gone = goneIn(after) - goneIn(a);
        return after;
      });
      return {
        record: { audit: { part: part.name, found: found.length, gone } },
      };
    },
  };
}

/**
 * One run: the plan, or a look at the part whose key `job.itemId` is. What the agent wrote is taken off the disk when
 * the run ends, however it ends: it is in the audit then, and without its secrets in the run's log, which has its copy
 * by the time each call returns (`projectCalls`).
 */
export async function auditItem(d: AuditDeps, job: BotJob): Promise<BotResult> {
  let out: string | null = null;
  const own: AuditDeps = {
    ...d,
    // The part's failure, as a call that ran out of time is: the model is shared, and the other bots would stop too.
    call: (o) =>
      d.call(o).catch((e: unknown) => {
        throw e instanceof BotWentQuiet ? new ItemFailure(e.reason) : e;
      }),
    prepare: async (o) => {
      const folder = await d.prepare(o);
      out = folder.out;
      return folder;
    },
  };
  try {
    return job.itemId === auditKey(PLAN_PART)
      ? await runBot(own, planPath(own, job.project), job)
      : // A part's key is its number below zero.
        await runBot(own, lookPath(own, job.project, -job.itemId), job);
  } finally {
    if (out !== null) await emptied(out);
  }
}
