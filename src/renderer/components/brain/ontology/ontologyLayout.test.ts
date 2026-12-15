import { describe, expect, it } from 'vitest';
import type { OntologyMap } from '../../../../shared/brainOntologyMap';
import { kind, line, own, sample } from '../../../test-helpers/ontologySample';
import type { MapCard, MapLayout } from '../system/systemLayout';
import { layoutOntology, relationWords } from './ontologyLayout';

// ---------------------------------------------------------------- fixtures

/** Only core: two frames. */
function coreOnly(): OntologyMap {
  const m = sample();
  return {
    ...m,
    kinds: m.kinds.filter((k) => !k.own),
    lines: m.lines.filter((l) => !['mapping', 'gap', 'field'].includes(l.from)),
    questions: [],
  };
}

/** 12 page kinds, 8 record kinds, 10 relations, in every direction and over several rows. */
function generated(): OntologyMap {
  const pages = Array.from({ length: 12 }, (_, i) =>
    kind(`p${i}`, { count: i + 1, pages: i + 1 }),
  );
  const records = Array.from({ length: 8 }, (_, i) =>
    kind(`r${i}`, { kind: 'record', count: 2 * i + 1, pages: 2 }),
  );
  const pairs: [string, string][] = [
    ['p0', 'p11'],
    ['p3', 'p4'],
    ['p7', 'p7'],
    ['r0', 'p2'],
    ['r5', 'p9'],
    ['p1', 'r6'],
    ['p10', 'r1'],
    ['r2', 'r7'],
    ['r3', 'p5'],
    ['p6', 'r4'],
  ];
  return {
    kinds: [...pages, ...records],
    lines: pairs.map(([a, b], i) => line(`rel${i}`, a, b)),
    questions: [],
    proposal: null,
    hiddenCoreKinds: [],
    proposalInvalid: null,
    backfill: null,
    canTakeBack: false,
    proposeGaveUp: false,
    proposedBefore: false,
    keptHere: true,
    keeper: null,
  };
}

/** A brain of any shape: kinds in every frame, relations at random (self ones too), from a seed. */
function random(seed: number): OntologyMap {
  let x = seed;
  const rnd = () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
  const n = (most: number) => Math.floor(rnd() * (most + 1));
  const kinds = [
    ...Array.from({ length: 1 + n(13) }, (_, i) => kind(`p${i}`)),
    ...Array.from({ length: n(8) }, (_, i) =>
      kind(`r${i}`, { kind: 'record' }),
    ),
    ...Array.from({ length: n(9) }, (_, i) => own(`o${i}`)),
  ];
  const lines = Array.from({ length: n(16) }, (_, i) =>
    line(
      `rel${i}`,
      kinds[n(kinds.length - 1)].name,
      kinds[n(kinds.length - 1)].name,
    ),
  );
  return {
    kinds,
    lines,
    questions: [],
    proposal: null,
    hiddenCoreKinds: [],
    proposalInvalid: null,
    backfill: null,
    canTakeBack: false,
    proposeGaveUp: false,
    proposedBefore: false,
    keptHere: true,
    keeper: null,
  };
}

const card = (l: MapLayout, id: string): MapCard => {
  const c = l.cards.find((x) => x.id === id);
  if (!c) throw new Error(`no card ${id}`);
  return c;
};

// ---------------------------------------------------------------- geometry

type Pt = [number, number];
type Box = { x: number; y: number; w: number; h: number };

