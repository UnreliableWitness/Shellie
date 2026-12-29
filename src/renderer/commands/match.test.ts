import { describe, expect, it } from 'vitest';
import { rank } from './match';
import type { Command } from './types';

const cmd = (title: string): Command => ({
  id: title,
  title,
  group: 'goto',
  run: () => undefined,
});
const titles = (cs: Command[]) => cs.map((c) => c.title);

describe('rank', () => {
  const all = [
    cmd('Switch to project Rome'),
    cmd('Sprint'),
    cmd('Show changes'),
    cmd('Home'),
  ];

  it('returns the commands as given for an empty query', () => {
    expect(rank('', all)).toBe(all);
    expect(rank('  ', all)).toBe(all);
  });

  it('puts a substring match before a scattered one', () => {
    expect(titles(rank('spr', all))).toEqual([
      'Sprint',
      'Switch to project Rome',
    ]);
  });

  it('matches letters in order, whatever their case', () => {
    expect(titles(rank('SC', all))).toContain('Show changes');
  });

  it('puts an earlier substring before a later one', () => {
    expect(titles(rank('om', all))).toEqual(['Home', 'Switch to project Rome']);
  });

  it('returns nothing when nothing matches', () => {
    expect(rank('zzz', all)).toEqual([]);
  });

  it('finds a command by an everyday word, after the titles that hold it', () => {
    const cost = { ...cmd('AI and cost'), keywords: ['invoice'] };
    const theme = { ...cmd('Theme'), keywords: ['dark'], onlyAsked: true };
    const some = [cost, theme, cmd('Invoice page')];
    expect(titles(rank('invo', some))).toEqual(['Invoice page', 'AI and cost']);
    expect(titles(rank('dark', some))).toEqual(['Theme']);
    // Not in the list until its name is typed, and not for letters that happen to be in it.
    expect(titles(rank('', some))).not.toContain('Theme');
    expect(titles(rank('t', some))).not.toContain('Theme');
    expect(titles(rank('tm', some))).not.toContain('Theme');
  });
});

describe('a command that is being tried', () => {
  it('is only listed when its whole title is typed', () => {
    const c: Command = {
      id: 'x',
      title: 'Live view',
      group: 'goto',
      whole: true,
      run: () => {},
    };
    for (const q of ['', 'l', 'live', 'live vie', 'view', 'live view x'])
      expect(rank(q, [c])).toEqual([]);
    expect(rank(' Live View ', [c])).toEqual([c]);
  });
});
