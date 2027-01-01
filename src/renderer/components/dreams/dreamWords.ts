import { budgetName } from '../cost/unattendedWords';
import { amount, shareOf, usedOfLimit } from '../cost/limitWords';
import {
  failedOnLinks,
  DREAMS_NOT_ON_CODEX,
  isTaken,
  type DreamJournalEntry,
  type DreamProposal,
  type DreamProposalKind,
  type DreamResult,
  type DreamsWith,
  type DreamView,
  type DreamWait,
} from '../../../shared/dreams';
import { botModelLabel } from '../../../shared/agentModel';
import { taskSlug } from '../../../shared/naming';
import { dayStart } from '../../../shared/time';
import { hhmm, plural, shortDate } from '../../format';
import { spacedNumber } from '../../../shared/text';

type ViewRepo = DreamView['repos'][number];

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const DAY_MS = 86_400_000;

/** The day in words: today, yesterday, a weekday within the last 6 days, else "12 Nov". */
function dayWords(iso: string, now: number): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const days = Math.round(
    (dayStart(new Date(now)).getTime() - dayStart(d).getTime()) / DAY_MS,
  );
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days > 1 && days <= 6) return WEEKDAYS[d.getDay()];
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** A moment in words: "today 03:12", "yesterday 22:40", "Wed 13:05", "12 Nov". */
export function whenWords(iso: string, now: number): string {
  const day = dayWords(iso, now);
  if (/^\d/.test(day)) return day;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${day} ${hhmm(d)}`;
}

export const minutesSince = (startedAt: number, now: number): number =>
  Math.max(0, Math.floor((now - startedAt) / 60_000));

/** One decimal, no trailing ".0": 1200000 as "1.2", 5000000 as "5". */
const millions = (n: number): string => String(Math.round(n / 1e5) / 10);

/** What the project dreams with, in words: "Claude Code · Sonnet"; empty without a model. */
export const modelWords = (view: DreamView): string =>
  view.with?.model ? botModelLabel(view.with.model) : '';

/** Which of a brain's models its dreams run on. */
export const whoseModel = (by: DreamsWith | null): string =>
  by?.isSecond ? 'second model' : 'agent and model';

/** The brain, the model and the limit that dreams run on, to go after "Runs on the" or "The". */
export function dreamsRunOn(by: DreamsWith): string {
  const what = by.isSecond ? 'second model' : 'agent, model';
  const model = by.model
    ? botModelLabel(by.model)
    : by.held
      ? 'no model that dreams can use'
      : 'no model chosen';
  return `${by.brainName} brain's ${what} and daily limit: ${model}, ${amount(by.limit.kind, by.limit.perDay)} a day.`;
}

/** Why a dream is not running, in words (`dream:now` and the scheduler share them). */
export function waitLine(wait: DreamWait, by: DreamView['with']): string {
  switch (wait) {
    case 'off':
      return 'Dreams are off';
    case 'no-brain':
      return 'Waiting for a brain: this project has none here';
    case 'codex':
      return DREAMS_NOT_ON_CODEX;
    case 'model-missing':
      return by?.model
        ? `${by.model} is not available in OpenCode`
        : "Waiting for a model: the brain's settings name none";
    case 'active':
      return 'Waiting until you are away';
    case 'battery':
      return 'Waiting for mains power';
    case 'agents-busy':
      return 'Waiting: an agent is working';
    case 'running':
      return 'A dream is already running';
    case 'running-elsewhere':
      return 'Another project is dreaming';
    case 'limit':
      return "Waiting: the brain has too little of today's limit left";
    case 'budget':
      return 'Waiting: the monthly budget is used up';
    case 'budget-today':
      return `Waiting until tomorrow: today’s share of the ${budgetName(by?.model ?? null)} is used`;
    case 'plan-limit':
      return 'Waiting: its agent has reached the limit of your plan';
    case 'nothing-ready':
      return 'Nothing new to dream about';
  }
}

/** What is happening now: the running dream, or the reason none starts. */
export function nowLine(view: DreamView, now: number = Date.now()): string {
  if (view.running) {
    const name =
      view.repos.find((r) => r.id === view.running?.repoId)?.name ?? 'a repo';
    return `Dreaming about ${name}, ${minutesSince(view.running.startedAt, now)} min`;
  }
  if (view.waiting === null) return 'Waiting for the first check';
  return waitLine(view.waiting, view.with);
}

