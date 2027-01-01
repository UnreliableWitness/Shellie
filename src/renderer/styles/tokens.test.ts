import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = path.resolve(__dirname);
const tokensCss = readFileSync(path.join(dir, 'tokens.css'), 'utf8');

type RGBA = [number, number, number, number];

function parseColor(v: string): RGBA {
  const s = v.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (hex) {
    const h =
      hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    return [0, 2, 4]
      .map((i) => parseInt(h.slice(i, i + 2), 16))
      .concat(1) as RGBA;
  }
  const rgba = /^rgba?\(([^)]+)\)$/.exec(s);
  if (rgba) {
    const [r, g, b, a = '1'] = rgba[1].split(',').map((x) => x.trim());
    return [Number(r), Number(g), Number(b), Number(a)];
  }
  throw new Error(`not a colour: ${v}`);
}

/** Custom properties declared in a CSS block body. */
function decls(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi))
    out[m[1]] = m[2].trim();
  return out;
}

const classicCss = readFileSync(path.join(dir, 'look-classic.css'), 'utf8');

/** The dark and the light block of one look's file. */
function blocks(css: string, root: string) {
  const dark = css.slice(css.indexOf(`${root} {`) + root.length + 2);
  const light = css.slice(css.indexOf('@media (prefers-color-scheme: light)'));
  const body = (s: string) => decls(s.slice(0, s.indexOf('}')));
  return {
    dark: body(dark),
    light: body(light.slice(light.indexOf(`${root} {`) + root.length + 2)),
  };
}
const SYNTAX = blocks(tokensCss, ':root');
const CLASSIC = blocks(classicCss, ":root[data-look='classic']");
const DARK = { ...SYNTAX.dark, ...CLASSIC.dark };
const LIGHT = { ...SYNTAX.light, ...DARK, ...CLASSIC.light };
// What Classic shares with the light base is not in its own dark block, so the base's light value stands.
for (const k of Object.keys(SYNTAX.light))
  if (!(k in CLASSIC.dark)) LIGHT[k] = SYNTAX.light[k];

