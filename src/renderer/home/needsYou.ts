import { BUDGETS, type Vendor } from '../../shared/budget';
import type { UsedUpBudget } from '../../shared/unattended';
import { plural } from '../../shared/text';
import { shortDate } from '../../shared/time';

/**
 * What waits for the owner, as Home's Needs you list says it: one row per thing, most urgent first (the kind's
 * order), the oldest first within a kind. Data only: each row says where its button leads, the card acts on it.
 */

export type NeedKind =
  | 'shellie'
  | 'approval'
  | 'command'
  | 'computer'
  | 'bot'
  | 'limit'
  | 'task'
  | 'review'
  | 'conflict'
  | 'proposal'
  | 'structure'
  | 'links'
  | 'move'
  | 'service'
  | 'answer'
  | 'dream'
  | 'brain'
  | 'news';

type NeedTo =
  | { kind: 'settings'; connectionId?: string }
  | { kind: 'task'; taskId: string }
  | { kind: 'finish'; taskId: string }
  | { kind: 'url'; url: string }
  | {
      kind: 'brain';
      brainId: string;
      focus?: 'home' | 'ontology' | 'dreams' | 'drop' | 'project' | 'sources';
      /** With `focus: 'sources'`: the source that is shown. */
      source?: 'azure';
      /** With `focus: 'project'`: the repository whose card is shown. */
      repoId?: string;
    }
  | { kind: 'bots' }
  | { kind: 'cost'; tab: 'limits' }
  /** Lets unattended work go on past the used-up budget, at once. */
  | { kind: 'budget-go-on'; vendor: Vendor }
  | { kind: 'bot-run'; runId: string }
  | { kind: 'bot'; botId: string }
  | { kind: 'dreams' }
  | { kind: 'answer'; key: string }
  | { kind: 'computer'; ids: string }
  | { kind: 'news'; version: string };

export type NeedRow = {
  key: string;
  kind: NeedKind;
  /** The project (connection id) it belongs to; null for this computer and the app. */
  project: string | null;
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
  /** What was dreamt for a project that has no brain (any more), so no brain's row counts it; null when nothing. */
  dreams: { proposals: number; project: string | null } | null;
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
  /** What the bots of the project in front need, but for the Brain keeper's, which are its brain's. */
  bots?: {
    key: string;
    text: string;
    holds: string | null;
    project: string;
    /** The page of its run; null: the Bots page, where its card is. */
    runId: string | null;
    /** The task to open instead. */
    taskId?: string;
    /** The bot on whose own page it is answered. */
    botId?: string;
  }[];
  /** Commands an agent asks to run on UAT or Production. */
  approvals?: {
    id: string;
    taskId: string;
    label: string;
    command: string;
    environment: string;
    project: string | null;
  }[];
  /** Repositories whose commands from the project wait for this computer's yes. */
  commands?: {
    repoId: string;
    brainId: string;
    project: string;
    text: string;
  }[];
  /** Repositories whose settings are still in a `.shellie.yml` while their project has a brain that describes them. */
  moves?: { repoId: string; brainId: string; project: string; name: string }[];
  /** Services that run, of which nobody said which repository their code is in. */
  services?: { brainId: string; project: string; count: number } | null;
  /** What this computer misses, and the checks that failed; null when nothing does. */
  computer?: { text: string; ids: string } | null;
  /** Daily limits that stopped unattended work. */
  limits?: (
    | { of: 'brain'; brainId: string; name: string; project: string }
    | { of: 'bots'; text: string; project: string }
  )[];
  /** Monthly budgets that are used up and stop unattended work. */
  budgets?: UsedUpBudget[];
  /** Results that became a branch and have no task yet. */
  branches?: {
    repoId: string;
    repoName: string;
    kept: number;
    at: string;
    project: string | null;
  }[];
  /** Answers that came while nobody looked at their thread. */
  answers?: { key: string; label: string }[];
};

