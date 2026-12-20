import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BrainJob } from '../../../shared/brain';
import { GitClient } from '../../services/GitClient';
import { jobSubject, ONTOLOGY_RECORD_MESSAGE } from '../brainCommits';
import { scaffoldBrain } from '../scaffold';
import {
  createOntologyHooks,
  pagesAddedSince,
  saveRecord,
  UNSURE_UNREAD,
  unsureOf,
} from './hooks';
import { PROPOSAL_FILE, readRecord, RECORD_FILE } from './proposal';

const git = new GitClient();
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

const stashes = async () =>
  (await git.run(dir, ['stash', 'list'])).split('\n').filter(Boolean);

/**
 * A person's edits made while a run goes: a module of their own already being edited before the run (work in
 * progress, which a run never judges), and a source.
 */
const handEdits = {
  before: async () => {
    await write('sources/note.md', 'committed\n');
    await write('ontology/own.yaml', 'module: own\nversion: 1\n');
    await commitAll('Brain: add source sources/note.md');
    await write('sources/note.md', 'edited by hand before the run\n');
    await write('ontology/own.yaml', 'module: own\nversion: 1\n# wip\n');
  },
  during: async () => {
    await write('ontology/own.yaml', 'module: own\nversion: 2\n');
    await write('sources/note.md', 'edited by hand during the run\n');
  },
  expectKept: async () => {
    expect(await read('ontology/own.yaml')).toBe('module: own\nversion: 2\n');
    expect(await read('sources/note.md')).toBe(
      'edited by hand during the run\n',
    );
    // Neither is committed by the run: both hand edits still wait.
    const st = await status();
    expect(st).toContain('ontology/own.yaml');
    expect(st).toContain('sources/note.md');
  },
};

const page = (title: string, body: string, extra = '') =>
  `---\ntitle: ${title}\nsummary: About ${title}.\nsources: []\n${extra}---\n${body}`;

const job = (over: Partial<BrainJob>): BrainJob =>
  ({
    id: `j-${Math.random()}`,
    brainId: 'b1',
    kind: 'ontology',
    source: null,
    status: 'running',
    result: null,
    ...over,
  }) as BrainJob;
const proposeJob = () => job({ target: 'propose' });
const applyJob = (pages: string[]) =>
  job({ target: 'apply', input: JSON.stringify(pages) });

const make = () =>
  createOntologyHooks({
    git,
    brainDir: () => dir,
    now: () => new Date('2026-12-14T12:00:00.000Z'),
  });

