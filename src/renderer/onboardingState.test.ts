import { describe, expect, it } from 'vitest';
import { defaultSettings } from '../shared/usage';
import {
  anyFetching,
  firstScreen,
  unfinishedSetUp,
  nextStep,
  onboardingSteps,
} from './onboardingState';

const onboarding = (
  o: Partial<ReturnType<typeof defaultSettings>['onboarding']> = {},
) => ({
  onboarding: {
    dismissedAt: null,
    agentsCheckedAt: null,
    tracker: null,
    brain: null,
    migrated: false,
    setupDismissed: [],
    ...o,
  },
});
const connection = { id: 'c1' };
const repo = { id: 'r1' };

describe('onboardingSteps', () => {
  it('a fresh install has every step to do, Agents first', () => {
    expect(
      onboardingSteps({
        settings: onboarding(),
        connections: [],
        repos: [],
        brains: [],
        tasks: [],
      }),
    ).toEqual({
      agents: 'todo',
      connect: 'todo',
      repository: 'todo',
      brain: 'todo',
      'first-task': 'todo',
      brainNeedsProject: true,
      current: 'agents',
    });
  });

  it('agents checked and no tracker chosen: Repository is next', () => {
    expect(
      onboardingSteps({
        settings: onboarding({ agentsCheckedAt: 'x', tracker: 'none' }),
        connections: [],
        repos: [],
        brains: [],
        tasks: [],
      }),
    ).toEqual({
      agents: 'done',
      connect: 'done',
      repository: 'todo',
      brain: 'done',
      'first-task': 'todo',
      brainNeedsProject: true,
      current: 'repository',
    });
  });

  it('a connection counts as connected; everything done leaves no current step', () => {
    expect(
      onboardingSteps({
        settings: onboarding({ agentsCheckedAt: 'x' }),
        connections: [connection],
        repos: [repo],
        brains: [{ id: 'b1' }],
        tasks: [{ id: 't1' }],
      }),
    ).toEqual({
      agents: 'done',
      connect: 'done',
      repository: 'done',
      brain: 'done',
      'first-task': 'done',
      brainNeedsProject: false,
      current: null,
    });
  });
});

describe('the brain step', () => {
  const base = { connections: [connection], repos: [repo] };
  it('is done by a brain or by having no tracker, not by a skip from before', () => {
    const at = (o: Parameters<typeof onboarding>[0], brains: unknown[]) =>
      onboardingSteps({
        ...base,
        settings: onboarding({ agentsCheckedAt: 'x', ...o }),
        brains,
        tasks: [],
      });
    expect(at({}, []).brain).toBe('todo');
    expect(at({}, []).current).toBe('brain');
    expect(at({}, [{ id: 'b' }]).brain).toBe('done');
    expect(at({ brain: 'none' }, []).brain).toBe('todo');
    expect(at({ brain: 'none' }, []).current).toBe('brain');
    expect(at({ tracker: 'none' }, []).brain).toBe('done');
  });

  it('needs a project when there is no connection or the tracker is none', () => {
    const f = (c: unknown[], tracker: 'none' | null) =>
      onboardingSteps({
        settings: onboarding({ tracker }),
        connections: c,
        repos: [],
        brains: [],
        tasks: [],
      }).brainNeedsProject;
    expect(f([], null)).toBe(true);
    expect(f([connection], 'none')).toBe(true);
    expect(f([connection], null)).toBe(false);
  });
});

describe('firstScreen', () => {
  it('opens on a project that was being set up, while it is there', () => {
    const settings = onboarding({ settingUp: 'c1' });
    const connections = [{ id: 'c1' }];
    for (const repos of [[], [repo]])
      expect(firstScreen({ settings, repos, connections })).toBe('set-up');
    expect(firstScreen({ settings, repos: [repo], connections: [] })).toBe(
      'home',
    );
  });
  it('opens on a set-up that was left while there is no repository yet', () => {
    const settings = onboarding({ setUpLeft: ['gone', 'c1'] });
    const connections = [{ id: 'c1' }];
    expect(firstScreen({ settings, repos: [], connections })).toBe('set-up');
    expect(firstScreen({ settings, repos: [repo], connections })).toBe('home');
    expect(unfinishedSetUp(settings, connections)).toBe('c1');
    expect(unfinishedSetUp(settings, [])).toBeNull();
  });
  it('opens Get started without a repository until it is dismissed', () => {
    expect(firstScreen({ settings: onboarding(), repos: [] })).toBe(
      'get-started',
    );
    expect(
      firstScreen({ settings: onboarding({ dismissedAt: 'x' }), repos: [] }),
    ).toBe('home');
    expect(firstScreen({ settings: onboarding(), repos: [repo] })).toBe('home');
  });
});

