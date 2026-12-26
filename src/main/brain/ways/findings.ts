/**
 * What Shellie's own reviewer sent back in the builds of a project, for the weekly look at the ways: when it asks for the
 * same thing in one work item after another, the builder lacks a way of working. The words stay on this computer: only
 * a way in general words is proposed, and only when it rests on two work items or more.
 */
import { answeredFindings, type Build } from '../../../shared/botBuild';
import { clip, oneLine } from '../../../shared/text';
import { DAY_MS, WAY_LIMITS } from '../../../shared/ways';
import type { DigestLine } from '../../sessions/workDigest';
import {
  fieldsOf,
  listOf,
  noneDropped,
  reviewAnswer,
  wholeNumber,
  type Dropped,
  type DropReason,
  type LearnedWay,
} from './waysAnswer';

export type AskedFinding = {
  /** Unique over all builds. */
  key: string;
  /** The work item it was found in (`workKey`), and its title. */
  work: string;
  title: string;
  /** What goes wrong, with the file when it has one. */
  text: string;
};

/** So long back, so many in all and so many of one work item: the newest builds first. */
const DAYS = 90;
const MAX = 40;
const PER_WORK = 6;
const TEXT = 300;

/**
 * The findings the builder had to follow, about the code: a criterion that is not met is about that one item, and
 * what the builder answered with a reason is not settled. `builds`: the newest first. `workOf`: null for a build of
 * another brain.
 */
export function findingsOf(
  builds: readonly Build[],
  workOf: (build: Build) => string | null,
  now: Date,
): AskedFinding[] {
  const since = now.getTime() - DAYS * DAY_MS;
  const perWork = new Map<string, number>();
  const found: AskedFinding[] = [];
  for (const b of builds) {
    const reviews = b.rounds.flatMap((r) => r.review?.findings ?? []);
    if (!reviews.length || Date.parse(b.startedAt) < since) continue;
    const work = workOf(b);
    if (work === null) continue;
    const answered = new Set(
      answeredFindings(b.rounds).map((a) => a.finding.id),
    );
    for (const f of reviews) {
      if (f.kind !== 'must-fix' || f.criterion !== null || answered.has(f.id))
        continue;
      const n = perWork.get(work) ?? 0;
      if (n >= PER_WORK) break;
      perWork.set(work, n + 1);
      found.push({
        key: `${b.id}/${f.id}`,
        work,
        title: b.item.title,
        text: f.file ? `${f.says} (on ${f.file})` : f.says,
      });
      if (found.length === MAX) return found;
    }
  }
  return found;
}

/** The findings as the agent is shown them, with the one each line is of. */
export type ShownFindings = {
  text: string;
  lines: DigestLine[];
  of: ReadonlyMap<number, AskedFinding>;
};

/** Null when they are of fewer than two work items: nothing can have come back then. */
export function shownFindings(
  findings: readonly AskedFinding[],
  mask: (text: string) => string,
): ShownFindings | null {
  const works = [...new Set(findings.map((f) => f.work))];
  if (works.length < 2) return null;
  const lines = findings.map((f, i): DigestLine => ({
    n: i + 1,
    who: 'Reviewer',
    text: clip(oneLine(mask(f.text)), TEXT),
  }));
  return {
    text: lines
      .map(
        (l, i) =>
          `[${l.n}] **Reviewer** of work item ${works.indexOf(findings[i].work) + 1}: ${l.text}`,
      )
      .join('\n'),
    lines,
    of: new Map(findings.map((f, i) => [i + 1, f])),
  };
}

export type AskedWay = {
  way: LearnedWay;
  /** The work items whose review asked for it, each once. */
  works: { work: string; title: string }[];
  /** The findings it rests on (`AskedFinding.key`). */
  keys: string[];
};

/**
 * The new ways an answer gives on them. As of a colleague's review (`reviewAnswer`), and at least one of its steps rests
 * on findings of two work items: Shellie counts that itself.
 */
export function findingsAnswer(
  raw: unknown,
  shown: ShownFindings,
  notWanted: readonly string[],
): { ways: AskedWay[]; dropped: Dropped } {
  const dropped = noneDropped();
  const ways: AskedWay[] = [];
  const judged = (entry: unknown) =>
    reviewAnswer(
      { ways: [{ ...fieldsOf(entry), known: null }] },
      { known: new Map(), lines: shown.lines, notWanted },
    );
  const foundBy = (step: unknown): AskedFinding[] =>
    listOf(fieldsOf(step).lines).flatMap(
      (n) => shown.of.get(wholeNumber(n) ?? 0) ?? [],
    );
  for (const entry of listOf(fieldsOf(raw).ways)) {
    if (ways.length === WAY_LIMITS.asked) {
      dropped.limits += 1;
      continue;
    }
    const read = judged(entry);
    if (!read) continue;
    for (const why of Object.keys(dropped) as DropReason[])
      dropped[why] += read.dropped[why];
    const way = read.ways.at(0);
    if (!way) continue;
    const steps = listOf(fieldsOf(entry).steps);
    const isTwice = (step: unknown) =>
      new Set(foundBy(step).map((f) => f.work)).size > 1 &&
      !!judged({ ...fieldsOf(entry), steps: [step] })?.ways.length;
    if (!steps.some(isTwice)) {
      dropped.noBacking += 1;
      continue;
    }
    const all = steps.flatMap(foundBy);
    ways.push({
      way,
      works: [
        ...new Map(
          all.map(({ work, title }) => [work, { work, title }]),
        ).values(),
      ],
      keys: [...new Set(all.map((f) => f.key))],
    });
  }
  return { ways, dropped };
}
