import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OWNED_KEYS } from '../../../shared/brainOntology';
import {
  buildOntology,
  filePattern,
  hasOwnModule,
  loadOntology,
  newProblem,
  readModule,
  refuseEdited,
  typeOfPage,
} from './modules';
import { GitClient } from '../../services/GitClient';
import { scaffoldBrain } from '../scaffold';
import { ontologyStatusOf } from './map';
import { shouldPropose } from './pass';
import { readProposal, readRecord } from './proposal';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ontology-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

async function write(name: string, text: string) {
  await fs.mkdir(path.join(dir, 'ontology'), { recursive: true });
  await fs.writeFile(path.join(dir, 'ontology', name), text);
}
const mod = (name: string, body: string) =>
  `module: ${name}\nversion: 1\n${body}`;

describe('before a module is written', () => {
  it('refuses one with a change that is not committed', async () => {
    const at = (status: string) => ({ run: async () => status });
    await refuseEdited(at(''), dir, 'ontology/a.yaml');
    await expect(
      refuseEdited(at(' M ontology/a.yaml'), dir, 'ontology/a.yaml'),
    ).rejects.toThrow('ontology/a.yaml has a change that is not committed');
  });

  it('newProblem names only a problem that was not there before', async () => {
    await write('a.yaml', 'module: [');
    const before = (await loadOntology(dir)).problems;
    expect(before).toHaveLength(1);
    expect(await newProblem(before, dir)).toBeUndefined();
    await write('b.yaml', 'module: [');
    expect(await newProblem(before, dir)).toMatchObject({
      file: expect.stringContaining('b.yaml'),
    });
  });
});

