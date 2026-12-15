import { describe, expect, it } from 'vitest';
import type {
  SystemEnvironment,
  SystemLine,
  SystemPart,
  SystemResource,
} from '../../../../shared/brainSystemMap';
import {
  groupId,
  layoutMap,
  type Level,
  type MapCard,
  type MapLayout,
} from './systemLayout';

// ---------------------------------------------------------------- fixtures

const FILE: Record<string, string> = {
  'microsoft.app/containerapps': 'containerapps',
  'microsoft.app/managedenvironments': 'managedenvironments',
  'microsoft.sql/servers': 'servers',
  'microsoft.storage/storageaccounts': 'storageaccounts',
  'microsoft.servicebus/namespaces': 'namespaces',
  'microsoft.keyvault/vaults': 'vaults',
  'microsoft.apimanagement/service': 'service',
  'microsoft.containerregistry/registries': 'registries',
  'microsoft.insights/components': 'components',
  'microsoft.operationalinsights/workspaces': 'workspaces',
};

const CA = 'microsoft.app/containerapps';
const CAE = 'microsoft.app/managedenvironments';
const SQL = 'microsoft.sql/servers';
const ST = 'microsoft.storage/storageaccounts';
const SB = 'microsoft.servicebus/namespaces';
const KV = 'microsoft.keyvault/vaults';
const APIM = 'microsoft.apimanagement/service';
const ACR = 'microsoft.containerregistry/registries';
const APPI = 'microsoft.insights/components';
const LOG = 'microsoft.operationalinsights/workspaces';

const P = (
  kind: string,
  name: string,
  parts: SystemPart[] = [],
): SystemPart => ({
  kind,
  name,
  facts: [],
  parts,
});

function res(
  name: string,
  type: string,
  group: string,
  parts: SystemPart[] = [],
): SystemResource {
  const base = `${FILE[type] ?? 'other'}-${name}`;
  return {
    key: `dev/${base}`,
    file: `sources/azure/dev/${base}.md`,
    id: `/subscriptions/s/resourceGroups/${group}/providers/${type}/${name}`,
    name,
    type,
    group,
    location: 'westeurope',
    facts: [],
    parts,
    moreNotListed: [],
  };
}

function env(
  resources: SystemResource[],
  lines: SystemLine[],
): SystemEnvironment {
  return {
    slug: 'dev',
    name: 'dev',
    readOn: '2026-12-14 07:12 UTC',
    notRefreshed: false,
    subscription: 'Contoso dev',
    groups: [...new Set(resources.map((r) => r.group))].sort(),
    resources,
    lines,
    notReadable: [],
    failed: [],
  };
}

const keyOf = (e: SystemEnvironment, name: string) =>
  e.resources.find((r) => r.name === name)!.key;

function line(
  e: SystemEnvironment,
  kind: SystemLine['kind'],
  from: string,
  to: string,
  text: string,
): SystemLine {
  return { kind, from: keyOf(e, from), to: keyOf(e, to), text };
}

/** The mock's sample: rg-orders-dev with three apps in an environment and four other resources, rg-shared-dev. */
function orders(): SystemEnvironment {
  const O = 'rg-orders-dev';
  const S = 'rg-shared-dev';
  const e = env(
    [
      res('ca-orders-api', CA, O, [
        P('container', 'orders-api', [
          P('setting', 'ORDERS_DB'),
          P('setting', 'DB_PASSWORD'),
        ]),
        P('scale rule', 'http-scale'),
      ]),
      res('ca-orders-worker', CA, O, [P('container', 'orders-worker')]),
      res('ca-shop-web', CA, O, [P('container', 'shop-web')]),
      res('cae-orders-dev', CAE, O),
      res('sql-orders-dev', SQL, O, [P('database', 'orders')]),
      res('storordersdev', ST, O, [P('blob container', 'invoices')]),
      res('sb-orders-dev', SB, O, [P('queue', 'orders-in')]),
      res('kv-orders-dev', KV, O),
      res('apim-shop-dev', APIM, S, [P('API', 'orders v1')]),
      res('acrordersdev', ACR, S),
      res('appi-shop-dev', APPI, S),
      res('log-shop-dev', LOG, S),
    ],
    [],
  );
  const L = (k: SystemLine['kind'], a: string, b: string, t: string) =>
    e.lines.push(line(e, k, a, b, t));
  for (const app of ['ca-orders-api', 'ca-orders-worker', 'ca-shop-web']) {
    L('runs-in', app, 'cae-orders-dev', 'runs in');
    L('may', app, 'acrordersdev', 'AcrPull');
  }
  L('may', 'ca-orders-api', 'kv-orders-dev', 'Key Vault Secrets User');
  L('may', 'ca-orders-api', 'sb-orders-dev', 'Azure Service Bus Data Sender');
  L('may', 'ca-orders-api', 'storordersdev', 'Storage Blob Data Contributor');
  L(
    'may',
    'ca-orders-worker',
    'sb-orders-dev',
    'Azure Service Bus Data Receiver',
  );
  L(
    'may',
    'ca-orders-worker',
    'storordersdev',
    'Storage Blob Data Contributor',
  );
  L('may', 'ca-orders-worker', 'kv-orders-dev', 'Key Vault Secrets User');
  L(
    'points-at',
    'apim-shop-dev',
    'ca-orders-api',
    'backend orders-api points at',
  );
  return e;
}

