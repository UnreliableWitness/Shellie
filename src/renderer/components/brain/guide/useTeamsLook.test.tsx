import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamsLook } from '../../../../shared/brainShare';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { useTeamsLook } from './useTeamsLook';

const mk = (git: TeamsLook['git'] = 'ok'): TeamsLook => ({
  oneDrive: 'ok',
  git,
  gitVersion: null,
  folders: [],
  brains: [],
});
const asks = (calls: { channel: string }[]) =>
  calls.filter((c) => c.channel === 'brain:teams:look').length;
const setVisible = (v: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => v,
  });
  document.dispatchEvent(new Event('visibilitychange'));
};
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('useTeamsLook', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setVisible('visible');
  });
  afterEach(() => {
    vi.useRealTimers();
    setVisible('visible');
  });

  it('asks at once and then every 3 s', async () => {
    const { calls } = installFakeApi({ 'brain:teams:look': () => mk() });
    const { result } = renderHook(() => useTeamsLook(true));
    await tick(0);
    expect(asks(calls)).toBe(1);
    expect(result.current.look).toEqual(mk());
    await tick(3000);
    expect(asks(calls)).toBe(2);
    await tick(3000);
    expect(asks(calls)).toBe(3);
  });

  it('never asks twice at a time', async () => {
    let release: (l: TeamsLook) => void = () => undefined;
    const { calls } = installFakeApi({
      'brain:teams:look': () => new Promise<TeamsLook>((r) => (release = r)),
    });
    renderHook(() => useTeamsLook(true));
    await tick(10000);
    expect(asks(calls)).toBe(1);
    release(mk());
    await tick(3000);
    expect(asks(calls)).toBe(2);
  });

  it('does not ask while inactive, and starts when it becomes active', async () => {
    const { calls } = installFakeApi({ 'brain:teams:look': () => mk() });
    const { rerender } = renderHook(({ a }) => useTeamsLook(a), {
      initialProps: { a: false },
    });
    await tick(9000);
    expect(asks(calls)).toBe(0);
    rerender({ a: true });
    await tick(0);
    expect(asks(calls)).toBe(1);
    rerender({ a: false });
    await tick(9000);
    expect(asks(calls)).toBe(1);
  });

  it('does not ask while the window is hidden, and asks at once when it shows', async () => {
    const { calls } = installFakeApi({ 'brain:teams:look': () => mk() });
    renderHook(() => useTeamsLook(true));
    await tick(0);
    setVisible('hidden');
    await tick(9000);
    expect(asks(calls)).toBe(1);
    setVisible('visible');
    await tick(0);
    expect(asks(calls)).toBe(2);
  });

  it('stops when unmounted', async () => {
    const { calls } = installFakeApi({ 'brain:teams:look': () => mk() });
    const { unmount } = renderHook(() => useTeamsLook(true));
    await tick(0);
    unmount();
    await tick(9000);
    expect(asks(calls)).toBe(1);
  });

  it('keeps the last answer when one fails, and clears the error on a good one', async () => {
    let fail = false;
    installFakeApi({
      'brain:teams:look': () => {
        if (fail) throw new Error('no answer');
        return mk('old');
      },
    });
    const { result } = renderHook(() => useTeamsLook(true));
    await tick(0);
    expect(result.current.look?.git).toBe('old');
    expect(result.current.error).toBeNull();
    fail = true;
    await tick(3000);
    expect(result.current.look?.git).toBe('old');
    expect(result.current.error).toBe('no answer');
    fail = false;
    await tick(3000);
    expect(result.current.error).toBeNull();
  });

  it('again asks at once', async () => {
    const { calls } = installFakeApi({ 'brain:teams:look': () => mk() });
    const { result } = renderHook(() => useTeamsLook(true));
    await tick(0);
    act(() => result.current.again());
    await tick(0);
    expect(asks(calls)).toBe(2);
  });
});
