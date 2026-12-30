import { clipWords, oneLine } from './text';

/**
 * The Security auditor's runs. A run's `itemId` is a key of its own, below zero: pull requests and builds take the
 * high numbers (`isPrKey`, `isBuildKey`), and no item has a number below one.
 */

/** The part number the run that makes the plan goes under. */
export const PLAN_PART = 1_000_000;
export const auditKey = (part: number): number => -part;
export const isAuditKey = (n: number): boolean => n < 0;

export type Weight = 'high' | 'normal' | 'low';
export type Every = 'day' | 'week' | 'month';

export type AuditPart = {
  n: number;
  name: string;
  repo: string;
  weight: Weight;
  why: string;
  /** `''` is the whole repository. */
  folders: string[];
  byPerson?: Weight;
  leftOut?: true;
  look?: {
    at: string;
    round: number;
    trees: Record<string, string>;
    pages: Record<string, string>;
    more: boolean;
  };
  passed?: { round: number; why: 'unchanged' | 'failed' | 'missing' };
  failures?: number;
  /** The round it came back in for more than 5 findings. */
  againIn?: number;
  /** Git could not read its code when its turn came: it gets one more try before it is passed over. */
  unread?: true;
};

/** A part as a new plan gives it: nothing is known of it yet. */
export type FreshPart = Pick<
  AuditPart,
  'name' | 'repo' | 'folders' | 'weight' | 'why'
>;

export type Finding = {
  id: string;
  title: string;
  severity: 'high' | 'medium' | 'low';
  repo: string;
  file: string;
  line: number;
  wrong: string;
  fix: string;
  page?: string;
  state: 'open' | 'fine' | 'gone';
  foundAt: string;
  seenAt: string;
  fine?: { reason: string; decision: string | null; at: string };
  /** Why it is open again. */
  reopened?: string;
  gone?: { why: string; at: string };
  /** The work item a person made of it. The finding stays open until a look no longer sees it. */
  item?: FindingItem;
};

/** `repo`: where a GitHub issue is, null on Azure DevOps. */
export type FindingItem = {
  id: number;
  repo: string | null;
  url: string;
  at: string;
};

/** An open finding that waits for a person: nobody decided on it, or it opened again after they did. */
export const isUndecided = (f: Finding): boolean =>
  f.state === 'open' && (!f.item || f.reopened !== undefined);

export type Audit = {
  format: 1;
  every: Every;
  round: number;
  plannedAt: string | null;
  lastAt: string | null;
  parts: AuditPart[];
  uncovered: { repo: string; folder: string; files: number }[];
  findings: Finding[];
  /** What the last plan was made from: each repository's tree and one mark for all pages of the brain, and when. */
  basis?: { at: string; trees: Record<string, string>; pages: string };
  /** The highest part number ever given: a part that went takes its number with it, and runs are kept by number. */
  numbered?: number;
};

export const emptyAudit = (): Audit => ({
  format: 1,
  every: 'week',
  round: 0,
  plannedAt: null,
  lastAt: null,
  parts: [],
  uncovered: [],
  findings: [],
});

export const weightOf = (p: AuditPart): Weight => p.byPerson ?? p.weight;

const passedOver = (a: Audit, p: AuditPart) => p.passed?.round === a.round;
/** Whether the part was looked at in this round. */
export const lookedAt = (a: Audit, p: AuditPart) => p.look?.round === a.round;

/** A part that had more to find, and has not come back for it in this round. */
export const hasMore = (a: Audit, p: AuditPart) =>
  p.look?.more === true && p.againIn !== a.round;

/** A round waits for a part to come back for more. */
export function isRoundOver(a: Audit): boolean {
  return a.parts.every(
    (p) => p.leftOut || passedOver(a, p) || (lookedAt(a, p) && !hasMore(a, p)),
  );
}

/** A date further ahead than this came from a clock that was wrong, not from one a little off or another time zone. */
const AHEAD_MAX_MS = 24 * 3_600_000;

const DAYS: Record<Every, number> = { day: 1, week: 7, month: 30 };

/** Midnight of this computer that begins the day `days` after `ms`: a calendar day, not 24 hours. */
const midnight = (ms: number, days = 0): number => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
};

/** A plan nothing was looked at since: its first look need not wait. */
export const isPlanNew = (a: Audit): boolean =>
  a.plannedAt !== null &&
  (a.lastAt === null || Date.parse(a.plannedAt) > Date.parse(a.lastAt));

