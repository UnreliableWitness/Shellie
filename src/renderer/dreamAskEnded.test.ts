import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dreamAskEnded } from './dreamAskEnded';
import { useStore } from './store';
import { installFakeApi } from './test-helpers/fakeApi';

beforeEach(() => {
  installFakeApi({});
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  useStore.setState({
    notices: [],
    askUnseen: {},
    askOnScreen: {},
    screen: { kind: 'home' },
  });
});

describe('dreamAskEnded', () => {
  it.each([
    ['changed', 'The change to “Rebase before review” is ready'],
    ['answer', 'Your question about “Rebase before review” is answered'],
    ['failed', 'The change to “Rebase before review” could not be made'],
  ] as const)('says a %s ask in words', (outcome, label) => {
    dreamAskEnded({
      repoId: 'r1',
      proposalId: 'p2',
      title: 'Rebase before review',
      outcome,
    });
    expect(useStore.getState().askUnseen['dream:r1:p2'].label).toBe(label);
  });

  it('leads to the dream, on that proposal', () => {
    dreamAskEnded({
      repoId: 'r1',
      proposalId: 'p2',
      title: 'T',
      outcome: 'changed',
    });
    useStore.getState().showAsk('dream:r1:p2');
    expect(useStore.getState().screen).toEqual({
      kind: 'dream',
      repoId: 'r1',
      proposalId: 'p2',
    });
    expect(useStore.getState().askUnseen).toEqual({});
  });

  it('says nothing for a proposal that is on screen', () => {
    useStore.getState().setAskOnScreen('dream:r1:p2', true);
    dreamAskEnded({
      repoId: 'r1',
      proposalId: 'p2',
      title: 'T',
      outcome: 'changed',
    });
    expect(useStore.getState().notices).toEqual([]);
  });
});