/** What the brain used today against its daily limit, with the bar's percentage (null without a brain). */
export function usageText(view: DreamView): {
  text: string;
  percent: number | null;
} {
  const { tokens } = view.usage;
  const big = (n: number) => n >= 100_000;
  if (view.with) {
    const { limit } = view.with;
    const { perDay } = limit;
    if (limit.kind === 'eur')
      return {
        text: usedOfLimit(limit, view.usage),
        percent: Math.round(shareOf(limit, view.usage) * 100),
      };
    const text =
      big(tokens) && big(perDay)
        ? `${millions(tokens)} of ${millions(perDay)} million tokens`
        : `${spacedNumber(tokens)} of ${spacedNumber(perDay)} tokens`;
    return {
      text,
      percent: Math.min(100, Math.round((tokens / perDay) * 100)),
    };
  }
  const used = big(tokens)
    ? `${millions(tokens)} million tokens`
    : `${spacedNumber(tokens)} tokens`;
  return { text: used, percent: null };
}

/** What the journal says about a past dream, up to its end. */
export function journalLine(e: DreamJournalEntry): string {
  const n = plural(e.proposals, 'proposal');
  switch (e.outcome) {
    case 'proposed': {
      // What went to the brain, named after the repo's side.
      const added = e.closed?.brain?.added ?? 0;
      const brain = added > 0 ? ` · ${added} added to the brain` : '';
      const dropped =
        e.closed && e.closed.dropped > 0
          ? ` · ${e.closed.dropped} dropped`
          : '';
      if (e.closed?.as === 'discarded')
        return added > 0
          ? `${n} · ${added} added to the brain · the rest discarded`
          : `${n} · discarded`;
      if (e.closed?.as === 'brain')
        return `${n} · ${added} added to the brain${dropped}`;
      if (e.closed?.as === 'pr' || e.closed?.as === 'pushed') {
        // With the brain's part after it the line is long enough without "created".
        const how =
          e.closed.as === 'pr' && e.closed.pr
            ? `pull request !${e.closed.pr.id}${brain ? '' : ' created'}`
            : `branch ${e.closed.branch ?? ''} pushed`.replace('  ', ' ');
        return `${n} · ${e.closed.kept} kept, ${how}${brain}${dropped}`;
      }
      if (e.closed) {
        const task = e.closed.taskName
          ? `opened as task “${e.closed.taskName}”`
          : 'opened as a task';
        return `${n} · ${e.closed.kept} kept, ${task}${brain}${dropped}`;
      }
      const checked =
        e.removedByCheck > 0
          ? ` · ${e.removedByCheck} more removed by its own check`
          : '';
      return `${n}, waiting for you${checked}`;
    }
    case 'nothing':
      return e.reason
        ? `Nothing to propose. ${e.reason}`
        : 'Nothing to propose';
    case 'interrupted':
      return e.reason === 'suspend'
        ? 'Stopped: the machine went to sleep'
        : 'Stopped: you pressed Stop';
    case 'limit':
      return "Stopped at today's limit";
    case 'wrong-model':
      return 'Thrown away: answered by another model';
    case 'failed':
      return `Failed: ${e.reason ?? 'unknown reason'}`;
  }
}

/** One repo's state in words. `now` is for the day words. */
export function repoStateLine(
  r: ViewRepo,
  view: DreamView,
  now: number = Date.now(),
): string {
  if (!view.settings.enabled || !view.settings.repos[r.id]?.on)
    return 'Its sessions are never read';
  const { result, failures, lastFailure, lastDreamAt } = r.state;
  const sessions = (n: number) => plural(n, 'new session');
  if (result)
    return r.newSessions > 0
      ? `${sessions(r.newSessions)} ${r.newSessions === 1 ? 'waits' : 'wait'} until you have reviewed ${dayWords(result.at, now)}'s dream`
      : `Its dream from ${whenWords(result.at, now)} waits for your review`;
  if (failures > 0 && lastFailure)
    return failedOnLinks(lastFailure)
      ? lastFailure
      : `Keeps failing: ${lastFailure}`;
  if (r.newSessions > 0) return sessions(r.newSessions);
  if (lastDreamAt) return `Nothing new since ${whenWords(lastDreamAt, now)}`;
  return 'Nothing new yet';
}

/** The status line at the foot of the navigation. */
export function navLine(
  view: DreamView,
  now: number = Date.now(),
): { line: string; model: string; tone: 'quiet' | 'active' | 'warn' } {
  const s = view.settings;
  if (!s.enabled) return { line: 'Dreams off', model: '', tone: 'quiet' };
  const model = modelWords(view);
  if (view.running) {
    const name =
      view.repos.find((r) => r.id === view.running?.repoId)?.name ?? 'a repo';
    return {
      line: `Dreaming about ${name}`,
      model: `${model} · ${minutesSince(view.running.startedAt, now)} min`,
      tone: 'active',
    };
  }
  return { line: 'Dreams on', model, tone: 'quiet' };
}

