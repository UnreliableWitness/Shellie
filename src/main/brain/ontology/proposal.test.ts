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
import {
  EMPTY_RECORD,
  moduleFromProposal,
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
  it('is null for a missing file, bad JSON and the wrong shape', async () => {
    expect(await readProposal(dir)).toBeNull();
    const file = path.join(dir, 'brain', 'ontology-proposal.json');
    await fs.writeFile(file, '{ nope');
    expect(await readProposal(dir)).toBeNull();
    await fs.writeFile(file, JSON.stringify({ format: 1 }));
    expect(await readProposal(dir)).toBeNull();
  });
  it('reads a valid proposal, with or without a relation cardinality', async () => {
    await fs.writeFile(
      path.join(dir, 'brain', 'ontology-proposal.json'),
      JSON.stringify(proposal()),
    );
    expect(await readProposal(dir)).toEqual(proposal());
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
});

describe('moduleFromProposal', () => {
  const decisions = {
    finding: 'keep',
    component: 'keep',
    waiver: 'drop',
    issue: 'same',
  } as const;

  it('keeps only kept candidates and the relations whose ends are all kept', () => {
    const m = moduleFromProposal(proposal(), decisions, 'acme', null);
    expect(Object.keys(m.types)).toEqual(['finding', 'component']);
    expect(Object.keys(m.relations)).toEqual(['foundIn', 'note']);
    expect(m.relations.foundIn).toEqual({
      from: ['finding'],
      to: ['component'],
      cardinality: 'one',
    });
    expect(m.module).toBe('acme');
    expect(m.version).toBe(1);
  });

  it('carries the icon and trims what points at a dropped type or an unknown relation', () => {
    const m = moduleFromProposal(proposal(), decisions, 'acme', null);
    expect(m.types.finding.icon).toBe('warning');
    expect(m.types.finding.in).toBeUndefined();
    expect(m.types.finding.required).toEqual(['text', 'foundIn']);
    expect(m.types.finding.incoming).toEqual(['foundIn']);
  });

  it('keeps a relation to a type of another module only when it is known', () => {
    const without = moduleFromProposal(proposal(), decisions, 'acme', null);
    expect(without.relations.raisedIn).toBeUndefined();
    const withKnown = moduleFromProposal(
      proposal(),
      decisions,
      'acme',
      null,
      new Set(['meeting']),
    );
    expect(withKnown.relations.raisedIn).toEqual({
      from: ['finding'],
      to: ['meeting'],
    });
    expect(withKnown.types.finding.in).toEqual(['meeting']);
  });

  it('keeps questions whose type was kept', () => {
    const m = moduleFromProposal(proposal(), decisions, 'acme', null);
    expect(m.questions).toEqual([
      {
        text: 'Which findings have no owner?',
        rule: { type: 'finding', missing: 'ownedBy' },
      },
    ]);
  });

  it('a candidate without a decision is dropped', () => {
    const m = moduleFromProposal(proposal(), { finding: 'keep' }, 'acme', null);
    expect(Object.keys(m.types)).toEqual(['finding']);
  });

  it('extends an existing module without removing anything and raises its version', () => {
    const existing: OntologyModule = {
      module: 'acme',
      version: 2,
      types: {
        meeting: { kind: 'page', description: 'A meeting.', file: 'meeting-*' },
      },
      relations: { heldIn: { from: ['meeting'], to: 'text' } },
      questions: [
        { text: 'Old?', rule: { type: 'meeting', missing: 'heldIn' } },
      ],
    };
    const m = moduleFromProposal(proposal(), decisions, 'other-name', existing);
    expect(Object.keys(m.types)).toEqual(['meeting', 'finding', 'component']);
    expect(m.types.finding.in).toEqual(['meeting']);
    expect(Object.keys(m.relations)).toEqual([
      'heldIn',
      'foundIn',
      'raisedIn',
      'note',
    ]);
    expect(m.questions?.map((q) => q.text)).toEqual([
      'Old?',
      'Which findings have no owner?',
    ]);
    expect(m.module).toBe('acme');
    expect(m.version).toBe(3);
  });

  it('does not overwrite a type the module already has', () => {
    const existing: OntologyModule = {
      module: 'acme',
      version: 1,
      types: { finding: { kind: 'record', description: 'Mine.' } },
      relations: {},
    };
    const m = moduleFromProposal(proposal(), decisions, 'acme', existing);
    expect(m.types.finding.description).toBe('Mine.');
  });
});

describe('moduleYaml', () => {
  it('parses back to the same module and is stable', () => {
    const m = moduleFromProposal(
      proposal(),
      { finding: 'keep', component: 'keep', waiver: 'drop', issue: 'drop' },
      'acme',
      null,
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