/** A group of twenty: seven storage accounts and five key vaults (bundled), three apps in an environment. */
function twenty(): SystemEnvironment {
  const B = 'rg-big';
  const S = 'rg-shared';
  const rs: SystemResource[] = [];
  for (let i = 1; i <= 7; i++) rs.push(res(`st${i}`, ST, B));
  for (let i = 1; i <= 5; i++) rs.push(res(`kv-${i}`, KV, B));
  for (let i = 1; i <= 3; i++) rs.push(res(`sql-${i}`, SQL, B));
  rs.push(res('cae-big', CAE, B));
  for (const a of ['app-a', 'app-b', 'app-c'])
    rs.push(res(a, CA, B, [P('container', a)]));
  rs.push(res('sb-big', SB, B));
  rs.push(res('acr-shared', ACR, S), res('apim-shared', APIM, S));
  const e = env(rs, []);
  const L = (k: SystemLine['kind'], a: string, b: string, t: string) =>
    e.lines.push(line(e, k, a, b, t));
  for (const a of ['app-a', 'app-b', 'app-c']) {
    L('runs-in', a, 'cae-big', 'runs in');
    L('may', a, 'acr-shared', 'AcrPull');
    for (let i = 1; i <= 7; i++)
      L('may', a, `st${i}`, 'Storage Blob Data Contributor');
    L('may', a, 'sb-big', 'Azure Service Bus Data Sender');
  }
  L('may', 'app-a', 'kv-1', 'Key Vault Secrets User');
  L('may', 'app-b', 'kv-2', 'Key Vault Secrets User');
  L('may', 'app-a', 'sql-1', 'SQL DB Contributor');
  L('may', 'app-c', 'sql-3', 'SQL DB Contributor');
  L('may', 'sb-big', 'st3', 'Storage Queue Data Sender');
  L('points-at', 'apim-shared', 'app-b', 'backend b points at');
  return e;
}

function single(): SystemEnvironment {
  const G = 'rg-only';
  const e = env(
    [
      res('app-one', CA, G, [P('container', 'one')]),
      res('kv-one', KV, G),
      res('st-one', ST, G),
    ],
    [],
  );
  e.lines.push(line(e, 'may', 'app-one', 'kv-one', 'Key Vault Secrets User'));
  e.lines.push(line(e, 'may', 'app-one', 'st-one', 'Storage Blob Data Reader'));
  return e;
}

/** A seeded pseudo-random environment, to try the routing on shapes nobody drew. */
function random(seed: number): SystemEnvironment {
  let s = seed;
  const rnd = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const types = [
    CA,
    SQL,
    ST,
    SB,
    KV,
    APIM,
    ACR,
    APPI,
    LOG,
    'microsoft.network/virtualnetworks',
  ];
  const rs: SystemResource[] = [];
  const groups = ['rg-a', 'rg-b', 'rg-c'];
  const n = 1 + Math.floor(rnd() * 24);
  for (let i = 0; i < n; i++)
    rs.push(res(`r${seed}-${i}`, pick(types), pick(groups)));
  const hosts = Math.floor(rnd() * 3);
  for (let h = 0; h < hosts; h++)
    rs.push(res(`cae${seed}-${h}`, CAE, pick(groups)));
  const e = env(rs, []);
  const caes = rs.filter((r) => r.type === CAE);
  for (const r of rs)
    if (r.type === CA && caes.length && rnd() < 0.8)
      e.lines.push({
        kind: 'runs-in',
        from: r.key,
        to: pick(caes).key,
        text: 'runs in',
      });
  const m = Math.floor(rnd() * 30);
  for (let i = 0; i < m; i++) {
    const a = pick(rs);
    const b = pick(rs);
    if (a === b) continue;
    e.lines.push({
      kind: rnd() < 0.85 ? 'may' : 'points-at',
      from: a.key,
      to: b.key,
      text: pick([
        'AcrPull',
        'Reader',
        'Storage Blob Data Contributor',
        'backend x points at',
      ]),
    });
  }
  return e;
}

const OVERVIEW: Level = { group: null, resource: null };
const inGroup = (group: string): Level => ({ group, resource: null });
const NONE = new Set<string>();