/** The dream step shown in the running panel. */
export function stepLine(
  step: 'reading' | 'checking',
  sessions: number | null,
): string {
  if (step === 'checking') return 'Checking its own proposals';
  return sessions && sessions > 0
    ? `Reading ${sessions} session${sessions === 1 ? '' : 's'}`
    : 'Reading sessions';
}

/** The project's own repos: the ones that can be set up to dream (a repo without a project only shows what it left). */
export const ownRepos = (view: DreamView): ViewRepo[] =>
  view.repos.filter((r) => !r.orphan);

/** The repos with a result waiting for review, as the navigation counts them. */
export const openResults = (view: DreamView): ViewRepo[] =>
  view.repos.filter((r) => r.state.result !== null);

/** The repos with a result opened as a task whose task is not made yet. */
export const openedResults = (view: DreamView): ViewRepo[] =>
  view.repos.filter((r) => r.state.opened !== null);

/** What waits for the owner: open results and results opened as a task without their task. */
export const waitingCount = (view: DreamView): number =>
  openResults(view).length + openedResults(view).length;

export const KIND_LABEL: Record<DreamProposalKind, string> = {
  'new-rule': 'New rule',
  'changed-rule': 'Changed rule',
  'new-skill': 'New skill',
  'changed-skill': 'Changed skill',
  'new-agent': 'New agent',
  'changed-agent': 'Changed agent',
  'new-page': 'New page',
  'changed-page': 'Changed page',
  'fix-page': 'Fixes page',
  conflict: 'Conflict',
};

/**
 * A proposal's short line in the list: its kind, in how many tasks it was seen and "changed" once an ask changed
 * it, or Dropped.
 */
export function proposalLine(
  p: Pick<DreamProposal, 'kind' | 'dropped' | 'evidence' | 'adjustments'>,
  /** An ask about the proposal is being worked on. */
  working = false,
): string {
  if (p.dropped) return 'Dropped';
  const tasks = new Set(p.evidence.map((e) => e.taskId)).size;
  const asks = p.adjustments ?? [];
  // The changes that stand (not taken back), and the questions that were answered.
  const changes = asks.filter((a) => a.changed && !a.undone).length;
  const answers = asks.filter(
    (a) => !a.changed && a.outcome !== 'stopped' && a.outcome !== 'failed',
  ).length;
  return [
    KIND_LABEL[p.kind],
    ...(tasks > 0 ? [`seen in ${plural(tasks, 'task')}`] : []),
    ...(changes === 0
      ? []
      : [
          changes === 1
            ? 'changed'
            : changes === 2
              ? 'changed twice'
              : `changed ${changes} times`,
        ]),
    ...(answers > 0 ? [plural(answers, 'answer')] : []),
    ...(working ? ['working'] : []),
  ].join(' · ');
}

/** The proposals of a result that still wait for the owner, in its order (dropped ones too). */
export const untaken = (r: DreamResult): DreamProposal[] =>
  r.proposals.filter((p) => !isTaken(r, p));

/** The line under the proposals when the dream's own check removed ideas; null when it removed none. */
export function checkLine(removedByCheck: number): string | null {
  if (removedByCheck <= 0) return null;
  if (removedByCheck === 1)
    return "One more idea did not survive the dream's own check. It is remembered in case it comes up again.";
  return `${removedByCheck} more ideas did not survive the dream's own check. They are remembered in case they come up again.`;
}

/**
 * The name of a task opened from a dream made at `at`: `Dream <date>`, or `Dream <date> 2`, `3`, … when a task of
 * the repo already has that name or folder. `tasks:create` refuses a clash the store does not know.
 */
export function dreamTaskName(
  at: string,
  repoId: string,
  tasks: { repoId: string | null; name: string; worktreePath: string }[],
): string {
  const mine = tasks.filter((t) => t.repoId === repoId);
  const names = new Set(mine.map((t) => t.name));
  const folders = new Set(
    mine.map((t) => t.worktreePath.split(/[\\/]/).pop() ?? ''),
  );
  const base = `Dream ${shortDate(at)}`;
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!names.has(name) && !folders.has(taskSlug(null, name))) return name;
  }
}

/**
 * How many proposals of the open results a person has still to decide about: those not left out and not sent. A result
 * whose proposals were all left out counts as one, as it still has to be closed.
 */
export const proposalsWaiting = (view: DreamView): number =>
  openResults(view).reduce((n, r) => {
    const left = r.state.result ? untaken(r.state.result) : [];
    return n + Math.max(1, left.filter((p) => !p.dropped).length);
  }, 0);
