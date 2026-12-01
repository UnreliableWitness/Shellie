import { describe, expect, it } from 'vitest';
import { TabActivity } from './TabActivity';

const make = () => {
  let now = 1000;
  const a = new TabActivity(() => now);
  return { a, tick: (ms: number) => (now += ms) };
};

describe('TabActivity', () => {
  it('knows the last state, when it came and how long the tab was quiet', () => {
    const { a, tick } = make();
    a.spawned('t');
    expect(a.view('t')).toEqual({
      state: null,
      typed: false,
      quietFor: 0,
    });
    a.status('t', 'working');
    tick(500);
    a.output('t');
    a.status('t', 'done');
    tick(2500);
    expect(a.view('t')).toEqual({
      state: 'done',
      typed: false,
      quietFor: 2500,
    });
  });

  it('sees unsent text: typed after printable input, cleared by Enter or Ctrl+C', () => {
    const { a } = make();
    a.spawned('t');
    a.input('t', 'half a pro');
    expect(a.view('t')?.typed).toBe(true);
    a.input('t', '\r');
    expect(a.view('t')?.typed).toBe(false);
    a.input('t', 'x');
    a.input('t', '\x03');
    expect(a.view('t')?.typed).toBe(false);
    // Focus and mouse reports are not keys.
    a.input('t', '\x1b[I\x1b[O\x1b[<0;10;5M');
    expect(a.view('t')?.typed).toBe(false);
    // Up recalls an earlier prompt, Esc opens a picker: the box may hold something.
    a.input('t', '\x1b[A');
    expect(a.view('t')?.typed).toBe(true);
    a.input('t', '\r');
    a.input('t', '\x1b');
    expect(a.view('t')?.typed).toBe(true);
    a.input('t', 'sent\rnext');
    expect(a.view('t')?.typed).toBe(true);
  });

  it('starts clean when the tab starts again, and forgets it on exit', () => {
    const { a } = make();
    a.spawned('t');
    a.status('t', 'working');
    a.input('t', 'abc');
    a.spawned('t');
    expect(a.view('t')).toMatchObject({ state: null, typed: false });
    a.exit('t');
    expect(a.view('t')).toBeNull();
  });

  it('tells listeners about every state until they unsubscribe', () => {
    const { a } = make();
    const seen: string[] = [];
    const off = a.onState((id, s) => seen.push(`${id}:${s}`));
    a.status('t', 'working');
    a.status('u', 'done');
    off();
    a.status('t', 'done');
    expect(seen).toEqual(['t:working', 'u:done']);
  });

  it('keeps only agent tabs it was told about', () => {
    const { a } = make();
    a.output('shell');
    a.input('shell', 'ls');
    expect(a.view('shell')).toBeNull();
  });
});

describe('TabActivity working', () => {
  it('lists the tabs whose last state is working', () => {
    const { a } = make();
    a.status('b', 'working');
    a.status('a', 'working');
    expect(a.working()).toEqual(['a', 'b']);
    a.status('a', 'done');
    expect(a.working()).toEqual(['b']);
    a.exit('b');
    expect(a.working()).toEqual([]);
  });

  it('tells listeners only when the list changes, exit included', () => {
    const { a } = make();
    const calls: string[][] = [];
    const off = a.onWorking((ids) => calls.push(ids));
    a.status('a', 'working');
    a.status('a', 'working');
    a.exit('a');
    expect(calls).toEqual([['a'], []]);
    off();
    a.status('a', 'working');
    expect(calls).toHaveLength(2);
  });

  it('drops a tab that starts again (a restart kills without an exit)', () => {
    const { a } = make();
    const calls: string[][] = [];
    a.onWorking((ids) => calls.push(ids));
    a.status('a', 'working');
    a.spawned('a');
    expect(a.working()).toEqual([]);
    expect(calls.at(-1)).toEqual([]);
  });

  it('forgets tabs that are gone without an exit (closed tabs, finished tasks)', () => {
    const { a } = make();
    const calls: string[][] = [];
    a.onWorking((ids) => calls.push(ids));
    a.status('a', 'working');
    a.status('b', 'working');
    a.retain(new Set(['b']));
    expect(a.working()).toEqual(['b']);
    expect(calls.at(-1)).toEqual(['b']);
  });
});
