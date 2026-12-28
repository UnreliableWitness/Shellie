import { healthUsed, shareOf, usedOfLimit } from '../../cost/limitWords';
import {
  azureReady,
  type BrainView,
  brainLimitOf,
} from '../../../../shared/brain';
import { siteHost, wikiLabel } from '../../../../shared/brainWiki';
import type { AzureStatus } from '../../../../shared/brainAzure';
import {
  type BrainRunChannel,
  type BrainRunsView,
  type BrainRunView,
  type DayMark,
  dayStrip,
  lastRun,
  sumCounts,
  weekRuns,
} from '../../../../shared/brainRuns';
import type { BotsView } from '../../../../shared/botView';
import type { DreamView } from '../../../../shared/dreams';
import {
  homeLabel,
  SCRUB_AGAIN,
  type TeamsAction,
  teamsSentences,
} from '../../../../shared/brainShare';
import { dayStart } from '../../../../shared/time';
import { compact, hhmm, plural, shortDate } from '../../../format';
import { keeperElsewhere, teamsStatusOf } from '../sharing';

export type SourceId =
  | 'wiki'
  | 'files'
  | 'dreams'
  | 'team'
  | 'sessions'
  | 'keeper'
  | 'azure';
type SourceTone = 'ok' | 'run' | 'warn' | 'bad' | 'off';
/** `none` has no button: the screen shows the step itself (the Azure section). */
export type SourceAction =
  | 'refresh-wiki'
  | 'connect-confluence'
  | 'accept-lost'
  | 'capture'
  | 'add-files'
  | 'open-dreams'
  | 'sync'
  | 'scrub'
  | 'open-bots'
  | 'open-settle'
  | 'update-skills'
  | 'open-settings'
  | 'none';
/** An input that failed to load is `{ ok: false }`; with `why` when it is not there on purpose (said instead). */
export type Loaded<T> = { ok: true; value: T } | { ok: false; why?: string };
export type SourcesInput = {
  brain: BrainView;
  /** Lesson pages counted from the brain's files. */
  lessonPages: number;
  runs: Loaded<BrainRunsView>;
  dreams: Loaded<DreamView>;
  bots: Loaded<BotsView>;
  azure: Loaded<AzureStatus>;
  /** Differences with colleagues that wait to be settled. */
  conflicts: number;
  now: Date;
};
type SourceLine = { label: string; value: string; help: string };
export type SourceRow = {
  id: SourceId;
  group: 'written' | 'work' | 'system';
  name: string;
  sub: string;
  tone: SourceTone;
  state: string;
  last: string;
  /** Null: no strip (not set up, runs elsewhere, or the run log did not load). */
  strip: DayMark[] | null;
  /** "Runs on Anna's Shellie" */
  elsewhere: string | null;
  story: string;
  needs: {
    text: string;
    button: string;
    action: SourceAction;
    /** With `accept-lost`: how many pages the person agrees to lose. */
    lost?: number;
    /** A second way out. */
    also?: { button: string; action: SourceAction };
  } | null;
  /** What helps a brain in a Teams folder: the screen shows its button (`FolderHelp`). */
  teams?: TeamsAction | null;
  lines: SourceLine[];
  /** The panel's main action. */
  action: { button: string; action: SourceAction } | null;
};

export const SOURCE_GROUPS: {
  id: SourceRow['group'];
  title: string;
  note: string;
}[] = [
  { id: 'written', title: 'Written knowledge', note: 'What people wrote down' },
  {
    id: 'work',
    title: 'The work',
    note: 'What happens in tasks, work items and pull requests',
  },
  { id: 'system', title: 'The running system', note: 'Read from Azure, no AI' },
];

const WEEK_HELP =
  "in the last 7 days, from this computer's record of runs since it began.";

/** "Today 07:12", "Yesterday 18:05", else the date ("9 Dec"), as the brain's History groups its days. */
function when(iso: string, now: Date): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return '';
  const day = dayStart(t).getTime();
  if (day === dayStart(now).getTime()) return `Today ${hhmm(t)}`;
  if (day === dayStart(now, -1).getTime()) return `Yesterday ${hhmm(t)}`;
  return shortDate(t);
}

