import { isUnderWay, type FetchState } from '../shared/projectFetch';
import type { AppSettings } from '../shared/usage';
import type { OnboardingStep } from './components/ui/StepStrip';
import type { Screen } from './store';

type StepState = 'done' | 'todo';
export type OnboardingSteps = Record<OnboardingStep, StepState> & {
  /** True when the brain step has no project to build on: no tracker connected, or none chosen. */
  brainNeedsProject: boolean;
  /** The first unfinished step, null when all are done. */
  current: OnboardingStep | null;
};

/**
 * The brain before the repositories: with a brain, a repository is added to the project in it. The first task last,
 * so setup ends in real work.
 */
export const ONBOARDING_ORDER = [
  'agents',
  'connect',
  'brain',
  'repository',
  'first-task',
] as const satisfies readonly OnboardingStep[];

type Inputs = {
  settings: Pick<AppSettings, 'onboarding'>;
  connections: readonly unknown[];
  repos: readonly unknown[];
  /** The brains that count: callers leave out archived ones. */
  brains: readonly unknown[];
  /** This computer's tasks, finished ones too: whoever had one needs no first task. */
  tasks: readonly unknown[];
  /** A repository of a joined project waits or is being fetched: it counts as added. */
  fetching?: boolean;
};

/** Whether any of a project's fetches is still under way (`project:fetchStates`). */
export const anyFetching = (states: Record<string, FetchState>): boolean =>
  Object.values(states).some(isUnderWay);

/** Which first-run steps are done: agents checked, a tracker connected (or none chosen), a brain made, a repository added, a first task
 * started. A brain skipped in an earlier version does not count: a project always gets one. */
export function onboardingSteps({
  settings,
  connections,
  repos,
  brains,
  tasks,
  fetching = false,
}: Inputs): OnboardingSteps {
  const { agentsCheckedAt, tracker } = settings.onboarding;
  const state = (done: boolean): StepState => (done ? 'done' : 'todo');
  const steps = {
    agents: state(agentsCheckedAt !== null),
    connect: state(connections.length > 0 || tracker === 'none'),
    repository: state(repos.length > 0 || fetching),
    brain: state(
      // Without a tracker there is no project to make one for.
      brains.length > 0 || tracker === 'none',
    ),
    'first-task': state(tasks.length > 0),
  };
  const current = ONBOARDING_ORDER.find((k) => steps[k] === 'todo') ?? null;
  const brainNeedsProject = tracker === 'none' || connections.length === 0;
  return { ...steps, brainNeedsProject, current };
}

/** The project whose Set up is open or was left half way and is still there. */
export function unfinishedSetUp(
  { onboarding }: Pick<AppSettings, 'onboarding'>,
  connections: readonly { id: string }[],
): string | null {
  const { settingUp, setUpLeft = [] } = onboarding;
  return (
    [settingUp, ...setUpLeft].find(
      (id) => id && connections.some((c) => c.id === id),
    ) ?? null
  );
}

/**
 * The page the app opens on: the project whose Set up was not finished (one left on purpose only while
 * there is nothing else to open), else Get started until there is a repository or
 * it was skipped.
 */
export function firstScreen({
  settings,
  repos,
  connections = [],
}: Pick<Inputs, 'settings' | 'repos'> & {
  connections?: readonly { id: string }[];
}): 'set-up' | 'get-started' | 'home' {
  const { settingUp } = settings.onboarding;
  if (settingUp && connections.some((c) => c.id === settingUp)) return 'set-up';
  if (repos.length === 0 && unfinishedSetUp(settings, connections))
    return 'set-up';
  return repos.length === 0 && settings.onboarding.dismissedAt === null
    ? 'get-started'
    : 'home';
}

/**
 * Continue on step `left`'s page: the next unfinished step's page (never `left` again), else Home. `connectionId`: the
 * project `left` was about, for the pages after it.
 */
export function nextStep(
  steps: OnboardingSteps,
  left: OnboardingStep,
  connectionId?: string,
): Screen {
  const next = ONBOARDING_ORDER.find(
    (k) =>
      k !== left &&
      steps[k] === 'todo' &&
      // Connect was skipped: there is no project to make a brain for.
      !(k === 'brain' && steps.brainNeedsProject),
  );
  switch (next) {
    case 'agents':
      return { kind: 'computer', from: 'get-started' };
    case 'connect':
      return { kind: 'connect', from: 'get-started' };
    case 'repository':
      return {
        kind: 'add-repo',
        from: 'get-started',
        ...(connectionId && { connectionId }),
      };
    case 'brain':
      return { kind: 'brain-new', from: 'get-started' };
    case 'first-task':
      return { kind: 'first-task', ...(connectionId && { connectionId }) };
    default:
      return { kind: 'home' };
  }
}

const NOT_LOADED: Pick<AppSettings, 'onboarding'> = {
  onboarding: {
    dismissedAt: null,
    agentsCheckedAt: null,
    tracker: null,
    brain: null,
    migrated: false,
    setupDismissed: [],
  },
};

/** The steps from the store's state; settings not loaded yet count as a fresh install. */
export function stepsFrom(s: {
  settings: Pick<AppSettings, 'onboarding'> | null;
  connections: readonly unknown[];
  repos: readonly unknown[];
  brains: readonly unknown[];
  tasks: readonly unknown[];
  fetching?: boolean;
}): OnboardingSteps {
  return onboardingSteps({ ...s, settings: s.settings ?? NOT_LOADED });
}
