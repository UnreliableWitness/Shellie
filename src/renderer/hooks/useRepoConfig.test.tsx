import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Repo } from '../../shared/types';
import { useStore } from '../store';
import { installFakeApi, noOverrides } from '../test-helpers/fakeApi';
import { invalidateRepoConfig, useRepoConfig } from './useRepoConfig';

const repo = (id: string): Repo => ({
  id,
  name: id,
  path: `/src/${id}`,
  baseBranch: 'main',
  connectionId: null,
  configFound: true,
  discovered: false,
  managed: false,
  overrides: {},
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
});

const configWith = (run: Record<string, string>) => ({
  worktreeRoot: '/w',
  ...noOverrides,
  config: {
    base: 'main',
    branch: '{type}/{id}-{slug}',
    copy: [],
    setup: [],
    run,
    found: true,
  },
});

beforeEach(() => {
  invalidateRepoConfig();
  useStore.setState({ repos: [repo('r1')] });
});

describe('useRepoConfig', () => {
  it('refetches a mounted repo after repos:changed', async () => {
    let run: Record<string, string> = { dev: 'npm run dev' };
    const { emit } = installFakeApi({
      'repos:config': () => configWith(run),
    });
    const { result } = renderHook(() => useRepoConfig('r1'));
    await waitFor(() =>
      expect(result.current?.config.run).toEqual({ dev: 'npm run dev' }),
    );
    run = { dev: 'pnpm dev' };
    act(() => emit('repos:changed', [repo('r1')]));
    await waitFor(() =>
      expect(result.current?.config.run).toEqual({ dev: 'pnpm dev' }),
    );
  });

  it('does not ask again for a repo that repos:changed no longer lists (#531)', async () => {
    const config = vi.fn(() => configWith({}));
    const { emit } = installFakeApi({ 'repos:config': config });
    const notify = vi.fn();
    useStore.setState({ notify });
    const { result } = renderHook(() => useRepoConfig('r1'));
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(config).toHaveBeenCalledTimes(1);
    act(() => emit('repos:changed', [repo('r2')]));
    expect(result.current).toBeNull();
    await act(async () => {});
    expect(config).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it('does not ask on mount for a repo the store no longer lists (#531)', async () => {
    const config = vi.fn(() => configWith({}));
    installFakeApi({ 'repos:config': config });
    const notify = vi.fn();
    useStore.setState({ notify, repos: [repo('r2')] });
    const { result } = renderHook(() => useRepoConfig('r1'));
    await act(async () => {});
    expect(result.current).toBeNull();
    expect(config).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});
