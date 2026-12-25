import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parsePage } from '../pages';
import { managedTemplateFiles } from '../templates';
import { loadOntology } from './modules';
import { validateOntology, type OntologyIssue } from './validate';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ontology-validate-'));
  await fs.mkdir(path.join(dir, 'ontology'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const MODULE = `module: t
version: 1
types:
  meeting: { kind: page, description: M., file: meeting-* }
  component: { kind: page, description: C., file: component-* }
  plain: { kind: page, description: P. }
  finding:
    kind: record
    description: F.
    list: findings
    in: [meeting]
    fields:
      text: { required: true }
      severity: { values: [low, high] }
    required: [foundIn]
  note:
    kind: record
    description: N.
    list: notes
    fields: { text: {} }
  area:
    kind: page
    description: A.
    file: area-*
    required: [owner]
    incoming: [covers]
relations:
  foundIn: { from: [finding], to: [component], cardinality: one }
  decidedIn: { from: [meeting], to: [meeting], cardinality: one }
  covers: { from: [meeting], to: [area], cardinality: many }
  owner: { from: any, to: text, cardinality: one }
  refersTo: { from: any, to: record }
questions:
  - { text: Who owns it?, rule: { type: finding, missing: foundIn } }
  - { text: Is it covered?, rule: { type: area, incoming: covers } }
`;

async function load(text = MODULE) {
  await fs.writeFile(path.join(dir, 'ontology', 't.yaml'), text);
  return loadOntology(dir);
}
const page = (rel: string, front: string) =>
  parsePage(`wiki/${rel}.md`, `---\ntitle: x\n${front}---\n\nBody\n`);

async function check(pages: ReturnType<typeof page>[], text?: string) {
  const { ontology, problems } = await load(text);
  return validateOntology(ontology, problems, pages);
}
const only = (issues: OntologyIssue[]) => {
  expect(issues).toHaveLength(1);
  return issues[0];
};

describe('validateOntology: the rules', () => {
  it('says which field or relation an issue is about, and nothing for the page as a whole', async () => {
    const { issues } = await check([
      page('meeting-a', 'covers: [wiki/area-gone.md]\n'),
      page('area-b', 'type: nothing\n'),
    ]);
    expect(issues.map(({ page, about }) => ({ page, about }))).toEqual(
      expect.arrayContaining([
        { page: 'wiki/meeting-a.md', about: 'covers' },
        { page: 'wiki/area-b.md', about: undefined },
      ]),
    );
  });

  it('a module problem is reported on the module file', async () => {
    const out = await check([], 'module: other\nversion: 1\n');
    const i = only(out.issues);
    expect(i.page).toBe('ontology/t.yaml');
    expect(i.record).toBeNull();
  });

  it('type: naming no type is an issue on the page', async () => {
    const i = only((await check([page('a', 'type: ghost\n')])).issues);
    expect(i).toMatchObject({ page: 'wiki/a.md', record: null });
    expect(i.detail).toContain('"ghost"');
  });

  it('type: constructor does not resolve to a type', async () => {
    const i = only((await check([page('a', 'type: constructor\n')])).issues);
    expect(i.detail).toContain('"constructor"');
  });

  it('a missing required field names the record and the field', async () => {
    const out = await check([
      page(
        'meeting-a',
        'findings:\n  - id: f1\n    foundIn: wiki/component-x.md\n',
      ),
      page('component-x', ''),
    ]);
    const i = only(out.issues);
    expect(i).toMatchObject({ page: 'wiki/meeting-a.md', record: 'f1' });
    expect(i.detail).toContain('"text"');
  });

  it('a missing required relation names the record by position when it has no id', async () => {
    const out = await check([page('meeting-a', 'findings:\n  - text: t\n')]);
    const i = only(out.issues);
    expect(i).toMatchObject({
      page: 'wiki/meeting-a.md',
      record: 'findings[0]',
    });
    expect(i.detail).toContain('"foundIn"');
  });

  it('a missing required relation on a page', async () => {
    const out = await check([page('area-a', 'type: area\n')]);
    const details = out.issues.map((i) => i.detail).join('\n');
    expect(out.issues.every((i) => i.page === 'wiki/area-a.md')).toBe(true);
    expect(details).toContain('"owner"');
  });

  it('a value outside values', async () => {
    const out = await check([
      page('component-x', ''),
      page(
        'meeting-a',
        'findings:\n  - text: t\n    severity: huge\n    foundIn: wiki/component-x.md\n',
      ),
    ]);
    const i = only(out.issues);
    expect(i.record).toBe('findings[0]');
    expect(i.detail).toContain('"severity"');
    expect(i.detail).toContain('huge');
  });

  it('a relation target that does not exist', async () => {
    const i = only(
      (await check([page('meeting-a', 'decidedIn: wiki/meeting-gone.md\n')]))
        .issues,
    );
    expect(i).toMatchObject({ page: 'wiki/meeting-a.md', record: null });
    expect(i.detail).toContain('"decidedIn"');
    expect(i.detail).toContain('does not exist');
  });

  it('a target of a type the relation does not allow', async () => {
    const i = only(
      (
        await check([
          page('meeting-a', 'decidedIn: wiki/component-x.md\n'),
          page('component-x', ''),
        ])
      ).issues,
    );
    expect(i.detail).toContain('"decidedIn"');
    expect(i.detail).toContain('"component"');
  });

  it('an untyped target is not allowed where types are listed', async () => {
    const i = only(
      (
        await check([
          page('meeting-a', 'decidedIn: wiki/zzz.md\n'),
          page('zzz', ''),
        ])
      ).issues,
    );
    expect(i.detail).toContain('without a type');
  });

  it('two values for a relation of cardinality one', async () => {
    const i = only(
      (
        await check([
          page(
            'meeting-a',
            'decidedIn: [wiki/meeting-a.md, wiki/meeting-b.md]\n',
          ),
          page('meeting-b', ''),
        ])
      ).issues,
    );
    expect(i.detail).toContain('"decidedIn"');
    expect(i.detail).toContain('one value');
  });

  it('a relation on a page whose type is not in from', async () => {
    const i = only(
      (
        await check([
          page('component-x', 'decidedIn: wiki/meeting-a.md\n'),
          page('meeting-a', ''),
        ])
      ).issues,
    );
    expect(i.page).toBe('wiki/component-x.md');
    expect(i.detail).toContain('"decidedIn"');
    expect(i.detail).toContain('"component"');
  });

  it('a record list on a page type not in `in`', async () => {
    const i = only(
      (
        await check([
          page(
            'component-x',
            'findings:\n  - text: t\n    foundIn: wiki/component-x.md\n',
          ),
        ])
      ).issues,
    );
    expect(i).toMatchObject({ page: 'wiki/component-x.md', record: null });
    expect(i.detail).toContain('"findings"');
    expect(i.detail).toContain('"component"');
  });

  it('the same on an untyped page is reported', async () => {
    const i = only(
      (
        await check([
          page(
            'zzz',
            'findings:\n  - text: t\n    foundIn: wiki/component-x.md\n',
          ),
          page('component-x', ''),
        ])
      ).issues,
    );
    expect(i.page).toBe('wiki/zzz.md');
    expect(i.detail).toContain('without a type');
  });

  it('a record id used twice', async () => {
    const i = only(
      (
        await check([
          page(
            'meeting-a',
            'notes:\n  - { id: n, text: a }\n  - { id: n, text: b }\n',
          ),
        ])
      ).issues,
    );
    expect(i).toMatchObject({ page: 'wiki/meeting-a.md', record: 'n' });
    expect(i.detail).toContain('"n"');
  });

  it('an instance with incoming that nothing points at', async () => {
    const out = await check([
      page('area-a', 'owner: a role\n'),
      page('area-b', 'owner: a role\n'),
      page('meeting-a', 'covers: wiki/area-a.md\n'),
    ]);
    const i = only(out.issues);
    expect(i.page).toBe('wiki/area-b.md');
    expect(i.detail).toContain('"covers"');
    expect(out.counts.area.missing).toBe(1);
  });

  it('a record list that is a string, and a list item that is a string: one issue each, no throw', async () => {
    const a = await check([page('meeting-a', 'findings: nope\n')]);
    expect(only(a.issues).detail).toContain('"findings"');
    const b = await check([page('meeting-a', 'findings:\n  - just text\n')]);
    const i = only(b.issues);
    expect(i.record).toBe('findings[0]');
    expect(i.detail).toContain('"findings"');
  });

  it('a relation value that is not text is one issue', async () => {
    const i = only((await check([page('meeting-a', 'decidedIn: 5\n')])).issues);
    expect(i.detail).toContain('"decidedIn"');
  });

  it('a relation to a record resolves, and an unknown id does not', async () => {
    const pages = (target: string) => [
      page('meeting-a', 'notes:\n  - { id: n, text: a }\n'),
      page('meeting-b', `refersTo: ${target}\n`),
    ];
    expect((await check(pages('wiki/meeting-a.md#n'))).issues).toEqual([]);
    const i = only((await check(pages('wiki/meeting-a.md#unknown'))).issues);
    expect(i.page).toBe('wiki/meeting-b.md');
    expect(i.detail).toContain('does not exist');
    // `to: record` does not take a page.
    expect(
      only((await check(pages('wiki/meeting-a.md'))).issues).detail,
    ).toContain('"refersTo"');
  });

  it('a relation with to: text accepts any non-empty string', async () => {
    expect(
      (
        await check([
          page('area-a', 'owner: the programme manager\n'),
          page('meeting-a', 'covers: wiki/area-a.md\n'),
        ])
      ).issues,
    ).toEqual([]);
  });

  it('a relation name such as constructor on a page is ignored', async () => {
    expect((await check([page('a', 'constructor: x\n')])).issues).toEqual([]);
  });
});

describe('validateOntology: what is not an issue', () => {
  it('a page with no type and no declared keys has no issue', async () => {
    expect((await check([page('whatever', '')])).issues).toEqual([]);
  });

  it('an undeclared front matter key is ignored', async () => {
    expect(
      (await check([page('meeting-a', 'colour: green\ntags: [a]\n')])).issues,
    ).toEqual([]);
  });

  it('a page without front matter has no issue', async () => {
    expect((await check([parsePage('wiki/a.md', '# A\n')])).issues).toEqual([]);
  });

  it('a required entry naming nothing is ignored by the validator and reported on the module', async () => {
    const out = await check(
      [page('meeting-a', '')],
      `module: t\nversion: 1\ntypes:\n  meeting: { kind: page, description: M., file: meeting-*, required: [ghost] }\n`,
    );
    const i = only(out.issues);
    expect(i.page).toBe('ontology/t.yaml');
  });
});

describe('validateOntology: counts and answers', () => {
  it('a page type counts pages, a record type counts items and lists its pages', async () => {
    const out = await check([
      page('component-x', ''),
      page(
        'meeting-a',
        'findings:\n  - { text: a, foundIn: wiki/component-x.md }\n  - { text: b }\n',
      ),
      page(
        'meeting-b',
        'findings:\n  - { text: c, foundIn: wiki/component-x.md }\n',
      ),
      page('zzz', ''),
    ]);
    expect(out.counts.component).toMatchObject({
      count: 1,
      pages: ['wiki/component-x.md'],
      missing: 0,
    });
    expect(out.counts.meeting.count).toBe(2);
    expect(out.counts.finding).toMatchObject({
      count: 3,
      missing: 1,
      pages: ['wiki/meeting-a.md', 'wiki/meeting-b.md'],
      byPage: {
        'wiki/meeting-a.md': { count: 2, missing: 1 },
        'wiki/meeting-b.md': { count: 1, missing: 0 },
      },
    });
    expect(out.counts.plain.count).toBe(0);
  });

  it('answers the missing and incoming rules of the questions', async () => {
    const out = await check([
      page('component-x', ''),
      page(
        'meeting-a',
        'covers: wiki/area-a.md\nfindings:\n  - { id: f1, text: a, foundIn: wiki/component-x.md }\n  - { id: f2, text: b }\n',
      ),
      page('area-a', 'owner: r\n'),
      page('area-b', 'owner: r\n'),
    ]);
    expect(
      out.answers[JSON.stringify({ type: 'finding', missing: 'foundIn' })],
    ).toEqual({
      total: 2,
      failing: ['wiki/meeting-a.md#f2'],
    });
    expect(
      out.answers[JSON.stringify({ type: 'area', incoming: 'covers' })],
    ).toEqual({
      total: 2,
      failing: ['wiki/area-b.md'],
    });
  });
});

describe('validateOntology: what the map draws', () => {
  it('lists the type pairs a relation is used between, once each, and the details per type', async () => {
    const out = await check([
      page('component-x', ''),
      page(
        'meeting-a',
        'covers: wiki/area-a.md\nfindings:\n  - { id: f1, text: a, foundIn: wiki/component-x.md }\n  - { id: f2, text: b, foundIn: wiki/component-x.md }\n  - { id: f3, text: c }\n',
      ),
      page('area-a', 'owner: r\n'),
      page('area-b', 'owner: r\nrefersTo: wiki/meeting-a.md\n'),
    ]);
    expect(out.used).toEqual(
      expect.arrayContaining([
        { relation: 'foundIn', from: 'finding', to: 'component' },
        { relation: 'covers', from: 'meeting', to: 'area' },
      ]),
    );
    expect(out.used.filter((u) => u.relation === 'foundIn')).toHaveLength(1);
    // refersTo points at a page, not a record: not allowed there, so not used.
    expect(out.used.some((u) => u.relation === 'refersTo')).toBe(false);
    expect(out.kindIssues.finding).toEqual([
      '"foundIn" is required for "finding" and missing.',
    ]);
  });
});

describe('validateOntology: graph', () => {
  const GRAPH = `module: t
version: 1
types:
  decision: { kind: page, description: D., file: decision-* }
  component: { kind: page, description: C., file: component-* }
  meeting: { kind: page, description: M., file: meeting-* }
  risk: { kind: record, description: R., list: risks, in: [meeting] }
relations:
  about: { from: any, to: [component], cardinality: many }
  ownedBy: { from: any, to: text, cardinality: many }
  onlyMeetings: { from: [meeting], to: any, cardinality: many }
`;
  const x = page('component-x', '');

  it('a typed page gives an edge and both pages are nodes', async () => {
    const out = await check(
      [page('decision-a', 'about: wiki/component-x.md\n'), x],
      GRAPH,
    );
    expect(out.edges).toEqual([
      {
        relation: 'about',
        from: 'wiki/decision-a.md',
        to: 'wiki/component-x.md',
      },
    ]);
    expect(out.nodes['wiki/decision-a.md'].type).toBe('decision');
    expect(out.nodes['wiki/component-x.md'].type).toBe('component');
  });

  it('a record with an id is a node and starts an edge', async () => {
    const out = await check(
      [
        page(
          'meeting-m',
          'risks:\n  - { id: r-1, about: wiki/component-x.md }\n',
        ),
        x,
      ],
      GRAPH,
    );
    expect(out.edges).toEqual([
      {
        relation: 'about',
        from: 'wiki/meeting-m.md#r-1',
        to: 'wiki/component-x.md',
      },
    ]);
    const n = out.nodes['wiki/meeting-m.md#r-1'];
    expect(n.record).toBe(true);
    expect(n.label).toBe('r-1');
    expect(n.page).toBe('wiki/meeting-m.md');
    expect(n.type).toBe('risk');
  });

  it('a record without an id is addressed by its position', async () => {
    const out = await check(
      [page('meeting-m', 'risks:\n  - { about: wiki/component-x.md }\n'), x],
      GRAPH,
    );
    expect(out.edges[0].from).toBe('wiki/meeting-m.md#risks[0]');
    expect(out.nodes['wiki/meeting-m.md#risks[0]'].label).toBe('risks[0]');
  });

  it('a target that does not exist gives no edge, still an issue', async () => {
    const out = await check(
      [page('decision-a', 'about: wiki/component-gone.md\n')],
      GRAPH,
    );
    expect(out.edges).toEqual([]);
    expect(out.issues).toHaveLength(1);
  });

  it('a target not allowed at that end gives no edge', async () => {
    const out = await check(
      [page('decision-a', 'about: wiki/meeting-m.md\n'), page('meeting-m', '')],
      GRAPH,
    );
    expect(out.edges).toEqual([]);
  });

  it('a start not allowed gives no edge', async () => {
    const out = await check(
      [page('decision-a', 'onlyMeetings: wiki/component-x.md\n'), x],
      GRAPH,
    );
    expect(out.edges).toEqual([]);
  });

  it('a relation to text gives no edge', async () => {
    const out = await check(
      [page('decision-a', 'ownedBy: architect\n')],
      GRAPH,
    );
    expect(out.edges).toEqual([]);
  });

  it('an untyped page is a node with no type', async () => {
    const out = await check([page('loose', '')], GRAPH);
    expect(out.nodes['wiki/loose.md'].type).toBeNull();
    expect(out.nodes['wiki/loose.md'].record).toBe(false);
    expect(out.nodes['wiki/loose.md'].label).toBeNull();
  });

  it('the same value written twice gives one edge', async () => {
    const out = await check(
      [
        page(
          'decision-a',
          'about: [wiki/component-x.md, wiki/component-x.md]\n',
        ),
        x,
      ],
      GRAPH,
    );
    expect(out.edges).toHaveLength(1);
  });

  it('two records with the same id: nodes keeps the first', async () => {
    const out = await check(
      [
        page(
          'meeting-m',
          'risks:\n  - { id: r-1, note: first }\n  - { id: r-1, note: second }\n',
        ),
      ],
      GRAPH,
    );
    expect(out.nodes['wiki/meeting-m.md#r-1'].data.note).toBe('first');
  });
});

describe('validateOntology: existing brains', () => {
  it('the core module over existing-style pages gives no issue', async () => {
    const core = managedTemplateFiles('Acme').find(
      (f) => f.path === 'ontology/core.yaml',
    );
    await fs.writeFile(
      path.join(dir, 'ontology', 'core.yaml'),
      core?.content ?? '',
    );
    const { ontology, problems } = await loadOntology(dir);
    expect(problems).toEqual([]);
    const pages = [
      parsePage(
        'wiki/account.md',
        '---\ntitle: A\nsummary: S\nsources: [sources/2026-11-01-k.md]\nlast_updated: 2026-11-02\n---\n[k](../sources/2026-11-01-k.md#p2) [digest](digests/2026-w45.md)\n',
      ),
      parsePage(
        'wiki/digests/2026-w45.md',
        '---\ntitle: W45\nsummary: Week\nlast_updated: 2026-11-02\n---\n[a](../account.md)\n',
      ),
      parsePage('wiki/none.md', '# No frontmatter\n'),
      parsePage('wiki/thin.md', '---\ntitle: T\n---\n'),
      parsePage(
        'wiki/meeting-2026-11-01-k.md',
        '---\ntitle: M\nconfidence: maybe\nverified: soon\n---\n',
      ),
    ];
    const out = validateOntology(ontology, problems, pages);
    expect(out.issues).toEqual([]);
    expect(out.counts.account.count).toBe(1);
    expect(out.counts.digest.count).toBe(1);
    expect(out.counts.meeting.count).toBe(1);
  });

  it('16,000 generated pages with an incoming rule validate in linear time', async () => {
    const { ontology, problems } = await load();
    const make = (n: number) => {
      const pages = Array.from({ length: n }, (_, i) =>
        i % 2 === 0
          ? page(`area-${i}`, 'owner: r\n')
          : page(
              `meeting-${i}`,
              `covers: wiki/area-${i - 1}.md\nfindings:\n  - { id: f, text: a, foundIn: wiki/component-x.md }\n`,
            ),
      );
      pages.push(page('component-x', ''));
      return pages;
    };
    const time = (pages: ReturnType<typeof make>) => {
      const start = performance.now();
      const out = validateOntology(ontology, problems, pages);
      const ms = performance.now() - start;
      expect(out.issues).toEqual([]);
      return ms;
    };
    // 16 times the pages: linear is 16 times as long (measured 21), quadratic 256. The two sizes take turns, so a
    // runner's slow moment falls on both, and the best of 9 counts. Four times the pages left too little between
    // linear and quadratic for a runner's noise: 4.4 here, but 8.4 and 12.3 on CI, where the large size was timed
    // after the small one.
    const few = make(1000);
    const many = make(16_000);
    let small = Infinity;
    let large = Infinity;
    for (let r = 0; r < 9; r++) {
      small = Math.min(small, time(few));
      large = Math.min(large, time(many));
    }
    expect(large).toBeLessThan(80 * small);
  });
});

const HARD = `module: t
version: 1
types:
  doc:
    kind: page
    description: D.
    file: doc-*
    fields:
      state: { values: [open, done] }
      toString: { required: true }
    incoming: [covers]
  item:
    kind: record
    description: I.
    list: items
    fields: { text: {} }
  area: { kind: page, description: A., file: area-* }
relations:
  covers: { from: [area], to: [doc] }
  refersTo: { from: any, to: record }
questions:
  - { text: q, rule: { type: doc, missing: constructor } }
`;

describe('validateOntology: hardening', () => {
  it('circular front matter does not throw', async () => {
    for (const front of ['state: &a [*a]\n', 'state: &a {x: *a}\n']) {
      const p = parsePage('wiki/doc-a.md', `---\ntitle: x\n${front}---\n`);
      const out = await check([p], HARD);
      expect(out.issues.some((i) => i.detail.includes('"state"'))).toBe(true);
    }
  });

  it('a forbidden, malformed or non-mapping list marks the page as missing', async () => {
    const text = `module: t\nversion: 1\ntypes:\n  meeting: { kind: page, description: M., file: meeting-* }\n  other: { kind: page, description: O., file: other-* }\n  note: { kind: record, description: N., list: notes, in: [meeting] }\n`;
    const out = await check(
      [
        page('other-a', 'notes:\n  - { text: a }\n'),
        page('meeting-a', 'notes: nope\n'),
        page('meeting-b', 'notes:\n  - just text\n'),
        page('meeting-c', 'notes:\n  - { text: a }\n'),
      ],
      text,
    );
    expect(out.issues).toHaveLength(3);
    expect(out.counts.other.missing).toBe(1);
    expect(out.counts.meeting.missing).toBe(2);
    expect(out.counts.meeting.byPage['wiki/meeting-a.md']).toEqual({
      count: 1,
      missing: 1,
    });
    expect(out.counts.meeting.byPage['wiki/meeting-c.md']).toEqual({
      count: 1,
      missing: 0,
    });
  });

  it('a field or question named after an Object member is not found on the prototype', async () => {
    const out = await check([page('doc-a', 'covers: x\n')], HARD);
    expect(out.issues.some((i) => i.detail.includes('"toString"'))).toBe(true);
    const answer =
      out.answers[JSON.stringify({ type: 'doc', missing: 'constructor' })];
    expect(answer.failing).toEqual(['wiki/doc-a.md']);
  });

  it('incoming counts only relation values that passed the relation check', async () => {
    const pages = (from: string) => [
      page('doc-a', 'toString: x\n'),
      page(from, 'covers: wiki/doc-a.md\n'),
    ];
    const ok = await check(pages('area-a'), HARD);
    expect(ok.issues).toEqual([]);
    // A doc may not carry "covers", so it does not satisfy "incoming".
    const bad = await check(pages('doc-b').concat(page('doc-c', '')), HARD);
    expect(
      bad.issues.some(
        (i) =>
          i.page === 'wiki/doc-a.md' && i.detail.includes('Nothing points'),
      ),
    ).toBe(true);
    expect(
      bad.issues.some(
        (i) => i.page === 'wiki/doc-b.md' && i.detail.includes('cannot start'),
      ),
    ).toBe(true);
  });

  it('a record id that is not text is one issue', async () => {
    const out = await check(
      [page('a', 'items:\n  - { id: 5, text: a }\n')],
      HARD,
    );
    const i = only(out.issues);
    expect(i).toMatchObject({ page: 'wiki/a.md', record: 'items[0]' });
    expect(i.detail).toContain('must be text');
    expect(out.counts.item.missing).toBe(1);
  });
});
