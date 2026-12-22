import { describe, expect, it } from 'vitest';
import type { BrainBook, BrainPageRow } from '../../../../shared/brain';
import {
  chapterLights,
  focusedEnd,
  hotEnds,
  lineOpacity,
  partEnd,
  starLights,
} from './skyFocus';
import { skyLayout, type Sky } from './skyLayout';
import type { SkyFocus } from './SkyScene';

const p = (name: string) => `wiki/${name}.md`;
const row = (name: string, over: Partial<BrainPageRow> = {}): BrainPageRow => ({
  path: p(name),
  title: name,
  summary: '',
  type: 'subject',
  lastUpdated: '2026-12-01',
  confidence: null,
  verified: null,
  changedSinceVerified: false,
  sources: [],
  linkedFrom: [],
  pictures: [],
  repositories: [],
  repository: null,
  ...over,
});
const repo = (name: string, calls: string[] = []) =>
  row(name, {
    type: 'shellieRepository',
    repository: {
      role: 'work',
      relations: calls.map((to) => ({ kind: 'callsRepository', to: p(to) })),
    },
  });
const book: BrainBook = {
  chapters: [
    { title: 'One', summary: '', intro: '', pages: [p('a'), p('b')] },
    { title: 'Two', summary: '', intro: '', pages: [p('c')] },
  ],
};
/** Parts web (calls api) and api; a and b in chapter One, c in Two; web has a, api has c. */
const SKY: Sky = skyLayout(
  [
    repo('web', ['api']),
    repo('api'),
    row('a', { repositories: [p('web')] }),
    row('b', { linkedFrom: [p('a')] }),
    row('c', { repositories: [p('api')], linkedFrom: [p('b')] }),
  ],
  book,
  new Set(),
  Date.parse('2026-12-22'),
);
const star = (name: string) => SKY.stars.findIndex((s) => s.path === p(name));
const part = (name: string) => SKY.parts.findIndex((x) => x.title === name);
const focus = (over: Partial<SkyFocus> = {}): SkyFocus => ({
  selected: null,
  hovered: null,
  selectedPart: null,
  hoveredPart: null,
  matches: null,
  ...over,
});

describe('focusedEnd', () => {
  it('is the chosen star or part first, then the one under the pointer', () => {
    expect(focusedEnd(SKY, focus())).toBeNull();
    expect(focusedEnd(SKY, focus({ hovered: star('a') }))).toBe(star('a'));
    expect(
      focusedEnd(SKY, focus({ hovered: star('a'), selectedPart: part('web') })),
    ).toBe(partEnd(part('web')));
  });
});

describe('starLights', () => {
  it('lights every star alike at rest', () => {
    expect(new Set(starLights(SKY, focus()))).toEqual(new Set([1]));
  });

  it('keeps the chapters a pointed-at part is in, and fades the others whole', () => {
    const lit = starLights(SKY, focus({ hoveredPart: part('web') }));
    expect(lit[star('a')]).toBe(1);
    // In the same chapter as a, though not linked with web itself.
    expect(lit[star('b')]).toBe(1);
    expect(lit[star('c')]).toBeLessThan(0.3);
  });

  it('lights a star and what it links with as before', () => {
    const lit = starLights(SKY, focus({ selected: star('b') }));
    expect(lit[star('b')]).toBeGreaterThan(1.5);
    expect(lit[star('a')]).toBeGreaterThan(1);
    expect(lit[star('c')]).toBeGreaterThan(1);
  });

  it('lights what a search found, and dims the rest', () => {
    const lit = starLights(SKY, focus({ matches: new Set([star('c')]) }));
    expect(lit[star('c')]).toBeGreaterThan(1);
    expect(lit[star('a')]).toBeLessThan(0.3);
  });
});

describe('chapterLights', () => {
  it('is null unless a part is in focus', () => {
    expect(chapterLights(SKY, focus())).toBeNull();
    expect(chapterLights(SKY, focus({ hovered: star('a') }))).toBeNull();
  });

  it('says per chapter how many of its pages go with the part', () => {
    expect(chapterLights(SKY, focus({ selectedPart: part('api') }))).toEqual([
      0, 1,
    ]);
  });
});

describe('hotEnds', () => {
  it('draws nothing at rest or while searching', () => {
    expect(hotEnds(SKY, focus())).toEqual([]);
    expect(
      hotEnds(SKY, focus({ hovered: star('a'), matches: new Set([0]) })),
    ).toEqual([]);
  });

  it('draws a star to all it links with, parts included', () => {
    const a = star('a');
    expect(hotEnds(SKY, focus({ hovered: a }))).toEqual([
      a,
      star('b'),
      a,
      partEnd(part('web')),
    ]);
  });

  it('draws a part only to the parts it relates to, never to its pages', () => {
    const web = partEnd(part('web'));
    expect(hotEnds(SKY, focus({ hoveredPart: part('web') }))).toEqual([
      web,
      partEnd(part('api')),
    ]);
  });
});

describe('lineOpacity', () => {
  it('around parts draws no page-to-page lines, only the chapters inside', () => {
    expect(lineOpacity(SKY, focus())).toEqual({ base: 0, inner: 0.38 });
    expect(lineOpacity(SKY, focus({ hoveredPart: part('web') })).base).toBe(0);
    expect(lineOpacity(SKY, focus({ selected: star('a') })).base).toBe(0);
  });

  it('without parts keeps the lines between pages as they were', () => {
    const plain = skyLayout(
      [row('a'), row('b', { linkedFrom: [p('a')] })],
      null,
      new Set(),
      0,
    );
    expect(lineOpacity(plain, focus())).toEqual({ base: 0.38, inner: 0 });
    expect(lineOpacity(plain, focus({ selected: 0 }))).toEqual({
      base: 0.07,
      inner: 0,
    });
  });
});

describe('a part without pages', () => {
  it('fades nothing, as there is nothing of it to show', () => {
    const lone = skyLayout(
      [repo('web'), repo('new'), row('a', { repositories: [p('web')] })],
      book,
      new Set(),
      0,
    );
    const fresh = lone.parts.findIndex((x) => x.title === 'new');
    const at = focus({ hoveredPart: fresh });
    expect(chapterLights(lone, at)).toBeNull();
    expect(new Set(starLights(lone, at))).toEqual(new Set([1]));
  });
});
