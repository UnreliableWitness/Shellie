import { plural } from '../../shared/text';

/**
 * What waits for the owner, as Home's Needs you list says it: one row per thing, most urgent first (the kind's
 * order), the oldest first within a kind. Data only: each row says where its button leads, the card acts on it.
 */

export type NeedKind =
  | 'shellie'
  | 'task'
  | 'review'
  | 'conflict'
  | 'proposal'
  | 'structure'
  | 'links'
  | 'ways'
  | 'dream'
  | 'brain'
  | 'news';

type NeedTo =
  | { kind: 'settings'; connectionId?: string }
  | { kind: 'task'; taskId: string }
  | { kind: 'finish'; taskId: string }
  | { kind: 'url'; url: string }
  | { kind: 'dream'; repoId: string; hideKey: string }
  | { kind: 'brain'; brainId: string; focus?: 'home' | 'ontology' | 'ways' }
  | { kind: 'bots' }
  | { kind: 'news'; version: string };

/** Whose work a row is about. */
export type NeedFrom = 'person' | 'bot' | 'brain' | 'dream' | 'shellie';

export type NeedRow = {
  key: string;
  kind: NeedKind;
  /** Whose work it is about: a place that shows part of the list filters on this. */
  from: NeedFrom;
  /** The project (connection id) it belongs to; null for this computer and the app. */
  project: string | null;
  /** The brain it belongs to; null when it is not about one. */
  brainId: string | null;
  /** What stands still until it is answered, in a few words; null when nothing does. Such rows come first. */
  holds: string | null;
  text: string;
  /** Since when it waits; null when that is not known. */
  since: string | null;
  /** The button's word. */
  action: string;
  to: NeedTo;
  /** It can be put away with × (news; a dream, as "Not now"). */
  dismissable: boolean;
};

export type NeedsInput = {
  /** Connections whose token their tracker refused; `github` for a GitHub project. */
  refused: { id: string; name: string; project: string; github?: boolean }[];
  /** The sentence that says AI usage is not being measured, and why; null while it is. */
  captureOff: string | null;
  /** Open tasks that wait for the owner (the nav's mark), with what they wait for. */
  tasks: {
    id: string;
    label: string;
    story: string;
    since: string | null;
    /** Merged: what is left is to finish it. */
    merged?: boolean;
    /** The task's project (connection id), when it has one. */
    project?: string | null;
    /** A bot's task: the row is about a bot's work. */
    bot?: boolean;
  }[];
  /** Pull requests that wait for the owner's review. */
  reviews: {
    key: string;
    id: number;
    title: string;
    url: string;
    createdAt: string;
    project?: string | null;
  }[];
  /** Open dream results that were not put away. */
  dreams: {
    repoId: string;
    repoName: string;
    proposals: number;
    at: string;
    hideKey: string;
    project?: string | null;
  }[];
  /** Brains with long reads up next for the owner. */
  reading: {
    brainId: string;
    name: string;
    count: number;
    project?: string | null;
  }[];
  /** A version whose notes were not seen yet. */
  news: { version: string } | null;
  /** What each brain asks: a row per brain and kind of question, so Home stays short and the brain keeps the detail. */
  brains?: BrainNeeds[];
};

/** How much of each kind of question one brain has open. */
export type BrainNeeds = {
  brainId: string;
  name: string;
  project: string | null;
  /** Places where its documents disagree. */
  conflicts: number;
  /** Changes the Brain keeper suggests, and questions it asks. */
  proposals: number;
  questions: number;
  /** A proposal for what the brain keeps track of waits. */
  structure: boolean;
  /** Pages Shellie could not place with a part. */
  links: number;
  /** Ways of working that wait for a look. */
  ways: number;
};

/** The rows of one brain's questions. */
function brainRows(b: BrainNeeds): NeedRow[] {
  const row = (
    kind: NeedKind,
    text: string,
    action: string,
    to: NeedTo,
  ): NeedRow => ({
    key: `${kind}:${b.brainId}`,
    kind,
    from: 'brain',
    project: b.project,
    brainId: b.brainId,
    holds: null,
    text,
    since: null,
    action,
    to,
    dismissable: false,
  });
  const home: NeedTo = { kind: 'brain', brainId: b.brainId, focus: 'home' };
  const keeper = b.proposals + b.questions;
  return [
    ...(b.conflicts > 0
      ? [
          row(
            'conflict',
            b.conflicts === 1
              ? `Two documents disagree in ${b.name}`
              : `${b.conflicts} places where documents disagree in ${b.name}`,
            'Settle',
            home,
          ),
        ]
      : []),
    ...(keeper > 0
      ? [
          row(
            'proposal',
            b.questions === 0
              ? `${plural(b.proposals, 'change')} suggested for ${b.name} after finished work`
              : b.proposals === 0
                ? `${plural(b.questions, 'question')} about finished work for ${b.name}`
                : `${plural(b.proposals, 'change')} suggested and ${plural(b.questions, 'question')} asked for ${b.name} after finished work`,
            'Answer',
            { kind: 'bots' },
          ),
        ]
      : []),
    ...(b.structure
      ? [
          row(
            'structure',
            `Shellie suggests what ${b.name} should keep track of`,
            'Look',
            { kind: 'brain', brainId: b.brainId, focus: 'ontology' },
          ),
        ]
      : []),
    ...(b.links > 0
      ? [
          row(
            'links',
            `${plural(b.links, 'question')} about which part a page of ${b.name} belongs with`,
            'Answer',
            home,
          ),
        ]
      : []),
    ...(b.ways > 0
      ? [
          row(
            'ways',
            b.ways === 1
              ? `A way of working to look at in ${b.name}`
              : `${b.ways} ways of working to look at in ${b.name}`,
            'Look',
            { kind: 'brain', brainId: b.brainId, focus: 'ways' },
          ),
        ]
      : []),
  ];
}