/** Every look (Loud has Calm's colours) in each theme, as the page computes it. */
const SETS = {
  'calm dark': SYNTAX.dark,
  'calm light': { ...SYNTAX.dark, ...SYNTAX.light },
  'classic dark': DARK,
  'classic light': LIGHT,
} as const;
type SetName = keyof typeof SETS;
const NAMES = Object.keys(SETS) as SetName[];
const isColour = (v: string) => /^(#|rgba?\()/.test(v);

function over(fg: RGBA, bg: RGBA): RGBA {
  const a = fg[3];
  return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a)).concat(1) as RGBA;
}
function lum([r, g, b]: RGBA): number {
  const f = (c: number) => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(
  fgVar: string,
  bgVar: string,
  t: Record<string, string>,
): number {
  const bg = parseColor(t[bgVar]);
  const fg = over(parseColor(t[fgVar]), bg);
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

const TEXT = [
  '--text',
  '--muted',
  '--link',
  '--green',
  '--red',
  '--amber',
  '--warn',
];
const CHART = [
  '--chart-claude',
  '--chart-copilot',
  '--chart-opus',
  '--chart-sonnet',
  '--chart-haiku',
  '--chart-fable',
  '--chart-you',
  '--chart-agents',
  '--chart-opencode',
  '--repo-1',
  '--repo-2',
  '--repo-3',
  '--repo-4',
  '--repo-5',
  '--repo-6',
];

describe.each(Object.entries(SETS))('%s tokens', (name, t) => {
  it.each([
    ['--on-accent', '--accent'],
    ['--on-accent', '--accent-hover'],
    ['--on-fill', '--danger'],
    ['--on-fill', '--danger-hover'],
    ...['work', 'sprint', 'brain', 'bots', 'cost', 'none'].flatMap((a) => [
      ['--on-area', `--area-${a}`],
      ['--on-area-soft', `--area-${a}`],
    ]),
  ])(`${name}: %s on %s is at least 4.5:1`, (fg, bg) =>
    expect(contrast(fg, bg, t)).toBeGreaterThanOrEqual(4.5),
  );
  it.each(
    TEXT.flatMap((fg) =>
      ['--bg-page', '--bg-card', '--bg-pane'].map((bg) => [fg, bg]),
    ),
  )(`${name}: %s on %s is at least 4.5:1`, (fg, bg) =>
    expect(contrast(fg, bg, t)).toBeGreaterThanOrEqual(4.5),
  );
  it.each(CHART)(`${name}: %s on --bg-card is at least 3:1`, (fg) =>
    expect(contrast(fg, '--bg-card', t)).toBeGreaterThanOrEqual(3),
  );
  // The text on a Week card: 12 px on the task's series colour.
  it.each(['1', '2', '3', '4', '5', '6', '7', '8', 'other'])(
    `${name}: --on-series-%s on its series colour is at least 4.5:1`,
    (n) =>
      expect(
        contrast(`--on-series-${n}`, `--series-${n}`, t),
      ).toBeGreaterThanOrEqual(4.5),
  );
});

describe('status washes', () => {
  // A warning, an error and a success row: the status colour as text on its own wash, laid over a card or the page.
  it.each(
    NAMES.flatMap((name) =>
      [
        ['--warn', '--warn-bg'],
        ['--red', '--red-bg'],
        ['--green', '--green-bg'],
      ].flatMap(([fg, wash]) =>
        ['--bg-card', '--bg-page'].map(
          (ground): [SetName, string, string, string] => [
            name,
            fg,
            wash,
            ground,
          ],
        ),
      ),
    ),
  )('%s: %s on %s over %s is at least 4.5:1', (name, fg, wash, ground) => {
    const t = SETS[name];
    const bg = over(parseColor(t[wash]), parseColor(t[ground]));
    const text = over(parseColor(t[fg]), bg);
    const [a, b] = [lum(text), lum(bg)].sort((x, y) => y - x);
    expect((a + 0.05) / (b + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('hours booked by hand', () => {
  // screens.css stripes the card with 32% of --on-fill. In light some series have white text, as they always had.
  it.each(
    (['calm dark', 'classic dark'] as const).flatMap((name) =>
      ['1', '2', '3', '4', '5', '6', '7', '8'].map((n): [SetName, string] => [
        name,
        n,
      ]),
    ),
  )(
    '%s: the text on a striped card of series %s is at least 4.5:1',
    (name, n) => {
      const t = SETS[name];
      const [white, on] = [
        parseColor(t['--on-fill']),
        parseColor(t[`--series-${n}`]),
      ];
      const striped = `rgb(${[0, 1, 2].map((i) => white[i] * 0.32 + on[i] * 0.68).join(', ')})`;
      expect(
        contrast(`--on-series-${n}`, '--striped', {
          ...t,
          '--striped': striped,
        }),
      ).toBeGreaterThanOrEqual(4.5);
    },
  );
});

describe('status words in Loud’s field', () => {
  // look-loud.css mixes 40% of the status colour into the field's own text colour.
  it.each(
    (['calm dark', 'calm light'] as const).flatMap((name) =>
      ['work', 'sprint', 'brain', 'bots', 'cost', 'none'].flatMap((a) =>
        ['--green', '--red', '--amber', '--warn'].map(
          (c): [SetName, string, string] => [name, c, `--area-${a}`],
        ),
      ),
    ),
  )('%s: %s on %s is at least 4.5:1', (name, c, area) => {
    const t = SETS[name];
    const [fg, on] = [parseColor(t[c]), parseColor(t['--on-area'])];
    const mixed = `rgb(${[0, 1, 2].map((i) => fg[i] * 0.4 + on[i] * 0.6).join(', ')})`;
    expect(
      contrast('--mixed', area, { ...t, '--mixed': mixed }),
    ).toBeGreaterThanOrEqual(4.5);
  });
});

describe('scrollbars', () => {
  it('have a thumb colour in both themes, dark ink on light and light ink on dark', () => {
    expect(parseColor(DARK['--scroll-thumb'])[0]).toBe(255);
    expect(parseColor(LIGHT['--scroll-thumb'])[0]).toBe(0);
  });
});

describe('button hover', () => {
  it('keeps the dark --btn-hover opaque as before and lightens in light', () => {
    expect(DARK['--btn-hover']).toBe('#2f2e2d');
    expect(LIGHT['--btn-hover']).toBe('rgba(0, 0, 0, 0.06)');
  });
});

describe('panes (#96)', () => {
  it('keep dark as it was: the page ground and the usual selected row', () => {
    expect(DARK['--bg-pane']).toBe(DARK['--bg-page']);
    expect(DARK['--bg-pane-selected']).toBe(DARK['--bg-selected']);
  });
  it('set the light file tree apart from the page and the diff', () => {
    expect(LIGHT['--bg-pane']).not.toBe(LIGHT['--bg-page']);
    expect(LIGHT['--bg-pane']).toBe(LIGHT['--bg-chrome']);
  });
  it.each(NAMES)(
    '%s: text on a selected pane row is at least 4.5:1',
    (name) => {
      const t = SETS[name];
      const sel = over(
        parseColor(t['--bg-pane-selected']),
        parseColor(t['--bg-pane']),
      );
      const withSel = { ...t, '--sel': `rgb(${sel.slice(0, 3).join(', ')})` };
      for (const fg of TEXT)
        expect(contrast(fg, '--sel', withSel), fg).toBeGreaterThanOrEqual(4.5);
    },
  );
});

describe('light blocks', () => {
  it('of the base overrides every colour of its dark one', () =>
    expect(
      Object.keys(SYNTAX.dark).filter(
        (k) => isColour(SYNTAX.dark[k]) && !(k in SYNTAX.light),
      ),
    ).toEqual([]));
  it('of Classic overrides every colour of its dark one, which outranks the base', () =>
    expect(
      Object.keys(CLASSIC.dark).filter(
        (k) => isColour(CLASSIC.dark[k]) && !(k in CLASSIC.light),
      ),
    ).toEqual([]));
});

describe('Classic', () => {
  it('sets every colour but those that are the same in each look', () => {
    const shared = /^--(series|on-series|repo|live|area|on-area)/;
    expect(
      Object.keys(SYNTAX.dark).filter(
        (k) =>
          isColour(SYNTAX.dark[k]) && !shared.test(k) && !(k in CLASSIC.dark),
      ),
    ).toEqual([]);
  });
});

describe('stylesheets', () => {
  // Third-party sheets imported with @import (highlight.js in docs.css) are not scanned
  // here; they must be split per colour scheme with a media condition instead.
  it('use tokens instead of colour literals', () => {
    const hits: string[] = [];
    for (const f of readdirSync(dir).filter(
      (f) => f.endsWith('.css') && f !== 'tokens.css' && !f.startsWith('look-'),
    ))
      readFileSync(path.join(dir, f), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (/#[0-9a-f]{3,8}\b|rgba?\(/i.test(line))
            hits.push(`${f}:${i + 1}: ${line.trim()}`);
        });
    expect(hits).toEqual([]);
  });
});
