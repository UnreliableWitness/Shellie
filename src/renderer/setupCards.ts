import type { SetupState, SetupStepDef, TaskView } from '../shared/types';
import { isReopening } from '../shared/workspaces';
import type { Thing } from './components/ui/ThingTile';

type Step = SetupState['steps'][number];
type Kind = SetupStepDef['kind'];
type CardId = 'code' | 'item' | 'brain' | 'agents';
export type CardState =
  | 'failed'
  | 'busy'
  /** All its steps ended, one with a warning. */
  | 'look'
  | 'ready'
  /** Some steps are done, none runs: the local files are copied after the work item moved. */
  | 'started'
  | 'next'
  | 'waits';
type SetupFact = { label: string; text: string; mono?: boolean };
export type SetupCard = {
  id: CardId;
  title: string;
  thing: Thing;
  /** Null when setup has no steps for it. */
  state: CardState | null;
  facts: SetupFact[];
  /** What its steps warn about; setup goes on after a warning. */
  warnings: string[];
};

const CARD_OF: Record<Kind, CardId> = {
  fetch: 'code',
  worktree: 'code',
  copy: 'code',
  'node-modules': 'code',
  command: 'code',
  'commands-wait': 'code',
  'work-item': 'item',
  'task-file': 'brain',
  brain: 'brain',
  apm: 'agents',
  terminals: 'agents',
};
const CARDS: Pick<SetupCard, 'id' | 'title' | 'thing'>[] = [
  { id: 'code', title: 'Code', thing: 'review' },
  { id: 'item', title: 'Work item', thing: 'work' },
  { id: 'brain', title: 'Brain', thing: 'brain' },
  { id: 'agents', title: 'Agents', thing: 'bots' },
];

/** What a failed step of the task's own repository is called; any other step goes by its label. */
const FAILED: Partial<Record<Kind, string>> = {
  fetch: 'The latest code could not be fetched',
  worktree: 'The branch and its folder could not be made',
  copy: 'The local files could not be copied',
  'task-file': 'The brief could not be written',
  terminals: 'The terminals could not be opened',
};

/** All that is done in another repository is about its code. */
const cardOf = ({ def }: Step): CardId =>
  def.workspaceId ? 'code' : CARD_OF[def.kind];
const textOf = (s: Step) => s.detail ?? s.def.detail;
const ended = (s: Step) => s.status === 'done' || s.status === 'warn';

function stateOf(steps: Step[]): CardState | null {
  if (steps.length === 0) return null;
  if (steps.some((s) => s.status === 'failed')) return 'failed';
  if (steps.some((s) => s.status === 'running')) return 'busy';
  if (steps.every(ended))
    return steps.some((s) => s.status === 'warn') ? 'look' : 'ready';
  return steps.some(ended) ? 'started' : 'waits';
}

const warningOf = (s: Step) =>
  s.def.kind === 'commands-wait' ? `${s.def.label} ${s.def.detail}` : textOf(s);

/**
 * A card's facts: from the summary recorded with the task, else from what the steps say (older tasks). Reopening does
 * less than what was recorded, so there only the steps count.
 */
function factsOf(
  id: CardId,
  task: TaskView,
  steps: Step[],
  planned: boolean,
): SetupFact[] {
  const reopening = isReopening(task);
  const summary = reopening ? null : task.setup.summary;
  const step = (kind: Kind) =>
    steps.find((s) => s.def.kind === kind && !s.def.workspaceId);
  const fact = (
    label: string,
    text: string | undefined,
    mono = false,
  ): SetupFact[] => (text ? [{ label, text, ...(mono ? { mono } : {}) }] : []);

  switch (id) {
    case 'code': {
      if (task.repoId === null)
        return fact('Folder', 'A folder without a repository');
      return [
        // A task on a branch that exists fetches nothing.
        ...fact(
          'Latest code',
          step('fetch')?.def.detail ?? (planned ? undefined : summary?.base),
          true,
        ),
        ...fact(
          'Branch',
          summary?.branch ?? step('worktree')?.def.detail,
          true,
        ),
        ...fact(
          'Local files',
          summary?.copy.join(', ') ?? step('copy')?.def.detail,
          true,
        ),
        ...steps
          .filter((s) => s.def.workspaceId && s.def.kind === 'worktree')
          .flatMap((s) => fact(s.def.label, s.def.detail, true)),
      ];
    }
    case 'item': {
      const s = step('work-item');
      if (s?.status === 'done' && s.detail) return fact('Change', s.detail);
      if (!summary?.workItem) return fact('Change', s?.def.detail);
      const { move, assign } = summary.workItem;
      if (!move && !assign) return fact('State', 'Stays as it is');
      return [
        ...fact('State', move ? `Moves to ${move}` : 'Stays as it is'),
        ...(assign ? fact('Assigned to', 'You') : []),
      ];
    }
    case 'brain':
      return [
        ...fact(
          'Brain',
          summary?.brain ??
            step('brain')?.def.detail ??
            (summary || (planned && !reopening)
              ? 'None for this project'
              : undefined),
        ),
        ...fact('The brief', step('task-file')?.def.detail, true),
      ];
    case 'agents':
      return [
        ...fact('Packages', step('apm')?.def.detail, true),
        ...fact(
          'Opens',
          summary ? summary.tabs.join(', ') : step('terminals')?.def.detail,
        ),
        ...fact('Then runs', summary?.commands.join(', '), true),
      ];
  }
}

/** What a task gets, as the cards of its setup page, each with how far its steps are. */
export function setupCards(task: TaskView, steps: Step[]): SetupCard[] {
  const reopening = isReopening(task);
  const cards = CARDS.flatMap((c): SetupCard[] => {
    const own = steps.filter((s) => cardOf(s) === c.id);
    if (c.id === 'item' && !task.workItem) return [];
    if (reopening && steps.length > 0 && own.length === 0) return [];
    const facts = factsOf(c.id, task, own, steps.length > 0);
    if (own.length === 0 && facts.length === 0) return [];
    return [
      {
        ...c,
        state: stateOf(own),
        facts,
        warnings: own.filter((s) => s.status === 'warn').map(warningOf),
      },
    ];
  });
  // After a failure nothing comes next until the person says so.
  const next = cards.some((c) => c.state === 'failed')
    ? undefined
    : cards.find((c) => c.state === 'waits');
  return cards.map((c) => (c === next ? { ...c, state: 'next' } : c));
}

/** The line on top of the page: what goes on, or what failed with the step's own error. */
export function setupLine(
  task: TaskView,
  steps: Step[],
  failed: boolean,
): { text: string; reason: string | null } {
  const reopening = isReopening(task);
  if (failed) {
    const s = steps.find((x) => x.status === 'failed');
    if (!s)
      return {
        text: reopening ? 'Reopening failed' : 'Setup failed',
        reason: null,
      };
    const known = s.def.workspaceId ? undefined : FAILED[s.def.kind];
    return { text: known ?? `${s.def.label} failed`, reason: s.detail ?? null };
  }
  if (reopening) return { text: 'Opening your task again', reason: null };
  const now =
    steps.find((s) => s.status === 'running') ?? steps.find((s) => !ended(s));
  const say = (text: string) => ({ text, reason: null });
  if (!now) return say('Getting your task ready');
  switch (cardOf(now)) {
    case 'code':
      return say('Getting the code');
    case 'item':
      return say('Updating the work item');
    case 'brain':
      return say(
        steps.some((s) => s.def.kind === 'brain')
          ? 'The brain is briefing your agents'
          : 'Writing the brief',
      );
    case 'agents':
      return say('Starting your agents');
  }
}