const card = (l: MapLayout, id: string): MapCard => {
  const c = l.cards.find((x) => x.id === id);
  if (!c)
    throw new Error(`no card ${id} in ${l.cards.map((x) => x.id).join(', ')}`);
  return c;
};

const bottom = (l: MapLayout) =>
  Math.max(...l.cards.map((c) => c.y + c.h), ...l.frames.map((f) => f.y + f.h));

// ---------------------------------------------------------------- geometry

type Pt = [number, number];

/** The polylines of a path: `M x y`, `L x y`, `H x`, `V y` only. */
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

type Box = { x: number; y: number; w: number; h: number };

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

const onBottom = ([x, y]: Pt, r: Box) =>
  y === r.y + r.h && x > r.x && x < r.x + r.w;
const onTop = ([x, y]: Pt, r: Box) => y === r.y && x > r.x && x < r.x + r.w;
const onLeft = ([x, y]: Pt, r: Box) => x === r.x && y > r.y && y < r.y + r.h;
const onAnyEdge = (p: Pt, r: Box) =>
  onBottom(p, r) ||
  onTop(p, r) ||
  onLeft(p, r) ||
  (p[0] === r.x + r.w && p[1] > r.y && p[1] < r.y + r.h);

/** Every check the routing promises, on one layout. */
function checkGeometry(l: MapLayout, width: number) {
  const nodes = new Map<string, Box & { outside?: boolean }>();
  for (const f of l.frames) if (f.id) nodes.set(f.id, f);
  for (const c of l.cards) nodes.set(c.id, c);
  // From 1000 wide, outside cards stand in a column at the right and are entered on their left edge.
  const rightColumn = (c: { outside?: boolean }) =>
    !!c.outside && width >= 1000;

  // Cards do not overlap and stay inside the map.
  for (const a of l.cards) {
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.x + a.w).toBeLessThanOrEqual(l.width);
    expect(a.y + a.h + 40).toBeLessThanOrEqual(l.height);
    for (const b of l.cards)
      if (a !== b)
        expect(
          a.x + a.w <= b.x ||
            b.x + b.w <= a.x ||
            a.y + a.h <= b.y ||
            b.y + b.h <= a.y,
          `${a.id} overlaps ${b.id}`,
        ).toBe(true);
  }
  expect(l.width).toBe(width);

  const lanes: { y: number; x0: number; x1: number; arrow: string }[] = [];
  const gutters: { x: number; y0: number; y1: number; arrow: string }[] = [];
  const keys = new Set<string>();
  for (const a of l.arrows) {
    expect(keys.has(a.key), `duplicate arrow ${a.key}`).toBe(false);
    keys.add(a.key);
    const [fromId, toId] = a.key.split('|');
    const from = nodes.get(fromId);
    const to = nodes.get(toId);
    expect(from, `arrow ${a.key} starts on no card`).toBeDefined();
    expect(to, `arrow ${a.key} ends on no card`).toBeDefined();
    const [route, ...rest] = subpaths(a.d);
    expect(route.length).toBeGreaterThanOrEqual(2);

    const start = route[0];
    const end = route[route.length - 1];
    if (a.kind === 'between-groups') {
      // Straight arrows between neighbours leave and enter on any side.
      expect(onAnyEdge(start, from!), `${a.key} start`).toBe(true);
      expect(onAnyEdge(end, to!), `${a.key} end`).toBe(true);
    } else if (rightColumn(from!))
      expect(onLeft(start, from!), `${a.key} start`).toBe(true);
    else
      expect(
        onBottom(start, from!),
        `${a.key} start ${start} on ${JSON.stringify(from)}`,
      ).toBe(true);
    if (a.kind === 'between-groups') {
      // checked above
    } else if (rightColumn(to!))
      expect(onLeft(end, to!), `${a.key} end`).toBe(true);
    else
      expect(
        onTop(end, to!),
        `${a.key} end ${end} on ${JSON.stringify(to)}`,
      ).toBe(true);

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
      const touches = (pt: Pt) =>
        [...nodes.values()].some((n) => onAnyEdge(pt, n));
      if (touches(p) || touches(q)) continue;
      if (p[1] === q[1] && p[0] !== q[0])
        lanes.push({
          y: p[1],
          x0: Math.min(p[0], q[0]),
          x1: Math.max(p[0], q[0]),
          arrow: a.key,
        });
      if (p[0] === q[0] && p[1] !== q[1])
        gutters.push({
          x: p[0],
          y0: Math.min(p[1], q[1]),
          y1: Math.max(p[1], q[1]),
          arrow: a.key,
        });
    }
  }

  // Lanes of different arrows are at least 8px apart; so are gutter runs that sit side by side.
  for (const a of lanes)
    for (const b of lanes)
      if (a.arrow !== b.arrow)
        expect(
          Math.abs(a.y - b.y),
          `lanes of ${a.arrow} and ${b.arrow}`,
        ).toBeGreaterThanOrEqual(8);
  for (const a of gutters)
    for (const b of gutters)
      if (a.arrow !== b.arrow && a.y0 < b.y1 && b.y0 < a.y1)
        expect(
          Math.abs(a.x - b.x),
          `gutter runs of ${a.arrow} and ${b.arrow}`,
        ).toBeGreaterThanOrEqual(8);
}