describe('loadOntology', () => {
  it('loads two modules into one ontology', async () => {
    await write(
      'a.yaml',
      mod(
        'a',
        `types:\n  meeting: { kind: page, description: A meeting., file: meeting-* }\nrelations:\n  heldIn: { from: [meeting], to: text }\n`,
      ),
    );
    await write(
      'b.yaml',
      mod(
        'b',
        `types:\n  finding: { kind: record, description: Found., list: findings, in: [meeting] }\nrelations:\n  foundIn: { from: [finding], to: [meeting], cardinality: one }\n`,
      ),
    );
    const { ontology, problems } = await loadOntology(dir);
    expect(problems).toEqual([]);
    expect(ontology.modules.map((m) => m.name)).toEqual(['a', 'b']);
    expect(ontology.types.meeting.module).toBe('a');
    expect(ontology.types.finding.module).toBe('b');
    expect(ontology.relations.heldIn.module).toBe('a');
    expect(ontology.relations.foundIn.name).toBe('foundIn');
  });

  it('a name defined in two modules is a problem on the later file and the first definition stays', async () => {
    const t = (d: string) =>
      mod('x', `types:\n  meeting: { kind: page, description: ${d}. }\n`);
    await write('a.yaml', t('First').replace('module: x', 'module: a'));
    await write('b.yaml', t('Second').replace('module: x', 'module: b'));
    const { ontology, problems } = await loadOntology(dir);
    expect(ontology.types.meeting.description).toBe('First.');
    expect(problems).toHaveLength(1);
    expect(problems[0].file).toBe('ontology/b.yaml');
  });

  it('a relation defined in two modules is a problem on the later file and the first stays', async () => {
    await write(
      'a.yaml',
      mod('a', `relations:\n  r: { from: any, to: text }\n`),
    );
    await write(
      'b.yaml',
      mod('b', `relations:\n  r: { from: any, to: page }\n`),
    );
    const { ontology, problems } = await loadOntology(dir);
    expect(ontology.relations.r.module).toBe('a');
    expect(ontology.relations.r.to).toBe('text');
    expect(problems).toHaveLength(1);
    expect(problems[0].file).toBe('ontology/b.yaml');
    expect(problems[0].detail).toContain('"r"');
  });

  it('a misspelled key is a problem on its file', async () => {
    await write(
      'a.yaml',
      mod(
        'a',
        `types:\n  t: { kind: page, description: T. }\nrelations:\n  r: { from: [t], to: [t], cardinalty: one }\n`,
      ),
    );
    const { problems } = await loadOntology(dir);
    expect(problems).toHaveLength(1);
    expect(problems[0].file).toBe('ontology/a.yaml');
    expect(problems[0].detail).toContain('cardinalty');
  });

  it('a required or incoming entry naming nothing is a problem on the module file', async () => {
    await write(
      'a.yaml',
      mod(
        'a',
        `types:\n  t: { kind: page, description: T., fields: { f: {} }, required: [f, r, ghost], incoming: [r, f] }\nrelations:\n  r: { from: any, to: any }\n`,
      ),
    );
    const { problems } = await loadOntology(dir);
    expect(problems.map((p) => p.file)).toEqual([
      'ontology/a.yaml',
      'ontology/a.yaml',
    ]);
    expect(problems[0].detail).toContain('"ghost"');
    expect(problems[1].detail).toContain('"f"');
  });

  it('names such as constructor are not types or relations', async () => {
    await write(
      'a.yaml',
      mod('a', `types:\n  t: { kind: page, description: T. }\n`),
    );
    const { ontology, problems } = await loadOntology(dir);
    expect(
      typeOfPage(ontology, { path: 'wiki/x.md', type: 'constructor' }),
    ).toBeNull();
    // Defining a type with such a name is not a clash with the object's own members.
    await write(
      'b.yaml',
      mod(
        'b',
        `types:\n  constructor: { kind: page, description: C. }\nrelations:\n  toString: { from: any, to: text }\n`,
      ),
    );
    const again = await loadOntology(dir);
    expect(problems).toEqual([]);
    expect(again.problems).toEqual([]);
    expect(again.ontology.types['constructor'].module).toBe('b');
  });

  it('invalid YAML is a problem on that file and the other module still loads', async () => {
    await write('a.yaml', 'module: [unclosed\n');
    await write(
      'b.yaml',
      mod('b', `types:\n  t: { kind: page, description: T. }\n`),
    );
    const { ontology, problems } = await loadOntology(dir);
    expect(problems.map((p) => p.file)).toEqual(['ontology/a.yaml']);
    expect(ontology.types.t).toBeDefined();
  });

  it('module name must equal the file name', async () => {
    await write(
      'a.yaml',
      mod('b', `types:\n  t: { kind: page, description: T. }\n`),
    );
    const { ontology, problems } = await loadOntology(dir);
    expect(problems).toHaveLength(1);
    expect(problems[0].file).toBe('ontology/a.yaml');
    expect(ontology.types.t).toBeUndefined();
  });

  it('a relation or "in" naming an unknown type is a problem on its file', async () => {
    await write(
      'a.yaml',
      mod(
        'a',
        `types:\n  t: { kind: page, description: T. }\n  r: { kind: record, description: R., list: rs, in: [nope] }\nrelations:\n  rel: { from: [t], to: [ghost] }\n`,
      ),
    );
    const { problems } = await loadOntology(dir);
    expect(problems.map((p) => p.file)).toEqual([
      'ontology/a.yaml',
      'ontology/a.yaml',
    ]);
    expect(problems.some((p) => p.detail.includes('"nope"'))).toBe(true);
    expect(problems.some((p) => p.detail.includes('"ghost"'))).toBe(true);
  });

  it("page, record, any and text are accepted words, and a module may use another module's types", async () => {
    await write(
      'a.yaml',
      mod(
        'a',
        `types:\n  t: { kind: page, description: T. }\nrelations:\n  r1: { from: page, to: record }\n  r2: { from: any, to: text }\n`,
      ),
    );
    await write(
      'b.yaml',
      mod('b', `relations:\n  r3: { from: [t], to: [t] }\n`),
    );
    expect((await loadOntology(dir)).problems).toEqual([]);
  });

  it('to: [text] means to: text; text mixed with kinds is a problem in words', async () => {
    await write(
      'a.yaml',
      mod(
        'a',
        `types:\n  meeting: { kind: page, description: A meeting., file: meeting-* }\nrelations:\n  attendedBy: { from: [meeting], to: [text] }\n  heldBy: { from: [meeting], to: [text, meeting] }\n`,
      ),
    );
    const { ontology, problems } = await loadOntology(dir);
    expect(ontology.relations.attendedBy.to).toBe('text');
    expect(ontology.relations.heldBy).toBeUndefined();
    expect(problems).toEqual([
      {
        file: 'ontology/a.yaml',
        detail:
          'The relation "heldBy" mixes text with kinds; use one or the other.',
      },
    ]);
  });

  it('a record type without list is a problem', async () => {
    await write(
      'a.yaml',
      mod('a', `types:\n  r: { kind: record, description: R. }\n`),
    );
    const { ontology, problems } = await loadOntology(dir);
    expect(problems).toHaveLength(1);
    expect(ontology.types.r).toBeUndefined();
  });

  it('a list key in OWNED_KEYS is a problem', async () => {
    for (const key of OWNED_KEYS) {
      await write(
        'a.yaml',
        mod(
          'a',
          `types:\n  r: { kind: record, description: R., list: ${key} }\n`,
        ),
      );
      const { problems } = await loadOntology(dir);
      expect(problems, key).toHaveLength(1);
    }
  });

  it('no ontology folder gives an empty ontology and no problem', async () => {
    const { ontology, problems } = await loadOntology(dir);
    expect(problems).toEqual([]);
    expect(ontology).toEqual({
      modules: [],
      types: {},
      relations: {},
      questions: [],
    });
  });

  it('ignores subfolders and non-yaml files', async () => {
    await write('a.yaml', mod('a', ''));
    await fs.mkdir(path.join(dir, 'ontology', 'proposals'));
    await fs.writeFile(
      path.join(dir, 'ontology', 'proposals', 'p.yaml'),
      'x: [',
    );
    await write('notes.md', 'hi');
    const { ontology, problems } = await loadOntology(dir);
    expect(problems).toEqual([]);
    expect(ontology.modules.map((m) => m.name)).toEqual(['a']);
  });
});

