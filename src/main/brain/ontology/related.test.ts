import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePage, type WikiPage } from '../pages';
import { relatedFor, relatedText } from './related';
import type { OntologyCheck } from './validate';

type Nodes = OntologyCheck['nodes'];
type Edges = OntologyCheck['edges'];

const pg = (rel: string, title: string, summary: string | null = null) =>
  parsePage(
    `wiki/${rel}.md`,
    `---\ntitle: ${JSON.stringify(title)}\n${summary ? `summary: ${JSON.stringify(summary)}\n` : ''}---\n\nBody\n`,
  );
const node = (
  address: string,
  type: string | null,
  data: Record<string, unknown> = {},
  label: string | null = null,
): Nodes[string] => ({
  address,
  page: address.split('#')[0],
  type,
  record: address.includes('#'),
  label,
  data,
});
const nodesOf = (...ns: Nodes[string][]): Nodes =>
  Object.fromEntries(ns.map((n) => [n.address, n]));

const BILLING = 'wiki/component-billing.md';
const NEW = 'wiki/decision-2026-11-04-invoice-run.md';
const OLD = 'wiki/decision-2026-09-12-invoice-run.md';
const MEET = 'wiki/meeting-2026-11-20-steerco.md';
const EXAMPLE = () => ({
  modules: true,
  pages: [
    pg('component-billing', 'Billing', 'Takes payments and writes invoices.'),
    pg('decision-2026-11-04-invoice-run', 'Invoices run nightly'),
    pg('decision-2026-09-12-invoice-run', 'Invoices ran weekly'),
    pg('meeting-2026-11-20-steerco', 'Steerco'),
  ] as WikiPage[],
  nodes: nodesOf(
    node(BILLING, 'component', {}),
    node(
      `${BILLING}#r-2`,
      'risk',
      {
        id: 'r-2',
        text: 'Rate limits of the payment provider are unknown',
        status: 'open',
      },
      'r-2',
    ),
    node(NEW, 'decision'),
    node(OLD, 'decision'),
    node(MEET, 'meeting'),
    node(
      `${MEET}#a-3`,
      'action',
      {
        id: 'a-3',
        text: 'Ask the provider for limits',
        about: BILLING,
        status: 'open',
      },
      'a-3',
    ),
  ),
  edges: [
    { relation: 'about', from: NEW, to: BILLING },
    { relation: 'supersedes', from: NEW, to: OLD },
    { relation: 'about', from: `${MEET}#a-3`, to: BILLING },
  ] as Edges,
  starts: [BILLING],
});
const INTRO_TEXT = (P: string) =>
  `Pages carry a kind and named connections in their front matter (the block between the \`---\` lines at the top). What each kind and connection means is in \`${P}ontology/*.yaml\`. In the front matter a connection's value is a page's path from the brain's folder, written \`wiki/name.md\`; \`#id\` after it points at one record on that page. To find everything that bears on a page, search the front matter under \`${P}wiki/\` for its path in that form.`;
const LIST_HEAD_TEXT =
  'Found by the work\'s words, then by following the connections. Read `x → page` as "this page points at it" and `x ← page` as "that page points here". Only what the pages\' front matter records is here: a missing connection does not mean there is none. On an `also:` line the arrows are read from the page on the line above.';
const exampleText = (P: string) => `### How the brain's pages connect

${INTRO_TEXT(P)}

### Closest to this work

${LIST_HEAD_TEXT}

- ${P}${BILLING} (component): Billing. Takes payments and writes invoices.
  - risk r-2: text: "Rate limits of the payment provider are unknown", status: "open"
  - about ← ${P}${MEET}#a-3 (action): text: "Ask the provider for limits", status: "open"
  - about ← ${P}${NEW} (decision): Invoices run nightly
    - also: supersedes → ${P}${OLD}
`;
/** The list lines of a text: the lines after the list's head paragraph. */
const listOf = (t: string): string[] => {
  const lines = t.replace(/\n$/, '').split('\n');
  return lines.slice(lines.indexOf(LIST_HEAD_TEXT) + 2);
};

