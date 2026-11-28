import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from './store';
import { installFakeApi } from './test-helpers/fakeApi';

const go = vi.fn();
const sign = (label = 'The brain answered “Why?”') => ({ label, go });
let focused = true;

beforeEach(() => {
  go.mockReset();
  focused = true;
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  installFakeApi({});
  useStore.setState({ notices: [], askUnseen: {}, askOnScreen: {} });
});

const s = () => useStore.getState();

describe('a run that ended while its thread was not looked at', () => {
  it('is marked unseen and said in a notice that leads to it', () => {
    s().askEnded('brain:t1', sign());
    expect(s().askUnseen['brain:t1']).toMatchObject({
      label: 'The brain answered “Why?”',
    });
    const [notice] = s().notices;
    expect(notice).toMatchObject({
      level: 'info',
      message: 'The brain answered “Why?”',
      action: { label: 'Show' },
    });
    notice.action?.run();
    expect(go).toHaveBeenCalledTimes(1);
    // Going there is looking at it.
    expect(s().askUnseen['brain:t1']).toBeUndefined();
  });

  it('gives no sign for a thread that is on screen in a focused window', () => {
    s().setAskOnScreen('brain:t1', true);
    s().askEnded('brain:t1', sign());
    expect(s().askUnseen).toEqual({});
    expect(s().notices).toEqual([]);
  });

  it('gives the sign when the window is not the one in front', () => {
    s().setAskOnScreen('brain:t1', true);
    focused = false;
    s().askEnded('brain:t1', sign());
    expect(s().askUnseen['brain:t1']).toBeDefined();
  });

  it('is seen once its thread shows, and counts every view that shows it', () => {
    s().askEnded('brain:t1', sign());
    s().setAskOnScreen('brain:t1', true);
    expect(s().askUnseen['brain:t1']).toBeUndefined();
    s().setAskOnScreen('brain:t1', true);
    s().setAskOnScreen('brain:t1', false);
    s().askEnded('brain:t1', sign());
    expect(s().askUnseen).toEqual({});
    s().setAskOnScreen('brain:t1', false);
    s().askEnded('brain:t1', sign());
    expect(s().askUnseen['brain:t1']).toBeDefined();
  });

  it('keeps each thread’s sign apart', () => {
    s().askEnded('brain:t1', sign('one'));
    s().askEnded('dream:r1:p1', sign('two'));
    expect(Object.keys(s().askUnseen).sort()).toEqual([
      'brain:t1',
      'dream:r1:p1',
    ]);
    expect(s().notices).toHaveLength(2);
  });
});
