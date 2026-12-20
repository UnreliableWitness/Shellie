import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { OntologyProposal } from '../../../shared/brainOntology';
import { GitClient } from '../../services/GitClient';
import {
  ONTOLOGY_ACCEPTED_MESSAGE,
  ONTOLOGY_DISMISSED_MESSAGE,
} from '../brainCommits';
import { scaffoldBrain } from '../scaffold';
import {
  acceptProposal,
  cleanQuestions,
  dismissProposal,
  ownModuleName,
  PROPOSAL_CHANGED,
} from './accept';
import { loadOntology } from './modules';
import {
  EMPTY_RECORD,
  PROPOSAL_FILE,
  readProposal,
  readRecord,
  RECORD_FILE,
  writeRecord,
} from './proposal';

const git = new GitClient();
const NOW = new Date('2026-12-14T12:00:00.000Z');
let dir: string;

const write = async (rel: string, text: string) => {
  const abs = path.join(dir, ...rel.split('/'));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, text);
};
const read = (rel: string) =>
  fs.readFile(path.join(dir, ...rel.split('/')), 'utf8');
const exists = (rel: string) =>
  fs.access(path.join(dir, ...rel.split('/'))).then(
    () => true,
    () => false,
  );
const commitAll = async (message: string) => {
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', message]);
};
const head = async () =>
  (await git.run(dir, ['log', '-1', '--format=%s'])).trim();
const headFiles = async () =>
  (await git.run(dir, ['show', '--name-only', '--format=', 'HEAD']))
    .split('\n')
    .filter(Boolean)
    .sort();
const status = async () =>
  (await git.run(dir, ['status', '--porcelain'])).trim();

const candidate = (
  name: string,
  extra: Partial<OntologyProposal['candidates'][number]> = {},
): OntologyProposal['candidates'][number] => ({
  name,
  kind: 'page',
  description: `A ${name}.`,
  count: 3,
  pages: ['wiki/a.md'],
  examples: [],
  sameAs: null,
  ...extra,
});

const proposal = (over: Partial<OntologyProposal> = {}): OntologyProposal => ({
  format: 1,
  at: '2026-12-14T10:00:00Z',
  pagesRead: 30,
  questions: [],
  candidates: [
    candidate('service'),
    candidate('waiver'),
    candidate('dup', { sameAs: 'meeting' }),
  ],
  relations: [{ name: 'waives', from: ['waiver'], to: ['service'], count: 2 }],
  ...over,
});

const propose = async (p: OntologyProposal = proposal()) => {
  await write(PROPOSAL_FILE, `${JSON.stringify(p, null, 2)}\n`);
  await writeRecord(dir, {
    ...EMPTY_RECORD,
    lastProposalAt: '2026-12-14T10:00:00.000Z',
    pagesAtLastProposal: 30,
    offered: ['wiki/old.md'],
    unsure: [{ page: 'wiki/old.md', reason: 'Fits two kinds' }],
  });
  await commitAll('Brain: ontology proposal');
};

beforeEach(async () => {
  dir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'ontology-accept-')),
  );
  await scaffoldBrain(git, dir, 'Acme Corp');
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('ownModuleName', () => {
  it("is the brain name's slug, and brain when that is empty or core", () => {
    expect(ownModuleName('Acme Corp')).toBe('acme-corp');
    expect(ownModuleName('!!!')).toBe('brain');
    expect(ownModuleName('Core')).toBe('brain');
    expect(ownModuleName('Shellie Project')).toBe('brain');
  });
});

