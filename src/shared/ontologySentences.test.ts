import { describe, expect, it } from 'vitest';
import {
  ModuleSchema,
  type Ontology,
  type OntologyModule,
} from './brainOntology';
import {
  canonicalModule,
  fromSentences,
  kindSentences,
  nameWords,
  ontologyOf,
  plural,
  relationPhrase,
  toSentences,
  wordsName,
} from './ontologySentences';

// The names here are fixtures, as the project's rule allows.
const EMPTY: Ontology = {
  modules: [],
  types: {},
  relations: {},
  questions: [],
};

const mod = (m: Partial<OntologyModule>): OntologyModule =>
  ModuleSchema.parse({ module: 'own', version: 1, ...m });

const core = mod({
  module: 'core',
  types: {
    decision: {
      kind: 'page',
      description: 'One decision.',
      file: 'decision-*',
    },
    meeting: { kind: 'page', description: 'One meeting.', file: 'meeting-*' },
    component: { kind: 'page', description: 'A part.', file: 'component-*' },
    action: {
      kind: 'record',
      description: 'Something to do.',
      list: 'actions',
      fields: {
        text: { required: true },
        status: { values: ['open', 'done'] },
      },
    },
  },
  relations: {
    decidedIn: { from: ['decision'], to: ['meeting'], cardinality: 'one' },
    about: { from: 'any', to: 'page', cardinality: 'many' },
    supersedes: { from: ['decision'], to: ['decision'], cardinality: 'many' },
    ownedBy: { from: 'record', to: 'text', cardinality: 'one' },
  },
});
const CORE = ontologyOf([core]);

const own = mod({
  types: {
    mapping: {
      kind: 'page',
      description: 'How one field becomes another.',
      icon: 'cube',
      file: 'mapping-*',
      fields: {
        source: { required: true },
        target: { required: true },
        status: { values: ['draft', 'agreed', 'live'] },
        note: {},
      },
      required: ['decidedBy', 'about'],
      incoming: ['about'],
    },
    fieldCheck: {
      kind: 'record',
      description: 'A check on a mapping.',
      list: 'checks',
      in: ['mapping', 'component'],
      fields: { text: { required: true } },
    },
    policy: { kind: 'page', description: '' },
  },
  relations: {
    decidedBy: {
      from: ['mapping', 'policy'],
      to: ['decision'],
      cardinality: 'one',
    },
    partOf: {
      from: ['mapping'],
      to: ['component', 'policy'],
      cardinality: 'many',
    },
    attendedBy: { from: ['meeting'], to: 'text', cardinality: 'many' },
    mentions: { from: 'page', to: 'any', cardinality: 'many' },
    checkedBy: { from: ['fieldCheck'], to: 'text', cardinality: 'one' },
  },
  questions: [
    {
      text: 'Which mappings have no decision?',
      rule: { type: 'mapping', missing: 'decidedBy' },
    },
    {
      text: 'Which components does no mapping belong to?',
      rule: { type: 'component', incoming: 'partOf' },
    },
  ],
});

const text = (m: OntologyModule, others = CORE) =>
  toSentences(m, ontologyOf([m], others)).text;
const back = (t: string, others = CORE) => fromSentences(t, 'own', 1, others);
const moduleOf = (t: string, others = CORE): OntologyModule => {
  const r = back(t, others);
  if ('problems' in r) throw new Error(JSON.stringify(r.problems));
  return r.module;
};
const problemsOf = (t: string, others = CORE) => {
  const r = back(t, others);
  return 'problems' in r ? r.problems : [];
};

describe('words', () => {
  it('turns names into words and back', () => {
    expect(nameWords('fieldMapping')).toBe('field mapping');
    expect(wordsName('field mapping')).toBe('fieldMapping');
    expect(nameWords('about')).toBe('about');
  });

  it('says a relation as a phrase', () => {
    expect(relationPhrase('decidedBy')).toBe('is decided by');
    expect(relationPhrase('about')).toBe('is about');
    expect(relationPhrase('supersedes')).toBe('supersedes');
    expect(relationPhrase('mapsTo')).toBe('maps to');
    expect(relationPhrase('partOf')).toBe('is part of');
    expect(relationPhrase('ownedBy')).toBe('is owned by');
    expect(relationPhrase('owner')).toBe('has as owner');
  });

  it('makes plurals by rule', () => {
    expect(plural('decision')).toBe('decisions');
    expect(plural('policy')).toBe('policies');
    expect(plural('class')).toBe('classes');
    expect(plural('day')).toBe('days');
  });
});

