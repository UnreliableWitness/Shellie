import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OntologyProposal } from '../../../shared/brainOntology';
import { parsePage } from '../pages';
import { buildOntologyMap, ontologyMapOf, ontologyStatusOf } from './map';
import { loadOntology } from './modules';
import { EMPTY_RECORD } from './proposal';
import { validateOntology } from './validate';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ontology-map-'));
  await fs.mkdir(path.join(dir, 'ontology'));
  await fs.mkdir(path.join(dir, 'wiki'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const CORE = `module: core
version: 1
types:
  meeting: { kind: page, description: A meeting., file: meeting-* }
  account: { kind: page, description: An account., file: account-* }
  digest: { kind: page, description: A digest., file: digest-* }
  finding:
    kind: record
    description: A finding.
    list: findings
    required: [foundIn]
relations:
  about: { from: any, to: any }
  owner: { from: any, to: text }
questions:
  - { text: Where was it found?, rule: { type: finding, missing: foundIn } }
`;
const OWN = `module: acme
version: 1
types:
  component: { kind: page, description: A component., file: component-*, incoming: [covers] }
relations:
  foundIn: { from: [finding], to: [component] }
  covers: { from: [meeting], to: [component] }
questions:
  - { text: Is it covered?, rule: { type: component, incoming: covers } }
`;

const page = (rel: string, front: string, title = 'x') =>
  parsePage(`wiki/${rel}.md`, `---\ntitle: ${title}\n${front}---\n\nBody\n`);

async function build(
  pages: ReturnType<typeof page>[],
  proposal: OntologyProposal | null = null,
  files: Record<string, string> = { core: CORE, acme: OWN },
) {
  for (const [name, text] of Object.entries(files))
    await fs.writeFile(path.join(dir, 'ontology', `${name}.yaml`), text);
  const { ontology, problems } = await loadOntology(dir);
  const check = validateOntology(ontology, problems, pages);
  return buildOntologyMap(ontology, check, pages, proposal);
}

const PAGES = () => [
  page('component-x', '', 'The X'),
  page('component-y', ''),
  page(
    'meeting-a',
    'covers: wiki/component-x.md\nabout: wiki/account-a.md\nfindings:\n  - { id: f1, text: a, foundIn: wiki/component-x.md }\n  - { id: f2, text: b }\n',
    'Kickoff',
  ),
  page('account-a', ''),
];

describe('buildOntologyMap', () => {
  it('kinds carry counts, missing, inside and issues from the check; own is every module but core', async () => {
    const m = await build(PAGES());
    const by = (n: string) => m.kinds.find((k) => k.name === n);
    expect(by('meeting')).toMatchObject({
      kind: 'page',
      module: 'core',
      own: false,
      proposed: false,
      count: 1,
      pages: 1,
      missing: 0,
      examples: [],
      sameAs: null,
      icon: null,
    });
    expect(by('component')).toMatchObject({
      module: 'acme',
      own: true,
      count: 2,
      missing: 1,
    });
    expect(by('component')?.issues).toEqual([
      'Nothing points at it with "covers", which "component" needs.',
    ]);
    expect(by('finding')).toMatchObject({ count: 2, pages: 1, missing: 1 });
    expect(by('finding')?.inside).toEqual([
      {
        page: 'wiki/meeting-a.md',
        title: 'Kickoff',
        count: 2,
        missing: 1,
        issues: ['"foundIn" is required for "finding" and missing.'],
      },
    ]);
  });

  it('an inside page without a title shows its file name; issues are capped at three', async () => {
    const files = {
      core: CORE,
      acme: `${OWN}`.replace(
        'incoming: [covers] }',
        'required: [a, b, c, d], fields: { a: {}, b: {}, c: {}, d: {} } }',
      ),
    };
    const bare = parsePage(
      'wiki/component-z.md',
      '---\nsummary: s\n---\n\nB\n',
    );
    const m = await build([bare], null, files);
    const k = m.kinds.find((x) => x.name === 'component');
    expect(k?.inside[0].title).toBe('component-z.md');
    expect(k?.issues).toHaveLength(3);
  });

  it('a wildcard relation draws only the lines an instance uses; to: text draws none', async () => {
    const m = await build(PAGES());
    expect(m.lines.filter((l) => l.name === 'about')).toEqual([
      { name: 'about', from: 'meeting', to: 'account', proposed: false },
    ]);
    expect(m.lines.some((l) => l.name === 'owner')).toBe(false);
    expect(m.lines).toContainEqual({
      name: 'covers',
      from: 'meeting',
      to: 'component',
      proposed: false,
    });
    expect(m.lines).toContainEqual({
      name: 'foundIn',
      from: 'finding',
      to: 'component',
      proposed: false,
    });
  });

  it('core page kinds with no instance and no line are hidden; core record kinds stay', async () => {
    const m = await build(PAGES());
    expect(m.hiddenCoreKinds).toEqual(['digest']);
    expect(m.kinds.map((k) => k.name)).not.toContain('digest');
    expect(m.kinds.map((k) => k.name)).toContain('finding');
  });

  it('an empty core page kind a question names is drawn, not hidden', async () => {
    const text = CORE.replace(
      'questions:\n',
      'questions:\n  - { text: Which digests?, rule: { type: digest, missing: about } }\n',
    );
    const m = await build(PAGES(), null, { core: text, acme: OWN });
    expect(m.hiddenCoreKinds).toEqual([]);
    expect(m.kinds.map((k) => k.name)).toContain('digest');
    expect(m.questions.find((q) => q.text === 'Which digests?')!.kinds).toEqual(
      ['digest'],
    );
  });

  it('a question lists the kinds and lines of its rule, with total and failing', async () => {
    const m = await build(PAGES());
    expect(m.questions).toHaveLength(2);
    expect(
      [...m.questions].sort((a, b) => a.text.localeCompare(b.text)),
    ).toEqual([
      {
        text: 'Is it covered?',
        kinds: ['component', 'meeting'],
        lines: ['covers'],
        rule: 'incoming',
        about: 'covers',
        total: 2,
        failing: 1,
      },
      {
        text: 'Where was it found?',
        kinds: ['finding', 'component'],
        lines: ['foundIn'],
        rule: 'missing',
        about: 'foundIn',
        total: 2,
        failing: 1,
      },
    ]);
  });

  it('a missing rule on a plain field lights only the type', async () => {
    const text = `module: core
version: 1
types:
  a: { kind: page, description: A., file: a-*, fields: { when: {} } }
questions:
  - { text: When?, rule: { type: a, missing: when } }
`;
    const m = await build([page('a-1', '')], null, { core: text });
    expect(m.questions[0]).toMatchObject({
      kinds: ['a'],
      lines: [],
      rule: 'missing',
      about: 'when',
      total: 1,
      failing: 1,
    });
  });

  it('a proposal adds dashed kinds with examples and proposed lines', async () => {
    const proposal: OntologyProposal = {
      format: 1,
      at: '2026-12-14T10:00:00Z',
      pagesRead: 12,
      questions: [],
      candidates: [
        {
          name: 'risk',
          kind: 'record',
          description: 'A risk.',
          icon: 'warning',
          count: 4,
          pages: ['wiki/meeting-a.md'],
          examples: [{ page: 'wiki/meeting-a.md', text: 'Risk: slow' }],
          sameAs: 'finding',
        },
        {
          name: 'component',
          kind: 'page',
          description: 'Already declared.',
          count: 1,
          pages: [],
          examples: [],
          sameAs: null,
        },
      ],
      relations: [
        {
          name: 'threatens',
          from: ['risk'],
          to: ['component'],
          cardinality: 'many',
          count: 3,
        },
        {
          name: 'note',
          from: ['risk'],
          to: 'text',
          cardinality: 'one',
          count: 1,
        },
        {
          name: 'ghost',
          from: ['nope'],
          to: ['risk'],
          cardinality: 'one',
          count: 1,
        },
      ],
    };
    const m = await build(PAGES(), proposal);
    // Without the file's id (a pure build), its time stands in.
    expect(m.proposal).toEqual({
      id: '2026-12-14T10:00:00Z',
      at: '2026-12-14T10:00:00Z',
      pagesRead: 12,
    });
    const risk = m.kinds.filter((k) => k.proposed);
    expect(risk).toHaveLength(1);
    expect(risk[0]).toMatchObject({
      name: 'risk',
      count: 4,
      pages: 1,
      sameAs: 'finding',
      examples: [{ page: 'wiki/meeting-a.md', text: 'Risk: slow' }],
      icon: 'warning',
    });
    expect(m.lines.filter((l) => l.proposed)).toEqual([
      { name: 'threatens', from: 'risk', to: 'component', proposed: true },
    ]);
  });

  it('a type carries its icon name, an unknown one too and without a problem; none gives null', async () => {
    const text = CORE.replace(
      'meeting: { kind: page, description: A meeting., file: meeting-* }',
      'meeting: { kind: page, icon: people, description: A meeting., file: meeting-* }',
    ).replace(
      'account: { kind: page, description: An account., file: account-* }',
      'account: { kind: page, icon: no-such-icon, description: An account., file: account-* }',
    );
    for (const [name, t] of Object.entries({ core: text, acme: OWN }))
      await fs.writeFile(path.join(dir, 'ontology', `${name}.yaml`), t);
    const { ontology, problems } = await loadOntology(dir);
    expect(problems).toEqual([]);
    const m = buildOntologyMap(
      ontology,
      validateOntology(ontology, problems, PAGES()),
      PAGES(),
      null,
    );
    const icon = (n: string) => m.kinds.find((k) => k.name === n)?.icon;
    expect(icon('meeting')).toBe('people');
    expect(icon('account')).toBe('no-such-icon');
    expect(icon('component')).toBeNull();
    expect(
      validateOntology(ontology, problems, PAGES()).issues.filter((i) =>
        i.page.startsWith('ontology/'),
      ),
    ).toEqual([]);
  });

  it('no proposal gives proposal null', async () => {
    expect((await build(PAGES())).proposal).toBeNull();
  });

  describe('what a person decides on', () => {
    const state = async (
      files: Record<string, string>,
      over: Partial<Parameters<typeof buildOntologyMap>[4]> = {},
    ) => {
      for (const [name, text] of Object.entries(files))
        await fs.writeFile(path.join(dir, 'ontology', `${name}.yaml`), text);
      const { ontology, problems } = await loadOntology(dir);
      const pages = [...PAGES(), page('index', '')];
      return buildOntologyMap(
        ontology,
        validateOntology(ontology, problems, pages),
        pages,
        null,
        {
          proposalInvalid: null,
          record: {
            ...EMPTY_RECORD,
            backfill: true,
            offered: ['wiki/component-x.md', 'wiki/gone.md'],
            unsure: [{ page: 'wiki/meeting-a.md', reason: 'Fits two kinds' }],
          },
          canTakeBack: false,
          ...over,
        },
      );
    };

    it('gives the back-fill of the own module: offered among the pages there, of all but the index', async () => {
      const m = await state({ core: CORE, acme: OWN }, { applyPending: true });
      expect(m.backfill).toEqual({
        running: true,
        waitingUntil: null,
        offered: 1,
        total: PAGES().length,
        unsure: [{ page: 'wiki/meeting-a.md', reason: 'Fits two kinds' }],
      });
    });

    describe('whether it runs', () => {
      const NOW = Date.parse('2026-12-14T12:00:00.000Z');
      const waitingSince = (failedAt: string) => ({
        record: { ...EMPTY_RECORD, backfill: true, failedAt },
        now: NOW,
      });

      it('here: between two batches, on the flag, while no wait is recorded', async () => {
        // The next batch waits for the scheduler's next look: no "not tagged yet" line in between.
        expect(
          (
            await state(
              { core: CORE, acme: OWN },
              { applyPending: false, keptHere: true },
            )
          ).backfill?.running,
        ).toBe(true);
      });

      it('here: a stopped back-fill (no flag, pages left) does not run', async () => {
        const m = await state(
          { core: CORE, acme: OWN },
          {
            record: { ...EMPTY_RECORD, offered: ['wiki/component-x.md'] },
            applyPending: false,
            keptHere: true,
          },
        );
        expect(m.backfill).toMatchObject({
          running: false,
          waitingUntil: null,
          offered: 1,
        });
        expect(m.backfill?.total ?? 0).toBeGreaterThan(1);
      });

      it('on a member’s machine: on the flag, naming the keeper, while no wait is recorded', async () => {
        const m = await state(
          { core: CORE, acme: OWN },
          { keptHere: false, keeper: 'Ann', now: NOW },
        );
        expect(m.backfill).toMatchObject({ running: true, waitingUntil: null });
        expect(m).toMatchObject({ keptHere: false, keeper: 'Ann' });
      });

      it('during the day after a failed batch: waiting until then, not running, here and elsewhere', async () => {
        for (const over of [{}, { keptHere: false, keeper: 'Ann' }]) {
          const m = await state(
            { core: CORE, acme: OWN },
            { ...waitingSince('2026-12-14T08:00:00.000Z'), ...over },
          );
          expect(m.backfill).toMatchObject({
            running: false,
            waitingUntil: '2026-12-15T08:00:00.000Z',
          });
        }
      });

      it('once the day is over, no wait', async () => {
        const m = await state(
          { core: CORE, acme: OWN },
          waitingSince('2026-12-13T08:00:00.000Z'),
        );
        expect(m.backfill?.waitingUntil).toBeNull();
      });

      it('a wait without a back-fill (a failed proposal) is not the back-fill’s', async () => {
        const m = await state(
          { core: CORE, acme: OWN },
          {
            record: { ...EMPTY_RECORD, failedAt: '2026-12-14T08:00:00.000Z' },
            now: NOW,
          },
        );
        expect(m.backfill?.waitingUntil).toBeNull();
      });
    });

    it('a page written after the accept is not the back-fill’s: not in its total, so nothing waits for Continue', async () => {
      // In the app a capture after the accept wrote two pages and the tab said "2 pages are not tagged yet. Continue".
      const all = PAGES().map((p) => p.path);
      const m = await state(
        { core: CORE, acme: OWN },
        {
          record: {
            ...EMPTY_RECORD,
            offered: all.filter((p) => p !== 'wiki/meeting-a.md'),
          },
          addedAfterAccept: new Set(['wiki/meeting-a.md']),
        },
      );
      expect(m.backfill).toMatchObject({
        offered: all.length - 1,
        total: all.length - 1,
      });
    });

    it('has no back-fill without a module of the brain', async () => {
      expect((await state({ core: CORE })).backfill).toBeNull();
    });

    it('passes on an unusable proposal and whether Take back is offered', async () => {
      const m = await state(
        { core: CORE, acme: OWN },
        {
          proposalInvalid:
            'The proposal Shellie wrote cannot be read. Propose again.',
          canTakeBack: true,
        },
      );
      expect(m.proposalInvalid).toBe(
        'The proposal Shellie wrote cannot be read. Propose again.',
      );
      expect(m.canTakeBack).toBe(true);
    });

    it('says when Shellie gave up proposing by itself', async () => {
      const m = await state(
        { core: CORE },
        { record: { ...EMPTY_RECORD, proposeFailures: 2 } },
      );
      expect(m.proposeGaveUp).toBe(true);
      expect(
        (
          await state(
            { core: CORE },
            { record: { ...EMPTY_RECORD, proposeFailures: 1 } },
          )
        ).proposeGaveUp,
      ).toBe(false);
    });

    it('without what was decided: nothing invalid, no Take back, a back-fill not running', async () => {
      const m = await build(PAGES());
      expect(m.proposalInvalid).toBeNull();
      expect(m.canTakeBack).toBe(false);
      expect(m.backfill).toMatchObject({
        running: false,
        waitingUntil: null,
        offered: 0,
      });
    });
  });
});

describe('the map as text', () => {
  it('gives each kind its sentences, each page what does not fit, and every relation as a sentence', async () => {
    const m = await build(PAGES());
    const by = (n: string) => m.kinds.find((k) => k.name === n)!;
    expect(by('component').sentences).toBe(
      [
        'A component is a page, in files named component-*.',
        '  A component.',
        '  At least one thing covers it.',
      ].join('\n'),
    );
    expect(by('component').used).toBe(true);
    expect(
      by('component').inside.find((p) => p.page === 'wiki/component-y.md')
        ?.issues,
    ).toEqual(['Nothing points at it with "covers", which "component" needs.']);
    expect(
      by('finding').inside.find((p) => p.page === 'wiki/meeting-a.md')?.issues,
    ).toEqual(['"foundIn" is required for "finding" and missing.']);
    expect(m.relations).toContainEqual({
      name: 'covers',
      sentence: 'A meeting covers any number of components.',
      own: true,
    });
    expect(m.relations).toContainEqual({
      name: 'about',
      sentence: 'Anything is about any number of things.',
      own: false,
    });
  });
});

describe('ontologyMapOf', () => {
  it('builds from what loads when a module is broken', async () => {
    await fs.writeFile(path.join(dir, 'ontology', 'core.yaml'), CORE);
    await fs.writeFile(path.join(dir, 'ontology', 'acme.yaml'), 'module: [');
    await fs.writeFile(
      path.join(dir, 'wiki', 'meeting-a.md'),
      '---\ntitle: A\n---\n\nB\n',
    );
    const m = await ontologyMapOf(dir);
    expect(m.kinds.find((k) => k.name === 'meeting')?.count).toBe(1);
    expect(m.kinds.some((k) => k.name === 'component')).toBe(false);
  });

  it('a folder with no ontology gives an empty map', async () => {
    await fs.rm(path.join(dir, 'ontology'), { recursive: true });
    expect(await ontologyMapOf(dir)).toEqual({
      kinds: [],
      relations: [],
      lines: [],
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
    });
  });

  it('draws a waiting proposal and says why one cannot be read', async () => {
    await fs.writeFile(path.join(dir, 'ontology', 'core.yaml'), CORE);
    const proposal: OntologyProposal = {
      format: 1,
      at: '2026-12-14T10:00:00Z',
      pagesRead: 22,
      questions: [],
      candidates: [
        {
          name: 'vendor',
          kind: 'page',
          description: 'A vendor.',
          count: 2,
          pages: [],
          examples: [],
          sameAs: null,
        },
      ],
      relations: [],
    };
    const m = await ontologyMapOf(dir, {
      proposal: { status: 'ok', proposal, id: 'abc' },
      record: EMPTY_RECORD,
      canTakeBack: false,
    });
    expect(m.proposal).toEqual({
      id: 'abc',
      at: proposal.at,
      pagesRead: 22,
    });
    expect(m.kinds.find((k) => k.name === 'vendor')?.proposed).toBe(true);
    const bad = await ontologyMapOf(dir, {
      proposal: {
        status: 'invalid',
        detail: 'The proposal Shellie wrote cannot be read. Propose again.',
      },
      record: EMPTY_RECORD,
      canTakeBack: false,
    });
    expect(bad.proposal).toBeNull();
    expect(bad.proposalInvalid).toBe(
      'The proposal Shellie wrote cannot be read. Propose again.',
    );
  });
});

describe('ontologyStatusOf', () => {
  const VALID: OntologyProposal = {
    format: 1,
    at: '2026-12-14T10:00:00Z',
    pagesRead: 22,
    questions: [],
    candidates: [],
    relations: [],
  };
  const state = (
    over: Partial<Parameters<typeof ontologyStatusOf>[1]> = {},
  ) => ({
    proposal: { status: 'none' as const },
    record: EMPTY_RECORD,
    canTakeBack: false,
    ...over,
  });

  it('no proposal and no module of its own: nothing waits, no back-fill', async () => {
    await fs.writeFile(path.join(dir, 'ontology', 'core.yaml'), CORE);
    expect(await ontologyStatusOf(dir, state())).toEqual({
      proposalWaits: false,
      proposalInvalid: null,
      canTakeBack: false,
      backfill: null,
      proposeGaveUp: false,
    });
  });

  it('a valid proposal waits; one that cannot be used says why and does not wait', async () => {
    expect(
      await ontologyStatusOf(
        dir,
        state({ proposal: { status: 'ok', proposal: VALID, id: 'abc' } }),
      ),
    ).toMatchObject({ proposalWaits: true, proposalInvalid: null });
    expect(
      await ontologyStatusOf(
        dir,
        state({
          proposal: {
            status: 'invalid',
            detail: 'The proposal Shellie wrote cannot be read. Propose again.',
          },
        }),
      ),
    ).toMatchObject({
      proposalWaits: false,
      proposalInvalid:
        'The proposal Shellie wrote cannot be read. Propose again.',
    });
  });

  it('with a module of its own, the record’s back-fill and unsure pages, and Take back', async () => {
    await fs.writeFile(path.join(dir, 'ontology', 'core.yaml'), CORE);
    // Listed, not read: a module that does not load still counts as the brain's own.
    await fs.writeFile(path.join(dir, 'ontology', 'acme.yaml'), 'module: [');
    const unsure = [{ page: 'wiki/a.md', reason: 'Fits two kinds' }];
    expect(
      await ontologyStatusOf(
        dir,
        state({
          record: { ...EMPTY_RECORD, backfill: true, unsure },
          canTakeBack: true,
          applyPending: true,
        }),
      ),
    ).toEqual({
      proposalWaits: false,
      proposalInvalid: null,
      canTakeBack: true,
      backfill: { running: true, waitingUntil: null, unsure },
      proposeGaveUp: false,
    });
  });

  it('says when Shellie gave up proposing by itself', async () => {
    expect(
      (
        await ontologyStatusOf(
          dir,
          state({ record: { ...EMPTY_RECORD, proposeFailures: 2 } }),
        )
      ).proposeGaveUp,
    ).toBe(true);
  });

  it('a folder without ontology/ has no back-fill', async () => {
    await fs.rm(path.join(dir, 'ontology'), { recursive: true });
    expect((await ontologyStatusOf(dir, state())).backfill).toBeNull();
  });
});
