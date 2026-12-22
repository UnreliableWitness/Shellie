import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { act, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const loads = vi.hoisted(() => ({ n: 0 }));
vi.mock('./pages', () => {
  loads.n++;
  return { WeekScreen: () => <p>the week</p>, TaskTerminals: () => null };
});

/** The files the entry imports statically, directly or not: what the first chunk holds. */
function staticImports(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.tsx?$/.test(file)) continue;
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(
      /^(?:import|export)\s(?!type\b)(?:[^'";]*?\sfrom\s)?'([^']+)';/gm,
    )) {
      const spec = m[1]!;
      if (!spec.startsWith('.')) {
        seen.add(spec);
        continue;
      }
      const base = resolve(dirname(file), spec);
      const found = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        resolve(base, 'index.ts'),
        resolve(base, 'index.tsx'),
      ].find((f) => /\.\w+$/.test(f) && existsSync(f));
      if (found) queue.push(found);
    }
  }
  return seen;
}

describe('the pages after the launch', () => {
  beforeEach(() => vi.resetModules());

  it('paints first, then loads every page once; a page shows without a wait', async () => {
    loads.n = 0;
    const { usePages, loadPages } = await import('./pagesLoader');
    let renders = 0;
    function Probe({ wanted }: { wanted: boolean }) {
      const { pages } = usePages(wanted);
      renders++;
      return pages && wanted ? <pages.WeekScreen /> : <p>home</p>;
    }
    const { rerender } = render(<Probe wanted={false} />);
    expect(screen.getByText('home')).toBeInTheDocument();
    // Nothing asked for it during the first render.
    expect(loads.n).toBe(0);
    await vi.waitFor(() => expect(loads.n).toBe(1));
    await act(() => loadPages());
    expect(renders).toBe(2);
    rerender(<Probe wanted />);
    expect(screen.getByText('the week')).toBeInTheDocument();
    expect(loads.n).toBe(1);
  });

  it('says so when the pages cannot be loaded', async () => {
    vi.doMock('./pages', () => {
      throw new Error('gone');
    });
    const { usePages, loadPages } = await import('./pagesLoader');
    const { result } = renderHook(() => usePages(false));
    await act(() => loadPages().catch(() => undefined));
    vi.doUnmock('./pages');
    expect(result.current).toEqual({ pages: null, failed: true });
  });

  it('keeps the terminals, the editors and the Markdown reader out of the first chunk', () => {
    const files = [...staticImports(resolve('src/renderer.tsx'))];
    // The walk itself works: it sees what the launch does need.
    expect(files.some((f) => f.endsWith('HomeScreen.tsx'))).toBe(true);
    const heavy = files.filter((f) =>
      /^(@xterm\/(?!.*\.css)|react-markdown|rehype-|remark-|yaml|monaco|three|mermaid|qrcode)|[\\/](pages|TerminalTabs|SettingsScreen|BrainScreen)\.tsx?$/.test(
        f,
      ),
    );
    expect(heavy).toEqual([]);
  });
});