describe('acceptProposal', () => {
  /** The id of the proposal on disk: a hash of its bytes, as the map carries it. */
  const onDisk = async () => {
    const r = await readProposal(dir);
    return r.status === 'ok' ? r.id : '';
  };
  const accept = async (
    decisions: Record<string, 'keep' | 'drop' | 'same'>,
    id?: string,
  ) =>
    acceptProposal(
      dir,
      git,
      'Acme Corp',
      decisions,
      id ?? (await onDisk()),
      NOW,
    );

  it('refuses a proposal rewritten under the person with the same time in it', async () => {
    await propose();
    const id = await onDisk();
    // The agent wrote another proposal and kept its `at`.
    await propose(proposal({ pagesRead: 31 }));
    await expect(accept({ service: 'keep' }, id)).rejects.toThrow(
      PROPOSAL_CHANGED,
    );
  });

  it('writes a module loadOntology reads without a problem, removes the proposal and commits exactly that with the record', async () => {
    await propose();
    const r = await accept({
      service: 'keep',
      waiver: 'keep',
      dup: 'same',
    });
    expect(Object.keys(r.module.types).sort()).toEqual(['service', 'waiver']);
    expect(r.skipped).toEqual([]);
    const { ontology, problems } = await loadOntology(dir);
    expect(problems).toEqual([]);
    expect(ontology.modules.map((m) => m.name)).toContain('acme-corp');
    expect(Object.hasOwn(ontology.types, 'dup')).toBe(false);
    expect(Object.hasOwn(ontology.relations, 'waives')).toBe(true);
    expect(await exists(PROPOSAL_FILE)).toBe(false);
    expect(await head()).toBe(ONTOLOGY_ACCEPTED_MESSAGE);
    expect(await headFiles()).toEqual(
      [PROPOSAL_FILE, RECORD_FILE, 'ontology/acme-corp.yaml'].sort(),
    );
    const record = await readRecord(dir);
    expect(record.offered).toEqual([]);
    expect(record.unsure).toEqual([]);
    expect(record.lastProposalAt).toBe('2026-12-14T10:00:00.000Z');
    expect(record.acceptedAt).toBe(NOW.toISOString());
    expect(await status()).toBe('');
  });

  it('commits only its own paths: a hand edit elsewhere stays uncommitted', async () => {
    await propose();
    await write('wiki/mine.md', 'my edit\n');
    await accept({ service: 'keep' });
    expect(await headFiles()).not.toContain('wiki/mine.md');
    expect(await status()).toContain('wiki/mine.md');
  });

  it('a second accept extends the same module and raises its version', async () => {
    await propose();
    await accept({ service: 'keep' });
    await propose(
      proposal({
        candidates: [candidate('vendor')],
        relations: [],
      }),
    );
    await accept({ vendor: 'keep' });
    const m = parse(await read('ontology/acme-corp.yaml')) as {
      version: number;
      types: Record<string, unknown>;
    };
    expect(m.version).toBe(2);
    expect(Object.keys(m.types).sort()).toEqual(['service', 'vendor']);
    expect((await loadOntology(dir)).problems).toEqual([]);
  });

  it('says what it left out and why', async () => {
    await propose(
      proposal({ candidates: [candidate('service'), candidate('meeting')] }),
    );
    const r = await accept({
      service: 'keep',
      meeting: 'keep',
    });
    expect(r.skipped).toContainEqual({
      name: 'meeting',
      reason: 'A kind of that name is already there.',
    });
  });

  it('is refused with nothing kept, and changes nothing', async () => {
    await propose();
    const before = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    await expect(
      accept({
        service: 'drop',
        waiver: 'drop',
        dup: 'same',
      }),
    ).rejects.toThrow(/^Keep at least one/);
    // Kept, but every one skipped: refused as well.
    await propose(
      proposal({ candidates: [candidate('meeting')], relations: [] }),
    );
    const again = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    await expect(accept({ meeting: 'keep' })).rejects.toThrow(
      /^Keep at least one/,
    );
    expect((await git.run(dir, ['rev-parse', 'HEAD'])).trim()).toBe(again);
    expect(again).not.toBe(before);
    expect(await exists('ontology/acme-corp.yaml')).toBe(false);
    expect(await exists(PROPOSAL_FILE)).toBe(true);
    expect(await status()).toBe('');
  });

  it('is refused when the proposal waiting is not the one decided on, and changes nothing', async () => {
    await propose();
    const before = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    await expect(
      accept({ service: 'keep' }, '2026-12-13T08:00:00Z'),
    ).rejects.toThrow(
      'The proposal changed. Look at it again before you accept.',
    );
    expect((await git.run(dir, ['rev-parse', 'HEAD'])).trim()).toBe(before);
    expect(await exists(PROPOSAL_FILE)).toBe(true);
    expect(await exists('ontology/acme-corp.yaml')).toBe(false);
  });

  it('is refused when there is no proposal or it cannot be read', async () => {
    await expect(accept({})).rejects.toThrow('There is no proposal to accept.');
    await write(PROPOSAL_FILE, '{ nope');
    await commitAll('Brain: ontology proposal');
    await expect(accept({})).rejects.toThrow(
      'The proposal Shellie wrote cannot be read. Propose again.',
    );
  });

  it('is refused while the module file has a change not committed, leaving it and HEAD as they are', async () => {
    await propose();
    await accept({ service: 'keep' });
    await propose(
      proposal({ candidates: [candidate('vendor')], relations: [] }),
    );
    const committed = await read('ontology/acme-corp.yaml');
    const head = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    const mine = `${committed}# my note\n`;
    await write('ontology/acme-corp.yaml', mine);
    await expect(accept({ vendor: 'keep' })).rejects.toThrow(
      'ontology/acme-corp.yaml has a change that is not committed; keep or undo it first.',
    );
    expect(await read('ontology/acme-corp.yaml')).toBe(mine);
    expect((await git.run(dir, ['rev-parse', 'HEAD'])).trim()).toBe(head);
    expect(await git.run(dir, ['show', 'HEAD:ontology/acme-corp.yaml'])).toBe(
      committed,
    );
    expect(await exists(PROPOSAL_FILE)).toBe(true);
  });

  it('refuses to extend a module of that name that does not load', async () => {
    await write('ontology/acme-corp.yaml', 'module: [');
    await commitAll('Edited outside a capture');
    await propose();
    await expect(accept({ service: 'keep' })).rejects.toThrow(
      /acme-corp\.yaml/,
    );
    expect(await read('ontology/acme-corp.yaml')).toBe('module: [');
    expect(await exists(PROPOSAL_FILE)).toBe(true);
  });
});