describe('typeOfPage', () => {
  async function load() {
    await write(
      'a.yaml',
      mod(
        'a',
        `types:
  meeting: { kind: page, description: M., file: meeting-* }
  notes: { kind: page, description: N., file: meeting-notes-* }
  account: { kind: page, description: A., file: account }
  digest: { kind: page, description: D., file: digests/* }
  other: { kind: page, description: O. }
`,
      ),
    );
    return (await loadOntology(dir)).ontology;
  }

  it('type: wins when declared', async () => {
    const o = await load();
    expect(
      typeOfPage(o, { path: 'wiki/meeting-2026-10-20-x.md', type: 'other' }),
    ).toBe('other');
  });

  it('the longest matching file pattern wins', async () => {
    const o = await load();
    expect(
      typeOfPage(o, { path: 'wiki/meeting-2026-10-20-x.md', type: null }),
    ).toBe('meeting');
    expect(typeOfPage(o, { path: 'wiki/meeting-notes-x.md', type: null })).toBe(
      'notes',
    );
  });

  it('account matches only wiki/account.md', async () => {
    const o = await load();
    expect(typeOfPage(o, { path: 'wiki/account.md', type: null })).toBe(
      'account',
    );
    expect(
      typeOfPage(o, { path: 'wiki/accounting.md', type: null }),
    ).toBeNull();
  });

  it('digests/* matches a page in digests', async () => {
    const o = await load();
    expect(
      typeOfPage(o, { path: 'wiki/digests/2026-w46.md', type: null }),
    ).toBe('digest');
  });

  it('nothing matching gives null, and a type: naming no type gives null', async () => {
    const o = await load();
    expect(typeOfPage(o, { path: 'wiki/random.md', type: null })).toBeNull();
    expect(
      typeOfPage(o, { path: 'wiki/meeting-x.md', type: 'ghost' }),
    ).toBeNull();
  });
});

describe('filePattern', () => {
  it('* does not cross a slash and other characters are literal', () => {
    expect(filePattern('a-*')('a-b/c')).toBe(false);
    expect(filePattern('a.b')('axb')).toBe(false);
    expect(filePattern('a.b')('a.b')).toBe(true);
  });
});