const joined = (...parts: (string | null | undefined)[]) =>
  parts.filter(Boolean).join(' · ');

/** What the rows read from the run log; null when it did not load. */
type Log = { all: BrainRunView[]; week: BrainRunView[] } | null;

const logOf = (input: SourcesInput): Log =>
  input.runs.ok
    ? {
        all: input.runs.value.runs,
        week: weekRuns(input.runs.value.runs, input.now),
      }
    : null;

const weekOf = (log: NonNullable<Log>, channel: BrainRunChannel) =>
  log.week.filter((r) => r.channel === channel);

/** A run that did its work, whatever it found: not failed, not stopped, not waiting at the budget. */
const ran = (r: BrainRunView) =>
  r.outcome === 'changed' || r.outcome === 'nothing';

type Base = Pick<SourceRow, 'id' | 'group' | 'name' | 'story'>;

/** A row with nothing to say yet: filled in by each row's function. */
function blank(
  base: Base,
  input: SourcesInput,
  log: Log,
  channel: BrainRunChannel,
): SourceRow {
  return {
    ...base,
    sub: '',
    tone: 'ok',
    state: 'Up to date',
    last: '',
    strip: log ? dayStrip(log.all, channel, input.now) : null,
    elsewhere: null,
    needs: null,
    lines: [],
    action: null,
  };
}

/** The row of an input that did not load. */
const unread = (row: SourceRow): SourceRow => ({
  ...row,
  tone: 'bad',
  state: 'Could not be read',
  strip: null,
  lines: [],
  needs: null,
});

/** The wiki and task-session rows of a brain another computer keeps. */
function runsElsewhere(row: SourceRow, brain: BrainView): SourceRow {
  const keeper = keeperElsewhere(brain);
  return keeper
    ? { ...row, elsewhere: `Runs on ${keeper}'s Shellie`, strip: null }
    : row;
}

/** What a Confluence wiki asks of the person whose computer reads it; null: nothing. */
function confluenceNeeds(
  brain: BrainView,
  /** The last refresh, when it failed. */
  failed: BrainRunView | null,
): Pick<SourceRow, 'tone' | 'state' | 'needs'> | null {
  if (!brain.confluence || brain.archived) return null;
  const host = siteHost(brain.confluence.siteUrl);
  if (!brain.confluenceEmail)
    return {
      tone: 'warn',
      state: 'Not connected',
      needs: {
        text: `Connect ${host} to keep this wiki up to date.`,
        button: 'Connect',
        action: 'connect-confluence',
      },
    };
  // A sign-in given since may see everything again: only a refresh can tell.
  const since = brain.confluenceSignedInAt;
  const counts =
    failed && (!since || Date.parse(failed.at) >= Date.parse(since))
      ? failed.counts
      : {};
  if (counts.signIn)
    return {
      tone: 'bad',
      state: 'Sign-in refused',
      needs: {
        text: `The sign-in to ${host} no longer works. The copied pages stay as they are.`,
        button: 'Enter a new token',
        action: 'connect-confluence',
      },
    };
  if (counts.lost)
    return {
      tone: 'warn',
      state: 'Waits for you',
      needs: {
        text: `${plural(counts.lost, 'page')} can no longer be seen with this sign-in. Remove them from the brain, or check the sign-in?`,
        button: `Remove ${plural(counts.lost, 'page')}`,
        action: 'accept-lost',
        lost: counts.lost,
        also: { button: 'Check the sign-in', action: 'connect-confluence' },
      },
    };
  return null;
}

