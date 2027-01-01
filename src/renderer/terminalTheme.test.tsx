import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MIN_CONTRAST, TERMINAL_THEMES, terminalTheme } from './terminalTheme';

function lum(hex: string): number {
  const f = (i: number) => {
    const x = parseInt(hex.slice(1 + i, 3 + i), 16) / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(0) + 0.7152 * f(2) + 0.0722 * f(4);
}
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

const terminalToken = (block: string) =>
  /--bg-terminal:\s*([^;]+);/.exec(block)?.[1].trim();

describe('terminal themes', () => {
  it('keeps the dark ADO page ground, blue cursor and selection', () => {
    const t = TERMINAL_THEMES['classic-dark'];
    expect(t.background).toBe('#201f1e');
    expect(t.cursor).toBe('#5ca9f2');
    expect(t.selectionBackground).toBe('rgba(0,120,212,0.4)');
    expect(t.brightBlack).toBe('#8a8886');
  });

  it('draws light terminals on a soft off-white, not white (#93)', () => {
    const bg = terminalTheme('classic-light').background!;
    expect(bg).not.toBe('#ffffff');
    expect(lum(bg)).toBeLessThan(lum('#faf9f8'));
    expect(terminalTheme('classic-light').cursorAccent).toBe(bg);
  });

  it.each([
    ['syntax', 'tokens.css'],
    ['classic', 'look-classic.css'],
  ] as const)(
    '%s matches --bg-terminal of its sheet in both schemes',
    (p, f) => {
      const css = readFileSync(path.join(__dirname, 'styles', f), 'utf8');
      const light = css.slice(
        css.indexOf('@media (prefers-color-scheme: light)'),
      );
      expect(terminalToken(css)).toBe(TERMINAL_THEMES[`${p}-dark`].background);
      expect(terminalToken(light)).toBe(
        TERMINAL_THEMES[`${p}-light`].background,
      );
    },
  );

  it.each(['syntax-light', 'classic-light'] as const)(
    '%s has soft but clear text and readable ANSI colours',
    (p) => {
      const t = TERMINAL_THEMES[p];
      const bg = t.background!;
      const fg = ratio(t.foreground!, bg);
      expect(fg).toBeGreaterThan(9);
      expect(fg).toBeLessThan(15);
      const ansi = [
        'black',
        'red',
        'green',
        'yellow',
        'blue',
        'magenta',
        'cyan',
        'white',
        'brightBlack',
        'brightRed',
        'brightGreen',
        'brightYellow',
        'brightBlue',
        'brightMagenta',
        'brightCyan',
      ] as const;
      for (const k of ansi)
        expect(ratio(t[k]!, bg), k).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('lifts low-contrast text in light only', () => {
    expect(MIN_CONTRAST).toEqual({ light: 4.5, dark: 1 });
  });

  it('defines the same colours in each theme', () => {
    for (const t of Object.values(TERMINAL_THEMES))
      expect(Object.keys(t).sort()).toEqual(
        Object.keys(TERMINAL_THEMES['syntax-dark']).sort(),
      );
  });
});
