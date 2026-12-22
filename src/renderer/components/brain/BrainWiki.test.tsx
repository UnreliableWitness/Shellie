import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { useBrainPages } from './BrainWiki';

const source = (path: string) => ({ path }) as never;

describe('useBrainPages', () => {
  it('keeps its lists when a change of the brain left them as they were', async () => {
    let sources = ['sources/a.md'];
    const { calls, emit } = installFakeApi({
      'brain:sources': () => sources.map(source),
      'brain:book': () => ({ chapters: [] }),
    });
    const { result } = renderHook(() => useBrainPages('b1'));
    await waitFor(() => expect(result.current.sources).toHaveLength(1));
    await waitFor(() => expect(result.current.book).not.toBeNull());
    const before = result.current;
    const asked = () => calls.filter((c) => c.channel === 'brain:sources');
    const change = async () => {
      const n = asked().length;
      act(() => emit('brain:changed', { brainId: 'b1' }));
      await waitFor(() => expect(asked()).toHaveLength(n + 1));
      await act(() => new Promise((r) => setTimeout(r, 20)));
    };
    await change();
    expect(result.current.sources).toBe(before.sources);
    expect(result.current.book).toBe(before.book);
    expect(result.current.rows).toBe(before.rows);
    sources = ['sources/a.md', 'sources/b.md'];
    await change();
    expect(result.current.sources).toHaveLength(2);
  });
});
