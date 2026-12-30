import { describe, expect, it } from 'vitest';
import { shareValues } from './shareValues';

type Row = {
  id: number;
  name?: string | null;
  part?: Record<string, string | number | null> | null;
};

describe('shareValues', () => {
  it('changes no value, whatever the rows have or miss', () => {
    let seed = 3;
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
    const text = () => ['a', 'b', '', 'constructor', '__proto__'][random(5)];
    const row = (id: number): Row => ({
      id,
      ...(random(4) ? { name: random(5) ? text() : null } : {}),
      ...(random(4)
        ? {
            part: random(5)
              ? Object.fromEntries(
                  ['x', 'y', 'z']
                    .filter(() => random(3) > 0)
                    .map((k) => [k, random(3) ? text() : random(2)]),
                )
              : null,
          }
        : {}),
    });
    const rows = Array.from({ length: 3000 }, (_, i) => row(i));
    const share = shareValues<Row>(['name'], ['part']);
    expect(structuredClone(rows).map(share)).toEqual(rows);
  });

  it('gives equal parts that follow each other as one object, and only equal ones', () => {
    const share = shareValues<Row>([], ['part']);
    const parts: Row['part'][] = [
      { x: 'a' },
      { x: 'a' },
      { x: 'a', y: 1 },
      { x: 'a' },
    ];
    const [a, b, more, fewer] = parts.map((part, id) => share({ id, part }));
    expect(b.part).toBe(a.part);
    expect(more.part).toEqual({ x: 'a', y: 1 });
    expect(fewer.part).toEqual({ x: 'a' });
    expect(fewer.part).not.toBe(more.part);
  });
});