/** The label boxes the view shows: the hot arrows' and, on the overview, all. */
const labelBoxes = (l: MapLayout) =>
  l.arrows
    .filter((a) => a.hot || a.kind === 'between-groups')
    .map((a) => ({
      key: a.key,
      x: a.lx - a.lw / 2,
      y: a.ly - 9,
      w: a.lw,
      h: a.lh,
    }));

const meets = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Shown labels stay inside the map, off every card and off one another. */
function checkLabels(l: MapLayout) {
  const boxes = labelBoxes(l);
  for (const a of boxes) {
    expect(a.x, `${a.key} label left`).toBeGreaterThanOrEqual(0);
    expect(a.x + a.w, `${a.key} label right`).toBeLessThanOrEqual(l.width);
    expect(a.y + a.h, `${a.key} label bottom`).toBeLessThanOrEqual(l.height);
    for (const c of l.cards)
      expect(meets(a, c), `label of ${a.key} on card ${c.id}`).toBe(false);
    for (const b of boxes)
      if (a !== b)
        expect(meets(a, b), `labels of ${a.key} and ${b.key}`).toBe(false);
  }
}

// ---------------------------------------------------------------- tests

describe('layoutMap, overview', () => {
  it('draws one card per group with its resource count', () => {
    const l = layoutMap(orders(), OVERVIEW, null, 1400, NONE);
    expect(l.cards.map((c) => c.id)).toEqual([
      groupId('rg-orders-dev'),
      groupId('rg-shared-dev'),
    ]);
    expect(card(l, 'group:rg-orders-dev')).toMatchObject({
      name: 'rg-orders-dev',
      sub: '8 resources',
      w: 320,
      h: 110,
      opens: true,
      outside: false,
      kindKey: 'microsoft.resources/resourcegroups',
    });
    expect(card(l, 'group:rg-shared-dev').sub).toBe('4 resources');
    expect(l.frames).toEqual([]);
  });

  it('draws one arrow per direction between groups, labelled with what crosses', () => {
    const l = layoutMap(orders(), OVERVIEW, null, 1400, NONE);
    expect(l.arrows.map((a) => [a.kind, a.label])).toEqual([
      ['between-groups', '3 × AcrPull'],
      ['between-groups', 'backend orders-api points at'],
    ]);
    expect(l.arrows[0].key.split('|').slice(0, 2)).toEqual([
      'group:rg-orders-dev',
      'group:rg-shared-dev',
    ]);
    expect(l.arrows[0].aria).toBe(
      'rg-orders-dev to rg-shared-dev: 3 × AcrPull',
    );
  });

  it('keeps each distinct text and counts the repeated ones', () => {
    const e = orders();
    e.lines.push(
      line(
        e,
        'may',
        'ca-shop-web',
        'appi-shop-dev',
        'Monitoring Metrics Publisher',
      ),
    );
    const l = layoutMap(e, OVERVIEW, null, 1400, NONE);
    expect(l.arrows[0].label).toBe('3 × AcrPull, Monitoring Metrics Publisher');
  });

  it('still shows the overview with a single group', () => {
    const l = layoutMap(single(), OVERVIEW, null, 1000, NONE);
    expect(l.cards).toHaveLength(1);
    expect(l.cards[0]).toMatchObject({
      id: 'group:rg-only',
      sub: '3 resources',
      opens: true,
    });
    expect(l.arrows).toEqual([]);
  });

  it('says "1 resource" for one', () => {
    const e = env([res('kv-x', KV, 'rg-x')], []);
    expect(layoutMap(e, OVERVIEW, null, 1000, NONE).cards[0].sub).toBe(
      '1 resource',
    );
  });

  it('puts two group cards side by side at 656', () => {
    const l = layoutMap(orders(), OVERVIEW, null, 656, NONE);
    expect(l.cards).toHaveLength(2);
    expect(l.cards[0].y).toBe(l.cards[1].y);
    expect(l.cards[0].w).toBeGreaterThanOrEqual(280);
    expect(l.cards[1].x - (l.cards[0].x + l.cards[0].w)).toBeGreaterThanOrEqual(
      60,
    );
    expect(l.width).toBe(656);
  });

  it('draws straight arrows between group cards side by side, the label in the gap', () => {
    const l = layoutMap(orders(), OVERVIEW, null, 1400, NONE);
    const [a, b] = l.cards;
    expect(a).toMatchObject({ w: 320, h: 110 });
    expect(b.x - (a.x + a.w)).toBe(160);
    const [there, back] = l.arrows;
    expect(subpaths(there.d)[0]).toEqual([
      [a.x + a.w, a.y + 36],
      [b.x, a.y + 36],
    ]);
    expect(subpaths(back.d)[0]).toEqual([
      [b.x, a.y + 78],
      [a.x + a.w, a.y + 78],
    ]);
    for (const arrow of l.arrows) {
      expect(arrow.lx).toBe((a.x + a.w + b.x) / 2);
      expect(arrow.lw).toBeLessThanOrEqual(160);
    }
    expect(there.ly - 9 + there.lh).toBeLessThanOrEqual(a.y + 36);
    expect(back.ly - 9).toBeGreaterThanOrEqual(a.y + 78);
  });

  it('draws straight arrows between group cards one above the other', () => {
    const e = env([res('kv-a', KV, 'rg-a'), res('kv-b', KV, 'rg-b')], []);
    e.lines.push(line(e, 'may', 'kv-a', 'kv-b', 'Reader'));
    e.lines.push(line(e, 'may', 'kv-b', 'kv-a', 'Contributor'));
    const l = layoutMap(e, OVERVIEW, null, 400, NONE);
    const [a, b] = l.cards;
    expect(b.y).toBeGreaterThan(a.y + a.h);
    const [down, up] = l.arrows.map((x) => subpaths(x.d)[0]);
    expect(down).toHaveLength(2);
    expect(down[0]).toEqual([down[1][0], a.y + a.h]);
    expect(down[1]).toEqual([down[0][0], b.y]);
    expect(up[0]).toEqual([up[1][0], b.y]);
    expect(up[1]).toEqual([up[0][0], a.y + a.h]);
    expect(up[0][0]).not.toBe(down[0][0]);
    checkLabels(l);
  });

  it('puts the group cards in rows that fit the width', () => {
    const e = env(
      ['rg-1', 'rg-2', 'rg-3', 'rg-4', 'rg-5'].map((g) =>
        res(`kv-${g}`, KV, g),
      ),
      [],
    );
    for (const width of [656, 700, 720, 1000, 1400]) {
      const l = layoutMap(e, OVERVIEW, null, width, NONE);
      for (const c of l.cards) expect(c.x + c.w).toBeLessThanOrEqual(width);
    }
    const wide = layoutMap(e, OVERVIEW, null, 1400, NONE);
    expect(new Set(wide.cards.map((c) => c.y)).size).toBeLessThan(5);
  });

  it('marks the arrows of the selected group hot', () => {
    const l = layoutMap(orders(), OVERVIEW, 'group:rg-shared-dev', 1400, NONE);
    expect(l.arrows.every((a) => a.hot)).toBe(true);
    const none = layoutMap(orders(), OVERVIEW, null, 1400, NONE);
    expect(none.arrows.some((a) => a.hot)).toBe(false);
  });
});

