import { render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { BrainView } from '../../shared/brain';
import type { Connection } from '../../shared/types';
import { defaultSettings } from '../../shared/usage';
import { nextStep, type OnboardingSteps } from '../onboardingState';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { stepsNow, useOnboardingSteps } from './useOnboardingSteps';

const brain = { id: 'b1', name: 'Acme', archived: false } as BrainView;
const settings = {
  ...defaultSettings(),
  onboarding: {
    ...defaultSettings().onboarding,
    agentsCheckedAt: '2026-12-29T10:00:00.000Z',
  },
};

let shown: OnboardingSteps | null = null;
function Probe() {
  shown = useOnboardingSteps().steps;
  return null;
}

afterEach(() => {
  shown = null;
  useStore.setState({ connections: [], repos: [], tasks: [], settings: null });
});

describe('useOnboardingSteps', () => {
  it('counts a repository of a joined project that is being fetched as added', async () => {
    installFakeApi({
      'brain:list': () => [brain],
      'project:fetchStates': () => ({
        'github.com/acme/api': { state: 'waiting' },
      }),
    });
    useStore.setState({
      settings,
      connections: [{ id: 'c1' }] as Connection[],
      repos: [],
      tasks: [],
    });
    render(<Probe />);
    await waitFor(() => expect(shown?.brain).toBe('done'));
    await waitFor(() => expect(shown?.repository).toBe('done'));
    expect(shown?.current).toBe('first-task');
  });
});

describe('stepsNow', () => {
  it('takes the hook’s fetching and a brain just made', () => {
    installFakeApi({});
    useStore.setState({
      settings,
      connections: [{ id: 'c1' }] as Connection[],
      repos: [],
      tasks: [],
    });
    expect(stepsNow().brain).toBe('todo');
    expect(nextStep(stepsNow({ fetching: true }), 'agents').kind).not.toBe(
      'add-repo',
    );
    expect(stepsNow({ brains: [brain] }).brain).toBe('done');
  });
});
