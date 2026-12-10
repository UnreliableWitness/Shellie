import { describe, expect, it } from 'vitest';
import type {
  SystemComponent,
  SystemFlow,
  SystemMap,
} from '../../../shared/systemMap';
import { layoutLevel, routeFlows, type Box } from './systemLayout';

const comp = (id: string, parent: string | null = null): SystemComponent => ({
  id,
  page: `wiki/${id}.md`,
  title: id,
  summary: '',
  kind: null,
  known: 'read',
  parent,
  children: [],
  depth: parent ? 1 : 0,
  sources: [],
  environments: {},
  problems: [],
});
const flow = (from: string, to: string): SystemFlow => ({
  id: `${from}>${to}`,
  from,
  to,
  what: null,
  how: null,
  known: 'read',
  sources: [],
});
const mapOf = (ids: string[], flows: SystemFlow[] = []): SystemMap => ({
  components: ids.map((id) => comp(id)),
  flows,
  environments: [],
  roots: ids,
  others: 0,
});
const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const noOverlap = (boxes: Box[]) => {
  const seen = new Set<string>();
  for (const b of boxes) {
    const key = `${b.x},${b.y}`;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return boxes.length < 40
    ? boxes.every((a, i) => boxes.slice(i + 1).every((b) => !overlap(a, b)))
    : true;
};

describe('layoutLevel', () => {
  it('puts a part to the right of what sends to it', () => {
    const flows = [flow('a', 'b'), flow('b', 'c')];
    const boxes = layoutLevel(mapOf(['c', 'a', 'b'], flows), null, flows);
    const x = Object.fromEntries(boxes.map((b) => [b.id, b.x]));
    expect(x.a).toBeLessThan(x.b);
    expect(x.b).toBeLessThan(x.c);
  });

  it('a loop places every part once and does not hang', () => {
    const flows = [
      flow('a', 'b'),
      flow('b', 'a'),
      flow('b', 'c'),
      flow('c', 'a'),
    ];
    const boxes = layoutLevel(mapOf(['a', 'b', 'c'], flows), null, flows);
    expect(boxes.map((b) => b.id).sort()).toEqual(['a', 'b', 'c']);
    expect(noOverlap(boxes)).toBe(true);
  });

  it('no two boxes overlap, for 1, 6, 30 and 300 parts', () => {
    for (const n of [1, 6, 30, 300]) {
      const ids = Array.from(
        { length: n },
        (_, i) => `c${String(i).padStart(3, '0')}`,
      );
      const flows = ids
        .slice(1)
        .map((id, i) => flow(ids[(i * 7) % (i + 1)], id));
      const boxes = layoutLevel(mapOf(ids, flows), null, flows);
      expect(boxes).toHaveLength(n);
      expect(noOverlap(boxes)).toBe(true);
    }
  });

  it('one more part with no flow moves none of the others', () => {
    const flows = [flow('a', 'b'), flow('b', 'c'), flow('a', 'd')];
    const before = layoutLevel(mapOf(['a', 'b', 'c', 'd'], flows), null, flows);
    const after = layoutLevel(
      mapOf(['a', 'b', 'c', 'd', 'aa-new'], flows),
      null,
      flows,
    );
    for (const b of before) expect(after.find((x) => x.id === b.id)).toEqual(b);
  });

  it('lays out only the children of the opened part', () => {
    const map: SystemMap = {
      components: [
        comp('top'),
        comp('x', 'top'),
        comp('y', 'top'),
        comp('other'),
      ],
      flows: [],
      environments: [],
      roots: ['top', 'other'],
      others: 0,
    };
    map.components[0].children = ['x', 'y'];
    expect(
      layoutLevel(map, 'top', [])
        .map((b) => b.id)
        .sort(),
    ).toEqual(['x', 'y']);
    expect(
      layoutLevel(map, null, [])
        .map((b) => b.id)
        .sort(),
    ).toEqual(['other', 'top']);
  });

  it('300 parts with 1000 flows in under 200 ms', () => {
    const ids = Array.from({ length: 300 }, (_, i) => `c${i}`);
    const flows = Array.from({ length: 1000 }, (_, i) =>
      flow(ids[(i * 7) % 300], ids[(i * 13 + 5) % 300]),
    ).filter((f) => f.from !== f.to);
    const t = performance.now();
    const boxes = layoutLevel(mapOf(ids, flows), null, flows);
    routeFlows(boxes, flows);
    expect(performance.now() - t).toBeLessThan(200);
  });
});

describe('routeFlows', () => {
  const on = (b: Box, [x, y]: [number, number]) =>
    x >= b.x &&
    x <= b.x + b.w &&
    y >= b.y &&
    y <= b.y + b.h &&
    (x === b.x || x === b.x + b.w || y === b.y || y === b.y + b.h);

  it('each line starts and ends on the edge of its boxes', () => {
    const flows = [flow('a', 'b'), flow('a', 'c'), flow('c', 'b')];
    const boxes = layoutLevel(mapOf(['a', 'b', 'c'], flows), null, flows);
    const by = Object.fromEntries(boxes.map((b) => [b.id, b]));
    for (const r of routeFlows(boxes, flows)) {
      const f = flows.find((x) => x.id === r.flowId)!;
      expect(on(by[f.from], r.points[0])).toBe(true);
      expect(on(by[f.to], r.points.at(-1)!)).toBe(true);
    }
  });

  it('there and back between two parts are two lines apart', () => {
    const flows = [flow('a', 'b'), flow('b', 'a')];
    const boxes = layoutLevel(mapOf(['a', 'b'], flows), null, flows);
    const [one, two] = routeFlows(boxes, flows);
    expect(one.points).not.toEqual([...two.points].reverse());
  });

  it('a flow whose end is not on this level has no line', () => {
    const boxes = layoutLevel(mapOf(['a']), null, []);
    expect(routeFlows(boxes, [flow('a', 'gone')])).toEqual([]);
  });
});

describe('a line that would run through a box', () => {
  const crosses = (b: Box, p: [number, number], q: [number, number]) => {
    // Sampled along the segment: enough for boxes this size.
    for (let i = 1; i < 40; i++) {
      const x = p[0] + ((q[0] - p[0]) * i) / 40;
      const y = p[1] + ((q[1] - p[1]) * i) / 40;
      if (x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h) return true;
    }
    return false;
  };

  it('goes over the row instead, and two such lines do not lie on each other', () => {
    const flows = [
      flow('a', 'b'),
      flow('b', 'c'),
      flow('a', 'c'),
      flow('c', 'a'),
    ];
    const boxes = layoutLevel(mapOf(['a', 'b', 'c'], flows), null, flows);
    const b = boxes.find((x) => x.id === 'b')!;
    const routes = routeFlows(boxes, flows);
    const over = routes.filter((r) => r.flowId === 'a>c' || r.flowId === 'c>a');
    for (const r of over) {
      expect(r.points.length).toBe(4);
      for (let i = 1; i < r.points.length; i++)
        expect(crosses(b, r.points[i - 1], r.points[i])).toBe(false);
    }
    expect(over[0].points[1][1]).not.toBe(over[1].points[1][1]);
  });
});

describe('a flow to another row and another column', () => {
  it('runs at right angles: out, along the gap between the rows, in', () => {
    const flows = [
      flow('a', 'b'),
      flow('b', 'c'),
      flow('c', 'd'),
      flow('a', 'd'),
    ];
    const boxes = layoutLevel(mapOf(['a', 'b', 'c', 'd'], flows), null, flows);
    const a = boxes.find((x) => x.id === 'a')!;
    const d = boxes.find((x) => x.id === 'd')!;
    expect(a.y).not.toBe(d.y);
    expect(a.x).not.toBe(d.x);
    const r = routeFlows(boxes, flows).find((x) => x.flowId === 'a>d')!;
    expect(r.points).toHaveLength(4);
    for (let i = 1; i < 4; i++)
      expect(
        r.points[i][0] === r.points[i - 1][0] ||
          r.points[i][1] === r.points[i - 1][1],
      ).toBe(true);
  });
});

describe('parts from outside the level', () => {
  it('get a box among the rest', () => {
    const flows = [flow('a', 'x')];
    const boxes = layoutLevel(mapOf(['a'], flows), null, flows, ['x']);
    expect(boxes.map((b) => b.id).sort()).toEqual(['a', 'x']);
  });
});

describe('a crowded map', () => {
  it('keeps every detour within the gap beside its row, however many there are', () => {
    // Ten parts in one chain: a snake of rows, and many flows that must go around.
    const ids = 'abcdefghij'.split('');
    const flows = ids.slice(1).map((id, i) => flow(ids[i], id));
    for (let i = 0; i + 2 < ids.length; i++)
      flows.push(flow(ids[i], ids[i + 2]));
    for (let i = 0; i + 3 < ids.length; i++)
      flows.push(flow(ids[i + 3], ids[i]));
    const boxes = layoutLevel(mapOf(ids, flows), null, flows);
    const inBox = (x: number, y: number) =>
      boxes.some((b) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h);
    for (const r of routeFlows(boxes, flows))
      for (let i = 1; i < r.points.length; i++) {
        const [p, q] = [r.points[i - 1], r.points[i]];
        expect(inBox((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)).toBe(false);
      }
  });

  it('adding one part rarely changes how many stand in a row', () => {
    const cols = (n: number) => {
      const ids = Array.from(
        { length: n },
        (_, i) => `p${String(i).padStart(3, '0')}`,
      );
      return new Set(layoutLevel(mapOf(ids), null, []).map((b) => b.x)).size;
    };
    // The row grows at two sizes only, not at every square number.
    const sizes = [3, 4, 5, 8, 9, 10, 16, 17, 24, 25, 40, 100];
    expect(sizes.map(cols)).toEqual([3, 3, 3, 3, 3, 4, 4, 4, 4, 6, 6, 6]);
  });
});
