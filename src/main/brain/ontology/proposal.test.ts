import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  ModuleSchema,
  type OntologyModule,
  type OntologyProposal,
} from '../../../shared/brainOntology';
import { templateFiles } from '../templates';
import { loadOntology } from './modules';
import {
  EMPTY_RECORD,
  moduleFromProposal,
  mergeRecord,
  moduleYaml,
  readProposal,
  readRecord,
  writeRecord,
} from './proposal';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ontology-proposal-'));
  await fs.mkdir(path.join(dir, 'brain'), { recursive: true });
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const candidate = (
  name: string,
  extra: Partial<OntologyProposal['candidates'][number]> = {},
): OntologyProposal['candidates'][number] => ({
  name,
  kind: 'record',
  description: `A ${name}.`,
  count: 3,
  pages: [],
  examples: [],
  sameAs: null,
  ...extra,
});

const proposal = (): OntologyProposal => ({
  format: 1,
  at: '2026-12-14T10:00:00Z',
  pagesRead: 30,
  questions: [
    {
      text: 'Which findings have no owner?',
      rule: { type: 'finding', missing: 'ownedBy' },
    },
    {
      text: 'Which waivers are open?',
      rule: { type: 'waiver', missing: 'ownedBy' },
    },
    { text: 'What is going on?', rule: null },
  ],
  candidates: [
    candidate('finding', {
      icon: 'warning',
      list: 'findings',
      in: ['meeting', 'waiver'],
      fields: {
        text: { required: true },
        severity: { values: ['low', 'high'] },
      },
      required: ['text', 'foundIn', 'gone'],
      incoming: ['foundIn', 'gone'],
    }),
    candidate('component', { kind: 'page' }),
    candidate('waiver'),
    candidate('issue'),
  ],
  relations: [
    {
      name: 'foundIn',
      from: ['finding'],
      to: ['component'],
      cardinality: 'one',
      count: 3,
    },
    { name: 'waivedBy', from: ['finding'], to: ['waiver'], count: 1 },
    { name: 'sameThing', from: ['issue'], to: ['finding'], count: 1 },
    { name: 'raisedIn', from: ['finding'], to: ['meeting'], count: 1 },
    {
      name: 'note',
      from: ['finding'],
      to: 'text',
      cardinality: 'one',
      count: 2,
    },
  ],
});

describe('readProposal', () => {
  const file = () => path.join(dir, 'brain', 'ontology-proposal.json');
  it('says none for a missing file', async () => {
    expect(await readProposal(dir)).toEqual({ status: 'none' });
  });
  it('says invalid, in a sentence, for bad JSON and the wrong shape', async () => {
    await fs.writeFile(file(), '{ nope');
    expect(await readProposal(dir)).toEqual({
      status: 'invalid',
      detail: 'The proposal Shellie wrote cannot be read. Propose again.',
    });
    await fs.writeFile(file(), JSON.stringify({ format: 1 }));
    const r = await readProposal(dir);
    expect(r.status).toBe('invalid');
    if (r.status === 'invalid')
      expect(r.detail).toBe(
        'The proposal Shellie wrote cannot be read. Propose again.',
      );
  });
  it('reads a valid proposal, with or without a relation cardinality', async () => {
    await fs.writeFile(file(), JSON.stringify(proposal()));
    expect(await readProposal(dir)).toMatchObject({
      status: 'ok',
      proposal: proposal(),
    });
  });
  it('names a proposal by a hash of its bytes: another file with the same time in it is another proposal', async () => {
    await fs.writeFile(file(), JSON.stringify(proposal()));
    const a = await readProposal(dir);
    await fs.writeFile(
      file(),
      JSON.stringify({ ...proposal(), pagesRead: 31 }),
    );
    const b = await readProposal(dir);
    expect(a.status === 'ok' && a.id).toMatch(/^[0-9a-f]{16}$/);
    expect(a.status === 'ok' && b.status === 'ok' && a.id !== b.id).toBe(true);
    await fs.writeFile(file(), JSON.stringify(proposal()));
    const again = await readProposal(dir);
    expect(
      again.status === 'ok' && a.status === 'ok' && again.id === a.id,
    ).toBe(true);
  });
  it('drops keys it does not know on candidates, fields and relations', async () => {
    const raw = JSON.parse(JSON.stringify(proposal()));
    raw.candidates[0].colour = 'red';
    raw.candidates[0].fields.text.hint = 'x';
    raw.relations[0].weight = 3;
    await fs.writeFile(file(), JSON.stringify(raw));
    expect(await readProposal(dir)).toMatchObject({
      status: 'ok',
      proposal: proposal(),
    });
  });
});