describe('relatedText', () => {
  it('writes the example exactly, with and without a prefix', () => {
    expect(relatedText({ ...EXAMPLE(), prefix: '' })).toBe(exampleText(''));
    expect(relatedText({ ...EXAMPLE(), prefix: 'brain/' })).toBe(
      exampleText('brain/'),
    );
  });

  it('without modules: only the list; no start that exists: only the first block; neither: empty', () => {
    const e = EXAMPLE();
    const plain = relatedText({
      modules: false,
      nodes: {},
      edges: [],
      pages: e.pages,
      starts: [BILLING],
      prefix: '',
    });
    expect(plain.startsWith('### Closest to this work')).toBe(true);
    expect(plain).toContain(
      `- ${BILLING}: Billing. Takes payments and writes invoices.\n`,
    );
    expect(plain).not.toContain('(component)');
    const first = relatedText({ ...e, starts: ['wiki/none.md'], prefix: '' });
    expect(first.startsWith("### How the brain's pages connect")).toBe(true);
    expect(first).not.toContain('Closest');
    expect(
      relatedText({
        modules: false,
        nodes: {},
        edges: [],
        pages: e.pages,
        starts: ['wiki/none.md'],
        prefix: '',
      }),
    ).toBe('');
  });

  it('a start page with no type, no records and no edges is one line, without a summary part when it has none', () => {
    const t = relatedText({
      modules: false,
      nodes: nodesOf(node('wiki/a.md', null)),
      edges: [],
      pages: [parsePage('wiki/a.md', '---\ntitle: Alpha\n---\n')],
      starts: ['wiki/a.md'],
      prefix: '',
    });
    expect(t.endsWith('\n\n- wiki/a.md: Alpha\n')).toBe(true);
  });

  it('cuts records at 6 and says how many more', () => {
    const ns = [node('wiki/a.md', 'component')];
    for (let i = 0; i < 9; i++)
      ns.push(
        node(`wiki/a.md#risks[${i}]`, 'risk', { text: `t${i}` }, `risks[${i}]`),
      );
    const t = relatedText({
      modules: true,
      nodes: nodesOf(...ns),
      edges: [],
      pages: [pg('a', 'Alpha')],
      starts: ['wiki/a.md'],
      prefix: '',
    });
    expect(t.match(/^ {2}- risk: text: /gm)).toHaveLength(6);
    expect(t).toContain('  - risk: text: "t0"\n');
    expect(t).toContain('  - … 3 more records on this page\n');
  });

  it('cuts connections at 8 and says where to search', () => {
    const ns = [node('wiki/component-x.md', 'component')];
    const edges: Edges = [];
    const pages = [pg('component-x', 'X')];
    for (let i = 0; i < 40; i++) {
      ns.push(node(`wiki/m-${i}.md`, 'meeting'));
      pages.push(pg(`m-${i}`, `M${i}`));
      edges.push({
        relation: 'about',
        from: `wiki/m-${i}.md`,
        to: 'wiki/component-x.md',
      });
    }
    const t = relatedText({
      modules: true,
      nodes: nodesOf(...ns),
      edges,
      pages,
      starts: ['wiki/component-x.md'],
      prefix: '',
    });
    expect(t.match(/^ {2}- about ← /gm)).toHaveLength(8);
    expect(t).toContain(
      '  - … 32 more connections: search the front matter under `wiki/` for wiki/component-x.md\n',
    );
  });

  it('keeps the list to 80 lines and ends it with the count left out', () => {
    const ns: Nodes[string][] = [];
    const edges: Edges = [];
    const pages: WikiPage[] = [];
    const starts: string[] = [];
    for (let s = 0; s < 5; s++) {
      const sp = `wiki/s-${s}.md`;
      starts.push(sp);
      ns.push(node(sp, 'component'));
      pages.push(pg(`s-${s}`, `S${s}`));
      for (let i = 0; i < 8; i++) {
        const o = `wiki/o-${s}-${i}.md`;
        const q = `wiki/q-${s}-${i}.md`;
        ns.push(node(o, 'meeting'), node(q, 'meeting'));
        pages.push(pg(`o-${s}-${i}`, 'O'), pg(`q-${s}-${i}`, 'Q'));
        edges.push(
          { relation: 'about', from: o, to: sp },
          { relation: 'next', from: o, to: q },
        );
      }
    }
    const t = relatedText({
      modules: true,
      nodes: nodesOf(...ns),
      edges,
      pages,
      starts,
      prefix: '',
    });
    const list = listOf(t);
    expect(list).toHaveLength(80);
    expect(list.filter((l) => l.startsWith('- '))).toEqual(
      starts.map((s) => `- ${s} (component): S${s.slice(7, 8)}. Body`),
    );
    // The last start lost 6 lines: 10 of its 16 are left, then the count.
    const last = list.slice(
      list.indexOf('- wiki/s-4.md (component): S4. Body') + 1,
    );
    expect(last).toHaveLength(11);
    expect(last[10]).toBe('  - … 6 more lines left out');
    expect(list.filter((l) => l.includes('more lines left out'))).toHaveLength(
      1,
    );
    expect(t).not.toMatch(/^- … /m);
  });

  it('cuts from the end of the last start that still has lines, and keeps every start line', () => {
    const ns: Nodes[string][] = [];
    const edges: Edges = [];
    const pages: WikiPage[] = [];
    const starts: string[] = [];
    for (let s = 0; s < 5; s++) {
      const sp = `wiki/s-${s}.md`;
      starts.push(sp);
      ns.push(node(sp, 'component'));
      pages.push(pg(`s-${s}`, `S${s}`));
      for (let i = 0; i < 7; i++)
        ns.push(
          node(`${sp}#risks[${i}]`, 'risk', { text: `t${i}` }, `risks[${i}]`),
        );
      for (let i = 0; i < 8; i++) {
        const o = `wiki/o-${s}-${i}.md`;
        const q = `wiki/q-${s}-${i}.md`;
        ns.push(node(o, 'meeting'), node(q, 'meeting'));
        pages.push(pg(`o-${s}-${i}`, 'O'), pg(`q-${s}-${i}`, 'Q'));
        edges.push(
          { relation: 'about', from: o, to: sp },
          { relation: 'next', from: o, to: q },
        );
      }
    }
    const list = listOf(
      relatedText({
        modules: true,
        nodes: nodesOf(...ns),
        edges,
        pages,
        starts,
        prefix: '',
      }),
    );
    // 5 starts of 1 + 6 records + 1 + 16 lines = 120; the last start gives up all 23, the one before 19 of 23.
    expect(list).toHaveLength(80);
    expect(list.filter((l) => l.startsWith('- '))).toHaveLength(5);
    expect(list.slice(-2)).toEqual([
      '- wiki/s-4.md (component): S4. Body',
      '  - … 23 more lines left out',
    ]);
    const s3 = list.indexOf('- wiki/s-3.md (component): S3. Body');
    expect(list.slice(s3 + 1, s3 + 7)).toEqual([
      '  - risk: text: "t0"',
      '  - risk: text: "t1"',
      '  - risk: text: "t2"',
      '  - risk: text: "t3"',
      '  - … 19 more lines left out',
      '- wiki/s-4.md (component): S4. Body',
    ]);
  });

  it('shows the newest incoming connections first: by the other end, descending', () => {
    const ns = [node('wiki/a.md', 'component')];
    const pages = [pg('a', 'A')];
    const edges: Edges = [
      { relation: 'next', from: 'wiki/a.md', to: 'wiki/z.md' },
      { relation: 'next', from: 'wiki/a.md', to: 'wiki/b.md' },
    ];
    for (const d of ['2026-01-02', '2026-03-04', '2026-02-03']) {
      ns.push(node(`wiki/meeting-${d}.md`, 'meeting'));
      pages.push(pg(`meeting-${d}`, d));
      edges.push({
        relation: 'about',
        from: `wiki/meeting-${d}.md`,
        to: 'wiki/a.md',
      });
    }
    ns.push(node('wiki/z.md', 'x'), node('wiki/b.md', 'x'));
    pages.push(pg('z', 'Z'), pg('b', 'B'));
    const list = listOf(
      relatedText({
        modules: true,
        nodes: nodesOf(...ns),
        edges,
        pages,
        starts: ['wiki/a.md'],
        prefix: '',
      }),
    );
    expect(list).toEqual([
      '- wiki/a.md (component): A. Body',
      '  - next → wiki/z.md (x): Z',
      '  - next → wiki/b.md (x): B',
      '  - about ← wiki/meeting-2026-03-04.md (meeting): 2026-03-04',
      '  - about ← wiki/meeting-2026-02-03.md (meeting): 2026-02-03',
      '  - about ← wiki/meeting-2026-01-02.md (meeting): 2026-01-02',
    ]);
  });

  it('prints a record’s relations as connections, not as quoted text, without the start page', () => {
    const X = 'wiki/component-x.md';
    const t = relatedText({
      modules: true,
      nodes: nodesOf(
        node('wiki/a.md', 'component'),
        node(
          'wiki/a.md#gaps[0]',
          'gap',
          {
            text: 'No retry',
            missingIn: X,
            seenIn: 'wiki/a.md',
            ownedBy: 'architect',
          },
          'gaps[0]',
        ),
        node(X, 'component'),
        node(
          'wiki/m.md#a-1',
          'action',
          {
            id: 'a-1',
            about: ['wiki/a.md', X],
            text: 'Add retries',
          },
          'a-1',
        ),
        node('wiki/m.md', 'meeting'),
      ),
      edges: [
        { relation: 'missingIn', from: 'wiki/a.md#gaps[0]', to: X },
        { relation: 'seenIn', from: 'wiki/a.md#gaps[0]', to: 'wiki/a.md' },
        { relation: 'about', from: 'wiki/m.md#a-1', to: 'wiki/a.md' },
        { relation: 'about', from: 'wiki/m.md#a-1', to: X },
      ],
      pages: [pg('a', 'A'), pg('component-x', 'X'), pg('m', 'M')],
      starts: ['wiki/a.md'],
      prefix: 'brain/',
    });
    expect(listOf(t)).toEqual([
      '- brain/wiki/a.md (component): A. Body',
      `  - gap: text: "No retry", missingIn → brain/${X}, ownedBy: "architect"`,
      `  - about ← brain/wiki/m.md#a-1 (action): about → brain/${X}, text: "Add retries"`,
    ]);
  });

  it('keeps every piece of the brain on its own line: ids, keys, types, relations and addresses', () => {
    const H = '\n\n## Heading';
    const A = 'wiki/a.md';
    const R = `${A}#r-1${H}`;
    const T = `wiki/b.md#x${H}`;
    const t = relatedText({
      modules: true,
      nodes: nodesOf(
        node(A, `component${H}`),
        node(
          R,
          `risk${H}`,
          {
            id: `r-1${H}`,
            [`key${H}`]: 'value',
            [`rel${H}`]: T,
          },
          `r-1${H}`,
        ),
        node('wiki/b.md', 'page'),
        node(T, `thing${H}`, { [`k${H}`]: `v${H}` }, `x${H}`),
        node('wiki/c.md', `decision${H}`),
        node('wiki/d.md', 'page'),
      ),
      edges: [
        { relation: `rel${H}`, from: R, to: T },
        { relation: `about${H}`, from: T, to: A },
        { relation: `about${H}`, from: 'wiki/c.md', to: A },
        { relation: `next${H}`, from: 'wiki/c.md', to: `wiki/d.md${H}` },
      ],
      pages: [pg('a', 'A'), pg('b', 'B'), pg('c', 'C'), pg('d', 'D')],
      starts: [A],
      prefix: '',
    });
    const lines = t.split('\n');
    expect(lines.filter((l) => l.startsWith('#'))).toEqual([
      "### How the brain's pages connect",
      '### Closest to this work',
    ]);
    const list = listOf(t);
    expect(list.length).toBeGreaterThanOrEqual(4);
    for (const l of list) expect(l).toMatch(/^(- |  - |    - )\S/);
    expect(t).toContain('## Heading');
  });

  it('cuts a key at 40, a record at 6 values, and a type, relation or address at 200', () => {
    const data: Record<string, unknown> = { [`${'k'.repeat(60)}`]: 'v' };
    for (let i = 0; i < 8; i++) data[`f${i}`] = `v${i}`;
    const long = 't'.repeat(300);
    const t = relatedText({
      modules: true,
      nodes: nodesOf(
        node('wiki/a.md', long),
        node('wiki/a.md#r', 'risk', data, 'r'),
        node('wiki/b.md', 'page'),
      ),
      edges: [{ relation: long, from: 'wiki/b.md', to: 'wiki/a.md' }],
      pages: [pg('a', 'A'), pg('b', 'B')],
      starts: ['wiki/a.md'],
      prefix: '',
    });
    const list = listOf(t);
    expect(list[0]).toBe(`- wiki/a.md (${'t'.repeat(199)}…): A. Body`);
    expect(list[1]).toBe(
      `  - risk: ${'k'.repeat(39)}…: "v", f0: "v0", f1: "v1", f2: "v2", f3: "v3", f4: "v4", … 3 more`,
    );
    expect(list[2]).toBe(`  - ${'t'.repeat(199)}… ← wiki/b.md (page): B`);
  });

  it('an also line leaves out the connected page’s own records', () => {
    const t = relatedText({
      modules: true,
      nodes: nodesOf(
        node('wiki/a.md', 'component'),
        node('wiki/b.md', 'component'),
        node('wiki/b.md#m[0]', 'mapping', { text: 'x' }, 'm[0]'),
        node('wiki/b.md#m[1]', 'mapping', { text: 'y' }, 'm[1]'),
        node('wiki/c.md', 'decision'),
      ),
      edges: [
        { relation: 'next', from: 'wiki/a.md', to: 'wiki/b.md' },
        { relation: 'mapsTo', from: 'wiki/b.md#m[0]', to: 'wiki/b.md' },
        { relation: 'mapsTo', from: 'wiki/b.md#m[1]', to: 'wiki/b.md' },
        { relation: 'about', from: 'wiki/c.md', to: 'wiki/b.md' },
      ],
      pages: [pg('a', 'A'), pg('b', 'B'), pg('c', 'C')],
      starts: ['wiki/a.md'],
      prefix: '',
    });
    expect(listOf(t)).toEqual([
      '- wiki/a.md (component): A. Body',
      '  - next → wiki/b.md (component): B',
      '    - also: about ← wiki/c.md',
    ]);
  });

  it('puts a title with a line break and a link on one line, and cuts a long value at 120', () => {
    const title = parsePage(
      'wiki/a.md',
      '---\ntitle: "Alpha\\n[the link](http://x.y/z) end"\n---\n\nB\n',
    );
    const t = relatedText({
      modules: true,
      nodes: nodesOf(
        node('wiki/a.md', 'component'),
        node('wiki/a.md#r', 'risk', { id: 'r', text: 'x'.repeat(5000) }, 'r'),
      ),
      edges: [],
      pages: [title],
      starts: ['wiki/a.md'],
      prefix: '',
    });
    expect(t).toContain('- wiki/a.md (component): Alpha the link end. B\n');
    const v = t.match(/risk r: text: (".*")\n/);
    expect(v).not.toBeNull();
    expect(JSON.parse(v?.[1] ?? '""')).toHaveLength(120);
  });

  it('leaves out a connection whose other end is on the start page', () => {
    const t = relatedText({
      modules: true,
      nodes: nodesOf(
        node('wiki/a.md', 'component'),
        node('wiki/a.md#risks[0]', 'risk', { text: 'x' }, 'risks[0]'),
      ),
      edges: [
        { relation: 'about', from: 'wiki/a.md#risks[0]', to: 'wiki/a.md' },
      ],
      pages: [pg('a', 'Alpha')],
      starts: ['wiki/a.md'],
      prefix: '',
    });
    expect(t).not.toContain('about');
    expect(t).toContain('  - risk: text: "x"\n');
  });

  it('shows 3 other edges of a connected page and how many more', () => {
    const ns = [node('wiki/a.md', 'component'), node('wiki/b.md', 'decision')];
    const edges: Edges = [
      { relation: 'about', from: 'wiki/b.md', to: 'wiki/a.md' },
    ];
    const pages = [pg('a', 'A'), pg('b', 'B')];
    for (let i = 0; i < 5; i++) {
      ns.push(node(`wiki/c${i}.md`, 'decision'));
      pages.push(pg(`c${i}`, 'C'));
      edges.push({ relation: 'next', from: 'wiki/b.md', to: `wiki/c${i}.md` });
    }
    const t = relatedText({
      modules: true,
      nodes: nodesOf(...ns),
      edges,
      pages,
      starts: ['wiki/a.md'],
      prefix: '',
    });
    expect(t).toContain(
      '    - also: next → wiki/c0.md; next → wiki/c1.md; next → wiki/c2.md; … 2 more\n',
    );
  });

  it('a record without an id has no id on its line and its #list[index] address as a connection end', () => {
    const t = relatedText({
      modules: true,
      nodes: nodesOf(
        node('wiki/a.md', 'component'),
        node('wiki/a.md#risks[0]', 'risk', { text: 'Slow' }, 'risks[0]'),
        node('wiki/b.md', 'decision'),
        node('wiki/b.md#risks[0]', 'risk', { text: 'Late' }, 'risks[0]'),
      ),
      edges: [
        { relation: 'about', from: 'wiki/b.md#risks[0]', to: 'wiki/a.md' },
      ],
      pages: [pg('a', 'A'), pg('b', 'B')],
      starts: ['wiki/a.md'],
      prefix: '',
    });
    expect(t).toContain('  - risk: text: "Slow"\n');
    expect(t).toContain(
      '  - about ← wiki/b.md#risks[0] (risk): text: "Late"\n',
    );
  });
});