function wikiRow(input: SourcesInput, log: Log): SourceRow {
  const { brain, now } = input;
  const followed = wikiLabel(brain);
  const row = blank(
    {
      id: 'wiki',
      group: 'written',
      name: followed?.source ?? 'Wiki',
      story:
        'Shellie keeps a copy of the chosen wiki pages and their pictures, and refreshes it once a day.',
    },
    input,
    log,
    'wiki',
  );
  if (!followed)
    return runsElsewhere(
      {
        ...row,
        sub: "Keeps a copy of your team's wiki in the brain",
        tone: 'off',
        state: 'Not set up',
      },
      brain,
    );
  const health = brain.health;
  // An Azure DevOps start page is a path; a Confluence one is a title, which can hold a slash of its own.
  const start = [
    followed.name,
    ...(brain.wiki ? (followed.start ?? '').split('/') : [followed.start]),
  ]
    .filter(Boolean)
    .join(' / ');
  const changed = (counts: Record<string, number>) =>
    (counts.added ?? 0) + (counts.changed ?? 0) + (counts.removed ?? 0);
  // The wiki channel holds the refreshes and the agent jobs a changing refresh queues: the figures are the refreshes'.
  const refreshes = log ? log.all.filter((r) => !r.agent) : [];
  const last = lastRun(refreshes, 'wiki');
  const lastAgent = log
    ? lastRun(
        log.all.filter((r) => r.agent),
        'wiki',
      )
    : null;
  const readFailed =
    lastAgent?.outcome === 'failed' &&
    (!last || Date.parse(lastAgent.at) > Date.parse(last.at));
  const lines: SourceLine[] = [];
  if (health)
    lines.push({
      label: 'Pages',
      value: String(health.mirrorPages),
      help: "Wiki pages in the brain's copy of the wiki, counted in its folder now.",
    });
  if (brain.confluence && keeperElsewhere(brain))
    // Only the keeper's computer refreshes it: this one's record has nothing to say, and it offers no refresh.
    return runsElsewhere(
      {
        ...row,
        sub: joined(start, health ? plural(health.mirrorPages, 'page') : null),
        ...(brain.lastRefreshAt
          ? { last: when(brain.lastRefreshAt, now) }
          : { state: 'Not refreshed yet' }),
        lines,
      },
      brain,
    );
  if (brain.confluence) {
    const leftOut = lastRun(
      refreshes.filter((r) => r.counts.leftOut !== undefined),
      'wiki',
    )?.counts.leftOut;
    if (leftOut !== undefined)
      lines.push({
        label: 'Left out',
        value: plural(leftOut, 'page'),
        help: 'Pages that only some people may view in Confluence, and everything under them. Shellie does not copy those into any brain. Counted at the last refresh.',
      });
  }
  if (log) {
    const week = weekOf(log, 'wiki').filter((r) => !r.agent);
    lines.push(
      {
        label: 'Changed this week',
        value: plural(changed(sumCounts(week)), 'page'),
        help: `Wiki pages added, changed or removed by the refreshes ${WEEK_HELP}`,
      },
      {
        label: 'Refreshes',
        value: String(week.filter(ran).length),
        help: `How many times the wiki was refreshed ${WEEK_HELP}`,
      },
    );
  }
  const failed = last?.outcome === 'failed';
  const asks = confluenceNeeds(brain, failed ? last : null);
  return runsElsewhere(
    {
      ...row,
      sub: joined(start, health ? plural(health.mirrorPages, 'page') : null),
      strip: log ? dayStrip(refreshes, 'wiki', now) : null,
      ...(asks ??
        (failed
          ? {
              tone: 'bad' as const,
              state: 'Last refresh failed',
              needs: {
                text: 'The last refresh failed.',
                button: 'Refresh now',
                action: 'refresh-wiki' as const,
              },
            }
          : readFailed
            ? {
                tone: 'warn' as const,
                state: 'Reading the changes failed',
                needs: {
                  text: 'The wiki was refreshed, but reading the changes into the brain failed.',
                  button: '',
                  action: 'none' as const,
                },
              }
            : brain.lastRefreshAt
              ? {}
              : { state: 'Not refreshed yet' })),
      last: joined(
        brain.lastRefreshAt ? when(brain.lastRefreshAt, now) : null,
        last && !failed
          ? changed(last.counts) === 0
            ? 'nothing changed'
            : `${plural(changed(last.counts), 'page')} changed`
          : null,
      ),
      lines,
      action:
        brain.confluence && !brain.confluenceEmail
          ? null
          : { button: 'Refresh now', action: 'refresh-wiki' },
    },
    brain,
  );
}

