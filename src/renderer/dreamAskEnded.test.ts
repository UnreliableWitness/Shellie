import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dreamAskEnded } from './dreamAskEnded';
import { useStore } from './store';
import { installFakeApi } from './test-helpers/fakeApi';

let api: ReturnType<typeof installFakeApi>;
const queue = (text: string, quote: string | null = null) => {
  useStore.getState().setAskDraft('dream:r1:p2', () => ({ text, quote }));
  useStore.getState().queueAsk('dream:r1:p2');
};
const ended = (outcome: 'changed' | 'answer' | 'failed' | 'stopped') =>
  dreamAskEnded({ repoId: 'r1', proposalId: 'p2', title: 'T', outcome });

beforeEach(() => {
  api = installFakeApi({ 'dream:adjust': () => undefined });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  useStore.setState({
    askDrafts: {},
    askQueue: {},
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

describe('the ask that waited for it', () => {
  it('is sent when the ask before it changed or answered, with its quote', () => {
    queue('and shorter', 'the example');
    ended('changed');
    expect(api.calls).toContainEqual({
      channel: 'dream:adjust',
      args: ['r1', 'p2', 'and shorter', 'the example'],
    });
    expect(useStore.getState().askQueue).toEqual({});
    queue('why?');
    ended('answer');
    expect(api.calls).toContainEqual({
      channel: 'dream:adjust',
      args: ['r1', 'p2', 'why?'],
    });
  });

  it('goes back into the box when the ask before it was stopped or could not finish, and a stop gives no sign', () => {
    queue('and shorter');
    ended('stopped');
    expect(api.calls).toEqual([]);
    expect(useStore.getState().askDrafts['dream:r1:p2'].text).toBe(
      'and shorter',
    );
    expect(useStore.getState().askUnseen).toEqual({});
    expect(useStore.getState().notices).toEqual([]);
    useStore.setState({ askDrafts: {} });
    queue('and shorter');
    ended('failed');
    expect(api.calls).toEqual([]);
    expect(useStore.getState().askDrafts['dream:r1:p2'].text).toBe(
      'and shorter',
    );
  });

  it('sends a fixed sentence when it cannot be sent: the reason can name folders', async () => {
    api = installFakeApi({
      'dream:adjust': () => {
        throw new Error('.agents is a link to rules. Allow rules instead.');
      },
    });
    queue('and shorter');
    ended('changed');
    await vi.waitFor(() =>
      expect(useStore.getState().notices[0]?.message).toContain('.agents'),
    );
    expect(api.tracked).toContainEqual({
      type: 'event',
      name: 'notice',
      props: { level: 'error', message: 'An ask that waited was not sent' },
    });
    expect(JSON.stringify(api.tracked)).not.toContain('.agents');
  });

  it('goes back into the box, with the reason said, when it cannot be sent', async () => {
    api = installFakeApi({
      'dream:adjust': () => {
        throw new Error('Take the proposal back to change it');
      },
    });
    queue('and shorter');
    ended('changed');
    await vi.waitFor(() =>
      expect(useStore.getState().askDrafts['dream:r1:p2']?.text).toBe(
        'and shorter',
      ),
    );
    expect(useStore.getState().notices.some((n) => n.level === 'error')).toBe(
      true,
    );
  });
});