describe('relatedFor', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ontology-related-'));
    await fs.mkdir(path.join(dir, 'wiki'));
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  const write = (rel: string, text: string) =>
    fs.writeFile(path.join(dir, rel), text);
  const CORE = `module: core
version: 1
types:
  component: { kind: page, description: A component., file: component-* }
  decision: { kind: page, description: A decision., file: decision-* }
relations:
  about: { from: any, to: any }
`;
  const pageFile = (title: string, front = '') =>
    `---\ntitle: ${title}\nsummary: ${title} summary\n${front}---\n\nBody\n`;

  it('lists the page the words name and its connection', async () => {
    await fs.mkdir(path.join(dir, 'ontology'));
    await write('ontology/core.yaml', CORE);
    await write('wiki/component-billing.md', pageFile('Billing'));
    await write(
      'wiki/decision-run.md',
      pageFile('Nightly runs', 'about: wiki/component-billing.md\n'),
    );
    await write('wiki/other.md', pageFile('Unrelated thing'));
    const r = await relatedFor(dir, ['Fix the billing export'], '');
    expect(r.pages).toBe(1);
    expect(r.text).toContain(
      '- wiki/component-billing.md (component): Billing.',
    );
    expect(r.text).toContain(
      '  - about ← wiki/decision-run.md (decision): Nightly runs',
    );
  });

  it('without an ontology folder: only the list', async () => {
    await write('wiki/component-billing.md', pageFile('Billing'));
    const r = await relatedFor(dir, ['billing'], '');
    expect(r.pages).toBe(1);
    expect(r.text.startsWith('### Closest to this work')).toBe(true);
    expect(r.text).not.toContain('How the brain');
  });

  it('gives the ways that fit apart from the pages closest to the work', async () => {
    await write('wiki/component-billing.md', pageFile('Billing'));
    await write(
      'wiki/way-billing.md',
      pageFile(
        'Billing first',
        'when: billing changes\nset: pinned\ntype: shellieWay\n',
      ),
    );
    const r = await relatedFor(dir, ['billing'], '');
    expect(r.pages).toBe(1);
    expect(r.text).not.toContain('way-billing');
    expect(r.ways).toContain('##### When billing changes\n1. Body\n');
    expect(r.given.map((w) => w.page)).toEqual(['wiki/way-billing.md']);
  });

  it('never names a way as connected to a page', async () => {
    await fs.mkdir(path.join(dir, 'ontology'));
    await write('ontology/core.yaml', CORE);
    await write('wiki/component-billing.md', pageFile('Billing'));
    await write(
      'wiki/way-old.md',
      pageFile(
        'Old habit',
        'type: shellieWay\nset: removed\nabout: wiki/component-billing.md\n',
      ),
    );
    const r = await relatedFor(dir, ['billing'], '');
    expect(r.pages).toBe(1);
    expect(r.text).not.toMatch(/way-old|Old habit/);
  });

  it("offers a brain's own page that only has a way's name, as any page and as connected to one", async () => {
    await fs.mkdir(path.join(dir, 'ontology'));
    await write('ontology/core.yaml', CORE);
    await write('wiki/component-billing.md', pageFile('Billing'));
    await write(
      'wiki/way-of-working.md',
      pageFile('How we plan', 'about: wiki/component-billing.md\n'),
    );
    const r = await relatedFor(dir, ['billing'], '');
    expect(r.text).toContain('← wiki/way-of-working.md');
    expect((await relatedFor(dir, ['how we plan'], '')).text).toContain(
      '- wiki/way-of-working.md',
    );
    expect(r.given).toEqual([]);
  });

  it('a module that is not YAML does not throw', async () => {
    await fs.mkdir(path.join(dir, 'ontology'));
    await write('ontology/own.yaml', ': : [not yaml\n\t{');
    await write('wiki/component-billing.md', pageFile('Billing'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = relatedFor(dir, ['billing'], '');
    await expect(r).resolves.toBeDefined();
    const { text } = await r;
    expect(typeof text).toBe('string');
    expect(text).not.toContain("### How the brain's pages connect");
    err.mockRestore();
  });

  it('a brain folder that does not exist gives nothing', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await relatedFor(path.join(dir, 'nope'), ['billing'], '')).toEqual({
      text: '',
      pages: 0,
      ways: '',
      given: [],
      moments: [],
    });
    err.mockRestore();
  });

  it('words that match nothing and no module give nothing', async () => {
    await write('wiki/component-billing.md', pageFile('Billing'));
    expect(await relatedFor(dir, ['zebra giraffe'], '')).toEqual({
      text: '',
      pages: 0,
      ways: '',
      given: [],
      moments: [],
    });
  });
});