/** How much of each kind of question one brain has open. */
export type BrainNeeds = {
  brainId: string;
  name: string;
  project: string | null;
  /** Places where its documents disagree. */
  conflicts: number;
  /** What dreaming proposes, of every kind: what its Dreams tab asks about. */
  dreams: number;
  /** Questions the Brain keeper asks. */
  questions: number;
  /** A proposal for what the brain keeps track of waits. */
  structure: boolean;
  /** Pages Shellie could not place with a part. */
  links: number;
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
    project: b.project,
    holds: null,
    text,
    since: null,
    action,
    to,
    dismissable: false,
  });
  const home: NeedTo = { kind: 'brain', brainId: b.brainId, focus: 'home' };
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
    ...(b.dreams > 0
      ? [
          row(
            'dream',
            `${plural(b.dreams, 'thing')} from dreaming to look at in ${b.name}`,
            'Look',
            { kind: 'brain', brainId: b.brainId, focus: 'dreams' },
          ),
        ]
      : []),
    ...(b.questions > 0
      ? [
          row(
            'proposal',
            `${plural(b.questions, 'question')} about finished work for ${b.name}`,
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
  ];
}

const ORDER: NeedKind[] = [
  'shellie',
  'approval',
  'computer',
  'command',
  'task',
  'bot',
  'review',
  'conflict',
  'proposal',
  'structure',
  'links',
  'move',
  'service',
  'dream',
  'answer',
  // It goes on by itself tomorrow, so of what stands still it is the last to look at.
  'limit',
  'brain',
  'news',
];

export function needsYou(i: NeedsInput): NeedRow[] {
  const rows: NeedRow[] = [
    ...i.refused.map((c): NeedRow => ({
      key: `refused:${c.id}`,
      kind: 'shellie',
      project: c.id,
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
            project: null,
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
      project: t.project ?? null,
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
      project: r.project ?? null,
      holds: null,
      text: `!${r.id} ${r.title} waits for your review`,
      since: r.createdAt,
      action: 'Open',
      to: { kind: 'url', url: r.url },
      dismissable: false,
    })),
    ...(i.brains ?? []).flatMap(brainRows),
    ...(i.approvals ?? []).map((a): NeedRow => ({
      key: `approval:${a.id}`,
      kind: 'approval',
      project: a.project,
      holds: 'The agent waits for your yes or no',
      text: `${a.label}: an agent asks to run ${a.command} with ${a.environment} secrets`,
      since: null,
      action: 'Look',
      to: { kind: 'task', taskId: a.taskId },
      dismissable: false,
    })),
    ...(i.commands ?? []).map((c): NeedRow => ({
      key: `command:${c.repoId}`,
      kind: 'command',
      project: c.project,
      holds: 'Until you accept them, nothing runs them on this computer',
      text: c.text,
      since: null,
      action: 'Review',
      to: {
        kind: 'brain',
        brainId: c.brainId,
        // At its top, where the yes is asked; the repository's card is further down.
        focus: 'project',
      },
      dismissable: false,
    })),
    ...(i.moves ?? []).map((m): NeedRow => ({
      key: `move:${m.repoId}`,
      kind: 'move',
      project: m.project,
      holds: null,
      text: `${m.name}'s settings are still in its .shellie.yml. Move them into the project?`,
      since: null,
      action: 'Look',
      to: {
        kind: 'brain',
        brainId: m.brainId,
        focus: 'project',
        repoId: m.repoId,
      },
      dismissable: true,
    })),
    ...(i.services
      ? [
          {
            key: `services:${i.services.brainId}`,
            kind: 'service' as const,
            project: i.services.project,
            holds: null,
            text:
              i.services.count === 1
                ? '1 service runs, and the brain does not know which repository it comes from.'
                : `${i.services.count} services run, and the brain does not know which repositories they come from.`,
            since: null,
            action: 'Say it',
            to: {
              kind: 'brain' as const,
              brainId: i.services.brainId,
              focus: 'sources' as const,
              source: 'azure' as const,
            },
            dismissable: false,
          },
        ]
      : []),
    ...(i.computer
      ? [
          {
            key: 'computer',
            kind: 'computer' as const,
            project: null,
            holds: null,
            text: i.computer.text,
            since: null,
            action: 'Fix',
            to: { kind: 'computer' as const, ids: i.computer.ids },
            dismissable: true,
          },
        ]
      : []),
    ...(i.bots ?? []).map((b): NeedRow => ({
      key: `bot:${b.key}`,
      kind: 'bot',
      project: b.project,
      holds: b.holds,
      text: b.text,
      since: null,
      action: 'Open',
      to:
        b.taskId !== undefined
          ? { kind: 'task', taskId: b.taskId }
          : b.botId !== undefined
            ? { kind: 'bot', botId: b.botId }
            : b.runId === null
              ? { kind: 'bots' }
              : { kind: 'bot-run', runId: b.runId },
      dismissable: false,
    })),
    ...(i.limits ?? []).map((l): NeedRow => ({
      key: l.of === 'brain' ? `limit:${l.brainId}` : 'limit:bots',
      kind: 'limit',
      project: l.project,
      holds:
        l.of === 'brain'
          ? 'Its jobs go on tomorrow, or when you let them'
          : 'The bots start again tomorrow, or when you raise it',
      text:
        l.of === 'brain'
          ? `${l.name} reached its daily limit on this computer`
          : l.text,
      since: null,
      action: 'Look',
      to:
        l.of === 'brain'
          ? { kind: 'brain', brainId: l.brainId, focus: 'drop' }
          : { kind: 'cost', tab: 'limits' },
      dismissable: false,
    })),
    ...(i.budgets ?? []).map((b): NeedRow => ({
      key: `budget:${b.vendor}`,
      kind: 'limit',
      project: null,
      holds: `Bots, dreams and the brain’s own jobs on it wait until ${shortDate(b.nextDay)}`,
      text: `The monthly ${BUDGETS[b.vendor].name} budget is used up`,
      since: null,
      action: b.company ? 'Look' : 'Go on this month',
      to: b.company
        ? { kind: 'cost', tab: 'limits' }
        : { kind: 'budget-go-on', vendor: b.vendor },
      dismissable: false,
    })),
    ...(i.branches ?? []).map((b): NeedRow => ({
      key: `branch:${b.repoId}`,
      kind: 'dream',
      project: b.project,
      holds: null,
      text: `${plural(b.kept, 'kept proposal')} for ${b.repoName} on a branch without a task`,
      since: b.at,
      action: 'Open',
      to: { kind: 'dreams' },
      dismissable: false,
    })),
    ...(i.answers ?? []).map((a): NeedRow => ({
      key: `answer:${a.key}`,
      kind: 'answer',
      project: null,
      holds: null,
      text: a.label,
      since: null,
      action: 'Show',
      to: { kind: 'answer', key: a.key },
      dismissable: false,
    })),
    ...(i.dreams
      ? [
          {
            key: 'dream:no-brain',
            kind: 'dream' as const,
            project: i.dreams.project,
            holds: null,
            text: `${plural(i.dreams.proposals, 'thing')} from dreaming to look at`,
            since: null,
            action: 'Look',
            to: { kind: 'dreams' as const },
            dismissable: false,
          },
        ]
      : []),
    ...i.reading.map((b): NeedRow => ({
      key: `read:${b.brainId}`,
      kind: 'brain',
      project: b.project ?? null,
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
            project: null,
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

/** From this many rows on, Home folds the projects that are not in front. */
const FOLD_FROM = 9;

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

/** What the nav says elsewhere already (the task's own row, the brain's dot), and news, which waits for nobody. */
const NOT_IN_NAV: NeedKind[] = ['task', 'brain', 'news'];
/** How many rows the nav shows before "n more". */
const IN_NAV = 3;

/** The nav's look at the list: the first rows of what it does not show elsewhere, and how many more Home has. */
export function navNeeds(rows: NeedRow[]): { shown: NeedRow[]; more: number } {
  const all = rows.filter((r) => !NOT_IN_NAV.includes(r.kind));
  return {
    shown: all.slice(0, IN_NAV),
    more: Math.max(0, all.length - IN_NAV),
  };
}