const isActive = (status: string) =>
  status === 'queued' || status === 'running';

function filesRow(input: SourcesInput, log: Log): SourceRow {
  const { brain, now } = input;
  const row = blank(
    {
      id: 'files',
      group: 'written',
      name: 'Files and notes you add',
      story:
        'Documents, decks, transcripts and notes dropped into the brain. Each one is read into pages by a capture.',
    },
    input,
    log,
    'files',
  );
  const health = brain.health;
  const last = log ? lastRun(log.all, 'files') : null;
  const lines: SourceLine[] = [];
  if (health)
    lines.push(
      {
        label: 'Not captured',
        value: String(health.uncaptured),
        help: "Files added to the brain that no capture has read into pages yet, counted in the brain's folder now.",
      },
      {
        label: 'Pictures described',
        value: `${health.pictures.described} of ${health.pictures.total}`,
        help: "Pictures in the brain's sources that a page describes, of all their pictures, counted in its folder now.",
      },
    );
  if (log)
    lines.push({
      label: 'Captures this week',
      value: String(weekOf(log, 'files').filter(ran).length),
      help: `How many times files were read into pages ${WEEK_HELP}`,
    });
  const base: SourceRow = {
    ...row,
    sub: 'Documents, decks, transcripts and notes',
    last: last ? when(last.at, now) : '',
    lines,
    action: { button: 'Add files', action: 'add-files' },
  };
  if (
    brain.jobs.some(
      (j) => (j.kind === 'capture' || j.kind === 'sync') && isActive(j.status),
    )
  )
    return { ...base, tone: 'run', state: 'Reading into pages now' };
  if (!health) return { ...base, state: 'Not counted yet' };
  const n = health.uncaptured;
  if (n > 0)
    return {
      ...base,
      tone: 'warn',
      state: `${n} waiting to be captured`,
      needs: {
        text: `${plural(n, 'file')} ${n === 1 ? 'was' : 'were'} added but not yet read into pages.`,
        button: `Capture ${plural(n, 'file')}`,
        action: 'capture',
      },
    };
  return base;
}

function dreamsRow(input: SourcesInput, log: Log): SourceRow {
  const { brain, now } = input;
  const row: SourceRow = {
    ...blank(
      {
        id: 'dreams',
        group: 'written',
        name: 'Dreams',
        story:
          'A dream that ends with brain proposals writes them here once you accept them.',
      },
      input,
      log,
      'dreams',
    ),
    sub: 'Pages proposed by dreams',
    action: { button: 'Open dreams', action: 'open-dreams' },
  };
  if (!input.dreams.ok) return unread(row);
  const view = input.dreams.value;
  const changed = view.journal
    .filter(
      (e) =>
        view.brains[e.repoId]?.id === brain.id &&
        (e.closed?.brain?.added ?? 0) > 0,
    )
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (changed.length === 0)
    return {
      ...row,
      tone: 'off',
      state: 'Nothing from dreams yet',
    };
  const added = changed.reduce((n, e) => n + (e.closed?.brain?.added ?? 0), 0);
  const latest = changed[0];
  return {
    ...row,
    sub: `${plural(changed.length, 'dream')} changed the brain`,
    last: joined(
      when(latest.at, now),
      `${plural(latest.closed?.brain?.added ?? 0, 'page')} added`,
    ),
    lines: [
      {
        label: 'Dreams that changed the brain',
        value: String(changed.length),
        help: 'Dreams of this project whose pages were added to the brain, from the dreams journal on this computer.',
      },
      {
        label: 'Pages added',
        value: String(added),
        help: 'Pages those dreams added to the brain, from the dreams journal on this computer.',
      },
    ],
  };
}

type Needs = NonNullable<SourceRow['needs']>;

