import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamsLook } from '../../../../shared/brainShare';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { useTeamsLook, worseThan } from './useTeamsLook';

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

  it('one worse look is not shown, two in a row are', async () => {
    let od: TeamsLook['oneDrive'] = 'ok';
    installFakeApi({ 'brain:teams:look': () => ({ ...mk(), oneDrive: od }) });
    const { result } = renderHook(() => useTeamsLook(true));
    await tick(0);
    od = 'stopped';
    await tick(3000);
    expect(result.current.look?.oneDrive).toBe('ok');
    await tick(3000);
    expect(result.current.look?.oneDrive).toBe('stopped');
  });

  it('a worse look between good ones never shows', async () => {
    let od: TeamsLook['oneDrive'] = 'ok';
    installFakeApi({ 'brain:teams:look': () => ({ ...mk(), oneDrive: od }) });
    const { result } = renderHook(() => useTeamsLook(true));
    await tick(0);
    od = 'stopped';
    await tick(3000);
    od = 'ok';
    await tick(3000);
    od = 'stopped';
    await tick(3000);
    expect(result.current.look?.oneDrive).toBe('ok');
  });

  it('what the person asks for with again is taken as it is', async () => {
    let od: TeamsLook['oneDrive'] = 'ok';
    installFakeApi({ 'brain:teams:look': () => ({ ...mk(), oneDrive: od }) });
    const { result } = renderHook(() => useTeamsLook(true));
    await tick(0);
    od = 'stopped';
    act(() => result.current.again());
    await tick(0);
    expect(result.current.look?.oneDrive).toBe('stopped');
  });

  it('asks one question at a time across active false and true again', async () => {
    const resolvers: ((l: TeamsLook) => void)[] = [];
    const { calls } = installFakeApi({
      'brain:teams:look': () =>
        new Promise<TeamsLook>((r) => resolvers.push(r)),
    });
    const { result, rerender } = renderHook(({ a }) => useTeamsLook(a), {
      initialProps: { a: true },
    });
    await tick(0);
    rerender({ a: false });
    rerender({ a: true });
    await tick(0);
    expect(asks(calls)).toBe(1);
    await act(async () => resolvers[0](mk('old')));
    expect(result.current.look?.git).toBe('old');
  });

  it('a throw of invoke does not leave it stuck', async () => {
    let boom = true;
    const { calls } = installFakeApi({
      'brain:teams:look': () => {
        if (boom) throw new Error('sync');
        return mk();
      },
    });
    const { result } = renderHook(() => useTeamsLook(true));
    await tick(0);
    expect(result.current.error).toBe('sync');
    boom = false;
    await tick(3000);
    expect(asks(calls)).toBe(2);
    expect(result.current.look).toEqual(mk());
  });
});

describe('worseThan', () => {
  const f = (path: string) => ({ name: path, path, account: 'W' });
  const b = (path: string, ready = true) => ({
    path,
    name: path,
    project: null,
    connectionId: null,
    alreadyHave: false,
    ready,
  });
  it('is worse when OneDrive was ok and is not', () => {
    expect(worseThan({ ...mk(), oneDrive: 'stopped' }, mk())).toBe(true);
    expect(worseThan(mk(), { ...mk(), oneDrive: 'stopped' })).toBe(false);
    expect(
      worseThan(
        { ...mk(), oneDrive: 'missing' },
        { ...mk(), oneDrive: 'stopped' },
      ),
    ).toBe(false);
  });
  it('is worse when git was ok and is not', () => {
    expect(worseThan(mk('old'), mk())).toBe(true);
    expect(worseThan(mk(), mk('old'))).toBe(false);
  });
  it('is worse when a folder or brain that was listed is gone', () => {
    const shown = { ...mk(), folders: [f('/a')], brains: [b('/x')] };
    expect(worseThan({ ...shown, folders: [] }, shown)).toBe(true);
    expect(worseThan({ ...shown, brains: [] }, shown)).toBe(true);
    expect(worseThan({ ...shown, folders: [f('/a'), f('/c')] }, shown)).toBe(
      false,
    );
    expect(
      worseThan({ ...mk(), folders: [f('/z')], brains: [b('/x')] }, shown),
    ).toBe(true);
  });
  it('is worse when a brain stops being ready', () => {
    const shown = { ...mk(), brains: [b('/x')] };
    expect(worseThan({ ...mk(), brains: [b('/x', false)] }, shown)).toBe(true);
    expect(worseThan(shown, { ...mk(), brains: [b('/x', false)] })).toBe(false);
  });
});
