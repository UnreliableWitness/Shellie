import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { titleBarKind } from '../shared/titleBar';
import {
  chromeColors,
  splashBackground,
  titleBarOptions,
  windowBackground,
} from './windowChrome';

describe('titleBarOptions', () => {
  it('puts the macOS traffic lights inside the 40 px header, vertically centred', () => {
    for (const scheme of ['dark', 'light'] as const)
      expect(titleBarOptions('darwin', scheme, 'calm')).toEqual({
        titleBarStyle: 'hidden',
        trafficLightPosition: { x: 14, y: 13 },
      });
  });

  it('draws the Windows controls over the header in its colours and height', () => {
    expect(titleBarOptions('win32', 'dark', 'classic')).toEqual({
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#1b1a19', symbolColor: '#e8e8e8', height: 40 },
    });
    expect(titleBarOptions('win32', 'light', 'classic')).toEqual({
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#f3f2f1', symbolColor: '#1b1a19', height: 40 },
    });
  });

  it('keeps the system title bar elsewhere', () => {
    expect(titleBarOptions('linux', 'light', 'calm')).toEqual({});
  });
});

/** A token of a look's stylesheet, per scheme. */
function token(file: string, name: string): Record<'dark' | 'light', string> {
  const css = readFileSync(`src/renderer/styles/${file}`, 'utf8');
  const cut = css.indexOf('@media (prefers-color-scheme: light)');
  const of = (s: string) =>
    new RegExp(`${name}:\\s*([^;]+);`).exec(s)?.[1] ?? '';
  return { dark: of(css.slice(0, cut)), light: of(css.slice(cut)) };
}

describe.each([
  ['calm', 'tokens.css'],
  ['loud', 'tokens.css'],
  ['classic', 'look-classic.css'],
] as const)('the window in %s', (look, file) => {
  it.each(['dark', 'light'] as const)('has the page’s %s colours', (scheme) => {
    expect(chromeColors(scheme, look).color).toBe(
      token(file, '--bg-chrome')[scheme],
    );
    expect(windowBackground(scheme, look)).toBe(
      token(file, '--bg-page')[scheme],
    );
    expect(splashBackground(scheme, look)).toBe(
      token(file, '--bg-chrome')[scheme],
    );
  });
});

describe('titleBarKind', () => {
  it('maps platforms to how the renderer reserves room for the window controls', () => {
    expect(titleBarKind('darwin')).toBe('inset');
    expect(titleBarKind('win32')).toBe('overlay');
    expect(titleBarKind('linux')).toBe('native');
  });
});