describe('readProposal is lenient with optional keys', () => {
  const file = () => path.join(dir, 'brain', 'ontology-proposal.json');
  it('reads a missing sameAs as null, missing pages and questions as empty, keeps three examples, and a single from or to as a list', async () => {
    const raw = JSON.parse(JSON.stringify(proposal()));
    delete raw.questions;
    delete raw.candidates[0].sameAs;
    delete raw.candidates[0].pages;
    raw.candidates[1].examples = [1, 2, 3, 4, 5].map((i) => ({
      page: `wiki/p${i}.md`,
      text: `quote ${i}`,
    }));
    raw.relations[0].from = 'finding';
    raw.relations[0].to = 'component';
    await fs.writeFile(file(), JSON.stringify(raw));
    const r = await readProposal(dir);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.proposal.questions).toEqual([]);
    expect(r.proposal.candidates[0].sameAs).toBeNull();
    expect(r.proposal.candidates[0].pages).toEqual([]);
    expect(r.proposal.candidates[1].examples.map((e) => e.text)).toEqual([
      'quote 1',
      'quote 2',
      'quote 3',
    ]);
    expect(r.proposal.relations[0].from).toEqual(['finding']);
    expect(r.proposal.relations[0].to).toEqual(['component']);
  });
  it('keeps the word text as it is for a relation to a free value', async () => {
    const raw = JSON.parse(JSON.stringify(proposal()));
    raw.relations[0].to = 'text';
    await fs.writeFile(file(), JSON.stringify(raw));
    const r = await readProposal(dir);
    expect(r.status === 'ok' && r.proposal.relations[0].to).toBe('text');
  });
});

describe('the record', () => {
  it('reads as empty when missing or invalid and round-trips what is written', async () => {
    expect(await readRecord(dir)).toEqual(EMPTY_RECORD);
    await fs.writeFile(path.join(dir, 'brain', 'ontology.json'), '[]');
    expect(await readRecord(dir)).toEqual(EMPTY_RECORD);
    const r = {
      ...EMPTY_RECORD,
      lastProposalAt: '2026-12-14T10:00:00Z',
      pagesAtLastProposal: 30,
      offered: ['wiki/a.md'],
      unsure: [{ page: 'wiki/b.md', reason: 'Fits two types' }],
    };
    await writeRecord(dir, r);
    expect(await readRecord(dir)).toEqual(r);
  });
  it('reads an older record without the back-fill fields as no back-fill and nothing failed', async () => {
    await fs.writeFile(
      path.join(dir, 'brain', 'ontology.json'),
      JSON.stringify({
        format: 1,
        lastProposalAt: null,
        pagesAtLastProposal: 0,
        dismissedAt: null,
        offered: ['wiki/a.md'],
        unsure: [],
      }),
    );
    expect(await readRecord(dir)).toEqual({
      ...EMPTY_RECORD,
      offered: ['wiki/a.md'],
    });
    expect((await readRecord(dir)).proposeFailures).toBe(0);
  });
});

const known = (): { types: Set<string>; relations: Set<string> } => ({
  types: new Set(['meeting']),
  relations: new Set(),
});
const KEEP = {
  finding: 'keep',
  component: 'keep',
  waiver: 'drop',
  issue: 'same',
} as const;