/**
 * When the next look is due, in epoch ms; `now` or earlier means it is due. Missed periods do not pile up. A round
 * that is over waits too: else a plan with every part left out or missing would be made again and again, at a cost.
 */
export function dueAt(a: Audit, now: number): number {
  if (a.lastAt === null || isPlanNew(a)) return now;
  // A clock set back must not put the next look off.
  const at = Date.parse(a.lastAt);
  if (at - now > AHEAD_MAX_MS) return now;
  const last = Math.min(at, now);
  // A plan that could not be made is tried again the next day.
  if (a.plannedAt === null) return midnight(last, 1);
  // The first round goes a day at a time, so that all of the code has been seen soon.
  return midnight(last, a.round === 1 ? 1 : DAYS[a.every]);
}

const RANK: Record<Weight, number> = { high: 0, normal: 1, low: 2 };

/** How long a part has waited: whole days, a high part's twice, one never looked at before all. */
function waited(p: AuditPart, now: number): number {
  if (!p.look) return Infinity;
  // Rounded: the day the clocks change is not 24 hours long.
  const days = Math.round(
    (midnight(now) - midnight(Date.parse(p.look.at))) / 86_400_000,
  );
  // A look dated in the future, by a clock that was wrong, counts as one of just now.
  const past = Math.max(0, days);
  return weightOf(p) === 'high' ? past * 2 : past;
}

/** The parts to look at, best first; equals keep the order of the plan. */
export function nextParts(a: Audit, now: number): AuditPart[] {
  const first = a.round === 1;
  return a.parts
    .filter(
      (p) =>
        !p.leftOut &&
        !passedOver(a, p) &&
        (!first || !lookedAt(a, p) || hasMore(a, p)),
    )
    .sort((x, y) => {
      const more = Number(hasMore(a, y)) - Number(hasMore(a, x));
      if (more) return more;
      if (first) return RANK[weightOf(x)] - RANK[weightOf(y)];
      const [dx, dy] = [waited(x, now), waited(y, now)];
      return dx === dy ? 0 : dy > dx ? 1 : -1;
    });
}

/** Whether `folder` holds `file`, on whole path segments; both use `/`. */
export const holds = (folder: string, file: string) =>
  folder === '' || file === folder || file.startsWith(`${folder}/`);

/** The part a finding's file belongs to: the one with the longest folder that holds it. */
export function partOf(
  a: Audit,
  f: { repo: string; file: string },
): AuditPart | null {
  let best: AuditPart | null = null;
  let length = -1;
  for (const p of a.parts) {
    if (p.repo !== f.repo) continue;
    for (const folder of p.folders) {
      if (folder.length > length && holds(folder, f.file)) {
        best = p;
        length = folder.length;
      }
    }
  }
  return best;
}

/** A part as it goes into a new plan: what belonged to the round that ended goes. */
function carried(p: AuditPart): AuditPart {
  const kept = { ...p };
  delete kept.passed;
  delete kept.failures;
  delete kept.againIn;
  delete kept.unread;
  return kept;
}

/** The next round with the plan there is: nothing that it was made from changed. */
export const nextRound = (a: Audit): Audit => ({
  ...a,
  round: a.round + 1,
  parts: a.parts.map(carried),
});

/**
 * A new plan over the old one, which starts the next round. A person's "left out" belongs to folders, not to a
 * plan's grouping: such a part stays as it was, and its folders, and those beneath them, are taken out of the fresh
 * parts, so that regrouping neither leaves other code out nor brings this code back. What is known of the other old
 * parts goes to the fresh part with the same name, or else the one that shares the most folders. The parts of a
 * repository in `unread` stay as they were: it is the project's, but the plan was made without it.
 */