/** Runs a job as the runner does: the note before, the agent's writes, the commit (its error, or null). */
async function run(
  h: ReturnType<typeof make>,
  j: BrainJob,
  agent: () => Promise<void>,
): Promise<string | null> {
  await h.promptFor(j);
  await agent();
  try {
    await h.commit(j, jobSubject(j));
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

const proposal = (candidates: number, relations: number) =>
  JSON.stringify({
    format: 1,
    at: '2026-12-14T11:00:00Z',
    pagesRead: 20,
    questions: [],
    candidates: Array.from({ length: candidates }, (_, i) => ({
      name: `kind${i}`,
      kind: 'page',
      description: 'A kind.',
      count: 4,
      pages: ['wiki/a.md'],
      examples: [],
      sameAs: null,
    })),
    relations: Array.from({ length: relations }, (_, i) => ({
      name: `rel${i}`,
      from: ['kind0'],
      to: 'text',
      count: 3,
    })),
  });

beforeEach(async () => {
  dir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-ontology-hooks-')),
  );
  await scaffoldBrain(git, dir, 'Acme');
  await write('wiki/a.md', page('A', '# A\n\nThe first page.\n'));
  await write('wiki/b.md', page('B', '# B\n\nThe second page.\n'));
  await write('wiki/c.md', page('C', '# C\n\nThe third page.\n'));
  await commitAll('Brain: capture sources/x.md');
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('a propose run', () => {
  it('commits only the proposal and the record, stamped', async () => {
    const h = make();
    const error = await run(h, proposeJob(), () =>
      write(PROPOSAL_FILE, proposal(2, 1)),
    );
    expect(error).toBeNull();
    expect(await head()).toBe('Brain: ontology proposal');
    expect(await headFiles()).toEqual([PROPOSAL_FILE, RECORD_FILE]);
    expect(await status()).toBe('');
    const record = await readRecord(dir);
    expect(record.lastProposalAt).toBe('2026-12-14T12:00:00.000Z');
    expect(record.pagesAtLastProposal).toBe(3);
  });

  it('a good one clears the count of failed proposals', async () => {
    await saveRecord(git, dir, (r) => ({ ...r, proposeFailures: 1 }));
    const error = await run(make(), proposeJob(), () =>
      write(PROPOSAL_FILE, proposal(2, 1)),
    );
    expect(error).toBeNull();
    expect((await readRecord(dir)).proposeFailures).toBe(0);
  });

  it('keeps its log line', async () => {
    const h = make();
    await run(h, proposeJob(), async () => {
      await write(PROPOSAL_FILE, proposal(1, 0));
      await write('log.md', `${await read('log.md')}\n- ontology proposal\n`);
    });
    expect(await headFiles()).toEqual([PROPOSAL_FILE, RECORD_FILE, 'log.md']);
  });

  it.each([['wiki/a.md'], ['index.md'], ['brain/state.json']])(
    'is refused when it wrote %s: everything put back, nothing committed',
    async (rel) => {
      const before = (await exists(rel)) ? await read(rel) : null;
      const h = make();
      const error = await run(h, proposeJob(), async () => {
        await write(PROPOSAL_FILE, proposal(1, 0));
        await write(rel, 'module: acme\nversion: 1\n');
      });
      expect(error).toBe(
        `The ontology proposal changed ${rel}, which it may not; nothing was kept.`,
      );
      expect(await head()).toBe('Brain: capture sources/x.md');
      expect(await status()).toBe('');
      expect(await exists(PROPOSAL_FILE)).toBe(false);
      expect((await exists(rel)) ? await read(rel) : null).toBe(before);
      expect((await readRecord(dir)).lastProposalAt).toBeNull();
    },
  );

  it('is refused when it created a module file, which is set aside', async () => {
    const h = make();
    const error = await run(h, proposeJob(), async () => {
      await write(PROPOSAL_FILE, proposal(1, 0));
      await write('ontology/acme.yaml', 'module: acme\nversion: 1\n');
    });
    expect(error).toBe(
      'The ontology proposal changed ontology/acme.yaml, which it may not; nothing was kept.',
    );
    expect(await exists('ontology/acme.yaml')).toBe(false);
    expect(await status()).toBe('');
    expect(await git.run(dir, ['show', 'stash@{0}^3:ontology/acme.yaml'])).toBe(
      'module: acme\nversion: 1\n',
    );
  });

  describe('and the brain’s existing module', () => {
    const OWN = 'module: own\nversion: 1\n';
    beforeEach(async () => {
      await write('ontology/own.yaml', OWN);
      await commitAll('Brain: ontology accepted');
    });

    it('is refused when it changed a module that was clean before: set aside, put back', async () => {
      const error = await run(make(), proposeJob(), async () => {
        await write(PROPOSAL_FILE, proposal(1, 0));
        await write('ontology/own.yaml', `${OWN}types: {}\n`);
      });
      expect(error).toBe(
        'The ontology proposal changed ontology/own.yaml, which it may not; nothing was kept.',
      );
      expect(await read('ontology/own.yaml')).toBe(OWN);
      expect(await status()).toBe('');
      expect(await git.run(dir, ['show', 'stash@{0}:ontology/own.yaml'])).toBe(
        `${OWN}types: {}\n`,
      );
    });

    it('is refused when it removed a module that was clean before: put back', async () => {
      const error = await run(make(), applyJob(['wiki/a.md']), () =>
        fs.rm(path.join(dir, 'ontology', 'own.yaml')),
      );
      expect(error).toBe(
        'The ontology run changed ontology/own.yaml, which was not in its list; nothing was kept.',
      );
      expect(await read('ontology/own.yaml')).toBe(OWN);
      expect(await status()).toBe('');
    });

    it('leaves a module that was already being edited before the run alone, whatever happens to it', async () => {
      await write('ontology/own.yaml', `${OWN}# wip\n`);
      const error = await run(make(), proposeJob(), async () => {
        await write(PROPOSAL_FILE, proposal(1, 0));
        await write('ontology/own.yaml', `${OWN}# wip, more\n`);
      });
      expect(error).toBeNull();
      expect(await read('ontology/own.yaml')).toBe(`${OWN}# wip, more\n`);
      expect(await headFiles()).toEqual([PROPOSAL_FILE, RECORD_FILE]);
    });

    it('is not refused for a module change that arrived by a commit during the run', async () => {
      const error = await run(make(), proposeJob(), async () => {
        await write(PROPOSAL_FILE, proposal(1, 0));
        await write('ontology/own.yaml', `${OWN}types: {}\n`);
        await git.run(dir, ['add', '--', 'ontology/own.yaml']);
        await git.run(dir, [
          'commit',
          '-q',
          '-m',
          'Brain: merge from colleagues',
        ]);
      });
      expect(error).toBeNull();
      expect(await read('ontology/own.yaml')).toBe(`${OWN}types: {}\n`);
    });
  });

  it('is not refused for a module file that arrived by a commit during the run, which stays', async () => {
    const h = make();
    const error = await run(h, proposeJob(), async () => {
      await write(PROPOSAL_FILE, proposal(1, 0));
      await write('ontology/acme.yaml', 'module: acme\nversion: 1\n');
      await git.run(dir, ['add', '--', 'ontology/acme.yaml']);
      await git.run(dir, [
        'commit',
        '-q',
        '-m',
        'Brain: merge from colleagues',
      ]);
    });
    expect(error).toBeNull();
    expect(await read('ontology/acme.yaml')).toBe('module: acme\nversion: 1\n');
  });

  it('is refused for a new module file git ignores, which is left on disk', async () => {
    await write(
      '.gitignore',
      `${await read('.gitignore')}ontology/ignored.yaml\n`,
    );
    await commitAll('Ignore a module');
    const h = make();
    const error = await run(h, proposeJob(), async () => {
      await write(PROPOSAL_FILE, proposal(1, 0));
      await write('ontology/ignored.yaml', 'module: ignored\nversion: 1\n');
    });
    expect(error).toBe(
      'The ontology proposal changed ontology/ignored.yaml, which it may not; nothing was kept.',
    );
    expect(await read('ontology/ignored.yaml')).toBe(
      'module: ignored\nversion: 1\n',
    );
    expect(await exists(PROPOSAL_FILE)).toBe(false);
  });

  it('an invalid proposal whose run changed the log other than adding to it sets the log aside', async () => {
    const h = make();
    const error = await run(h, proposeJob(), async () => {
      await write(PROPOSAL_FILE, '{"format": 1');
      await write('log.md', '# Log rewritten\n');
    });
    expect(error).toBe(
      'The proposal Shellie wrote cannot be read. Propose again.',
    );
    expect(await exists(PROPOSAL_FILE)).toBe(false);
    expect(await status()).toBe('');
    expect(await git.run(dir, ['show', 'stash@{0}:log.md'])).toBe(
      '# Log rewritten\n',
    );
  });

  it('with no candidate and no relation is removed, the record still stamped, nothing shown', async () => {
    const h = make();
    expect(
      await run(h, proposeJob(), () => write(PROPOSAL_FILE, proposal(0, 0))),
    ).toBeNull();
    expect(await exists(PROPOSAL_FILE)).toBe(false);
    expect(await headFiles()).toEqual([RECORD_FILE]);
    expect((await readRecord(dir)).lastProposalAt).toBe(
      '2026-12-14T12:00:00.000Z',
    );
  });

  it('that is not a valid proposal fails with why, commits nothing, and the file is as it was before', async () => {
    await write(PROPOSAL_FILE, proposal(1, 0));
    await commitAll('Brain: ontology proposal');
    const before = await read(PROPOSAL_FILE);
    const h = make();
    const error = await run(h, proposeJob(), () =>
      write(PROPOSAL_FILE, '{"format": 1'),
    );
    expect(error).toBe(
      'The proposal Shellie wrote cannot be read. Propose again.',
    );
    expect(await read(PROPOSAL_FILE)).toBe(before);
    expect(await status()).toBe('');
    expect((await readRecord(dir)).lastProposalAt).toBeNull();
    // Purely the agent's output: put back with no copy kept.
    expect(await stashes()).toEqual([]);
  });

  it('a new invalid proposal is removed with no copy; the log is put back, its lines set aside', async () => {
    const log = await read('log.md');
    const h = make();
    const changed = `${log}\n- a person's line\n- ontology proposal\n`;
    const error = await run(h, proposeJob(), async () => {
      await write(PROPOSAL_FILE, '{"format": 1');
      // A person adds a line while the run goes; the agent adds its own.
      await write('log.md', changed);
    });
    expect(error).toBe(
      'The proposal Shellie wrote cannot be read. Propose again.',
    );
    expect(await read('log.md')).toBe(log);
    expect(await exists(PROPOSAL_FILE)).toBe(false);
    expect(await status()).toBe('');
    // The log's bytes, both lines, are in the one stash entry; the proposal is not.
    expect(await stashes()).toHaveLength(1);
    expect(await git.run(dir, ['show', 'stash@{0}:log.md'])).toBe(changed);
    await expect(
      git.run(dir, ['show', `stash@{0}^3:${PROPOSAL_FILE}`]),
    ).rejects.toThrow();
  });

  describe('asked for again with a proposal waiting (Propose again leaves it in place)', () => {
    const waiting = () =>
      proposal(1, 0).replace('2026-12-14T11:00:00Z', '2026-12-10T09:00:00Z');
    beforeEach(async () => {
      await write(PROPOSAL_FILE, waiting());
      await commitAll('Brain: ontology proposal');
    });

    it('a good run replaces it with its own', async () => {
      const error = await run(make(), proposeJob(), () =>
        write(PROPOSAL_FILE, proposal(2, 1)),
      );
      expect(error).toBeNull();
      expect(await read(PROPOSAL_FILE)).toBe(proposal(2, 1));
    });

    it('a refused run leaves the waiting one as it was, the run’s copy set aside', async () => {
      const error = await run(make(), proposeJob(), async () => {
        await write(PROPOSAL_FILE, proposal(2, 1));
        await write('wiki/a.md', 'gone');
      });
      expect(error).toMatch(/changed wiki\/a\.md/);
      expect(await read(PROPOSAL_FILE)).toBe(waiting());
      expect(await status()).toBe('');
      expect(await git.run(dir, ['show', `stash@{0}:${PROPOSAL_FILE}`])).toBe(
        proposal(2, 1),
      );
    });

    it('a stopped or failed run leaves the waiting one as it was', async () => {
      const h = make();
      const j = proposeJob();
      await h.promptFor(j);
      await write(PROPOSAL_FILE, '{"half');
      await h.discard('b1');
      expect(await read(PROPOSAL_FILE)).toBe(waiting());
      expect(await status()).toBe('');
    });
  });

  it('when its commit fails, the record is put back as it was', async () => {
    const failing = {
      run: (d: string, args: string[]) =>
        args.includes('commit')
          ? Promise.reject(new Error('git broke'))
          : git.run(d, args),
    };
    const h = createOntologyHooks({ git: failing, brainDir: () => dir });
    const error = await run(h, proposeJob(), () =>
      write(PROPOSAL_FILE, proposal(1, 0)),
    );
    expect(error).toBe('git broke');
    expect(await exists(RECORD_FILE)).toBe(false);
  });

  it('leaves a person’s edits outside the job’s output paths as they are: not refused, not committed', async () => {
    await handEdits.before();
    const h = make();
    const error = await run(h, proposeJob(), async () => {
      await write(PROPOSAL_FILE, proposal(1, 0));
      await handEdits.during();
    });
    expect(error).toBeNull();
    await handEdits.expectKept();
    expect(await headFiles()).toEqual([PROPOSAL_FILE, RECORD_FILE]);
  });

  it('leaves a person’s edits outside the job’s output paths as they are when it is refused', async () => {
    await handEdits.before();
    const h = make();
    const error = await run(h, proposeJob(), async () => {
      await handEdits.during();
      await write('wiki/a.md', 'gone');
    });
    expect(error).toMatch(/changed wiki\/a\.md/);
    await handEdits.expectKept();
  });

  it('a failed or stopped run is put back by discard', async () => {
    const h = make();
    const j = proposeJob();
    await h.promptFor(j);
    await write(PROPOSAL_FILE, '{"half');
    await write('wiki/a.md', 'gone');
    await h.discard('b1');
    expect(await exists(PROPOSAL_FILE)).toBe(false);
    expect(await status()).toBe('');
    // Nothing is left to put back a second time.
    await h.discard('b1');
    h.afterJob({ ...j, status: 'failed' });
  });
});

describe('an apply run', () => {
  const tagged = (text: string, type: string) =>
    text.replace('sources: []\n', `sources: []\ntype: ${type}\n`);

  it('is committed with its pages and the record: the pages offered, its unsure ones stored', async () => {
    const h = make();
    const j = applyJob(['wiki/a.md', 'wiki/b.md']);
    const error = await run(h, j, async () => {
      await write('wiki/a.md', tagged(await read('wiki/a.md'), 'meeting'));
      await write('log.md', `${await read('log.md')}\n- ontology apply\n`);
      j.result =
        'a: meeting\nb: left\nUNSURE: [{"page": "wiki/b.md", "reason": "It fits two kinds"}]';
    });
    expect(error).toBeNull();
    expect(await head()).toBe('Brain: ontology apply (2 pages)');
    expect(await headFiles()).toEqual([RECORD_FILE, 'log.md', 'wiki/a.md']);
    const record = await readRecord(dir);
    expect(record.offered).toEqual(['wiki/a.md', 'wiki/b.md']);
    expect(record.unsure).toEqual([
      { page: 'wiki/b.md', reason: 'It fits two kinds' },
    ]);
    expect(j.result).not.toContain(UNSURE_UNREAD);
  });

  it('is refused when it changed a listed page’s text after the front matter', async () => {
    const h = make();
    const before = await read('wiki/a.md');
    const error = await run(h, applyJob(['wiki/a.md']), async () => {
      await write(
        'wiki/a.md',
        tagged(before, 'meeting').replace('first page', 'first  page'),
      );
    });
    expect(error).toBe(
      'The ontology run changed the text of wiki/a.md; nothing was kept.',
    );
    expect(await read('wiki/a.md')).toBe(before);
    expect(await head()).toBe('Brain: capture sources/x.md');
    expect(await status()).toBe('');
    expect((await readRecord(dir)).offered).toEqual([]);
  });

  it("is refused when it gave a listed page one of Shellie's own types", async () => {
    const h = make();
    const before = await read('wiki/a.md');
    const error = await run(h, applyJob(['wiki/a.md']), async () => {
      await write('wiki/a.md', tagged(before, 'shellieRepository'));
    });
    expect(error).toBe(
      'The ontology run changed the project page or a repository page, which only a person changes, in the Project view; nothing was kept.',
    );
    expect(await read('wiki/a.md')).toBe(before);
    expect((await readRecord(dir)).offered).toEqual([]);
  });

  it("is refused when it changed a listed page that is one of Shellie's own", async () => {
    await write('wiki/a.md', tagged(await read('wiki/a.md'), 'shellieProject'));
    await commitAll('Accept the project page');
    const h = make();
    const before = await read('wiki/a.md');
    const error = await run(h, applyJob(['wiki/a.md']), async () => {
      await write(
        'wiki/a.md',
        before.replace('title:', 'owner: a role\ntitle:'),
      );
    });
    expect(error).toContain('which only a person changes, in the Project view');
    expect(await read('wiki/a.md')).toBe(before);
  });

  it('leaves a person’s edits outside the job’s output paths as they are: not refused, not committed', async () => {
    await handEdits.before();
    const h = make();
    const error = await run(h, applyJob(['wiki/a.md']), async () => {
      await write('wiki/a.md', tagged(await read('wiki/a.md'), 'meeting'));
      await handEdits.during();
    });
    expect(error).toBeNull();
    await handEdits.expectKept();
    expect(await headFiles()).toEqual([RECORD_FILE, 'wiki/a.md']);
  });

  it('refused, puts a listed page that differed before the run back as it was then, the run’s bytes kept aside', async () => {
    const dirtyBefore = page('A', '# A\n\nEdited by hand, not committed.\n');
    await write('wiki/a.md', dirtyBefore);
    const h = make();
    const byRun = `${dirtyBefore}More.\n`;
    const error = await run(h, applyJob(['wiki/a.md']), () =>
      write('wiki/a.md', byRun),
    );
    expect(error).toBe(
      'The ontology run changed the text of wiki/a.md; nothing was kept.',
    );
    expect(await read('wiki/a.md')).toBe(dirtyBefore);
    expect(await stashes()).toHaveLength(1);
    expect(await git.run(dir, ['show', 'stash@{0}:wiki/a.md'])).toBe(byRun);
  });

  it('a good run takes its pages out of a failed batch and ends the wait', async () => {
    await saveRecord(git, dir, (r) => ({
      ...r,
      failed: ['wiki/a.md', 'wiki/b.md'],
      failedAt: '2026-12-13T12:00:00.000Z',
    }));
    const h = make();
    const j = applyJob(['wiki/a.md']);
    await run(h, j, async () => {
      await write('wiki/a.md', tagged(await read('wiki/a.md'), 'meeting'));
      j.result = 'UNSURE: []';
    });
    expect(await head()).toBe('Brain: ontology apply (1 page)');
    const r = await readRecord(dir);
    expect(r.failed).toEqual(['wiki/b.md']);
    expect(r.failedAt).toBeNull();
  });

  it('is refused when it created a module file', async () => {
    const h = make();
    const error = await run(h, applyJob(['wiki/a.md']), async () => {
      await write('wiki/a.md', tagged(await read('wiki/a.md'), 'meeting'));
      await write('ontology/acme.yaml', 'module: acme\nversion: 1\n');
    });
    expect(error).toBe(
      'The ontology run changed ontology/acme.yaml, which was not in its list; nothing was kept.',
    );
    expect(await exists('ontology/acme.yaml')).toBe(false);
    expect(await status()).toBe('');
  });

  it('is refused when it changed a header field Shellie owns', async () => {
    const h = make();
    const error = await run(h, applyJob(['wiki/a.md']), async () => {
      await write(
        'wiki/a.md',
        tagged(await read('wiki/a.md'), 'meeting').replace(
          'summary: About A.',
          'summary: Something else.',
        ),
      );
    });
    expect(error).toBe(
      "The ontology run changed Shellie's own header fields of wiki/a.md; nothing was kept.",
    );
    expect(await status()).toBe('');
  });

  describe('on pages dated before today', () => {
    const dated = (title: string) =>
      page(
        title,
        `# ${title}\n\nRisk: the go-live may slip.\n`,
        'last_updated: 2026-10-20\nconfidence: medium\nverified: 2026-10-21\n',
      );
    beforeEach(async () => {
      await write('wiki/a.md', dated('A'));
      await write('wiki/b.md', dated('B'));
      await commitAll('Brain: capture sources/y.md');
    });
    const bumpAndTag = (text: string) =>
      text
        .replace('last_updated: 2026-10-20', 'last_updated: 2026-12-14')
        .replace(
          'verified: 2026-10-21\n',
          'verified: 2026-10-21\ntype: meeting\nrisks:\n  - text: The go-live may slip\n    ownedBy: programme manager\n',
        );

    it('keeps a run that set last_updated to today, with the old date put back in the commit', async () => {
      const h = make();
      const j = applyJob(['wiki/a.md', 'wiki/b.md']);
      const error = await run(h, j, async () => {
        await write('wiki/a.md', bumpAndTag(await read('wiki/a.md')));
        await write('wiki/b.md', bumpAndTag(await read('wiki/b.md')));
        j.result = 'UNSURE: []';
      });
      expect(error).toBeNull();
      expect(await head()).toBe('Brain: ontology apply (2 pages)');
      for (const p of ['wiki/a.md', 'wiki/b.md']) {
        const committed = await git.run(dir, ['show', `HEAD:${p}`]);
        expect(committed).toContain('last_updated: 2026-10-20\n');
        expect(committed).toContain('type: meeting\n');
        expect(committed).toContain('ownedBy: programme manager');
      }
      expect(await status()).toBe('');
    });

    it('still refuses a run that changed verified', async () => {
      const h = make();
      const before = await read('wiki/a.md');
      const error = await run(h, applyJob(['wiki/a.md']), async () => {
        await write(
          'wiki/a.md',
          bumpAndTag(before).replace(
            'verified: 2026-10-21',
            'verified: 2026-12-14',
          ),
        );
      });
      expect(error).toBe(
        "The ontology run changed Shellie's own header fields of wiki/a.md; nothing was kept.",
      );
      expect(await read('wiki/a.md')).toBe(before);
    });

    it('puts back a last_updated the agent removed or added', async () => {
      await write(
        'wiki/c.md',
        page('C', '# C\n\nThe third page.\n', 'confidence: low\n'),
      );
      await commitAll('Brain: capture sources/z.md');
      const h = make();
      const j = applyJob(['wiki/a.md', 'wiki/c.md']);
      const error = await run(h, j, async () => {
        await write(
          'wiki/a.md',
          bumpAndTag(await read('wiki/a.md')).replace(
            'last_updated: 2026-12-14\n',
            '',
          ),
        );
        await write(
          'wiki/c.md',
          (await read('wiki/c.md')).replace(
            'confidence: low\n',
            'confidence: low\nlast_updated: 2026-12-14\ntype: meeting\n',
          ),
        );
      });
      expect(error).toBeNull();
      expect(await git.run(dir, ['show', 'HEAD:wiki/a.md'])).toContain(
        'last_updated: 2026-10-20\n',
      );
      const c = await git.run(dir, ['show', 'HEAD:wiki/c.md']);
      expect(c).not.toContain('last_updated');
      expect(c).toContain('type: meeting\n');
    });
  });

  it('passes the guard when it edits a page exactly as the apply steps say', async () => {
    // A page carrying every key Shellie owns; the agent follows steps 10 to 12: it keeps every key, adds `type:`,
    // the records the text holds and a relation, and (as an older skill or the schema's general rule would have it)
    // sets `last_updated` to today.
    const full = `---\ntitle: Steering committee\nsummary: The October steering committee.\nsources: [sources/2026-10-20-steerco.md]\nlast_updated: 2026-10-20\nconfidence: medium\nverified: 2026-10-22\ntype: meeting\nabout: [wiki/b.md]\n---\n# Steering committee\n\nThe go-live may slip; the programme manager follows it up.\n`;
    await write('wiki/steerco.md', full);
    await commitAll('Brain: capture sources/2026-10-20-steerco.md');
    const tagged = full
      .replace('last_updated: 2026-10-20', 'last_updated: 2026-12-14')
      .replace(
        'about: [wiki/b.md]\n',
        'about: [wiki/b.md]\nrisks:\n  - id: go-live-slips\n    text: The go-live may slip\n    ownedBy: programme manager\n    status: open\n',
      );
    const h = make();
    const j = applyJob(['wiki/steerco.md']);
    const error = await run(h, j, async () => {
      await write('wiki/steerco.md', tagged);
      await write('log.md', `${await read('log.md')}\n- ontology apply\n`);
      j.result = 'steerco: risks\nUNSURE: []';
    });
    expect(error).toBeNull();
    expect(await git.run(dir, ['show', 'HEAD:wiki/steerco.md'])).toBe(
      tagged.replace('last_updated: 2026-12-14', 'last_updated: 2026-10-20'),
    );
  });

  it('is refused when it touched a page outside its list', async () => {
    const h = make();
    const error = await run(h, applyJob(['wiki/a.md']), async () => {
      await write('wiki/a.md', tagged(await read('wiki/a.md'), 'meeting'));
      await write('wiki/c.md', tagged(await read('wiki/c.md'), 'meeting'));
    });
    expect(error).toBe(
      'The ontology run changed wiki/c.md, which was not in its list; nothing was kept.',
    );
    expect(await status()).toBe('');
    expect(await head()).toBe('Brain: capture sources/x.md');
  });

  it('without a readable UNSURE line is still committed, its pages offered, and its result says so', async () => {
    const h = make();
    const j = applyJob(['wiki/a.md']);
    const error = await run(h, j, async () => {
      await write('wiki/a.md', tagged(await read('wiki/a.md'), 'meeting'));
      j.result = 'a: meeting';
    });
    expect(error).toBeNull();
    expect((await readRecord(dir)).offered).toEqual(['wiki/a.md']);
    expect(j.result).toBe(`a: meeting\n\n${UNSURE_UNREAD}`);
  });

  it('with a list that cannot be handed over fails before the agent runs', async () => {
    const h = make();
    await expect(h.promptFor(applyJob(['wiki/`x`.md']))).rejects.toThrow(
      'The pages to tag could not be read.',
    );
    await expect(
      h.promptFor(job({ target: 'apply', input: 'not json' })),
    ).rejects.toThrow('The pages to tag could not be read.');
  });
});

describe('unsureOf', () => {
  const pages = new Set(['wiki/a.md']);
  it('reads the last line only, for the listed pages', () => {
    expect(
      unsureOf(
        'done\nUNSURE: [{"page":"wiki/a.md","reason":"r"},{"page":"wiki/z.md","reason":"r"}]\n',
        pages,
      ),
    ).toEqual([{ page: 'wiki/a.md', reason: 'r' }]);
    expect(unsureOf('UNSURE: []', pages)).toEqual([]);
  });
  it('takes a page given without wiki/ as the listed page', () => {
    expect(
      unsureOf('UNSURE: [{"page": "a.md", "reason": "r"}]', pages),
    ).toEqual([{ page: 'wiki/a.md', reason: 'r' }]);
  });
  it('is null when the line is missing, not last, or not a list', () => {
    expect(unsureOf(null, pages)).toBeNull();
    expect(unsureOf('UNSURE: []\nmore', pages)).toBeNull();
    expect(unsureOf('UNSURE: [{"page": 1}]', pages)).toBeNull();
    expect(unsureOf('UNSURE: nope', pages)).toBeNull();
  });
});

describe('pagesAddedSince', () => {
  const commitAt = async (message: string, when: string) => {
    await git.run(dir, ['add', '-A']);
    await git.run(dir, [
      'commit',
      '-q',
      '--allow-empty',
      `--date=${when}`,
      '-m',
      message,
    ]);
  };
  it('follows a page renamed after the accept (not new), and matches .md as the page list does', async () => {
    // The fixture's pages were committed just now: the accept is this second, the later commits a minute apart.
    const t0 = Math.floor(Date.now() / 1000);
    const at = (s: number) => new Date((t0 + s) * 1000).toISOString();
    await commitAt('Brain: ontology accepted', at(0));
    await git.run(dir, ['mv', 'wiki/a.md', 'wiki/a-renamed.md']);
    await commitAt('Moved by hand', at(60));
    await write('wiki/NEW.MD', page('New', '# New\n'));
    await commitAt('Brain: capture sources/n.md', at(120));
    const added = await pagesAddedSince(git, dir, at(0));
    expect([...added]).toEqual(['wiki/NEW.MD']);
  });
  it('reads the log again only when HEAD or the time moved, and hands out a copy', async () => {
    const t0 = Math.floor(Date.now() / 1000);
    const at = (s: number) => new Date((t0 + s) * 1000).toISOString();
    await commitAt('Brain: ontology accepted', at(0));
    await write('wiki/new.md', page('New', '# New\n'));
    await commitAt('Brain: capture sources/n.md', at(60));
    let logs = 0;
    const counting = {
      run: (d: string, args: string[]) => {
        if (args.includes('log')) logs++;
        return git.run(d, args);
      },
    };
    const first = await pagesAddedSince(counting, dir, at(0));
    first.add('wiki/other.md');
    expect([...(await pagesAddedSince(counting, dir, at(0)))]).toEqual([
      'wiki/new.md',
    ]);
    expect(logs).toBe(1);
    expect([...(await pagesAddedSince(counting, dir, at(120)))]).toEqual([]);
    expect(logs).toBe(2);
    await write('wiki/later.md', page('Later', '# Later\n'));
    await commitAt('Brain: capture sources/l.md', at(180));
    expect([...(await pagesAddedSince(counting, dir, at(0)))].sort()).toEqual([
      'wiki/later.md',
      'wiki/new.md',
    ]);
    expect(logs).toBe(3);
  });
});

describe('saveRecord', () => {
  it('commits the record alone', async () => {
    await write('wiki/d.md', 'by hand');
    await saveRecord(git, dir, (r) => ({ ...r, offered: ['wiki/x.md'] }));
    expect(await head()).toBe(ONTOLOGY_RECORD_MESSAGE);
    expect(await headFiles()).toEqual([RECORD_FILE]);
    expect((await readRecord(dir)).offered).toEqual(['wiki/x.md']);
  });
  it('puts the record back when its commit fails', async () => {
    await saveRecord(git, dir, (r) => ({ ...r, offered: ['wiki/x.md'] }));
    const before = await read(RECORD_FILE);
    const failing = {
      run: (d: string, args: string[]) =>
        args.includes('commit')
          ? Promise.reject(new Error('git broke'))
          : git.run(d, args),
    };
    await expect(
      saveRecord(failing, dir, (r) => ({ ...r, offered: [] })),
    ).rejects.toThrow('git broke');
    expect(await read(RECORD_FILE)).toBe(before);
  });
});
