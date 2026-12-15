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
const exampleText = (P: string) => `### How the brain's pages connect

Pages carry a kind and named connections in their front matter (the block between the \`---\` lines at the top). What each kind and connection means is in \`${P}ontology/*.yaml\`. A connection's value is a page's path; \`#id\` points at one record on that page. To find everything that bears on a page, search the front matter under \`${P}wiki/\` for its path.

### Closest to this work

Found by the work's words, then by following the connections. Read \`x → page\` as "this page points at it" and \`x ← page\` as "that page points here". Only what the pages' front matter records is here: a missing connection does not mean there is none.

- ${P}${BILLING} (component): Billing. Takes payments and writes invoices.
  - risk r-2: text: "Rate limits of the payment provider are unknown", status: "open"
  - about ← ${P}${NEW} (decision): Invoices run nightly
    - also: supersedes → ${P}${OLD}
  - about ← ${P}${MEET}#a-3 (action): text: "Ask the provider for limits", status: "open"
`;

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
    const list = t
      .split('\n')
      .slice(
        t
          .split('\n')
          .indexOf(
            'Found by the work\'s words, then by following the connections. Read `x → page` as "this page points at it" and `x ← page` as "that page points here". Only what the pages\' front matter records is here: a missing connection does not mean there is none.',
          ) + 2,
      )
      .filter((l) => l.trim().startsWith('- '));
    expect(list).toHaveLength(80);
    expect(list[79]).toMatch(/^- … \d+ more lines left out$/);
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

  it('a module that is not YAML does not throw', async () => {
    await fs.mkdir(path.join(dir, 'ontology'));
    await write('ontology/own.yaml', ': : [not yaml\n\t{');
    await write('wiki/component-billing.md', pageFile('Billing'));
    const r = await relatedFor(dir, ['billing'], '');
    expect(typeof r.text).toBe('string');
  });

  it('a brain folder that does not exist gives nothing', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await relatedFor(path.join(dir, 'nope'), ['billing'], '')).toEqual({
      text: '',
      pages: 0,
    });
    err.mockRestore();
  });

  it('words that match nothing and no module give nothing', async () => {
    await write('wiki/component-billing.md', pageFile('Billing'));
    expect(await relatedFor(dir, ['zebra giraffe'], '')).toEqual({
      text: '',
      pages: 0,
    });
  });
});