/** A shared brain's trouble, worded as the brain's header (SharedStatus) words it; null when there is none. */
function teamProblem(
  sharing: NonNullable<BrainView['sharing']>,
): { tone: SourceTone; state: string; needs: Needs } | null {
  const org = homeLabel(sharing);
  // A brain signed in through Shellie's own GitHub sign-in: main asked GitHub why the sign-in is refused.
  const shellie =
    sharing.signIn?.kind === 'shellie' ? sharing.signIn.user : null;
  const settings = (text: string): Needs => ({
    text,
    button: 'Open settings',
    action: 'open-settings',
  });
  const told = (text: string): Needs => ({ text, button: '', action: 'none' });
  switch (sharing.status) {
    case 'held':
      return {
        tone: 'warn',
        state: 'Sending is held',
        needs: told(
          sharing.heldReason === 'unchecked'
            ? "Sending is held: the changes couldn't be checked for secrets."
            : sharing.heldReason === 'scrub'
              ? `${SCRUB_AGAIN}.`
              : `Sending is held: possible secret in ${sharing.heldFile ?? 'a file'}. Open Health to scrub it.`,
        ),
      };
    case 'unreachable':
      return {
        tone: 'bad',
        state: `Can't reach ${org}`,
        needs: {
          text: `Shellie can't reach ${org}; ${plural(sharing.ahead ?? 0, 'change')} wait to be sent.`,
          button: 'Sync now',
          action: 'sync',
        },
      };
    case 'unauthorized':
      if (shellie !== null && sharing.signInEnded === true)
        return {
          tone: 'bad',
          state: 'Your GitHub sign-in ended',
          needs: told(
            'Your GitHub sign-in ended. Use Sign in again at the top of this brain.',
          ),
        };
      if (shellie !== null && sharing.signInEnded === false)
        return {
          tone: 'bad',
          state: `${shellie} can no longer open this repo`,
          needs: settings(`${shellie} can no longer open this repo.`),
        };
      return {
        tone: 'bad',
        state: `Can't sign in to ${org}`,
        needs: settings(`Shellie can't sign in to ${org}.`),
      };
    default:
      return null;
  }
}

function teamRow(input: SourcesInput, log: Log): SourceRow {
  const { brain, now } = input;
  const row = blank(
    {
      id: 'team',
      group: 'written',
      name: 'Colleagues',
      story:
        'What your colleagues add arrives here, and what you add goes to them.',
    },
    input,
    log,
    'team',
  );
  const sharing = brain.sharing;
  if (!sharing)
    return {
      ...row,
      sub: 'Share the brain so colleagues add to it too',
      story:
        'Shared, this brain gets what your colleagues add and sends them what you add: use Share with colleagues at the top of this brain.',
      tone: 'off',
      state: 'Not shared',
    };
  const keeper = brain.keeper;
  const people = keeper ? keeper.members.length + 1 : null;
  const lines: SourceLine[] = [];
  if (log) {
    const counts = sumCounts(weekOf(log, 'team'));
    lines.push(
      {
        label: 'Received this week',
        value: plural(counts.received ?? 0, 'time'),
        help: `How many times something arrived from colleagues ${WEEK_HELP}`,
      },
      {
        label: 'Sent this week',
        value: plural(counts.sent ?? 0, 'change'),
        help: `Changes sent to colleagues ${WEEK_HELP}`,
      },
    );
  }
  if (sharing.ahead !== undefined)
    lines.push({
      label: 'Waiting to send',
      value: String(sharing.ahead),
      help: 'Changes made here that colleagues do not have yet, counted now.',
    });
  if (people !== null)
    lines.push({
      label: 'People',
      value: String(people),
      help: "The keeper and the members, from the brain's own list of who shares it.",
    });
  const times = [sharing.lastPullAt, sharing.lastPushAt].filter(
    (t): t is string => t !== null,
  );
  const latest = times.sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const base: SourceRow = {
    ...row,
    sub: joined(
      people !== null
        ? `Shared with ${plural(people, 'person', 'people')}`
        : 'Shared',
      keeper
        ? keeper.me
          ? 'this computer keeps it'
          : `${keeper.name} keeps it`
        : null,
    ),
    state: 'In sync',
    last: latest ? when(latest, now) : '',
    lines,
    action: { button: 'Sync now', action: 'sync' },
  };
  const teams = teamsStatusOf(brain, now);
  if (teams?.warn)
    return {
      ...base,
      tone: teams.action === 'relink' ? 'bad' : 'warn',
      state: teams.text,
      needs: { text: teamsSentences(teams), button: '', action: 'none' },
      teams: teams.action,
    };
  if (teams && brain.archived)
    return { ...base, tone: 'off', state: teams.text, action: null };
  const problem = teams ? null : teamProblem(sharing);
  if (problem)
    return {
      ...base,
      tone: problem.tone,
      state: problem.state,
      needs: problem.needs,
    };
  if (input.conflicts > 0)
    return {
      ...base,
      tone: 'warn',
      state: `${plural(input.conflicts, 'difference')} to settle`,
      needs: {
        text: `${plural(input.conflicts, 'difference')} ${input.conflicts === 1 ? 'waits' : 'wait'} to be settled.`,
        button: 'Settle',
        action: 'open-settle',
      },
    };
  if (teams)
    return {
      ...base,
      tone: sharing.ahead ? 'run' : 'ok',
      state: teams.text,
    };
  if (sharing.status === 'pending')
    return { ...base, tone: 'run', state: 'Sending changes' };
  return base;
}