describe('dismissProposal', () => {
  it('removes the proposal and stamps dismissedAt in one commit', async () => {
    await propose();
    await dismissProposal(dir, git, NOW);
    expect(await exists(PROPOSAL_FILE)).toBe(false);
    expect((await readRecord(dir)).dismissedAt).toBe(NOW.toISOString());
    expect(await head()).toBe(ONTOLOGY_DISMISSED_MESSAGE);
    expect(await headFiles()).toEqual([PROPOSAL_FILE, RECORD_FILE].sort());
    expect(await status()).toBe('');
  });

  it('is refused when there is no proposal', async () => {
    await expect(dismissProposal(dir, git, NOW)).rejects.toThrow(
      'There is no proposal to dismiss.',
    );
  });
});

describe('cleanQuestions', () => {
  it('trims, drops empty ones and keeps at most five of at most 200 characters', () => {
    expect(cleanQuestions(['  Who owns what? ', '', '   '])).toEqual([
      'Who owns what?',
    ]);
    expect(() => cleanQuestions(['1', '2', '3', '4', '5', '6'])).toThrow(
      'Ask at most 5 questions.',
    );
    expect(() => cleanQuestions(['x'.repeat(201)])).toThrow(
      'A question may be at most 200 characters long.',
    );
    expect(cleanQuestions(['x'.repeat(200)])).toHaveLength(1);
  });

  it('refuses a backtick or an @, and anything that is not a list of text', () => {
    expect(() => cleanQuestions(['Who owns `rm -rf`?'])).toThrow(
      'A question may not contain a backtick or an @.',
    );
    expect(() => cleanQuestions(['Ask @wiki/x.md'])).toThrow(
      'A question may not contain a backtick or an @.',
    );
    expect(() => cleanQuestions('Who?')).toThrow(
      'The questions could not be read.',
    );
    expect(() => cleanQuestions([3])).toThrow(
      'The questions could not be read.',
    );
  });
});
