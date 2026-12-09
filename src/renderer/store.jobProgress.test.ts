import { beforeEach, describe, expect, it } from 'vitest';
import {
  brainAskKey,
  brainJobKey,
  dreamAskKey,
  NO_PROGRESS,
} from '../shared/askProgress';
import { useStore } from './store';

beforeEach(() => useStore.setState({ askProgress: {} }));

describe('dropJobProgress', () => {
  it("drops the ended jobs' steps and keeps running jobs and asks", () => {
    const s = useStore.getState();
    s.setAskProgress(brainJobKey('ended'), NO_PROGRESS);
    s.setAskProgress(brainJobKey('running'), NO_PROGRESS);
    s.setAskProgress(brainAskKey('ended'), NO_PROGRESS);
    s.setAskProgress(dreamAskKey('ended'), NO_PROGRESS);
    useStore.getState().dropJobProgress(['ended', 'never-seen']);
    expect(Object.keys(useStore.getState().askProgress).sort()).toEqual(
      [
        brainJobKey('running'),
        brainAskKey('ended'),
        dreamAskKey('ended'),
      ].sort(),
    );
  });

  it('keeps the same state when there is nothing to drop', () => {
    useStore.getState().setAskProgress(brainJobKey('running'), NO_PROGRESS);
    const before = useStore.getState().askProgress;
    useStore.getState().dropJobProgress(['ended']);
    expect(useStore.getState().askProgress).toBe(before);
  });
});