function sessionsRow(input: SourcesInput, log: Log): SourceRow {
  const { brain, now, lessonPages } = input;
  const row = blank(
    {
      id: 'sessions',
      group: 'work',
      name: 'Task sessions',
      story: `When a task finishes, Shellie dreams about it: it reads what was said in its Claude Code and OpenCode sessions and proposes what is worth keeping. ${
        brain.options.waysByItself
          ? 'Most ways of working go in by themselves. You decide about the rest, and can take one back, on the Dreams tab.'
          : 'You decide on the Dreams tab.'
      }`,
    },
    input,
    log,
    'sessions',
  );
  const last = log ? lastRun(log.all, 'sessions') : null;
  const lines: SourceLine[] = [
    {
      label: 'Lesson pages',
      value: String(lessonPages),
      help: 'Lesson pages in the brain, counted in its folder now.',
    },
  ];
  if (log)
    lines.push({
      label: 'Sessions read this week',
      value: String(weekOf(log, 'sessions').filter(ran).length),
      help: `How many times a finished task's sessions were read for lessons and ways of working ${WEEK_HELP}`,
    });
  const base: SourceRow = {
    ...row,
    sub: joined('What tasks taught', plural(lessonPages, 'lesson page')),
    last: last ? when(last.at, now) : '',
    lines,
  };
  const running = brain.jobs.some(
    (j) => j.kind === 'lessons' && isActive(j.status),
  );
  return runsElsewhere(
    running
      ? { ...base, tone: 'run', state: 'Reading sessions now' }
      : lessonPages === 0 && !last
        ? { ...base, tone: 'off', state: 'Nothing from tasks yet' }
        : base,
    brain,
  );
}

/**
 * What of the Brain keeper waits for a person; null when this brain has no keeper, or its work cannot be read here. The
 * project's bots (`bot:get`) are this brain's when their brain is this one.
 */
export function keeperOpen(
  bots: BotsView,
  brainId: string,
): { proposals: number; questions: number } | null {
  if (
    bots.brain?.id !== brainId ||
    bots.keeperUnreadable ||
    !bots.bots.some((c) => c.bot.kind === 'keeper')
  )
    return null;
  return {
    proposals: bots.proposals.filter((p) => p.state === 'open').length,
    questions: bots.questions.filter((q) => q.state === 'open').length,
  };
}