describe('buildOntology', () => {
  it('judges modules in memory as loadOntology judges the files', async () => {
    await write(
      'a.yaml',
      mod(
        'a',
        `types:\n  meeting: { kind: page, description: A meeting., file: meeting-* }\n`,
      ),
    );
    await write(
      'b.yaml',
      mod(
        'b',
        `types:\n  meeting: { kind: page, description: Again. }\n  note: { kind: record, description: N., list: notes, in: [nothing] }\n`,
      ),
    );
    const modules = [];
    for (const file of ['ontology/a.yaml', 'ontology/b.yaml']) {
      const read = await readModule(dir, file);
      if ('module' in read) modules.push({ file, module: read.module });
    }
    const built = buildOntology(modules);
    expect(built).toEqual(await loadOntology(dir));
    expect(built.problems.map((p) => p.detail)).toEqual([
      'The type "meeting" is already defined in a.',
      'The "in" of "note" names the unknown type "nothing".',
    ]);
  });
});

describe('a module that adds to a kind of another module', () => {
  const CORE = mod(
    'core',
    `types:\n  decision: { kind: page, description: A decision., file: decision-*, fields: { status: {} }, required: [about] }\n  note: { kind: page, description: A note. }\nrelations:\n  about: { from: any, to: page }\n`,
  );
  const own = (extend: string, more = '') =>
    mod('own', `${more}extend:\n${extend}`);

  it('merges the additions into the kind, which stays the other module’s', async () => {
    await write('core.yaml', CORE);
    await write(
      'own.yaml',
      own(
        `  decision: { fields: { owner: { required: true } }, required: [reviewedBy], incoming: [about] }\n`,
        `relations:\n  reviewedBy: { from: [decision], to: text, cardinality: one }\n`,
      ),
    );
    const { ontology, problems } = await loadOntology(dir);
    expect(problems).toEqual([]);
    const t = ontology.types.decision;
    expect(t.module).toBe('core');
    expect(t.extendedBy).toEqual(['own']);
    expect(t.fields).toEqual({ status: {}, owner: { required: true } });
    expect(t.required).toEqual(['about', 'reviewedBy']);
    expect(t.incoming).toEqual(['about']);
    expect(ontology.types.note.extendedBy).toBeUndefined();
  });

  it('reports on the adding file what cannot be added, and adds the rest', async () => {
    await write('core.yaml', CORE);
    await write(
      'own.yaml',
      own(
        `  decision: { fields: { status: { required: true }, owner: {} }, required: [status, nothing], incoming: [nowhere] }\n  widget: { fields: { a: {} } }\n  mine: { fields: { a: {} } }\n`,
        `types:\n  mine: { kind: page, description: Mine. }\n`,
      ),
    );
    const { ontology, problems } = await loadOntology(dir);
    expect(problems.every((p) => p.file === 'ontology/own.yaml')).toBe(true);
    const details = problems.map((p) => p.detail).join('\n');
    expect(details).toContain('"decision" already has the field "status"');
    expect(details).toContain('"nothing"');
    expect(details).toContain('"nowhere"');
    expect(details).toContain('unknown type "widget"');
    expect(details).toContain('"mine" is described in this module');
    expect(problems).toHaveLength(6);
    // What the kind had is as it was; what could be added is.
    expect(ontology.types.decision.fields).toEqual({ status: {}, owner: {} });
    expect(ontology.types.decision.required).toEqual(['about']);
    expect(ontology.types.mine.fields).toBeUndefined();
  });

  it('refuses a key Shellie owns as an added field', async () => {
    await write('core.yaml', CORE);
    await write('own.yaml', own(`  decision: { fields: { title: {} } }\n`));
    const { ontology, problems } = await loadOntology(dir);
    expect(problems[0].detail).toContain('a key Shellie owns');
    expect(ontology.types.decision.fields).toEqual({ status: {} });
  });

  it('takes a name every object has for an unknown type', async () => {
    await write('core.yaml', CORE);
    await write('own.yaml', own(`  constructor: { fields: { a: {} } }\n`));
    const { ontology, problems } = await loadOntology(dir);
    expect(problems[0].detail).toContain('unknown type "constructor"');
    expect(Object.keys(ontology.types)).toEqual(['decision', 'note']);
  });

  it('does not mark a kind nothing was added to', async () => {
    await write('core.yaml', CORE);
    await write(
      'own.yaml',
      own(`  decision: { fields: { status: {} } }\n  note: {}\n`),
    );
    const { ontology } = await loadOntology(dir);
    expect(ontology.types.decision.extendedBy).toBeUndefined();
    expect(ontology.types.note.extendedBy).toBeUndefined();
  });

  it('does not matter in which order the files are read', async () => {
    await write('zcore.yaml', CORE.replace('module: core', 'module: zcore'));
    await write('own.yaml', own(`  decision: { fields: { owner: {} } }\n`));
    const { ontology, problems } = await loadOntology(dir);
    expect(problems).toEqual([]);
    expect(Object.keys(ontology.types.decision.fields ?? {})).toEqual([
      'status',
      'owner',
    ]);
  });
});