describe('moduleFromProposal', () => {
  it('keeps only kept candidates and the relations whose ends are all usable', () => {
    const { module: m, skipped } = moduleFromProposal(
      proposal(),
      KEEP,
      'acme',
      null,
      known(),
    );
    expect(Object.keys(m.types)).toEqual(['finding', 'component']);
    expect(Object.keys(m.relations)).toEqual(['foundIn', 'raisedIn', 'note']);
    expect(m.relations.foundIn).toEqual({
      from: ['finding'],
      to: ['component'],
      cardinality: 'one',
    });
    expect(m.module).toBe('acme');
    expect(m.version).toBe(1);
    expect(skipped.map((x) => x.name).sort()).toEqual([
      'Which findings have no owner?',
      'Which waivers are open?',
      'sameThing',
      'waivedBy',
    ]);
  });

  it('carries the icon, keeps a known type in `in`, trims what names nothing', () => {
    const { module: m } = moduleFromProposal(
      proposal(),
      KEEP,
      'acme',
      null,
      known(),
    );
    expect(m.types.finding.icon).toBe('warning');
    expect(m.types.finding.in).toEqual(['meeting']);
    expect(m.types.finding.required).toEqual(['text', 'foundIn']);
    expect(m.types.finding.incoming).toEqual(['foundIn']);
  });

  it('a relation to a type nobody knows is skipped', () => {
    const { module: m } = moduleFromProposal(proposal(), KEEP, 'acme', null, {
      types: new Set(),
      relations: new Set(),
    });
    expect(m.relations.raisedIn).toBeUndefined();
  });

  it('keeps questions whose type and target exist, and skips the rest with a reason', () => {
    const { module: m, skipped } = moduleFromProposal(
      proposal(),
      KEEP,
      'acme',
      null,
      known(),
    );
    expect(m.questions).toBeUndefined();
    expect(
      skipped.some((x) => x.name === 'Which findings have no owner?'),
    ).toBe(true);
    const p = proposal();
    p.questions[0].rule = { type: 'finding', missing: 'foundIn' };
    const ok = moduleFromProposal(p, KEEP, 'acme', null, known()).module;
    expect(ok.questions?.map((q) => q.text)).toEqual([
      'Which findings have no owner?',
    ]);
  });

  it('a candidate without a decision is dropped silently', () => {
    const { module: m, skipped } = moduleFromProposal(
      proposal(),
      { finding: 'keep' },
      'acme',
      null,
      known(),
    );
    expect(Object.keys(m.types)).toEqual(['finding']);
    expect(skipped.some((x) => x.name === 'component')).toBe(false);
  });

  it('a relation to a free value written as ["text"] becomes `to: text`; one mixing text with kinds is left out', () => {
    // The real agent wrote `"to": ["text"]` for decidedBy and attendedBy; the module then said `to: [text]`, a type
    // named text, and every role on a page was reported as pointing at a page that does not exist.
    const p = proposal();
    p.relations.push(
      { name: 'decidedBy', from: ['finding'], to: ['text'], count: 4 },
      { name: 'mixed', from: ['finding'], to: ['text', 'meeting'], count: 2 },
    );
    const { module: m, skipped } = moduleFromProposal(
      p,
      KEEP,
      'acme',
      null,
      known(),
    );
    expect(m.relations.decidedBy).toEqual({ from: ['finding'], to: 'text' });
    expect(m.relations.mixed).toBeUndefined();
    expect(skipped.find((x) => x.name === 'mixed')?.reason).toMatch(
      /free value/,
    );
  });

  it('extends an existing module without removing anything and raises its version', () => {
    const existing: OntologyModule = {
      module: 'acme',
      version: 2,
      types: {
        audit: { kind: 'page', description: 'An audit.', file: 'audit-*' },
      },
      relations: { heldIn: { from: ['audit'], to: 'text' } },
      questions: [{ text: 'Old?', rule: { type: 'audit', missing: 'heldIn' } }],
    };
    const { module: m } = moduleFromProposal(
      proposal(),
      KEEP,
      'other-name',
      existing,
      known(),
    );
    expect(Object.keys(m.types)).toEqual(['audit', 'finding', 'component']);
    expect(Object.keys(m.relations)).toEqual([
      'heldIn',
      'foundIn',
      'raisedIn',
      'note',
    ]);
    expect(m.questions?.[0].text).toBe('Old?');
    expect(m.module).toBe('acme');
    expect(m.version).toBe(3);
  });

  it('never redefines a type of the module or of another module', () => {
    const existing: OntologyModule = {
      module: 'acme',
      version: 1,
      types: {
        finding: { kind: 'record', description: 'Mine.', list: 'findings' },
      },
      relations: {},
    };
    const r = moduleFromProposal(proposal(), KEEP, 'acme', existing, known());
    expect(r.module.types.finding.description).toBe('Mine.');
    expect(r.skipped.some((x) => x.name === 'finding')).toBe(true);
    const core = moduleFromProposal(
      proposal(),
      { ...KEEP, component: 'keep' },
      'acme',
      null,
      {
        types: new Set(['component']),
        relations: new Set(),
      },
    );
    expect(core.module.types.component).toBeUndefined();
  });

  it('never widens an `in` list', () => {
    const p = proposal();
    p.candidates[0].in = ['waiver'];
    const r = moduleFromProposal(p, KEEP, 'acme', null, known());
    expect(r.module.types.finding).toBeUndefined();
    expect(r.skipped.find((x) => x.name === 'finding')?.reason).toMatch(
      /only allowed on kinds that were dropped/,
    );
  });

  it('skips a record without a list or with a list Shellie owns, and the second of a duplicate name', () => {
    const p = proposal();
    p.candidates.push(
      candidate('nolist', { list: undefined }),
      candidate('src', { list: 'sources' }),
      candidate('component', { kind: 'page', description: 'Again.' }),
    );
    const r = moduleFromProposal(
      p,
      { ...KEEP, nolist: 'keep', src: 'keep' },
      'acme',
      null,
      known(),
    );
    expect(r.module.types.nolist).toBeUndefined();
    expect(r.module.types.src).toBeUndefined();
    expect(r.module.types.component.description).toBe('A component.');
    expect(r.skipped.filter((x) => x.name === 'component')).toHaveLength(1);
  });

  it('says why in a person’s words: kind, list of items, name; never type, record, key or module', () => {
    const p = proposal();
    p.candidates.push(
      candidate('nolist', { list: undefined }),
      candidate('src', { list: 'sources' }),
      candidate('meeting', { kind: 'page' }),
    );
    p.relations.push(
      { name: 'about', from: ['finding'], to: ['component'], count: 1 },
      { name: 'x', from: [], to: ['component'], count: 1 },
    );
    const r = moduleFromProposal(
      p,
      { ...KEEP, nolist: 'keep', src: 'keep', meeting: 'keep' },
      'acme',
      null,
      { types: new Set(['meeting']), relations: new Set(['about']) },
    );
    expect(r.skipped.length).toBeGreaterThan(4);
    for (const x of r.skipped)
      expect(x.reason).not.toMatch(/\b(types?|records?|keys?|modules?)\b/i);
    expect(r.skipped.find((x) => x.name === 'src')?.reason).toBe(
      'Its list of items is called "sources", a name Shellie keeps for itself.',
    );
  });

  it('an agent-chosen name like __proto__ stays an ordinary key', () => {
    const p = proposal();
    p.candidates.push(candidate('__proto__', { list: 'protos' }));
    const { module: m } = moduleFromProposal(
      p,
      { ...KEEP, __proto__: 'keep' } as never,
      'acme',
      null,
      known(),
    );
    expect(Object.getPrototypeOf(m.types)).toBe(Object.prototype);
    expect(Object.keys(m.types)).not.toContain('polluted');
  });
});