describe('layoutMap, a group', () => {
  const O = inGroup('rg-orders-dev');

  it('draws the environment the apps run in as a frame around them', () => {
    const e = orders();
    const l = layoutMap(e, O, null, 1400, NONE);
    expect(l.frames).toHaveLength(1);
    const f = l.frames[0];
    expect(f).toMatchObject({
      id: keyOf(e, 'cae-orders-dev'),
      label: 'cae-orders-dev · container apps environment · 3 apps run in it',
    });
    expect(l.cards.find((c) => c.id === f.id)).toBeUndefined();
    const members = ['ca-orders-api', 'ca-orders-worker', 'ca-shop-web'].map(
      (n) => card(l, keyOf(e, n)),
    );
    for (const m of members) {
      expect(m).toMatchObject({ w: members[0].w, h: 88, outside: false });
      expect(m.x).toBeGreaterThan(f.x);
      expect(m.x + m.w).toBeLessThan(f.x + f.w);
      expect(m.y).toBeGreaterThan(f.y);
      expect(m.y + m.h).toBeLessThan(f.y + f.h);
    }
    expect(new Set(members.map((m) => m.y)).size).toBe(1);
  });

  it('says "1 app runs in it" for one', () => {
    const e = orders();
    e.lines = e.lines.filter(
      (l) => l.kind !== 'runs-in' || l.from === keyOf(e, 'ca-shop-web'),
    );
    const l = layoutMap(e, O, null, 1400, NONE);
    expect(l.frames[0].label).toBe(
      'cae-orders-dev · container apps environment · 1 app runs in it',
    );
  });

  it('places the other resources in rows below the frame, by family then name', () => {
    const e = orders();
    const l = layoutMap(e, O, null, 1400, NONE);
    const f = l.frames[0];
    const rest = l.cards.filter((c) => !c.outside && c.y > f.y + f.h);
    expect(rest.map((c) => c.name)).toEqual([
      'sql-orders-dev',
      'storordersdev',
      'sb-orders-dev',
      'kv-orders-dev',
    ]);
    expect(new Set(rest.map((c) => c.y)).size).toBe(1);
    expect(rest.map((c) => c.x)).toEqual(
      rest.map((c) => c.x).sort((a, b) => a - b),
    );
    expect(card(l, keyOf(e, 'sql-orders-dev')).sub).toBe('SQL server');
    expect(card(l, keyOf(e, 'sql-orders-dev')).kindKey).toBe(SQL);
  });

  it('opens only resources with parts', () => {
    const e = orders();
    const l = layoutMap(e, O, null, 1400, NONE);
    expect(card(l, keyOf(e, 'ca-orders-api')).opens).toBe(true);
    expect(card(l, keyOf(e, 'kv-orders-dev')).opens).toBe(false);
  });

  it('shows the resources of other groups it connects to as outside cards in a right column when wide', () => {
    const e = orders();
    const l = layoutMap(e, O, null, 1400, NONE);
    const outs = l.cards.filter((c) => c.outside);
    expect(outs.map((c) => c.name).sort()).toEqual([
      'acrordersdev',
      'apim-shop-dev',
    ]);
    const apim = card(l, keyOf(e, 'apim-shop-dev'));
    expect(apim.w).toBeGreaterThanOrEqual(190);
    expect(apim.w).toBeLessThanOrEqual(230);
    expect(apim).toMatchObject({
      h: 88,
      sub: 'API Management · in rg-shared-dev',
      opens: false,
    });
    const insideRight = Math.max(
      ...l.cards.filter((c) => !c.outside).map((c) => c.x + c.w),
      ...l.frames.map((f) => f.x + f.w),
    );
    for (const o of outs) expect(o.x).toBeGreaterThanOrEqual(insideRight);
    expect(new Set(outs.map((o) => o.x)).size).toBe(1);
  });

  it('puts the outside cards in a last row when narrow', () => {
    const e = orders();
    const l = layoutMap(e, O, null, 720, NONE);
    const outs = l.cards.filter((c) => c.outside);
    const lowestInside = Math.max(
      ...l.cards.filter((c) => !c.outside).map((c) => c.y + c.h),
    );
    for (const o of outs) expect(o.y).toBeGreaterThan(lowestInside);
  });

  it('fits as many cards per row as the width allows, at least two', () => {
    const e = orders();
    const perRow = (l: MapLayout) => {
      const rows = new Map<number, number>();
      for (const c of l.cards)
        if (!c.outside) rows.set(c.y, (rows.get(c.y) ?? 0) + 1);
      return Math.max(...rows.values());
    };
    expect(perRow(layoutMap(e, O, null, 1400, NONE))).toBe(4);
    expect(perRow(layoutMap(e, O, null, 300, NONE))).toBe(2);
  });

  it('fits three columns at the smallest window, 656 wide', () => {
    const l = layoutMap(orders(), O, null, 656, NONE);
    const rows = new Map<number, number>();
    for (const c of l.cards) rows.set(c.y, (rows.get(c.y) ?? 0) + 1);
    expect(Math.max(...rows.values())).toBe(3);
    for (const c of l.cards) expect(c.w).toBeGreaterThanOrEqual(170);
    expect(l.width).toBe(656);
  });

  it('gives spare width to the cards, up to 260, the same for all, then to the outside cards up to 230', () => {
    for (const width of [1000, 1400]) {
      const l = layoutMap(orders(), O, null, width, NONE);
      const sizes = new Set(l.cards.filter((c) => !c.outside).map((c) => c.w));
      expect(sizes.size).toBe(1);
      const [w] = sizes;
      expect(w).toBeGreaterThan(200);
      expect(w).toBeLessThanOrEqual(260);
    }
    const wide = layoutMap(orders(), O, null, 2400, NONE);
    for (const c of wide.cards) expect(c.w).toBe(c.outside ? 230 : 260);
    expect(wide.width).toBe(2400);
  });

  it('draws no arrow for running in a frame, one for every other line', () => {
    const e = orders();
    const l = layoutMap(e, O, null, 1400, NONE);
    expect(l.arrows.filter((a) => a.kind === 'runs-in')).toEqual([]);
    expect(l.arrows).toHaveLength(10);
    const pa = l.arrows.find((a) => a.kind === 'points-at')!;
    expect(pa.label).toBe('backend orders-api points at');
    expect(pa.aria).toBe(
      'apim-shop-dev backend orders-api points at ca-orders-api',
    );
    const kv = l.arrows.find((a) => a.label === 'Key Vault Secrets User')!;
    expect(kv.aria).toBe(
      'ca-orders-api may use kv-orders-dev as Key Vault Secrets User',
    );
  });

  it('draws a host with no members in the group as an ordinary card', () => {
    const e = orders();
    e.resources = e.resources.map((r) =>
      r.name === 'cae-orders-dev' ? { ...r, group: 'rg-shared-dev' } : r,
    );
    const shared = layoutMap(e, inGroup('rg-shared-dev'), null, 1400, NONE);
    expect(shared.frames).toEqual([]);
    expect(card(shared, keyOf(e, 'cae-orders-dev'))).toMatchObject({
      outside: false,
    });
    expect(shared.arrows.filter((a) => a.kind === 'runs-in')).toHaveLength(3);
  });

  it('marks the selected resource’s arrows hot', () => {
    const e = orders();
    const l = layoutMap(e, O, keyOf(e, 'kv-orders-dev'), 1400, NONE);
    expect(l.arrows.filter((a) => a.hot).map((a) => a.label)).toEqual([
      'Key Vault Secrets User',
      'Key Vault Secrets User',
    ]);
  });

  it('puts a hot label at the far end: above the target when the source is selected', () => {
    const e = orders();
    const api = keyOf(e, 'ca-orders-api');
    const l = layoutMap(e, O, api, 1400, NONE);
    const kv = card(l, keyOf(e, 'kv-orders-dev'));
    const toKv = l.arrows.find((a) => a.key.startsWith(`${api}|${kv.id}|`))!;
    expect(toKv.hot).toBe(true);
    expect(toKv.ly - 9 + toKv.lh).toBe(kv.y - 2);
    expect(toKv.lx - toKv.lw / 2).toBeGreaterThanOrEqual(kv.x - 10);
    expect(toKv.lx + toKv.lw / 2).toBeLessThanOrEqual(kv.x + kv.w + 10);
  });

  it('puts a hot label below the source when the target is selected', () => {
    const e = orders();
    const kv = keyOf(e, 'kv-orders-dev');
    const l = layoutMap(e, O, kv, 1400, NONE);
    const hot = l.arrows.filter((a) => a.hot);
    expect(hot).toHaveLength(2);
    for (const a of hot) {
      const src = card(l, a.key.split('|')[0]);
      expect(a.ly - 9).toBe(src.y + src.h + 2);
    }
  });

  it('stacks the labels of one selection at one card', () => {
    const e = orders();
    e.lines.push(
      line(e, 'may', 'ca-orders-api', 'kv-orders-dev', 'Key Vault Reader'),
    );
    const api = keyOf(e, 'ca-orders-api');
    const l = layoutMap(e, O, api, 1400, NONE);
    const kv = card(l, keyOf(e, 'kv-orders-dev'));
    const at = l.arrows.filter((a) => a.key.startsWith(`${api}|${kv.id}|`));
    expect(at).toHaveLength(2);
    const tops = at.map((a) => a.ly - 9).sort((x, y) => x - y);
    expect(tops[1] - tops[0]).toBe(18);
    checkLabels(l);
  });

  it('is as wide as asked and as high as its lowest card plus 40', () => {
    for (const width of [656, 700, 720, 1000, 1400]) {
      const l = layoutMap(orders(), O, null, width, NONE);
      expect(l.width).toBe(width);
      expect(l.height).toBeGreaterThanOrEqual(bottom(l) + 40);
    }
  });

  it('gives the same answer for the same input, whatever order the resources came in', () => {
    const a = layoutMap(orders(), O, null, 1000, NONE);
    const shuffled = orders();
    shuffled.resources.reverse();
    shuffled.lines.reverse();
    expect(layoutMap(shuffled, O, null, 1000, NONE)).toEqual(a);
    expect(layoutMap(orders(), O, null, 1000, NONE)).toEqual(a);
  });
});