describe('toSentences', () => {
  it('writes a page kind as a block', () => {
    const o = ontologyOf([own], CORE);
    expect(kindSentences(o.types.mapping, o)).toBe(
      [
        'A mapping is a page, in files named mapping-*.',
        '  How one field becomes another.',
        '  It must have a source and a target.',
        '  It may have a status: draft, agreed or live.',
        '  It may have a note.',
        '  It is decided by exactly one decision.',
        '  It is part of any number of components or policies.',
        '  It is about one or more pages.',
        '  At least one thing is about it.',
        '  Icon: cube.',
      ].join('\n'),
    );
  });

  it('writes a fact kind with the pages that may hold it', () => {
    const o = ontologyOf([own], CORE);
    expect(kindSentences(o.types.fieldCheck, o).split('\n')[0]).toBe(
      'A field check is a fact inside mapping or component pages, in its checks list.',
    );
    expect(kindSentences(CORE.types.action, CORE).split('\n')[0]).toBe(
      'An action is a fact inside any page, in its actions list.',
    );
  });

  it('writes a page kind without files, and a second starter of a relation', () => {
    const o = ontologyOf([own], CORE);
    expect(kindSentences(o.types.policy, o)).toBe(
      ['A policy is a page.', '  It is decided by at most one decision.'].join(
        '\n',
      ),
    );
  });

  it('writes relations that start elsewhere with their subject, then the questions', () => {
    const t = text(own);
    expect(t).toContain('A meeting is attended by any number of text values.');
    expect(t).toContain('Any page mentions any number of things.');
    expect(t).toContain('  It is checked by at most one text value.');
    expect(t).toContain(
      'Question: Which mappings have no decision? Counts each mapping that is decided by nothing.',
    );
    expect(t).toContain(
      'Question: Which components does no mapping belong to? Counts each component that nothing is part of.',
    );
  });

  it('writes the word relations of a module that has no other', () => {
    const t = toSentences(core, CORE).text;
    expect(t).toContain('Anything is about any number of pages.');
    expect(t).toContain('Any fact is owned by at most one text value.');
    expect(t).toContain('  It is decided in at most one meeting.');
    expect(t).toContain('  It supersedes any number of decisions.');
  });
});