describe('a proposal module always loads clean beside core', () => {
  const awkward = (): OntologyProposal[] => {
    const base = proposal();
    const mk = (f: (p: OntologyProposal) => void) => {
      const p = JSON.parse(JSON.stringify(base)) as OntologyProposal;
      f(p);
      return p;
    };
    return [
      base,
      mk((p) => p.candidates.push(candidate('risk', { list: 'risks' }))),
      mk((p) =>
        p.relations.push({
          name: 'ownedBy',
          from: ['finding'],
          to: 'text',
          count: 1,
        }),
      ),
      mk((p) =>
        p.relations.push({
          name: 'toCore',
          from: ['finding'],
          to: ['decision'],
          count: 1,
        }),
      ),
      mk(
        (p) => (p.candidates[0].required = ['ownedBy', 'raisedBy', 'nonsense']),
      ),
      mk((p) => (p.candidates[0].in = ['waiver'])),
      mk((p) => p.candidates.push(candidate('plain', { list: undefined }))),
      mk((p) => p.candidates.push(candidate('plain2', { list: 'sources' }))),
      mk((p) =>
        p.candidates.push(
          candidate('pageList', {
            kind: 'page',
            list: 'sources',
            in: ['waiver', 'nothing'],
          }),
          candidate('pageList2', {
            kind: 'page',
            list: 'items',
            in: ['meeting'],
          }),
        ),
      ),
      mk((p) =>
        p.candidates.push(
          candidate('finding'),
          candidate('finding', { kind: 'page' }),
        ),
      ),
      mk((p) =>
        p.candidates.push(
          candidate('needs: "quoting" # here', { list: 'odd list' }),
        ),
      ),
      mk((p) => (p.candidates[0].incoming = ['about', 'foundIn', 'nothing'])),
      mk(
        (p) =>
          (p.candidates[0].fields = { title: { required: true }, text: {} }),
      ),
    ];
  };

  it.each(awkward().map((p, i) => [i, p] as const))(
    'proposal %i',
    async (_i, p) => {
      await fs.mkdir(path.join(dir, 'ontology'), { recursive: true });
      const core = templateFiles('Acme').find(
        (f) => f.path === 'ontology/core.yaml',
      )!.content;
      await fs.writeFile(path.join(dir, 'ontology', 'core.yaml'), core);
      const coreOnly = await loadOntology(dir);
      expect(coreOnly.problems).toEqual([]);
      const known = {
        types: new Set(Object.keys(coreOnly.ontology.types)),
        relations: new Set(Object.keys(coreOnly.ontology.relations)),
      };
      const every = Object.fromEntries(
        p.candidates.map((c) => [c.name, 'keep' as const]),
      );
      const { module: m } = moduleFromProposal(p, every, 'acme', null, known);
      await fs.writeFile(
        path.join(dir, 'ontology', 'acme.yaml'),
        moduleYaml(m),
      );
      const { problems } = await loadOntology(dir);
      expect(problems).toEqual([]);
    },
  );
});

