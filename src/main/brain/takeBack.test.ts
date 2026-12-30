import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitClient } from '../services/GitClient';
import { scaffoldBrain } from './scaffold';
import {
  ONTOLOGY_ACCEPTED_MESSAGE,
  ONTOLOGY_DISMISSED_MESSAGE,
  ONTOLOGY_PROPOSAL_MESSAGE,
  ONTOLOGY_RECORD_MESSAGE,
  ONTOLOGY_TAKEN_BACK_MESSAGE,
  ontologyApplyMessage,
} from './brainCommits';
import {
  canTakeBackOntology,
  lastTidy,
  takeBackOntology,
  takeBackTidy,
  TIDY_TAKEN_BACK_MESSAGE,
} from './takeBack';

describe('takeBackTidy', () => {
  const git = new GitClient();
  let dir: string;
  const write = async (rel: string, text: string) => {
    const abs = path.join(dir, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, text);
  };
  const read = (rel: string) => fs.readFile(path.join(dir, rel), 'utf8');
  const commit = async (message: string) => {
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', message]);
    return (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
  };
  const BARE = '# Order model\n\nWhat an order holds.\n';
  const TIDIED = `---\ntitle: Order model\nsummary: What an order holds.\nsources: []\n---\n${BARE}`;
  /** A page without its header, then the tidy that wrote it (and its log line). */
  const tidied = async () => {
    await write('wiki/order.md', BARE);
    await write('wiki/other.md', BARE);
    await commit('Brain: capture sources/a.md');
    await write('wiki/order.md', TIDIED);
    await write('log.md', '# Log\n\n- tidy\n');
    return commit('Brain: tidy');
  };

  beforeEach(async () => {
    dir = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-takeback-')),
    );
    await scaffoldBrain(git, dir, 'Acme');
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  it('puts the pages back as they were, in a new commit, and leaves the log alone', async () => {
    const tidy = await tidied();
    expect(await takeBackTidy(git, dir, tidy)).toEqual({
      ok: true,
      pages: ['wiki/order.md'],
    });
    expect(await read('wiki/order.md')).toBe(BARE);
    expect(await read('log.md')).toBe('# Log\n\n- tidy\n');
    expect((await git.run(dir, ['log', '-1', '--format=%s'])).trim()).toBe(
      TIDY_TAKEN_BACK_MESSAGE,
    );
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
    // Nothing is rewritten: the tidy is still in the history.
    expect(await git.run(dir, ['log', '--format=%s', '-3'])).toContain(
      'Brain: tidy\n',
    );
  });

  it('changes nothing when a page changed since, committed or not, and says which', async () => {
    const tidy = await tidied();
    await write('wiki/order.md', `${TIDIED}\nA line a colleague added.\n`);
    const head = await commit('Brain: capture sources/b.md');
    expect(await takeBackTidy(git, dir, tidy)).toEqual({
      ok: false,
      reason: 'These pages changed since: order',
    });
    expect((await git.run(dir, ['rev-parse', 'HEAD'])).trim()).toBe(head);

    const again = await tidied();
    await write('wiki/order.md', `${TIDIED}\nNot committed yet.\n`);
    expect((await takeBackTidy(git, dir, again)).ok).toBe(false);
    expect(await read('wiki/order.md')).toContain('Not committed yet.');
  });

  it('refuses a commit that is not a tidy, or one that is not there', async () => {
    await write('wiki/order.md', BARE);
    const capture = await commit('Brain: capture sources/a.md');
    expect(await takeBackTidy(git, dir, capture)).toEqual({
      ok: false,
      reason: 'That is not a tidy',
    });
    expect(await takeBackTidy(git, dir, 'f'.repeat(40))).toEqual({
      ok: false,
      reason: 'That is not a tidy',
    });
    expect(await takeBackTidy(git, dir, '--all')).toEqual({
      ok: false,
      reason: 'That is not a tidy',
    });
  });

  it('removes a page the tidy made', async () => {
    await write('wiki/order.md', BARE);
    await commit('Brain: capture sources/a.md');
    await write('wiki/new.md', TIDIED);
    const tidy = await commit('Brain: tidy');
    expect((await takeBackTidy(git, dir, tidy)).ok).toBe(true);
    await expect(read('wiki/new.md')).rejects.toThrow();
  });

  it('a page the tidy renamed gets its old name back', async () => {
    // Long enough that git reads the change as a rename.
    const long = `${BARE}${'One more line of what an order holds.\n'.repeat(40)}`;
    await write('wiki/old.md', long);
    await commit('Brain: capture sources/a.md');
    await fs.rm(path.join(dir, 'wiki/old.md'));
    await write('wiki/new-name.md', `---\ntitle: Order\n---\n${long}`);
    const tidy = await commit('Brain: tidy');
    expect((await takeBackTidy(git, dir, tidy)).ok).toBe(true);
    expect(await read('wiki/old.md')).toBe(long);
    await expect(read('wiki/new-name.md')).rejects.toThrow();
  });

  it('a tidy taken back twice is refused the second time', async () => {
    const tidy = await tidied();
    await takeBackTidy(git, dir, tidy);
    expect((await takeBackTidy(git, dir, tidy)).ok).toBe(false);
  });

  it('lastTidy is the newest tidy of the last day, unless the newest of the two is a take back', async () => {
    const now = new Date();
    expect(await lastTidy(git, dir, now)).toBeNull();
    const tidy = await tidied();
    expect((await lastTidy(git, dir, now))?.commit).toBe(tidy);
    // Other commits after it do not hide it.
    await write('wiki/other.md', `${BARE}more\n`);
    await commit('Brain: capture sources/c.md');
    expect((await lastTidy(git, dir, now))?.commit).toBe(tidy);
    // A later tidy that changed no page (only its log line) does not hide it either.
    await write('log.md', '# Log\n\n- tidy: 0 repaired\n');
    await commit('Brain: tidy');
    expect((await lastTidy(git, dir, now))?.commit).toBe(tidy);
    // A day later it is no longer offered.
    expect(
      await lastTidy(git, dir, new Date(now.getTime() + 25 * 3600 * 1000)),
    ).toBeNull();
    await takeBackTidy(git, dir, tidy);
    expect(await lastTidy(git, dir, now)).toBeNull();
  });
});

describe('takeBackOntology', () => {
  const NOW = new Date('2026-12-15T09:00:00.000Z');
  const git = new GitClient();
  let dir: string;
  const write = async (rel: string, text: string) => {
    const abs = path.join(dir, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, text);
  };
  const read = (rel: string) => fs.readFile(path.join(dir, rel), 'utf8');
  const exists = (rel: string) =>
    fs.access(path.join(dir, rel)).then(
      () => true,
      () => false,
    );
  const commit = async (message: string) => {
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', message]);
    return (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
  };
  const headSubject = async () =>
    (await git.run(dir, ['log', '-1', '--format=%s'])).trim();
  const PAGE = (extra = '') =>
    `---\ntitle: A\nsummary: About A.\nsources: []\n${extra}---\n# A\n\nBody.\n`;
  const MODULE = (version: number, types: string[]) =>
    `module: acme\nversion: ${version}\ntypes:\n${types
      .map((t) => `  ${t}:\n    kind: page\n    description: A ${t}.\n`)
      .join('')}`;
  const PROPOSAL = '{"format":1,"proposal":"waiting"}\n';
  const record = (o: Record<string, unknown> = {}) =>
    `${JSON.stringify({
      format: 1,
      lastProposalAt: '2026-12-14T10:00:00.000Z',
      pagesAtLastProposal: 20,
      dismissedAt: null,
      offered: [],
      unsure: [],
      backfill: false,
      failed: [],
      failedAt: null,
      ...o,
    })}\n`;
  const recordNow = async () =>
    JSON.parse(await read('brain/ontology.json')) as Record<string, unknown>;

  /** Two pages, a proposal, its accept and two back-fill batches, with a record commit between them. */
  const accepted = async () => {
    await write('wiki/a.md', PAGE());
    await write('wiki/b.md', PAGE());
    await write('wiki/c.md', PAGE());
    await commit('Brain: capture sources/a.md');
    await write('brain/ontology-proposal.json', PROPOSAL);
    await write('brain/ontology.json', record());
    await commit(ONTOLOGY_PROPOSAL_MESSAGE);
    await fs.rm(path.join(dir, 'brain/ontology-proposal.json'));
    await write('ontology/acme.yaml', MODULE(1, ['service']));
    const accept = await commit(ONTOLOGY_ACCEPTED_MESSAGE);
    await write('brain/ontology.json', record({ backfill: true }));
    await commit(ONTOLOGY_RECORD_MESSAGE);
    await write('wiki/a.md', PAGE('type: service\n'));
    await write('log.md', '# Log\n\n- apply a\n');
    await write(
      'brain/ontology.json',
      record({ backfill: true, offered: ['wiki/a.md'] }),
    );
    await commit(ontologyApplyMessage(1));
    await write('wiki/b.md', PAGE('type: service\n'));
    await write(
      'brain/ontology.json',
      record({
        backfill: true,
        offered: ['wiki/a.md', 'wiki/b.md'],
        unsure: [{ page: 'wiki/c.md', reason: 'Fits two kinds' }],
        failed: ['wiki/c.md'],
      }),
    );
    await commit(ontologyApplyMessage(1));
    return accept;
  };

  beforeEach(async () => {
    dir = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-takeback-ontology-')),
    );
    await scaffoldBrain(git, dir, 'Acme');
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  it('reverts the accept and every apply after it in one commit, and empties the back-fill in the record', async () => {
    await accepted();
    const log = await read('log.md');
    expect(await canTakeBackOntology(git, dir)).toBe(true);
    expect(await takeBackOntology(git, dir, NOW)).toEqual({
      ok: true,
      pages: ['wiki/a.md', 'wiki/b.md'],
    });
    expect(await exists('ontology/acme.yaml')).toBe(false);
    expect(await read('wiki/a.md')).toBe(PAGE());
    expect(await read('wiki/b.md')).toBe(PAGE());
    // The proposal it accepted waits again; the log stays.
    expect(await read('brain/ontology-proposal.json')).toBe(PROPOSAL);
    expect(await read('log.md')).toBe(log);
    expect(await recordNow()).toMatchObject({
      offered: [],
      unsure: [],
      failed: [],
      backfill: false,
      lastProposalAt: '2026-12-14T10:00:00.000Z',
      acceptedAt: NOW.toISOString(),
    });
    expect(await headSubject()).toBe(ONTOLOGY_TAKEN_BACK_MESSAGE);
    expect(
      (await git.run(dir, ['show', '--name-only', '--format=', 'HEAD']))
        .split('\n')
        .filter(Boolean)
        .sort(),
    ).toEqual(
      [
        'brain/ontology-proposal.json',
        'brain/ontology.json',
        'ontology/acme.yaml',
        'wiki/a.md',
        'wiki/b.md',
      ].sort(),
    );
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
    expect(await canTakeBackOntology(git, dir)).toBe(false);
    expect((await takeBackOntology(git, dir, NOW)).ok).toBe(false);
  });

  it('puts an extended module back as it was, and leaves a newer proposal alone', async () => {
    await accepted();
    await write('brain/ontology-proposal.json', PROPOSAL);
    await commit(ONTOLOGY_PROPOSAL_MESSAGE);
    await fs.rm(path.join(dir, 'brain/ontology-proposal.json'));
    await write('ontology/acme.yaml', MODULE(2, ['service', 'vendor']));
    await commit(ONTOLOGY_ACCEPTED_MESSAGE);
    await write('wiki/c.md', PAGE('type: vendor\n'));
    await commit(ontologyApplyMessage(1));
    await write('brain/ontology-proposal.json', '{"newer":true}\n');
    await commit(ONTOLOGY_PROPOSAL_MESSAGE);
    expect((await takeBackOntology(git, dir, NOW)).ok).toBe(true);
    expect(await read('ontology/acme.yaml')).toBe(MODULE(1, ['service']));
    expect(await read('wiki/c.md')).toBe(PAGE());
    // Pages the first accept's back-fill tagged keep their tags.
    expect(await read('wiki/a.md')).toBe(PAGE('type: service\n'));
    expect(await read('brain/ontology-proposal.json')).toBe('{"newer":true}\n');
    // The earlier accept can be taken back in its turn.
    expect(await canTakeBackOntology(git, dir)).toBe(true);
    expect((await takeBackOntology(git, dir, NOW)).ok).toBe(true);
    expect(await exists('ontology/acme.yaml')).toBe(false);
    expect(await read('wiki/a.md')).toBe(PAGE());
    expect(await canTakeBackOntology(git, dir)).toBe(false);
  });

  it('reads the history again only when HEAD moved', async () => {
    await accepted();
    let logs = 0;
    const counting = {
      run: (d: string, args: string[]) => {
        // The whole history; the log of only the new commits (`a...b`) is shared and small.
        if (args[0] === 'log' && !args.some((x) => x.includes('...'))) logs++;
        return git.run(d, args);
      },
    };
    expect(await canTakeBackOntology(counting, dir)).toBe(true);
    expect(await canTakeBackOntology(counting, dir)).toBe(true);
    expect(logs).toBe(1);
    await write('wiki/c.md', PAGE('type: service\n'));
    await commit(ONTOLOGY_TAKEN_BACK_MESSAGE);
    expect(await canTakeBackOntology(counting, dir)).toBe(false);
    expect(logs).toBe(2);
  });

  it('is refused, changing nothing, when a later commit that is not the ontology changed one of its pages or the module', async () => {
    await accepted();
    await write(
      'wiki/a.md',
      `${PAGE('type: service\n')}A line a colleague added.\n`,
    );
    const head = await commit('Brain: capture sources/b.md');
    expect(await takeBackOntology(git, dir, NOW)).toEqual({
      ok: false,
      reason: 'These changed since the ontology was accepted: a',
    });
    expect((await git.run(dir, ['rev-parse', 'HEAD'])).trim()).toBe(head);
    expect(await exists('ontology/acme.yaml')).toBe(true);

    await write('ontology/acme.yaml', MODULE(1, ['service', 'mine']));
    await commit('Edited outside a capture');
    expect((await takeBackOntology(git, dir, NOW)).ok).toBe(false);
  });

  it('is refused when one of its pages has an edit not committed yet', async () => {
    await accepted();
    await write('wiki/b.md', `${PAGE('type: service\n')}Not committed yet.\n`);
    expect(await takeBackOntology(git, dir, NOW)).toEqual({
      ok: false,
      reason: 'These changed since the ontology was accepted: b',
    });
    expect(await read('wiki/b.md')).toContain('Not committed yet.');
  });

  it('a later commit on another page does not stop it', async () => {
    await accepted();
    await write('wiki/d.md', PAGE());
    await commit('Brain: capture sources/d.md');
    expect((await takeBackOntology(git, dir, NOW)).ok).toBe(true);
    expect(await exists('wiki/d.md')).toBe(true);
  });

  it('does not bring the accepted proposal back over one dismissed since', async () => {
    await accepted();
    await write('brain/ontology-proposal.json', '{"newer":true}\n');
    await commit(ONTOLOGY_PROPOSAL_MESSAGE);
    await fs.rm(path.join(dir, 'brain/ontology-proposal.json'));
    await commit(ONTOLOGY_DISMISSED_MESSAGE);
    expect((await takeBackOntology(git, dir, NOW)).ok).toBe(true);
    expect(await exists('brain/ontology-proposal.json')).toBe(false);
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
  });

  it('a path in neither the last commit nor the folder does not stop it', async () => {
    await accepted();
    // The module is gone by a commit of Shellie's own: the path is the accept's, yet nowhere now.
    await git.run(dir, ['rm', '-q', '--', 'ontology/acme.yaml']);
    await git.run(dir, ['commit', '-q', '-m', ONTOLOGY_RECORD_MESSAGE]);
    expect(await takeBackOntology(git, dir, NOW)).toEqual({
      ok: true,
      pages: ['wiki/a.md', 'wiki/b.md'],
    });
    expect(await read('wiki/a.md')).toBe(PAGE());
    expect(await exists('ontology/acme.yaml')).toBe(false);
    expect(await headSubject()).toBe(ONTOLOGY_TAKEN_BACK_MESSAGE);
  });

  it('is refused when nothing was accepted', async () => {
    expect(await canTakeBackOntology(git, dir)).toBe(false);
    expect(await takeBackOntology(git, dir, NOW)).toEqual({
      ok: false,
      reason: 'There is no accepted ontology to take back.',
    });
  });
});