describe("Shellie's modules", () => {
  it('a scaffolded brain has no module of its own and loads without a problem', async () => {
    const brain = path.join(dir, 'brain');
    await scaffoldBrain(new GitClient(), brain, 'Acme');
    expect(await hasOwnModule(brain)).toBe(false);
    const { ontology, problems } = await loadOntology(brain);
    expect(problems).toEqual([]);
    expect(ontology.modules.map((m) => m.name)).toEqual([
      'core',
      'shellie-project',
      'shellie-ways',
      'shellie-running',
    ]);
    expect(ontology.types.shellieRepository.module).toBe('shellie-project');
  });

  it('a scaffolded brain has no proposal waiting, no back-fill, and is proposed to as a brain with only core', async () => {
    const brain = path.join(dir, 'brain');
    await scaffoldBrain(new GitClient(), brain, 'Acme');
    const proposal = await readProposal(brain);
    const record = await readRecord(brain);
    expect(proposal.status).toBe('none');
    expect(
      await ontologyStatusOf(brain, { proposal, record, canTakeBack: false }),
    ).toMatchObject({ proposalWaits: false, backfill: null });
    // A brain that dismissed a proposal and changed nothing since is not proposed to again.
    const asked = {
      pages: 100,
      changedSince: 0,
      hasOwnModule: await hasOwnModule(brain),
      proposalWaiting: false,
      record: { ...record, dismissedAt: '2026-12-01T00:00:00Z' },
      option: true,
      ready: true,
      keeper: true,
    };
    expect(asked.hasOwnModule).toBe(false);
    expect(shouldPropose(asked)).toBe(false);
  });

  it("are read before the brain's own, so a kind or relation of Shellie's wins and the brain's module gets the finding", async () => {
    const brain = path.join(dir, 'brain');
    await scaffoldBrain(new GitClient(), brain, 'Acme');
    // `acme` sorts before `core` and `shellie-project`: the order is Shellie's first, not by name.
    await fs.writeFile(
      path.join(brain, 'ontology', 'acme.yaml'),
      mod(
        'acme',
        `types:\n  shellieRepository: { kind: page, description: Ours., file: repository-* }\n  component: { kind: page, description: Ours too. }\nrelations:\n  livesInRepository: { from: any, to: text }\n`,
      ),
    );
    expect(await hasOwnModule(brain)).toBe(true);
    const { ontology, problems } = await loadOntology(brain);
    expect(ontology.modules.map((m) => m.name)).toEqual([
      'core',
      'shellie-project',
      'shellie-ways',
      'shellie-running',
      'acme',
    ]);
    expect(ontology.types.shellieRepository.module).toBe('shellie-project');
    expect(ontology.types.shellieRepository.file).toBeUndefined();
    expect(ontology.types.component.module).toBe('core');
    expect(ontology.relations.livesInRepository.module).toBe('shellie-project');
    expect(problems).toEqual([
      {
        file: 'ontology/acme.yaml',
        detail:
          '"shellieRepository" is one of Shellie\'s own kinds. Give yours another name.',
      },
      {
        file: 'ontology/acme.yaml',
        detail:
          '"component" is one of Shellie\'s own kinds. Give yours another name.',
      },
      {
        file: 'ontology/acme.yaml',
        detail:
          '"livesInRepository" is one of Shellie\'s own relations. Give yours another name.',
      },
    ]);
  });
});