function subpaths(d: string): Pt[][] {
  const tokens = d.match(/[MLHV]|-?\d+(?:\.\d+)?/g) ?? [];
  const out: Pt[][] = [];
  let cur: Pt[] = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i < tokens.length;) {
    const cmd = tokens[i++];
    if (cmd === 'M' || cmd === 'L') {
      x = Number(tokens[i++]);
      y = Number(tokens[i++]);
      if (cmd === 'M') {
        if (cur.length) out.push(cur);
        cur = [];
      }
    } else if (cmd === 'H') x = Number(tokens[i++]);
    else if (cmd === 'V') y = Number(tokens[i++]);
    else throw new Error(`unexpected ${cmd} in ${d}`);
    cur.push([x, y]);
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Whether the segment a-b has a point strictly inside the box (Liang-Barsky on the box shrunk by half a pixel). */
function crossesInside(a: Pt, b: Pt, r: Box): boolean {
  const e = 0.5;
  const [x0, y0] = a;
  const dx = b[0] - x0;
  const dy = b[1] - y0;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number) => {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return (
    clip(-dx, x0 - (r.x + e)) &&
    clip(dx, r.x + r.w - e - x0) &&
    clip(-dy, y0 - (r.y + e)) &&
    clip(dy, r.y + r.h - e - y0) &&
    t0 < t1
  );
}

const onEdge = ([x, y]: Pt, r: Box, slack: number) =>
  x > r.x &&
  x < r.x + r.w &&
  (Math.abs(y - r.y) <= slack || Math.abs(y - (r.y + r.h)) <= slack);

/** Arrows leave and enter cards on their top or bottom, turn at right angles, and no segment crosses a card. */
function checkGeometry(l: MapLayout) {
  for (const a of l.cards)
    for (const b of l.cards)
      if (a !== b)
        expect(
          a.x + a.w <= b.x ||
            b.x + b.w <= a.x ||
            a.y + a.h <= b.y ||
            b.y + b.h <= a.y,
          `${a.id} overlaps ${b.id}`,
        ).toBe(true);
  const runs: { y: number; x0: number; x1: number; arrow: string }[] = [];
  const stems: { x: number; y0: number; y1: number; arrow: string }[] = [];
  for (const a of l.arrows) {
    const [fromId, toId] = a.key.split('|');
    const from = card(l, fromId);
    const to = card(l, toId);
    const [route, ...rest] = subpaths(a.d);
    expect(onEdge(route[0], from, 0), `${a.key} start`).toBe(true);
    expect(onEdge(route[route.length - 1], to, 3), `${a.key} end`).toBe(true);
    for (const path of [route, ...rest])
      for (let i = 1; i < path.length; i++)
        for (const c of l.cards)
          expect(
            crossesInside(path[i - 1], path[i], c),
            `${a.key} crosses ${c.id}: ${path[i - 1]} -> ${path[i]}`,
          ).toBe(false);
    for (let i = 1; i < route.length; i++) {
      const [p, q] = [route[i - 1], route[i]];
      expect(p[0] === q[0] || p[1] === q[1], `${a.key} not right-angled`).toBe(
        true,
      );
      if (p[1] === q[1] && p[0] !== q[0])
        runs.push({
          y: p[1],
          x0: Math.min(p[0], q[0]),
          x1: Math.max(p[0], q[0]),
          arrow: a.key,
        });
      if (p[0] === q[0] && p[1] !== q[1])
        stems.push({
          x: p[0],
          y0: Math.min(p[1], q[1]),
          y1: Math.max(p[1], q[1]),
          arrow: a.key,
        });
    }
  }
  // No two arrows share a stretch of a vertical line: that would draw a connection that does not exist.
  for (const a of stems)
    for (const b of stems)
      if (a.arrow !== b.arrow && a.x === b.x)
        expect(
          a.y1 <= b.y0 || b.y1 <= a.y0,
          `${a.arrow} and ${b.arrow} overlap at x ${a.x}`,
        ).toBe(true);
  // Two arrows never run on top of one another.
  for (const a of runs)
    for (const b of runs)
      if (a.arrow !== b.arrow && a.y === b.y)
        expect(
          a.x1 + 8 <= b.x0 || b.x1 + 8 <= a.x0,
          `${a.arrow} and ${b.arrow} share a lane`,
        ).toBe(true);
}

// ---------------------------------------------------------------- tests

describe('layoutOntology, the map of kinds', () => {
  it('draws the mock: three frames in its order with its labels, the cards where the mock has them', () => {
    // The mock's questions row is now above the canvas (it wraps at 960 × 600): everything stands 30 higher than there.
    const l = layoutOntology(sample(), { inside: null }, null, null, {});
    expect(l.frames).toEqual([
      {
        id: null,
        x: 40,
        y: 40,
        w: 1120,
        h: 150,
        label:
          'Pages · core, in every brain · lesson, glossary and digest not shown',
      },
      {
        id: null,
        x: 40,
        y: 220,
        w: 1120,
        h: 150,
        label: 'Facts inside pages · core',
      },
      {
        id: null,
        x: 40,
        y: 400,
        w: 1120,
        h: 150,
        label: 'This brain’s own · erp-sync',
      },
    ]);
    const at = (id: string) => {
      const c = card(l, id);
      return [c.x, c.y, c.w, c.h];
    };
    const gx = (i: number) => 56 + i * 184;
    ['account', 'meeting', 'decision', 'component', 'subject', 'scope'].forEach(
      (id, i) => expect(at(id)).toEqual([gx(i), 80, 168, 88]),
    );
    ['action', 'risk', 'question', 'request'].forEach((id, i) =>
      expect(at(id)).toEqual([gx(i + 1), 260, 168, 88]),
    );
    ['gap', 'mapping', 'field'].forEach((id, i) =>
      expect(at(id)).toEqual([gx(i + 1), 440, 168, 88]),
    );
    expect(l.width).toBe(1200);
    checkGeometry(l);
  });

  it('says a page kind’s count in pages, a record kind’s on how many pages, and what is missing', () => {
    const l = layoutOntology(sample(), { inside: null }, null, null, {});
    expect(card(l, 'decision')).toMatchObject({ sub: '8 pages', opens: true });
    expect(card(l, 'account')).toMatchObject({ sub: '1 page', opens: false });
    expect(card(l, 'mapping')).toMatchObject({
      sub: '23 on 3 pages',
      warn: '3 missing',
    });
    expect(card(l, 'question').warn).toBeUndefined();
  });

  it('draws no third frame for a brain with only the core module', () => {
    const l = layoutOntology(coreOnly(), { inside: null }, null, null, {});
    expect(l.frames.map((f) => f.label)).toEqual([
      'Pages · core, in every brain · lesson, glossary and digest not shown',
      'Facts inside pages · core',
    ]);
    // Questions or not, the first frame starts at the margin: the questions row is above the canvas.
    expect(l.frames[0].y).toBe(40);
    checkGeometry(l);
  });

  it('draws proposed kinds as dashed cards in a dashed frame', () => {
    const m = coreOnly();
    m.kinds.push(
      own('gap', { module: 'proposal', proposed: true, count: 6 }),
      own('mapping', {
        module: 'proposal',
        proposed: true,
        count: 23,
        sameAs: 'request',
      }),
    );
    const l = layoutOntology(m, { inside: null }, null, null, {
      mapping: 'same',
    });
    expect(l.frames[2]).toMatchObject({
      label: 'Proposed for this brain',
      dashed: true,
    });
    expect(card(l, 'gap')).toMatchObject({
      sub: 'about 6 found',
      dashed: true,
      opens: false,
    });
    expect(card(l, 'mapping')).toMatchObject({
      sub: 'same as request',
      faded: true,
    });
  });

  it('a candidate like a kind already there starts as the same, and a dropped one fades its arrows, lit or not', () => {
    const m = sample();
    for (const k of m.kinds)
      if (k.own) Object.assign(k, { module: 'proposal', proposed: true });
    m.kinds.find((k) => k.name === 'field')!.sameAs = 'request';
    const l = layoutOntology(m, { inside: null }, 'gap', null, {
      gap: 'drop',
    });
    expect(card(l, 'field')).toMatchObject({
      sub: 'same as request',
      faded: true,
    });
    expect(card(l, 'gap')).toMatchObject({ sub: 'dropped', faded: true });
    expect(card(l, 'mapping').faded).toBeUndefined();
    expect(
      l.arrows.find((a) => a.key === 'gap|mapping|relation|about'),
    ).toMatchObject({ hot: false, dim: true });
  });

  it('a proposal’s line takes the questions row: the first frame starts below it', () => {
    const m = coreOnly();
    m.kinds.push(own('gap', { module: 'proposal', proposed: true }));
    m.proposal = {
      id: 'p1',
      at: '2026-12-14T09:00:00.000Z',
      pagesRead: 21,
    };
    const l = layoutOntology(m, { inside: null }, null, null, {});
    expect(l.frames[0].y).toBe(70);
    checkGeometry(l);
  });

  it('lights a selected kind’s arrows and names them; the others stay as they are', () => {
    const l = layoutOntology(sample(), { inside: null }, 'decision', null, {});
    const hot = l.arrows.filter((a) => a.hot).map((a) => a.label);
    expect(hot.sort()).toEqual(
      ['about', 'answered by', 'decided by', 'decided in'].sort(),
    );
    expect(l.arrows.every((a) => a.dim === false)).toBe(true);
    expect(
      l.arrows.find((a) => a.key === 'decision|meeting|relation|decidedIn'),
    ).toMatchObject({ aria: 'decision decided in meeting', kind: 'relation' });
  });

  it('a chosen question lights its kinds and lines and fades the rest', () => {
    const l = layoutOntology(sample(), { inside: null }, 'decision', 0, {});
    expect(l.arrows.filter((a) => a.hot).map((a) => a.key)).toEqual([
      'mapping|decision|relation|decidedBy',
    ]);
    expect(l.arrows.filter((a) => a.dim)).toHaveLength(5);
    expect(
      l.cards
        .filter((c) => !c.faded)
        .map((c) => c.id)
        .sort(),
    ).toEqual(['decision', 'mapping']);
  });

  it('routes arrows in lanes, never across a card, for the mock and a generated brain at several widths', () => {
    for (const width of [1200, 1600, 960, 720, 500]) {
      checkGeometry(
        layoutOntology(sample(), { inside: null }, null, null, {}, width),
      );
      checkGeometry(
        layoutOntology(generated(), { inside: null }, null, null, {}, width),
      );
    }
  });

  it('routes arrows in lanes for brains of any shape', () => {
    for (let seed = 1; seed <= 40; seed++)
      for (const width of [1200, 720])
        checkGeometry(
          layoutOntology(random(seed), { inside: null }, null, null, {}, width),
        );
  });

  it('keeps a bottom stub of one row off a top stub of the next in the same column', () => {
    const m: OntologyMap = {
      kinds: [
        ...Array.from({ length: 6 }, (_, i) => kind(`P${i}`)),
        ...Array.from({ length: 6 }, (_, i) =>
          kind(`R${i}`, { kind: 'record' }),
        ),
      ],
      lines: [line('a', 'P2', 'R4'), line('b', 'P0', 'R2')],
      questions: [],
      proposal: null,
      hiddenCoreKinds: [],
      proposalInvalid: null,
      backfill: null,
      canTakeBack: false,
      proposeGaveUp: false,
      proposedBefore: false,
      keptHere: true,
      keeper: null,
    };
    checkGeometry(layoutOntology(m, { inside: null }, null, null, {}));
    m.lines = [line('a', 'R4', 'P2'), line('b', 'R2', 'P0')];
    checkGeometry(layoutOntology(m, { inside: null }, null, null, {}));
  });

  it('names a kind’s relation to itself below its loop, inside the frame, so the label never hides the loop', () => {
    // As core's `supersedes` (decision to decision), on the last row of its frame and on a row with one below it.
    for (const width of [1200, 720]) {
      const m = coreOnly();
      m.lines.push(line('supersedes', 'decision', 'decision'));
      const l = layoutOntology(
        m,
        { inside: null },
        'decision',
        null,
        {},
        width,
      );
      const a = l.arrows.find((x) => x.label === 'supersedes')!;
      const loop = subpaths(a.d)[0];
      const lane = Math.max(...loop.map((p) => p[1]));
      expect(a.ly - a.lh / 2, `${width}: label below the loop`).toBeGreaterThan(
        lane,
      );
      const c = card(l, 'decision');
      const f = l.frames.find((x) => c.y >= x.y && c.y + c.h <= x.y + x.h)!;
      expect(a.ly + a.lh / 2, `${width}: label in the frame`).toBeLessThan(
        f.y + f.h,
      );
      checkGeometry(l);
    }
  });

  it('never sets a relation’s name on a card', () => {
    // The real proposal on the sample brain: core's seven page kinds (a second row), and a relation from a core record
    // kind and a proposed one to `decision`. Its label stood on the vertical beside `glossary`, over the card.
    const m = coreOnly();
    m.kinds.push(kind('glossary'));
    m.kinds.push(
      own('fieldMapping', { module: 'proposal', proposed: true }),
      own('gap', { module: 'proposal', proposed: true }),
      own('change', { module: 'proposal', proposed: true }),
    );
    m.lines.push(
      line('supersedes', 'decision', 'decision'),
      line('mapsTo', 'fieldMapping', 'component'),
      line('missingIn', 'gap', 'component'),
      line('settledBy', 'question', 'decision'),
      line('settledBy', 'gap', 'decision'),
    );
    m.proposal = {
      id: 'p1',
      at: '2026-12-14T09:00:00.000Z',
      pagesRead: 21,
    };
    const brains = [m, sample(), generated()];
    for (const b of brains)
      for (const width of [1136, 960, 656])
        for (const k of b.kinds) {
          const l = layoutOntology(
            b,
            { inside: null },
            k.name,
            null,
            {},
            width,
          );
          for (const a of l.arrows.filter((x) => x.hot)) {
            // The words' own box: about 7px a letter and the 6px padding each side, centred on lx.
            const w = a.label.length * 7 + 12;
            const box = { x: a.lx - w / 2, y: a.ly - a.lh / 2, w, h: a.lh };
            for (const c of l.cards)
              expect(
                box.x + box.w <= c.x ||
                  c.x + c.w <= box.x ||
                  box.y + box.h <= c.y ||
                  c.y + c.h <= box.y,
                `${width}, ${k.name} selected: "${a.label}" on ${c.id}`,
              ).toBe(true);
          }
        }
  });

  it('wraps page kinds to further rows of six and keeps every card in its frame', () => {
    const l = layoutOntology(generated(), { inside: null }, null, null, {});
    const rows = new Set(
      l.cards.filter((c) => c.id.startsWith('p')).map((c) => c.y),
    );
    expect(rows.size).toBe(2);
    for (const c of l.cards) {
      const f = l.frames.find((x) => c.y >= x.y && c.y + c.h <= x.y + x.h);
      expect(f, `${c.id} in a frame`).toBeDefined();
      expect(c.x).toBeGreaterThan(f!.x);
      expect(c.x + c.w).toBeLessThan(f!.x + f!.w);
    }
  });

  it('gives fewer columns to a narrow map', () => {
    const l = layoutOntology(
      generated(),
      { inside: null },
      null,
      null,
      {},
      720,
    );
    expect(l.width).toBeLessThanOrEqual(720);
    const xs = new Set(l.cards.map((c) => c.x));
    expect(xs.size).toBe(3);
  });
});

describe('layoutOntology, inside a kind', () => {
  it('draws one card per page that holds it, four to a row, in one frame', () => {
    const m = sample();
    const decision = m.kinds.find((k) => k.name === 'decision')!;
    decision.inside = Array.from({ length: 6 }, (_, i) => ({
      page: `wiki/decision-${i}.md`,
      title: `Decision ${i}`,
      count: 1,
      missing: i === 1 ? 1 : 0,
    }));
    const l = layoutOntology(m, { inside: 'decision' }, null, null, {});
    expect(l.frames).toEqual([
      { id: null, x: 40, y: 56, w: 1120, h: 560, label: 'decision · 8 pages' },
    ]);
    expect(l.cards.map((c) => [c.x, c.y, c.w])).toEqual([
      [100, 140, 220],
      [355, 140, 220],
      [610, 140, 220],
      [865, 140, 220],
      [100, 280, 220],
      [355, 280, 220],
    ]);
    expect(card(l, 'wiki/decision-1.md')).toMatchObject({
      name: 'Decision 1',
      warn: '1 missing',
    });
    expect(l.arrows).toEqual([]);
  });

  it('a record kind’s frame says on how many pages, its cards how many each holds', () => {
    const l = layoutOntology(sample(), { inside: 'mapping' }, null, null, {});
    expect(l.frames[0].label).toBe('mapping · 23 on 3 pages');
    expect(card(l, 'wiki/tessera.md')).toMatchObject({
      name: 'Tessera',
      sub: '7 on this page',
      warn: '2 missing',
    });
  });
});

describe('relationWords', () => {
  it('puts a relation name in words', () => {
    expect(relationWords('decidedIn')).toBe('decided in');
    expect(relationWords('about')).toBe('about');
    expect(relationWords('owned_by')).toBe('owned by');
  });
});
