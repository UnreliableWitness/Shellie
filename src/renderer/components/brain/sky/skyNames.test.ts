import { describe, expect, it } from 'vitest';
import { placeNames, type NameBox } from './skyNames';

const name = (x: number, y: number, over: Partial<NameBox> = {}): NameBox => ({
  x,
  y,
  w: 80,
  h: 18,
  up: false,
  ...over,
});

const VIEW = { w: 400, h: 400 };

describe('placeNames', () => {
  it('leaves a name with room where it is', () => {
    expect(placeNames([name(10, 10), name(10, 60)], [], VIEW)).toEqual([
      { x: 10, y: 10 },
      { x: 10, y: 60 },
    ]);
  });

  it('moves a name off a card in steps of 17, a far one up and a near one down', () => {
    const card = { x: 0, y: 100, w: 120, h: 34 };
    expect(
      placeNames([name(10, 105, { up: true }), name(20, 120)], [card], VIEW),
    ).toEqual([
      { x: 10, y: 71 },
      { x: 20, y: 137 },
    ]);
  });

  it('moves a name off one placed before it', () => {
    expect(placeNames([name(10, 10), name(40, 15)], [], VIEW)).toEqual([
      { x: 10, y: 10 },
      { x: 40, y: 32 },
    ]);
  });

  it('gives up after four steps, unless the name has to be there', () => {
    const wall = { x: 0, y: 0, w: 300, h: 300 };
    expect(placeNames([name(10, 100)], [wall], VIEW)).toEqual([null]);
    expect(placeNames([name(10, 100, { keep: true })], [wall], VIEW)).toEqual([
      { x: 10, y: 168 },
    ]);
  });

  it('keeps a name inside the view, also one that is wider', () => {
    expect(
      placeNames(
        [name(-30, 10), name(380, 40), name(5, 70, { w: 500 })],
        [],
        VIEW,
      ),
    ).toEqual([
      { x: 0, y: 10 },
      { x: 320, y: 40 },
      { x: 0, y: 70 },
    ]);
  });

  it('keeps a name inside above and below, and moves it back from there', () => {
    expect(
      placeNames(
        [
          name(10, 395),
          name(10, 390),
          name(10, -20, { up: true }),
          name(10, -5, { up: true }),
        ],
        [],
        VIEW,
      ),
    ).toEqual([
      { x: 10, y: 382 },
      { x: 10, y: 348 },
      { x: 10, y: 0 },
      { x: 10, y: 34 },
    ]);
  });
});