describe('layoutMap, bundles', () => {
  const B = inGroup('rg-big');
  const STB = `bundle:${ST}`;

  it('bundles a kind with four or more resources in a group of more than twelve', () => {
    const l = layoutMap(twenty(), B, null, 1400, NONE);
    expect(card(l, STB)).toMatchObject({
      name: '7 storage accounts',
      bundle: { kind: ST, count: 7 },
      kindKey: ST,
    });
    expect(card(l, `bundle:${KV}`)).toMatchObject({
      name: '5 key vaults',
      bundle: { kind: KV, count: 5 },
    });
    expect(l.cards.filter((c) => c.kindKey === SQL)).toHaveLength(3);
    expect(l.cards.some((c) => c.name === 'st1')).toBe(false);
  });

  it('draws lines to the bundle once', () => {
    const l = layoutMap(twenty(), B, null, 1400, NONE);
    const toStorage = l.arrows.filter((a) => a.key.split('|')[1] === STB);
    expect(toStorage.map((a) => a.label)).toEqual([
      'Storage Blob Data Contributor',
      'Storage Blob Data Contributor',
      'Storage Blob Data Contributor',
      'Storage Queue Data Sender',
    ]);
  });

  it('shows a bundle’s resources one by one when it is expanded', () => {
    const l = layoutMap(twenty(), B, null, 1400, new Set([ST]));
    expect(l.cards.some((c) => c.id === STB)).toBe(false);
    expect(l.cards.filter((c) => c.kindKey === ST)).toHaveLength(7);
    expect(l.cards.some((c) => c.id === `bundle:${KV}`)).toBe(true);
  });

  it('does not bundle in a group of twelve or fewer', () => {
    const e = env(
      [
        ...[1, 2, 3, 4, 5].map((i) => res(`st${i}`, ST, 'rg-s')),
        ...[1, 2, 3, 4, 5, 6, 7].map((i) => res(`kv${i}`, KV, 'rg-s')),
      ],
      [],
    );
    const l = layoutMap(e, inGroup('rg-s'), null, 1400, NONE);
    expect(l.cards.some((c) => c.bundle)).toBe(false);
    expect(l.cards).toHaveLength(12);
  });
});