const ORDER: NeedKind[] = [
  'shellie',
  'task',
  'review',
  'conflict',
  'proposal',
  'structure',
  'links',
  'ways',
  'dream',
  'brain',
  'news',
];

export function needsYou(i: NeedsInput): NeedRow[] {
  const rows: NeedRow[] = [
    ...i.refused.map((c): NeedRow => ({
      key: `refused:${c.id}`,
      kind: 'shellie',
      from: 'shellie',
      project: c.id,
      brainId: null,
      holds: `Nothing of ${c.name}/${c.project} can be read or written`,
      text: `${c.github ? 'GitHub' : 'Azure DevOps'} refused the token for ${c.name}/${c.project}`,
      since: null,
      action: 'Update the token',
      to: { kind: 'settings', connectionId: c.id },
      dismissable: false,
    })),
    ...(i.captureOff
      ? [
          {
            key: 'capture-off',
            kind: 'shellie' as const,
            from: 'shellie' as const,
            project: null,
            brainId: null,
            holds: null,
            text: i.captureOff,
            since: null,
            action: 'Open settings',
            to: { kind: 'settings' as const },
            dismissable: false,
          },
        ]
      : []),
    ...i.tasks.map((t): NeedRow => ({
      key: `task:${t.id}`,
      kind: 'task',
      from: t.bot ? 'bot' : 'person',
      project: t.project ?? null,
      brainId: null,
      holds: null,
      text: `${t.label}: ${t.story}`,
      since: t.since,
      action: t.merged ? 'Finish' : 'Open',
      to: t.merged
        ? { kind: 'finish', taskId: t.id }
        : { kind: 'task', taskId: t.id },
      dismissable: false,
    })),
    ...i.reviews.map((r): NeedRow => ({
      key: `review:${r.key}`,
      kind: 'review',
      from: 'person',
      project: r.project ?? null,
      brainId: null,
      holds: null,
      text: `!${r.id} ${r.title} waits for your review`,
      since: r.createdAt,
      action: 'Open',
      to: { kind: 'url', url: r.url },
      dismissable: false,
    })),
    ...(i.brains ?? []).flatMap(brainRows),
    ...i.dreams.map((d): NeedRow => ({
      key: `dream:${d.repoId}`,
      kind: 'dream',
      from: 'dream',
      project: d.project ?? null,
      brainId: null,
      holds: null,
      text: `${d.repoName}’s sessions taught ${plural(d.proposals, 'thing')}`,
      since: d.at,
      action: 'Review',
      to: { kind: 'dream', repoId: d.repoId, hideKey: d.hideKey },
      dismissable: true,
    })),
    ...i.reading.map((b): NeedRow => ({
      key: `read:${b.brainId}`,
      kind: 'brain',
      from: 'brain',
      project: b.project ?? null,
      brainId: b.brainId,
      holds: null,
      text:
        b.count === 1
          ? `A long read to read in ${b.name}`
          : `${b.count} long reads to read in ${b.name}`,
      since: null,
      action: 'Read',
      to: { kind: 'brain', brainId: b.brainId },
      dismissable: false,
    })),
    ...(i.news
      ? [
          {
            key: 'news',
            kind: 'news' as const,
            from: 'shellie' as const,
            project: null,
            brainId: null,
            holds: null,
            text: `Shellie ${i.news.version} is installed: what is new`,
            since: null,
            action: 'Show',
            to: { kind: 'news' as const, version: i.news.version },
            dismissable: true,
          },
        ]
      : []),
  ];
  const at = (r: NeedRow) =>
    r.since === null ? Infinity : Date.parse(r.since);
  // What holds work up comes first, whatever its kind.
  return rows.sort(
    (a, b) =>
      Number(b.holds !== null) - Number(a.holds !== null) ||
      ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) ||
      (at(a) === at(b) ? 0 : at(a) < at(b) ? -1 : 1),
  );
}

/** The rows of one project (and those of no project: this computer, the app). */
export const needsOfProject = (
  rows: NeedRow[],
  project: string | null,
): NeedRow[] => rows.filter((r) => r.project === null || r.project === project);

/** The rows about one brain. */
export const needsOfBrain = (rows: NeedRow[], brainId: string): NeedRow[] =>
  rows.filter((r) => r.brainId === brainId);

/** The rows about the work of bots or of dreams. */
export const needsFrom = (rows: NeedRow[], from: NeedFrom): NeedRow[] =>
  rows.filter((r) => r.from === from);

/** From this many rows on, Home folds the projects that are not in front. */
export const FOLD_FROM = 9;

/**
 * How Home lays the list out (owner, 2026-12-25: "fold"). Up to eight rows: all of them. With more: what holds work
 * up and the rows of the project in front (and of no project) stay open, every other project is one line that
 * opens.
 */
export function foldNeeds(
  rows: NeedRow[],
  active: string | null,
): { open: NeedRow[]; folded: { project: string; rows: NeedRow[] }[] } {
  if (rows.length < FOLD_FROM) return { open: rows, folded: [] };
  const open: NeedRow[] = [];
  const folded = new Map<string, NeedRow[]>();
  for (const r of rows) {
    if (r.holds !== null || r.project === null || r.project === active)
      open.push(r);
    else folded.set(r.project, [...(folded.get(r.project) ?? []), r]);
  }
  return {
    open,
    folded: [...folded].map(([project, rows]) => ({ project, rows })),
  };
}
