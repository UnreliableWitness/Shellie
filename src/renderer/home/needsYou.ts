import { plural } from '../../shared/text';

/**
 * What waits for the owner, as Home's Needs you list says it: one row per thing, most urgent first (the kind's
 * order), the oldest first within a kind. Data only: each row says where its button leads, the card acts on it.
 */

export type NeedKind =
  | 'shellie'
  | 'task'
  | 'review'
  | 'dream'
  | 'brain'
  | 'news';

type NeedTo =
  | { kind: 'settings'; connectionId?: string }
  | { kind: 'task'; taskId: string }
  | { kind: 'finish'; taskId: string }
  | { kind: 'url'; url: string }
  | { kind: 'dream'; repoId: string; hideKey: string }
  | { kind: 'brain'; brainId: string }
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
};

const ORDER: NeedKind[] = [
  'shellie',
  'task',
  'review',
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