describe('after a step page', () => {
  const steps = (
    o: Parameters<typeof onboarding>[0],
    c = 0,
    r = 0,
    brains: unknown[] = [],
  ) =>
    onboardingSteps({
      settings: onboarding(o),
      connections: Array(c).fill(connection),
      repos: Array(r).fill(repo),
      brains,
      tasks: [],
    });

  it('Continue goes to the next unfinished step page: connect, brain, repository, first task', () => {
    const checked = { agentsCheckedAt: 'x' };
    expect(nextStep(steps({}), 'connect')).toEqual({
      kind: 'computer',
      from: 'get-started',
    });
    expect(nextStep(steps(checked), 'agents')).toEqual({
      kind: 'connect',
      from: 'get-started',
    });
    expect(nextStep(steps(checked, 1), 'connect')).toEqual({
      kind: 'brain-new',
      from: 'get-started',
    });
    expect(nextStep(steps(checked, 1, 0, [{}]), 'brain')).toEqual({
      kind: 'add-repo',
      from: 'get-started',
    });
    expect(nextStep(steps(checked, 1, 1, [{}]), 'repository')).toEqual({
      kind: 'first-task',
    });
  });

  it('goes Home once there is a task', () => {
    const all = onboardingSteps({
      settings: onboarding({ agentsCheckedAt: 'x' }),
      connections: [connection],
      repos: [repo],
      brains: [{}],
      tasks: [{}],
    });
    expect(nextStep(all, 'repository')).toEqual({ kind: 'home' });
  });

  it('without a project the brain step is passed over: it has nothing to make one for', () => {
    expect(nextStep(steps({ agentsCheckedAt: 'x' }), 'connect')).toEqual({
      kind: 'add-repo',
      from: 'get-started',
    });
  });

  it('the next page is told which project it is for', () => {
    expect(
      nextStep(steps({ agentsCheckedAt: 'x' }, 1, 0, [{}]), 'brain', 'c2'),
    ).toEqual({ kind: 'add-repo', from: 'get-started', connectionId: 'c2' });
    expect(
      nextStep(steps({ agentsCheckedAt: 'x' }, 1, 1, [{}]), 'repository', 'c2'),
    ).toEqual({ kind: 'first-task', connectionId: 'c2' });
  });

  it('Continue never returns to the step just left, even before its save lands', () => {
    expect(nextStep(steps({}), 'agents')).toEqual({
      kind: 'connect',
      from: 'get-started',
    });
  });
});

describe('after a join', () => {
  const joined = {
    settings: onboarding({ agentsCheckedAt: 'x' }),
    connections: [connection],
    repos: [],
    brains: [{ id: 'b1' }],
    tasks: [],
  };

  it('a repository being fetched counts as added; connect and brain are done by the join', () => {
    const steps = onboardingSteps({ ...joined, fetching: true });
    expect(steps.connect).toBe('done');
    expect(steps.repository).toBe('done');
    expect(steps.brain).toBe('done');
    expect(steps.current).toBe('first-task');
  });

  it('without a fetch or a repository the repository step is still to do', () => {
    expect(onboardingSteps(joined).repository).toBe('todo');
    expect(onboardingSteps(joined).current).toBe('repository');
  });

  it('anyFetching: waiting and fetching count, ended fetches do not', () => {
    expect(anyFetching({ a: { state: 'waiting' } })).toBe(true);
    expect(
      anyFetching({ a: { state: 'fetching', step: 'receiving', percent: 3 } }),
    ).toBe(true);
    expect(
      anyFetching({
        a: { state: 'done', repoId: 'r' },
        b: { state: 'failed', reason: 'x', message: 'y' },
        c: { state: 'cancelled' },
      }),
    ).toBe(false);
    expect(anyFetching({})).toBe(false);
  });

  it('someone who dismissed Get started, or has repositories, is not sent back', () => {
    expect(
      firstScreen({ settings: onboarding({ dismissedAt: 'x' }), repos: [] }),
    ).toBe('home');
    expect(firstScreen({ settings: onboarding(), repos: [repo] })).toBe('home');
  });
});