describe('fromSentences', () => {
  it('reads back what it wrote', () => {
    expect(moduleOf(text(own))).toEqual(canonicalModule(own));
    expect(toSentences(own, ontologyOf([own], CORE)).sayable).toBe(true);
    const r = fromSentences(toSentences(core, CORE).text, 'core', 1, EMPTY);
    expect('module' in r && r.module).toEqual(canonicalModule(core));
  });

  it('reads each shape', () => {
    const m = moduleOf(
      [
        '# a comment',
        'A mapping is a page, in files named mapping-*.',
        '  How one field becomes another.',
        'It must have a source, a target and an owner name.',
        'It may have a status and note.',
        'It must have a state: draft, agreed or live.',
        'It decided by exactly one decision.',
        'It is about one or more pages.',
        '',
        'An item is a fact inside mapping or decision pages, in its items list.',
        'Question: Any left? Counts each item that has as state nothing.',
      ].join('\n'),
    );
    expect(m.types.mapping).toEqual({
      kind: 'page',
      description: 'How one field becomes another.',
      file: 'mapping-*',
      fields: {
        source: { required: true },
        target: { required: true },
        ownerName: { required: true },
        statusAndNote: {},
        state: { required: true, values: ['draft', 'agreed', 'live'] },
      },
      required: ['about', 'decidedBy'],
    });
    expect(m.types.item).toEqual({
      kind: 'record',
      description: '',
      list: 'items',
      in: ['mapping', 'decision'],
    });
    expect(m.relations).toEqual({
      decidedBy: { from: ['mapping'], to: ['decision'], cardinality: 'one' },
    });
    expect(m.questions).toEqual([
      { text: 'Any left?', rule: { type: 'item', missing: 'state' } },
    ]);
  });

  it('reads a plural however it was made', () => {
    const m = moduleOf(
      [
        'A policy is a page.',
        'A rule is a page.',
        '  It follows any number of policys, policies or policy.',
      ].join('\n'),
    );
    expect(m.relations.follows.to).toEqual(['policy', 'policy', 'policy']);
  });

  it('refuses a sentence it does not know, with a hint', () => {
    const p = problemsOf(
      ['A mapping is a page.', 'It usually has an owner.'].join('\n'),
    );
    expect(p).toHaveLength(1);
    expect(p[0].line).toBe(2);
    expect(p[0].text).toBe('It usually has an owner.');
    expect(p[0].hint).toContain('must have');
    expect(p[0].hint).toContain('may have');
  });

  it('asks how many', () => {
    const [p] = problemsOf(
      ['A mapping is a page.', 'It is decided by one decision.'].join('\n'),
    );
    expect(p.line).toBe(2);
    for (const w of [
      'exactly one',
      'at most one',
      'one or more',
      'any number of',
    ])
      expect(p.hint).toContain(w);
  });

  it('refuses an unknown kind by name', () => {
    const [p] = problemsOf(
      ['A mapping is a page.', 'It follows exactly one widget.'].join('\n'),
    );
    expect(p.line).toBe(2);
    expect(p.hint).toContain('widget');
  });

  it('refuses one relation said two ways, naming both lines', () => {
    const p = problemsOf(
      [
        'A mapping is a page.',
        'It follows exactly one decision.',
        'A policy is a page.',
        'It follows any number of meetings.',
      ].join('\n'),
    );
    expect(p.map((x) => x.line)).toEqual([2, 4]);
    expect(p[0].hint).toContain('line 4');
    expect(p[1].hint).toContain('line 2');
  });

  it('refuses a built-in relation said differently or from a kind it does not start at', () => {
    const [a] = problemsOf(
      ['A mapping is a page.', 'It is decided in exactly one meeting.'].join(
        '\n',
      ),
    );
    expect(a.hint).toContain('is built in');
    expect(a.hint).toContain('another name');
    const [b] = problemsOf(
      ['A mapping is a page.', 'It is about exactly one page.'].join('\n'),
    );
    expect(b.hint).toContain('is built in');
  });

  it('refuses a built-in relation restated without asking more', () => {
    const [p] = problemsOf(
      ['A mapping is a page.', 'It is about any number of pages.'].join('\n'),
    );
    expect(p.hint).toContain('nothing new');
  });

  it('refuses a kind defined twice, here or built in', () => {
    const p = problemsOf(
      [
        'A mapping is a page.',
        'A mapping is a page.',
        'A decision is a page.',
      ].join('\n'),
    );
    expect(p.map((x) => x.line)).toEqual([2, 3]);
    expect(p[0].hint).toContain('line 1');
    expect(p[1].hint).toContain('built in');
  });

  it('refuses a rule before any kind, and the reserved words as kinds', () => {
    expect(problemsOf('It must have a source.')[0].line).toBe(1);
    for (const w of ['page', 'fact', 'thing', 'text value'])
      expect(problemsOf(`A ${w} is a page.`)[0].hint).toContain(w);
  });

  it('refuses a text that would mean something else than it reads', () => {
    // Names without their article would become one odd name.
    expect(
      problemsOf(
        'A mapping is a page.\nIt must have a source, target and note.',
      ),
    ).toHaveLength(1);
    // Values are separated by commas and "or".
    expect(
      problemsOf(
        'A mapping is a page.\nIt must have a status: draft, agreed and live.',
      )[0].hint,
    ).toContain('"or"');
    // A kind's name is plain words.
    expect(problemsOf('A source, target is a page.')).toHaveLength(1);
    expect(problemsOf('A Big-Thing! is a page.')).toHaveLength(1);
    // A field said twice, and a relation said twice under one kind.
    const twice = problemsOf(
      'A mapping is a page.\nIt must have a source.\nIt may have a source.',
    );
    expect(twice.map((p) => p.line)).toEqual([3]);
    expect(twice[0].hint).toContain('line 2');
    const counted = problemsOf(
      [
        'A mapping is a page.',
        'A policy is a page.',
        'It follows exactly one mapping.',
        'It follows at most one mapping.',
      ].join('\n'),
    );
    expect(counted.map((p) => p.line)).toEqual([4]);
    expect(counted[0].hint).toContain('line 3');
    // After a sentence about another kind, "It" is about nothing.
    const after = problemsOf(
      [
        'A mapping is a page.',
        'A policy is a page.',
        'A mapping follows any number of policies.',
        'It must have a target.',
      ].join('\n'),
    );
    expect(after.map((p) => p.line)).toEqual([4]);
  });

  it('collects every problem', () => {
    expect(
      problemsOf(
        ['A mapping is a page.', 'It sometimes.', 'Nonsense here.'].join('\n'),
      ),
    ).toHaveLength(2);
  });

  it('round-trips generated modules', () => {
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const names = ['alpha', 'betaGamma', 'delta', 'epsilonZeta'];
    const fields = ['one', 'twoThree', 'four'];
    const rels = ['linksTo', 'heldBy', 'tracks', 'about2', 'reviewer'];
    const cards = ['one', 'many'] as const;
    for (let i = 0; i < 200; i++) {
      const kinds = names.slice(0, 1 + rnd(4));
      const types: OntologyModule['types'] = {};
      for (const k of kinds) {
        const record = rnd(4) === 0;
        const f: Record<string, { required?: boolean; values?: string[] }> = {};
        for (const n of fields.slice(0, rnd(4)))
          f[n] = {
            ...(rnd(2) ? { required: true } : {}),
            ...(rnd(3) === 0 ? { values: ['x', 'y z'] } : {}),
          };
        types[k] = {
          kind: record ? 'record' : 'page',
          description: rnd(3) ? `About ${k}.` : '',
          ...(record ? { list: `${k}s` } : rnd(2) ? { file: `${k}-*` } : {}),
          ...(Object.keys(f).length ? { fields: f } : {}),
        };
      }
      const relations: OntologyModule['relations'] = {};
      for (const r of rels.slice(0, rnd(5))) {
        const from =
          rnd(4) === 0
            ? (['page', 'record', 'any'] as const)[rnd(3)]
            : [
                ...new Set([
                  kinds[rnd(kinds.length)],
                  kinds[rnd(kinds.length)],
                ]),
              ];
        const to =
          rnd(4) === 0
            ? (['page', 'record', 'any', 'text'] as const)[rnd(4)]
            : [
                ...new Set(
                  [kinds[rnd(kinds.length)], 'decision'].slice(0, 1 + rnd(2)),
                ),
              ];
        relations[r] = { from, to, cardinality: cards[rnd(2)] };
        if (Array.isArray(from) && rnd(2)) {
          const t = types[from[0]];
          t.required = [...(t.required ?? []), r];
        }
        if (rnd(4) === 0) {
          const t = types[kinds[0]];
          t.incoming = [...(t.incoming ?? []), r];
        }
      }
      const m = mod({ types, relations });
      const t = text(m);
      const r = back(t);
      expect('problems' in r ? r.problems : [], t).toEqual([]);
      expect('module' in r && r.module, t).toEqual(canonicalModule(m));
    }
  });
});