describe('moduleYaml', () => {
  it('parses back to the same module and is stable', () => {
    const { module: m } = moduleFromProposal(
      proposal(),
      KEEP,
      'acme',
      null,
      known(),
    );
    const text = moduleYaml(m);
    expect(moduleYaml(m)).toBe(text);
    expect(ModuleSchema.parse(parse(text))).toEqual(ModuleSchema.parse(m));
  });

  it('writes keys in the order a person reads them', () => {
    const m: OntologyModule = {
      module: 'acme',
      version: 1,
      types: {
        finding: {
          incoming: ['foundIn'],
          required: ['text'],
          fields: { text: { required: true } },
          in: ['meeting'],
          list: 'findings',
          file: 'finding-*',
          icon: 'warning',
          description: 'Found.',
          kind: 'record',
        },
      },
      relations: {
        foundIn: { cardinality: 'one', to: ['component'], from: ['finding'] },
      },
      questions: [
        { text: 'Q?', rule: { type: 'finding', incoming: 'foundIn' } },
      ],
    };
    const text = moduleYaml(m);
    const order = (keys: string[]) => keys.map((k) => text.indexOf(`${k}:`));
    const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
    const top = order(['module', 'version', 'types', 'relations', 'questions']);
    expect(top).toEqual(sorted(top));
    const inner = order([
      'kind',
      'description',
      'icon',
      'file',
      'list',
      '  in',
      'fields',
      'required',
      'incoming',
    ]);
    expect(inner).toEqual(sorted(inner));
    expect(inner.every((i) => i >= 0)).toBe(true);
    expect(ModuleSchema.parse(parse(text))).toEqual(ModuleSchema.parse(m));
  });
});