function keeperRow(input: SourcesInput, log: Log): SourceRow {
  const { brain, now } = input;
  const row: SourceRow = {
    ...blank(
      {
        id: 'keeper',
        group: 'work',
        name: 'Work items and pull requests',
        story:
          'The Brain keeper reads finished work items and merged pull requests and proposes changes to pages.',
      },
      input,
      log,
      'keeper',
    ),
    sub: 'Brain keeper · proposes page changes',
    action: { button: 'Open bots', action: 'open-bots' },
  };
  if (!input.bots.ok)
    return input.bots.why
      ? { ...row, tone: 'off', state: input.bots.why, action: null }
      : unread(row);
  const bots = input.bots.value;
  // The project's bots (bot:get) are this brain's when their brain is this one; the keeper is a bot of kind keeper.
  if (
    bots.brain?.id !== brain.id ||
    !bots.bots.some((c) => c.bot.kind === 'keeper')
  )
    return { ...row, tone: 'off', state: 'Not set up' };
  // The keeper's file was written by a newer Shellie: this one reads none of its work.
  if (bots.keeperUnreadable) return unread(row);
  const last = log ? lastRun(log.all, 'keeper') : null;
  const lines: SourceLine[] = [];
  if (log) {
    const week = weekOf(log, 'keeper');
    const counts = sumCounts(week);
    lines.push(
      {
        label: 'Answered this week',
        value: String(week.length),
        help: `Proposals of the Brain keeper that someone answered ${WEEK_HELP}`,
      },
      {
        label: 'Accepted',
        value: String(counts.accepted ?? 0),
        help: `Proposals accepted ${WEEK_HELP}`,
      },
      {
        label: 'Declined',
        value: String(counts.declined ?? 0),
        help: `Proposals declined ${WEEK_HELP}`,
      },
    );
  }
  const base: SourceRow = {
    ...row,
    last: last ? when(last.at, now) : '',
    lines,
  };
  const { proposals: open, questions: asked } = keeperOpen(bots, brain.id) ?? {
    proposals: 0,
    questions: 0,
  };
  if (asked > 0) {
    const waiting = `${open + asked} proposals and questions wait for you`;
    return {
      ...base,
      tone: 'warn',
      state: waiting,
      needs: {
        text: `${waiting}.`,
        button: 'Review and answer',
        action: 'open-bots',
      },
    };
  }
  if (open > 0)
    return {
      ...base,
      tone: 'warn',
      state: `${plural(open, 'proposal')} ${open === 1 ? 'waits' : 'wait'} for you`,
      needs: {
        text: `${plural(open, 'proposed page change')} ${open === 1 ? 'waits' : 'wait'} for your yes or no.`,
        button: `Review ${plural(open, 'proposal')}`,
        action: 'open-dreams',
      },
    };
  return base;
}

function azureRow(input: SourcesInput, log: Log): SourceRow {
  const { brain, now } = input;
  const row: SourceRow = {
    ...blank(
      {
        id: 'azure',
        group: 'system',
        name: 'Azure',
        story:
          'One file per resource per environment, read with your Azure sign-in. Read-only; secrets are kept by name only.',
      },
      input,
      log,
      'azure',
    ),
    sub: 'Your Azure resources, read without AI',
  };
  if (!input.azure.ok) return unread(row);
  const status = input.azure.value;
  const envs = status.config.environments.length;
  if (envs === 0) return { ...row, tone: 'off', state: 'Not set up' };
  const unreadEnvs =
    status.last?.environments.filter((e) => e.notRefreshed !== null).length ??
    0;
  // A count is only whole when the last read went through for every environment.
  const resources =
    status.last?.ok && unreadEnvs === 0
      ? status.last.environments.reduce((n, e) => n + e.resources, 0)
      : undefined;
  const base: SourceRow = {
    ...row,
    sub: joined(
      plural(envs, 'environment'),
      resources !== undefined ? plural(resources, 'resource') : null,
    ),
    last: status.last ? when(status.last.at, now) : '',
  };
  // No button here: the Azure section in the panel offers each step itself (Update skills too).
  const needs = (state: string, text: string): SourceRow => ({
    ...base,
    tone: 'warn',
    state,
    needs: { text, button: '', action: 'none' },
  });
  if (!azureReady(brain))
    return needs(
      'Skills need an update',
      "This brain's skills are older than reading Azure needs.",
    );
  if (status.az === 'missing')
    return needs(
      'Azure CLI missing',
      'Azure CLI is not installed on this computer.',
    );
  if (status.az === 'signed-out')
    return needs('Not signed in', 'This computer is not signed in to Azure.');
  if (status.reading)
    return {
      ...base,
      tone: 'run',
      state: `Reading ${status.reading.environment}`,
      last: `${status.reading.done} of ${plural(status.reading.total, 'resource')}`,
    };
  if (status.last && !status.last.ok && status.last.problem)
    return {
      ...base,
      tone: 'bad',
      state: 'Last read failed',
      needs: { text: 'The last read failed.', button: '', action: 'none' },
    };
  if (status.last?.ok && unreadEnvs > 0) {
    const words = `${plural(unreadEnvs, 'environment')} could not be read`;
    return needs(words, `${words}.`);
  }
  return base;
}