describe('layoutMap, a resource', () => {
  it('draws its parts flat in a frame, sub-parts after their parent', () => {
    const e = orders();
    const key = keyOf(e, 'ca-orders-api');
    const l = layoutMap(
      e,
      { group: 'rg-orders-dev', resource: key },
      null,
      1400,
      NONE,
    );
    expect(l.frames).toHaveLength(1);
    expect(l.frames[0].label).toBe('CA-ORDERS-API · 4 PARTS THAT WERE READ');
    expect(l.cards.map((c) => [c.name, c.sub])).toEqual([
      ['orders-api', 'container'],
      ['ORDERS_DB', 'setting · in orders-api'],
      ['DB_PASSWORD', 'setting · in orders-api'],
      ['http-scale', 'scale rule'],
    ]);
    expect(new Set(l.cards.map((c) => c.id)).size).toBe(4);
    for (const c of l.cards) {
      expect(c).toMatchObject({ w: 220, h: 88, opens: false, outside: false });
      expect(c.x).toBeGreaterThan(l.frames[0].x);
      expect(c.y).toBeGreaterThan(l.frames[0].y);
      expect(c.x + c.w).toBeLessThanOrEqual(1400);
    }
    expect(l.cards[0].kindKey).toBe('container');
    expect(l.arrows).toEqual([]);
    expect(l.height).toBeGreaterThanOrEqual(bottom(l) + 40);
  });

  it('says "1 PART"', () => {
    const e = orders();
    const key = keyOf(e, 'sql-orders-dev');
    const l = layoutMap(
      e,
      { group: 'rg-orders-dev', resource: key },
      null,
      720,
      NONE,
    );
    expect(l.frames[0].label).toBe('SQL-ORDERS-DEV · 1 PART THAT WAS READ');
  });
});