export function mergePlan(
  a: Audit,
  fresh: FreshPart[],
  at: string,
  unread: string[] = [],
): Audit {
  const left = a.parts.filter((p) => p.leftOut);
  const unseen = a.parts.filter((p) => !p.leftOut && unread.includes(p.repo));
  const kept = fresh.flatMap((f) => {
    const folders = f.folders.filter(
      (folder) =>
        !left.some(
          (l) => l.repo === f.repo && l.folders.some((o) => holds(o, folder)),
        ),
    );
    return folders.length ? [{ ...f, folders }] : [];
  });

  const free = new Set(
    a.parts.filter((p) => !p.leftOut && !unseen.includes(p)),
  );
  const olds: (AuditPart | undefined)[] = [];
  const take = (i: number, old: AuditPart | undefined) => {
    if (!old) return;
    olds[i] = old;
    free.delete(old);
  };
  // Every name before any folder, so that a split part's folders do not take what another part's name claims.
  kept.forEach((f, i) =>
    take(
      i,
      [...free].find((o) => o.repo === f.repo && o.name === f.name),
    ),
  );
  kept.forEach((f, i) => {
    if (olds[i]) return;
    const shared = (o: AuditPart) =>
      o.repo === f.repo
        ? o.folders.filter((folder) => f.folders.includes(folder)).length
        : 0;
    // The sort keeps the order of the plan between equals.
    const [best] = [...free].sort((x, y) => shared(y) - shared(x));
    if (best && shared(best)) take(i, best);
  });

  let numbered = Math.max(a.numbered ?? 0, ...a.parts.map((p) => p.n));
  const parts = kept.map((f, i): AuditPart => {
    const old = olds[i];
    return { ...(old && carried(old)), ...f, n: old?.n ?? ++numbered };
  });
  parts.push(...[...unseen, ...left].map(carried));
  return { ...a, round: a.round + 1, plannedAt: at, parts, numbered };
}

export const SERIOUS: Record<Finding['severity'], string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};
/** What a finding says without its title, and nothing of its history or of the brain. */
const findingBody = (f: Finding): string =>
  [
    `How serious: ${SERIOUS[f.severity]}`,
    `Where: ${f.repo}, ${f.file}:${f.line}`,
    '',
    `What could go wrong: ${f.wrong}`,
    '',
    `How to fix it: ${f.fix}`,
  ].join('\n');
/** A finding as a person passes it on. */
export const findingText = (f: Finding): string =>
  `${f.title}\n${findingBody(f)}`;

/** The most both trackers take for a title. */
export const ITEM_TITLE_MAX = 255;
export const ITEM_TEXT_MAX = 5000;
/** A finding as a work item, before a person changes it. */
export const itemDraft = (f: Finding): { title: string; text: string } => ({
  title: clipWords(oneLine(f.title), ITEM_TITLE_MAX),
  text: `${findingBody(f)}\n\nFound by the Security auditor in Shellie.`,
});

/** A field of a new work item beside its title and text. `values`: what it can be, empty when anything can be typed. */
export type ItemField = {
  id: string;
  name: string;
  /** The project always asks for it and fills nothing in by itself. */
  required: boolean;
  values: string[];
};
export const ITEM_FIELD_MAX = 255;
/** The fields a tracker's refusal is about: a project can ask for one only in some cases, which the field does not say. */
export const refusedFields = (why: string, fields: ItemField[]): ItemField[] =>
  fields.filter((f) => why.includes(`Rule Error for field ${f.name}.`));

/** Types that hold other work or are no work on code. */
const NO_FIX =
  /^(epic|feature|initiative|impediment|test |shared |code review|feedback )/i;
/** The types a fix can be, and the one it is unless a person says otherwise: a bug where there is one. */
export function fixTypes(all: string[]): { types: string[]; type: string } {
  const fit = all.filter((t) => !NO_FIX.test(t));
  const types = fit.length ? fit : all;
  const type =
    ['bug', 'issue', 'task']
      .map((want) => types.find((t) => t.toLowerCase() === want))
      .find((t) => t !== undefined) ?? types[0];
  return { types, type: type ?? '' };
}

export const DECISION_TITLE_MAX = 120;
export const DECISION_TEXT_MAX = 5000;
/** Why a finding is fine, in a person's words. */
export const FINE_REASON_MAX = 500;

/**
 * What a person can keep in the brain when they say a finding is fine; they may change it first. Everyone who has the
 * brain reads it, so it tells what was decided and nothing of how the weakness could be used. `today` is a day key.
 */
export function decisionDraft(
  f: Pick<Finding, 'title' | 'repo' | 'file'>,
  reason: string,
  today: string,
): { title: string; text: string } {
  const [before, after] = ['Security: ', ' is on purpose'];
  const what = oneLine(f.title).replace(/[.?!]+$/, '');
  const room = DECISION_TITLE_MAX - before.length - after.length;
  const parts = {
    Question: `Is this meant to be so: ${what}?`,
    Decision: 'Yes, it is on purpose and stays as it is.',
    Why: reason.trim(),
    Where: `Only ${f.repo}, ${f.file}. The same thing elsewhere is not covered.`,
    Date: today,
  };
  return {
    title: `${before}${clipWords(what, room)}${after}`,
    text: Object.entries(parts)
      .map(([name, text]) => `## ${name}\n\n${text}\n`)
      .join('\n'),
  };
}