/** The page's seven rows, always in this order. A row that is not set up has no strip. */
export function sourceRows(input: SourcesInput): SourceRow[] {
  const log = logOf(input);
  const rows = [
    wikiRow(input, log),
    filesRow(input, log),
    dreamsRow(input, log),
    teamRow(input, log),
    sessionsRow(input, log),
    keeperRow(input, log),
    azureRow(input, log),
  ];
  return rows.map((r) => (r.tone === 'off' ? { ...r, strip: null } : r));
}

export function headerCounts(rows: SourceRow[]): {
  ok: number;
  running: number;
  needsYou: number;
  notSetUp: number;
} {
  const count = (...tones: SourceTone[]) =>
    rows.filter((r) => tones.includes(r.tone)).length;
  return {
    ok: count('ok'),
    running: count('run'),
    needsYou: count('warn', 'bad'),
    notSetUp: count('off'),
  };
}

/** The band below the list: what Shellie does with what comes in. */
export function tiles(input: SourcesInput): {
  label: string;
  value: string;
  note: string;
  share: number | null;
  help: string;
}[] {
  const { brain } = input;
  const health = brain.health;
  const log = logOf(input);
  const pictures = health?.pictures;
  const tidied = log
    ? weekOf(log, 'tidy').filter((r) => r.outcome === 'changed').length
    : null;
  const fixable = health?.tidy.fixable.length;
  const limit = brainLimitOf(brain.options);
  return [
    {
      label: 'Waiting to be captured',
      value: health ? plural(health.uncaptured, 'file') : '…',
      note: !health
        ? ''
        : health.uncaptured === 0
          ? 'Every file is in pages'
          : 'Added, not yet read into pages',
      share: null,
      help: "Files added to the brain that no capture has read into pages yet, counted in the brain's folder now.",
    },
    {
      label: 'Pictures described',
      value: pictures ? `${pictures.described} of ${pictures.total}` : '…',
      note: !pictures
        ? ''
        : pictures.total === 0
          ? 'No pictures in the sources'
          : `${pictures.missing + pictures.dropped} left; ${pictures.skipped} skipped with a reason`,
      share:
        pictures && pictures.total > 0
          ? pictures.described / pictures.total
          : null,
      help: "Pictures in the brain's sources that a page describes, of all their pictures, counted in its folder now.",
    },
    {
      label: 'Tidied by Shellie this week',
      value: tidied === null ? '…' : plural(tidied, 'time'),
      note:
        fixable === undefined
          ? ''
          : fixable === 0
            ? 'Nothing left to tidy'
            : `${plural(fixable, 'finding')} left to tidy`,
      share: null,
      help: `Tidies that fixed something ${WEEK_HELP}`,
    },
    {
      label: 'Daily limit',
      value: health
        ? limit.kind === 'tokens'
          ? `${compact(health.tokensToday)} of ${compact(limit.perDay)}`
          : usedOfLimit(limit, healthUsed(health))
        : '…',
      note: "This brain's jobs and questions, and its project's dreams",
      share: health ? shareOf(limit, healthUsed(health)) : null,
      help: "What this brain used today on this computer against its daily limit, in the limit's own unit. Change it under AI and cost, Limits.",
    },
  ];
}