describe('mergeRecord', () => {
  const side = (o: Partial<typeof EMPTY_RECORD>) => ({ ...EMPTY_RECORD, ...o });
  const older = side({
    acceptedAt: '2026-12-01T10:00:00.000Z',
    offered: ['wiki/a.md', 'wiki/b.md'],
    unsure: [{ page: 'wiki/b.md', reason: 'Fits two kinds' }],
    failed: ['wiki/c.md'],
    backfill: false,
    dismissedAt: '2026-12-03T10:00:00.000Z',
  });
  const newer = side({
    acceptedAt: '2026-12-02T10:00:00.000Z',
    offered: ['wiki/d.md'],
    backfill: true,
  });

  it('takes the lists and the back-fill of the later accept, whichever side it is on; other fields keep their rules', () => {
    for (const [ours, theirs] of [
      [older, newer],
      [newer, older],
    ])
      expect(mergeRecord(ours, theirs)).toEqual({
        ...newer,
        dismissedAt: '2026-12-03T10:00:00.000Z',
      });
  });

  it('an older record (acceptedAt null) is the earliest', () => {
    const r = mergeRecord(
      side({ offered: ['wiki/a.md'], backfill: true }),
      newer,
    );
    expect(r?.offered).toEqual(['wiki/d.md']);
    expect(r?.acceptedAt).toBe(newer.acceptedAt);
  });

  it('takes the larger count of failed proposals', () => {
    expect(
      mergeRecord(side({ proposeFailures: 2 }), side({ proposeFailures: 1 }))
        ?.proposeFailures,
    ).toBe(2);
    expect(
      mergeRecord(side({ proposeFailures: 0 }), side({ proposeFailures: 1 }))
        ?.proposeFailures,
    ).toBe(1);
  });

  it('the same accept on both sides: unions, the back-fill when either runs it', () => {
    const r = mergeRecord(older, {
      ...older,
      offered: ['wiki/e.md'],
      unsure: [],
      failed: ['wiki/f.md'],
      backfill: true,
    });
    expect(r).toMatchObject({
      offered: ['wiki/a.md', 'wiki/b.md', 'wiki/e.md'],
      unsure: [{ page: 'wiki/b.md', reason: 'Fits two kinds' }],
      failed: ['wiki/c.md', 'wiki/f.md'],
      backfill: true,
      acceptedAt: older.acceptedAt,
    });
  });
});

describe('what a module adds to another module’s kinds', () => {
  const extend = {
    meeting: { fields: { room: { required: true } }, incoming: ['foundIn'] },
  };

  it('is written to the file and read back', () => {
    const m: OntologyModule = {
      module: 'acme',
      version: 1,
      types: {},
      relations: {},
      extend,
    };
    const text = moduleYaml(m);
    expect(ModuleSchema.parse(parse(text)).extend).toEqual(extend);
    expect(text.indexOf('extend:')).toBeGreaterThan(text.indexOf('types:'));
  });

  it('stays when a proposal is accepted into the module', () => {
    const existing: OntologyModule = {
      module: 'acme',
      version: 3,
      types: {},
      relations: {},
      extend,
    };
    const { module: m } = moduleFromProposal(
      proposal(),
      KEEP,
      'acme',
      existing,
      known(),
    );
    expect(m.extend).toEqual(extend);
  });
});