describe('layoutMap, arrow routing', () => {
  const fixtures: [string, SystemEnvironment][] = [
    ['orders', orders()],
    ['twenty', twenty()],
    ['single', single()],
    ...Array.from({ length: 40 }, (_, i): [string, SystemEnvironment] => [
      `random ${i + 1}`,
      random(i + 1),
    ]),
  ];
  const levels = (e: SystemEnvironment): [string, Level][] => [
    ['overview', OVERVIEW],
    ...e.groups.map((g): [string, Level] => [g, inGroup(g)]),
  ];

  for (const [name, e] of fixtures)
    for (const width of [656, 700, 720, 1000, 1400])
      it(`keeps every arrow out of the cards: ${name} at ${width}`, () => {
        for (const [, level] of levels(e))
          for (const expanded of [
            NONE,
            new Set(e.resources.map((r) => r.type)),
          ]) {
            const l = layoutMap(e, level, null, width, expanded);
            checkGeometry(l, width);
          }
      });

  for (const [name, e] of fixtures.slice(0, 23))
    for (const width of [656, 700, 1000, 1400])
      it(`keeps the labels apart with each card selected: ${name} at ${width}`, () => {
        for (const [, level] of levels(e))
          for (const expanded of [
            NONE,
            new Set(e.resources.map((r) => r.type)),
          ]) {
            const ids = [
              null,
              ...layoutMap(e, level, null, width, expanded).cards.map(
                (c) => c.id,
              ),
              ...layoutMap(e, level, null, width, expanded).frames.map(
                (f) => f.id,
              ),
            ];
            for (const id of ids)
              checkLabels(layoutMap(e, level, id, width, expanded));
          }
      });

  it('draws arrows in the twenty-group at every width', () => {
    for (const width of [656, 700, 720, 1000, 1400])
      expect(
        layoutMap(twenty(), inGroup('rg-big'), null, width, NONE).arrows.length,
      ).toBeGreaterThan(10);
  });
});