describe('what the sentences cannot say', () => {
  const unsayable = (m: OntologyModule) =>
    toSentences(m, ontologyOf([m], CORE)).sayable;

  it('is told by sayable', () => {
    const page = { kind: 'page' as const, description: '' };
    expect(
      unsayable(
        mod({
          types: { a: page },
          relations: { isPartOf: { from: ['a'], to: ['decision'] } },
        }),
      ),
    ).toBe(false);
    expect(
      unsayable(mod({ types: { a: { ...page, description: 'One\ntwo' } } })),
    ).toBe(false);
    expect(
      unsayable(
        mod({ types: { a: { ...page, fields: { s: { values: ['x, y'] } } } } }),
      ),
    ).toBe(false);
    expect(
      unsayable(
        mod({
          types: { a: { ...page, fields: { s: { values: ['x or y'] } } } },
        }),
      ),
    ).toBe(false);
    expect(
      unsayable(mod({ types: { a: { ...page, fields: { URL: {} } } } })),
    ).toBe(false);
    expect(unsayable(mod({ types: { a: page } }))).toBe(true);
  });
});

describe('adding to a kind another module describes', () => {
  const extended = mod({
    types: { mapping: { kind: 'page', description: '' } },
    relations: {
      reviewedBy: { from: ['decision'], to: 'text', cardinality: 'one' },
    },
    extend: {
      decision: {
        fields: {
          owner: { required: true },
          note: {},
          weight: { required: true, values: ['light', 'heavy'] },
        },
        required: ['about', 'reviewedBy'],
        incoming: ['about'],
      },
      action: { fields: { due: {} } },
    },
  });

  it('writes each addition with the kind as its subject', () => {
    const t = text(extended);
    expect(t).toContain('A decision must also have an owner.');
    expect(t).toContain('A decision must also have a weight: light or heavy.');
    expect(t).toContain('A decision may also have a note.');
    expect(t).toContain('A decision is about one or more pages.');
    expect(t).toContain('A decision is reviewed by exactly one text value.');
    expect(t).toContain('At least one thing is about a decision.');
    expect(t).toContain('An action may also have a due.');
    // The relation of its own is said once, asked for.
    expect(t.match(/reviewed by/g)).toHaveLength(1);
  });

  it('reads back what it wrote', () => {
    expect(moduleOf(text(extended))).toEqual(canonicalModule(extended));
    expect(toSentences(extended, ontologyOf([extended], CORE)).sayable).toBe(
      true,
    );
  });

  it('reads the example of the design', () => {
    const m = moduleOf('A decision must also have an owner.');
    expect(m.extend).toEqual({
      decision: { fields: { owner: { required: true } } },
    });
    expect(m.types).toEqual({});
  });

  it('refuses what a built-in kind already has, and a kind it does not know', () => {
    const [a] = problemsOf('An action must also have a status.');
    expect(a.hint).toContain('already has a status');
    const [b] = problemsOf('A widget must also have an owner.');
    expect(b.hint).toContain('no kind "widget"');
    const [c] = problemsOf(
      [
        'A decision must also have an owner.',
        'A decision may also have an owner.',
      ].join('\n'),
    );
    expect(c.line).toBe(2);
    expect(c.hint).toContain('line 1');
  });

  it('sends an addition to a kind of this text to its block', () => {
    const [p] = problemsOf(
      ['A mapping is a page.', '', 'A mapping must also have a source.'].join(
        '\n',
      ),
    );
    expect(p.line).toBe(3);
    expect(p.hint).toContain('It must have');
  });

  it('refuses asking twice for what the kind is already asked', () => {
    const asked = ontologyOf([
      mod({
        module: 'core',
        types: {
          decision: {
            kind: 'page',
            description: '',
            required: ['about'],
            incoming: ['about'],
          },
        },
        relations: { about: { from: 'any', to: 'page', cardinality: 'many' } },
      }),
    ]);
    const [a] = problemsOf('A decision is about one or more pages.', asked);
    expect(a.hint).toContain('already');
    const [b] = problemsOf('At least one thing is about a decision.', asked);
    expect(b.hint).toContain('already');
  });

  it('still reads what points at a kind of this text when the relation has "a" in it', () => {
    const m = mod({
      types: {
        mapping: { kind: 'page', description: '', incoming: ['aPartOf'] },
      },
      relations: { aPartOf: { from: ['mapping'], to: ['decision'] } },
    });
    expect(text(m)).toContain('At least one thing is a part of it.');
    expect(moduleOf(text(m))).toEqual(canonicalModule(m));
  });

  it('still refuses a built-in relation from a kind it does not start at', () => {
    const [p] = problemsOf('A meeting is decided in exactly one meeting.');
    expect(p.hint).toContain('is built in');
  });

  it('leaves the other module out of what it says for itself', () => {
    // The built-in text is the built-in module: an addition is said in the text that makes it.
    expect(text(core, ontologyOf([core]))).not.toContain('also');
  });
});
