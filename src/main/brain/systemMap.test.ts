import { describe, expect, it } from 'vitest';
import { visibleFlows } from '../../shared/systemMap';
import { parsePage } from './pages';
import { assembleSystemMap } from './systemMap';

const page = (name: string, header = '', title = name) =>
  parsePage(
    `wiki/component-${name}.md`,
    `---\ntitle: ${title}\nsummary: About ${name}.\nsources: [sources/a.md]\n${header}\n---\n# ${title}\n`,
  );
const flowsTo = (...to: string[]) =>
  `flows:\n${to.map((t) => `  - to: component-${t}\n    what: ${t} data`).join('\n')}`;

describe('assembleSystemMap', () => {
  it('nests components and keeps only component pages', () => {
    const map = assembleSystemMap([
      page('website', 'kind: system', 'Website'),
      page('fe', 'kind: container-app\npart_of: component-website'),
      page('cache', 'part_of: component-fe'),
      page('plain'),
      parsePage('wiki/subject-x.md', '---\ntitle: X\nkind: api\n---\n# X\n'),
    ]);
    const by = Object.fromEntries(map.components.map((c) => [c.id, c]));
    // A component page that says nothing of the system (a feature, a requirement) is not a part.
    expect(Object.keys(by).sort()).toEqual([
      'component-cache',
      'component-fe',
      'component-website',
    ]);
    expect(map.others).toBe(1);
    expect(map.roots).toEqual(['component-website']);
    expect(by['component-website']).toMatchObject({
      title: 'Website',
      summary: 'About website.',
      kind: 'system',
      parent: null,
      children: ['component-fe'],
      depth: 0,
      page: 'wiki/component-website.md',
      sources: ['sources/a.md'],
      problems: [],
    });
    expect(by['component-cache']).toMatchObject({
      parent: 'component-fe',
      depth: 2,
    });
  });

  it('a loop of parents and a part of itself end at the top, with the reason', () => {
    const map = assembleSystemMap([
      page('a', 'part_of: component-b'),
      page('b', 'part_of: component-a'),
      page('c', 'part_of: component-c'),
      page('d', 'part_of: component-gone'),
    ]);
    expect(map.roots).toEqual([
      'component-a',
      'component-b',
      'component-c',
      'component-d',
    ]);
    const problems = Object.fromEntries(
      map.components.map((c) => [c.id, c.problems]),
    );
    expect(problems['component-a']).toEqual([
      'is part of something that is part of it',
    ]);
    expect(problems['component-b']).toEqual([
      'is part of something that is part of it',
    ]);
    expect(problems['component-c']).toEqual(['is part of itself']);
    expect(problems['component-d']).toEqual([
      'is part of a page that is not there: component-gone',
    ]);
  });

  it('a flow to a page that is not there is a problem, not a flow; unread fields are named', () => {
    const map = assembleSystemMap([
      page('a', `${flowsTo('b', 'gone')}\nenvironments: [prod]`),
      page('b'),
    ]);
    expect(map.flows.map((f) => [f.from, f.to, f.what])).toEqual([
      ['component-a', 'component-b', 'b data'],
    ]);
    expect(map.components[0].problems).toEqual([
      'sends to a page that is not there: component-gone',
      'could not read its environments',
    ]);
  });

  it('orders the environments the pages name', () => {
    const map = assembleSystemMap([
      page(
        'a',
        'kind: api\nenvironments:\n  production: p\n  zeta: z\n  dev: d',
      ),
      page('b', 'kind: api\nenvironments:\n  QA: absent\n  acceptance: a'),
    ]);
    expect(map.environments).toEqual([
      'dev',
      'qa',
      'acceptance',
      'production',
      'zeta',
    ]);
  });

  it('300 components and 1000 flows in under 200 ms', () => {
    const pages = Array.from({ length: 300 }, (_, i) =>
      page(
        `c${i}`,
        `${i >= 20 ? `part_of: component-c${i % 20}\n` : ''}${flowsTo(
          `c${(i * 7 + 1) % 300}`,
          `c${(i * 13 + 2) % 300}`,
          `c${(i * 31 + 3) % 300}`,
          ...(i % 3 === 0 ? [`c${(i * 17 + 5) % 300}`] : []),
        )}`,
      ),
    );
    const t = performance.now();
    const map = assembleSystemMap(pages);
    visibleFlows(map, new Set(map.roots));
    expect(performance.now() - t).toBeLessThan(200);
    expect(map.components).toHaveLength(300);
    expect(map.flows.length).toBeGreaterThanOrEqual(1000);
  });
});

describe('visibleFlows', () => {
  const map = assembleSystemMap([
    page('website'),
    page('fe', `part_of: component-website\n${flowsTo('api', 'ods')}`),
    page(
      'api',
      'part_of: component-website\nflows:\n  - to: component-ods\n    what: orders\n    known: inferred',
    ),
    page('ods'),
    page('sap', 'flows:\n  - to: component-ods\n    known: inferred'),
  ]);

  it('lifts each end to what is shown, merges a pair, drops what stays inside', () => {
    const flows = visibleFlows(map, new Set(map.roots));
    expect(flows.map((f) => [f.from, f.to, f.what, f.known])).toEqual([
      ['component-sap', 'component-ods', null, 'inferred'],
      ['component-website', 'component-ods', 'orders, ods data', 'read'],
    ]);
  });

  it('inside a component its own flows show as they are', () => {
    const flows = visibleFlows(
      map,
      new Set(['component-fe', 'component-api', 'component-ods']),
    );
    expect(flows.map((f) => [f.from, f.to])).toEqual([
      ['component-api', 'component-ods'],
      ['component-fe', 'component-api'],
      ['component-fe', 'component-ods'],
    ]);
  });
});

describe('what the code states', () => {
  it('a part keeps the repository files it cites beside its sources', () => {
    const p = parsePage(
      'wiki/component-api.md',
      '---\ntitle: API\nsummary: x\nsources: [sources/a.md, "repo:web/infra/main.bicep@abc1234"]\nkind: api\n---\n# API\n',
    );
    expect(assembleSystemMap([p]).components[0].sources).toEqual([
      'sources/a.md',
      'repo:web/infra/main.bicep@abc1234',
    ]);
  });
});

describe('what is on the map', () => {
  it('a brain whose component pages are all features has an empty map, and says how many', () => {
    const map = assembleSystemMap([
      page('account-layout'),
      page('cms-redirects'),
      page('content-block-library'),
    ]);
    expect(map.components).toEqual([]);
    expect(map.roots).toEqual([]);
    expect(map.others).toBe(3);
  });

  it('a page another part sends to or belongs to is on the map without lines of its own', () => {
    const map = assembleSystemMap([
      page('web', `kind: website\npart_of: component-shop\n${flowsTo('sap')}`),
      page('shop'),
      page('sap'),
      page('feature'),
    ]);
    expect(map.components.map((c) => c.id).sort()).toEqual([
      'component-sap',
      'component-shop',
      'component-web',
    ]);
    expect(map.others).toBe(1);
    expect(map.flows).toHaveLength(1);
  });
});
