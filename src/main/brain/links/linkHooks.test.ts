import { noCodexDeps } from '../../test-helpers/codex';
import { withSettings } from '../../test-helpers/writeGuard';
import { rulesIn } from '../../test-helpers/opencodeRules';
import { skillAsked } from '../../test-helpers/skillAsked';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrainJob } from '../../../shared/brain';
import { PAGE_LINKS_FILE, SAID_SO } from '../../../shared/pageLinks';
import { BRAIN_CHANGED, NO_ANSWER } from '../../../shared/projectRelations';
import { GitClient } from '../../services/GitClient';
import {
  jobSubject,
  LINK_ANSWERED_MESSAGE,
  LINK_REMOVED_MESSAGE,
  LINKS_ASKED_MESSAGE,
  LINKS_ENDED_MESSAGE,
  LINKS_NOTED_MESSAGE,
  LINKS_TAKEN_BACK_MESSAGE,
  parseJobSubject,
} from '../brainCommits';
import { BrainJobRunner, type BrainJobDeps } from '../jobs';
import { scaffoldBrain } from '../scaffold';
import { createLinkActions, RUNNING_ELSEWHERE } from './linkActions';
import { createLinkHooks } from './linkHooks';
import { readPageLinks, writePageLinks } from './record';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
const NOW = new Date('2026-12-22T12:00:00.000Z');
let dir: string;
let runners: BrainJobRunner[];

const API = 'wiki/shellie-repo-api.md';
const WEB = 'wiki/shellie-repo-web.md';
const repoPage = (name: string) =>
  `---\ntype: shellieRepository\ntitle: ${name}\nsummary: The ${name} service.\naddress: https://github.com/acme/${name}\nrole: work\n---\n# ${name}\n`;
const page = (title: string, body: string, extra = '') =>
  `---\ntitle: ${title}\nsummary: About ${title}.\nlast_updated: 2026-12-01${extra ? `\n${extra}` : ''}\n---\n# ${title}\n\n${body}\n`;

const write = async (rel: string, text: string) => {
  const abs = path.join(dir, ...rel.split('/'));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, text);
};
const read = (rel: string) =>
  fs.readFile(path.join(dir, ...rel.split('/')), 'utf8');
const head = async () =>
  (await git.run(dir, ['log', '-1', '--format=%s'])).trim();
const headFiles = async () =>
  (await git.run(dir, ['show', '--name-only', '--format=', 'HEAD']))
    .split('\n')
    .filter(Boolean)
    .sort();
const commitAll = async (message = 'pages') => {
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', message]);
};
// Without git's optional lock: `settled` asks this while the app commits, which must find the index free.
const status = async () =>
  (await git.run(dir, ['--no-optional-locks', 'status', '--porcelain'])).trim();
const commits = async () =>
  Number((await git.run(dir, ['rev-list', '--count', 'HEAD'])).trim());

/** Lines of a page's front matter that name repositories. */
const relationOf = (text: string) =>
  /^livesInRepository:.*$/m.exec(text)?.[0] ?? null;

beforeEach(async () => {
  dir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-links-')),
  );
  await scaffoldBrain(git, dir, 'Acme');
  await write(API, repoPage('api'));
  await write(WEB, repoPage('web'));
  await write(
    'wiki/orders.md',
    page('Orders', 'The orders API takes new orders over HTTP.'),
  );
  await write(
    'wiki/checkout.md',
    page('Checkout', 'The checkout page in the web shop calls the API.'),
  );
  await write('wiki/people.md', page('People', 'Ann and Bob run the team.'));
  await commitAll();
  runners = [];
});
afterEach(async () => {
  runners.forEach((r) => r.stop());
  // A failed job puts the folder back in the background: on Windows its git may still hold the folder a moment.
  await fs.rm(dir, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
});

const answer = (o: unknown) =>
  `Here is what I found.\n\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\``;
const GOOD = {
  links: [
    {
      page: 'wiki/orders.md',
      repository: API,
      reason: 'It describes the orders API.',
      quote: 'The orders API takes new orders',
    },
    {
      page: 'wiki/checkout.md',
      repository: WEB,
      reason: 'The checkout page is in the web shop.',
      quote: 'checkout page in the WEB   shop',
    },
  ],
  unsure: [
    {
      page: 'wiki/checkout.md',
      repository: API,
      reason: 'It calls the API, but is it about it?',
    },
  ],
};

type Agent = (input: string, call: number) => Promise<string>;

function setup(
  agent: Agent,
  over: Partial<BrainJobDeps> = {},
  batch?: { maxChars: number; maxPages: number },
) {
  let runner: BrainJobRunner;
  const changed: string[] = [];
  const hooks = createLinkHooks({
    git,
    brainDir: () => dir,
    runner: () => runner,
    changed: (id) => changed.push(id),
    now: () => NOW,
  });
  const calls: {
    args: string[];
    input: string;
    env?: Record<string, string>;
  }[] = [];
  const ended: BrainJob[] = [];
  const told: unknown[] = [];
  runner = new BrainJobRunner({
    platform: {
      claudeCommand: (_c, flags) => ({
        command: 'claude',
        args: flags ?? [],
        env: {},
      }),
      codexCommand: noCodexDeps.codexCommand,
      opencodeCommand: (_b, args) => ({
        command: 'opencode',
        args: args ?? [],
        env: {},
      }),
    },
    run: withSettings((async (cmd, o) => {
      const input = skillAsked(o.input);
      calls.push({ args: cmd.args, input, env: o.env });
      const result = await agent(input, calls.length);
      return JSON.stringify({
        type: 'result',
        subtype: 'success',
        result,
        session_id: 's1',
      });
    }) as BrainJobDeps['run']),
    env: () => ({}),
    usedToday: () => 0,
    cap: () => 500_000,
    brainDir: () => dir,
    model: () => 'sonnet',
    agent: () => 'claude',
    opencodeModel: () => null,
    ...noCodexDeps,
    ready: () => true,
    onChange: () => undefined,
    commit: async (_id, message, job) => {
      if (job.kind === 'link') return hooks.commit(job, message);
      throw new Error('not a link job');
    },
    beforeJob: async () => undefined,
    promptFor: (j) => hooks.promptFor(j),
    rights: (j) => hooks.rights(j),
    unattended: (j) => j.kind === 'link',
    discard: (id) => hooks.discard(id),
    afterJob: (j) => {
      ended.push(j);
      told.push(hooks.afterJob(j));
    },
    ...over,
  });
  runners.push(runner);
  const actions = createLinkActions({
    git,
    runner,
    now: () => NOW,
    newId: () => 'pass1',
    batch,
    installId: async () => 'me',
  });
  const start = () => actions.start('b1', dir);
  const done = (n: number) =>
    vi.waitFor(() => expect(ended).toHaveLength(n), { timeout: 30_000 });
  /** Waits until the pass's record no longer reads running, and that is committed. */
  const settled = () =>
    vi.waitFor(
      async () => {
        expect((await readPageLinks(dir)).passes[0]?.ended).not.toBe('running');
        expect(await status()).toBe('');
      },
      { timeout: 30_000 },
    );
  return {
    runner,
    hooks,
    actions,
    calls,
    ended,
    told,
    changed,
    start,
    done,
    settled,
  };
}

describe('a link pass with a stand-in agent', () => {
  it('Start writes the pass and queues one job per batch with only its pass and pages', async () => {
    const t = setup(async () => answer({ links: [], unsure: [] }));
    const r = await t.start();
    expect(r).toEqual({ pages: 3, batches: 1, repositories: 2 });
    const job = t.runner.jobs('b1').find((j) => j.kind === 'link');
    expect(JSON.parse(job!.input!)).toEqual({
      pass: 'pass1',
      pages: ['wiki/checkout.md', 'wiki/orders.md', 'wiki/people.md'],
    });
    expect(job?.byHand).toBe(true);
    const rec = await readPageLinks(dir);
    expect(rec.passes).toEqual([
      {
        id: 'pass1',
        at: NOW.toISOString(),
        repositories: [API, WEB],
        pages: ['wiki/checkout.md', 'wiki/orders.md', 'wiki/people.md'],
        linked: [],
        ended: 'running',
        undone: false,
        computer: 'me',
      },
    ]);
    await t.done(1);
  });

  it('runs on Haiku with no tools at all, its input over stdin: the repositories and the pages without front matter', async () => {
    const t = setup(async () => answer(GOOD), {
      model: (_id, work) => (work === 'connections' ? 'haiku' : 'opus'),
    });
    await t.start();
    await t.done(1);
    const args = t.calls[0].args;
    // One argument, so no empty one is lost on Windows; never the default tools.
    expect(args).toContain('--tools=');
    expect(args).not.toContain('--tools');
    expect(args[args.indexOf('--model') + 1]).toBe('haiku');
    expect(args).not.toContain('--add-dir');
    expect(t.ended[0].ranOn).toBe('haiku');
    const input = t.calls[0].input;
    expect(input.startsWith('/link {')).toBe(true);
    // Nothing of the input is on the command line.
    expect(args.join(' ')).not.toContain('orders');
    const sent = JSON.parse(input.slice('/link '.length)) as {
      repositories: unknown[];
      pages: { page: string; title: string; text: string }[];
    };
    expect(sent.repositories).toEqual([
      { page: API, name: 'api', line: 'The api service.', role: 'work' },
      { page: WEB, name: 'web', line: 'The web service.', role: 'work' },
    ]);
    expect(sent.pages[1]).toEqual({
      page: 'wiki/orders.md',
      title: 'Orders',
      text: '# Orders\n\nThe orders API takes new orders over HTTP.\n',
    });
  });

  it('cuts a page’s text at 6,000 characters', async () => {
    await write('wiki/long.md', page('Long', 'L'.repeat(9000)));
    await commitAll();
    const t = setup(async () => answer({ links: [], unsure: [] }));
    await t.start();
    await t.done(1);
    const sent = JSON.parse(t.calls[0].input.slice('/link '.length)) as {
      pages: { page: string; text: string }[];
    };
    expect(
      sent.pages.find((p) => p.page === 'wiki/long.md')?.text,
    ).toHaveLength(6000);
  });

  it('runs OpenCode with every permission denied: nothing read, edited, run or fetched', async () => {
    const t = setup(async () => answer(GOOD), { agent: () => 'opencode' });
    await t.start();
    await t.done(1);
    const p = rulesIn(t.calls[0].env?.OPENCODE_CONFIG_CONTENT);
    for (const k of [
      'read',
      'glob',
      'grep',
      'list',
      'webfetch',
      'task',
      'external_directory',
      'edit',
      'bash',
      '*',
    ])
      expect(p[k], k).toBe('deny');
    expect(p.edit).toBe('deny');
    expect(p.bash).toBe('deny');
    // Over stdin: which skill, and its argument without the command's name.
    expect(t.calls[0].input).toMatch(
      /^Load the `link` skill .* The argument is: \{/,
    );
  });

  it('a good answer writes the front matter and the record in one commit, the job’s own', async () => {
    const t = setup(async () => answer(GOOD));
    await t.start();
    const before = await commits();
    await t.done(1);
    expect(t.ended[0].status).toBe('done');
    expect(await commits()).toBe(before + 1);
    expect(await head()).toBe(jobSubject(t.ended[0]));
    expect(await head()).toBe(LINKS_NOTED_MESSAGE);
    // Never read back as a job: a clash (merge.ts, folder/losses.ts) never queues a link job again without its input.
    expect(parseJobSubject(await head())).toBeNull();
    expect(await headFiles()).toEqual([
      PAGE_LINKS_FILE,
      'wiki/checkout.md',
      'wiki/orders.md',
    ]);
    expect(await status()).toBe('');
    const orders = await read('wiki/orders.md');
    expect(relationOf(orders)).toBe(`livesInRepository: [${API}]`);
    // Only the key's line changed: last_updated and the body are as they were.
    expect(orders).toBe(
      page(
        'Orders',
        'The orders API takes new orders over HTTP.',
        `livesInRepository: [${API}]`,
      ),
    );
    const rec = await readPageLinks(dir);
    expect(rec.reasons['wiki/orders.md'][API]).toEqual({
      reason: 'It describes the orders API.',
      quote: 'The orders API takes new orders',
      at: NOW.toISOString(),
      pass: 'pass1',
    });
    expect(rec.answered.sort()).toEqual([
      'wiki/checkout.md',
      'wiki/orders.md',
      'wiki/people.md',
    ]);
    expect(rec.unsure).toEqual([
      {
        page: 'wiki/checkout.md',
        repository: API,
        reason: 'It calls the API, but is it about it?',
      },
    ]);
    expect(rec.passes[0]).toMatchObject({
      ended: 'done',
      linked: [
        { page: 'wiki/checkout.md', repository: WEB },
        { page: 'wiki/orders.md', repository: API },
      ],
    });
    // The answer is not kept: it may quote what the agent read.
    expect(t.ended[0].result).toBe('Connected 2 pages to the parts.');
    expect(t.told[0]).toEqual({
      action: 'batch',
      pages: 3,
      linked: 2,
      unsure: 1,
      other: 1,
      dropped: 0,
    });
    expect(t.changed).toContain('b1');
    const view = await t.actions.view('b1', dir, true);
    expect(view.last).toEqual({
      id: 'pass1',
      linked: 2,
      other: 1,
      unsure: 1,
      ended: 'done',
      canUndo: true,
      undone: false,
    });
    expect(view.running).toBeNull();
    expect(view.unsure).toEqual([
      {
        page: 'wiki/checkout.md',
        title: 'Checkout',
        repository: API,
        repositoryTitle: 'api',
        reason: 'It calls the API, but is it about it?',
      },
    ]);
    expect(view.reasons['wiki/orders.md']).toEqual({
      [API]: 'It describes the orders API.',
    });
  });

  it('drops an entry about a page outside the batch, a repository that is not one, the project page or a quote not on the page, and keeps the rest', async () => {
    await write(
      'wiki/shellie-project.md',
      '---\ntype: shellieProject\nname: Acme\n---\n# Acme\n',
    );
    await commitAll();
    const t = setup(async () =>
      answer({
        links: [
          ...GOOD.links,
          // Outside the batch.
          {
            page: 'wiki/elsewhere.md',
            repository: API,
            reason: 'x',
            quote: 'The orders API takes new orders',
          },
          // Not a repository page.
          {
            page: 'wiki/orders.md',
            repository: 'wiki/people.md',
            reason: 'x',
            quote: 'The orders API takes new orders',
          },
          // The project page.
          {
            page: 'wiki/people.md',
            repository: 'wiki/shellie-project.md',
            reason: 'x',
            quote: 'Ann and Bob run the team',
          },
          // A quote not on the page.
          {
            page: 'wiki/people.md',
            repository: API,
            reason: 'x',
            quote: 'Ann writes the orders API',
          },
          // Too short to prove anything.
          {
            page: 'wiki/people.md',
            repository: WEB,
            reason: 'x',
            quote: 'Ann',
          },
        ],
        unsure: [
          ...GOOD.unsure,
          { page: 'wiki/nowhere.md', repository: API, reason: 'x' },
          { page: 'wiki/people.md', repository: 'wiki/x.md', reason: 'x' },
        ],
      }),
    );
    await t.start();
    await t.done(1);
    expect(t.ended[0].status).toBe('done');
    expect(relationOf(await read('wiki/orders.md'))).toBe(
      `livesInRepository: [${API}]`,
    );
    expect(relationOf(await read('wiki/people.md'))).toBeNull();
    expect(await read('wiki/shellie-project.md')).not.toContain(
      'livesInRepository',
    );
    expect((await readPageLinks(dir)).unsure).toHaveLength(1);
    expect(t.told[0]).toMatchObject({ linked: 2, dropped: 7 });
  });

  it('refuses an answer that holds a secret anywhere, and keeps nothing of it', async () => {
    const TOKEN = 'ghp_' + 'a'.repeat(36);
    const t = setup(async () => `I saw ${TOKEN}.\n\n${answer(GOOD)}`);
    await t.start();
    await t.done(1);
    expect(t.ended[0].status).toBe('failed');
    expect(t.ended[0].error).toContain('looks like');
    expect(t.ended[0].result).toBeNull();
    expect(relationOf(await read('wiki/orders.md'))).toBeNull();
    await t.settled();
    const rec = await readPageLinks(dir);
    expect(rec.passes[0].ended).toBe('failed');
    expect(rec.answered).toEqual([]);
    expect(await head()).toBe(LINKS_ENDED_MESSAGE);
    expect(await status()).toBe('');
  });

  it('refuses an answer without its JSON', async () => {
    const t = setup(async () => 'I could not decide.');
    await t.start();
    await t.done(1);
    expect(t.ended[0].error).toBe(NO_ANSWER);
  });

  it('puts back a page changed during the run and refuses the answer', async () => {
    const t = setup(async () => {
      await write('wiki/orders.md', 'changed during the run\n');
      return answer(GOOD);
    });
    await t.start();
    await t.done(1);
    expect(t.ended[0].error).toBe(BRAIN_CHANGED);
    expect(await read('wiki/orders.md')).toContain('The orders API');
  });

  it('a page whose relation is one string gets a list that keeps it; a page whose front matter broke meanwhile is left alone and not answered', async () => {
    await write(
      'wiki/two.md',
      page('Two', 'The orders API and the web shop together.'),
    );
    await commitAll();
    const t = setup(async () => {
      // A person's edits while the agent thinks, committed (as a job's beforeJob or a sync would).
      await write(
        'wiki/two.md',
        page(
          'Two',
          'The orders API and the web shop together.',
          `livesInRepository: ${WEB}`,
        ),
      );
      await write(
        'wiki/people.md',
        '---\ntitle: [broken\n---\nAnn and Bob run the team.\n',
      );
      await commitAll('by hand');
      return answer({
        links: [
          {
            page: 'wiki/two.md',
            repository: API,
            reason: 'The orders API.',
            quote: 'The orders API and the web shop',
          },
          {
            page: 'wiki/people.md',
            repository: API,
            reason: 'x',
            quote: 'Ann and Bob run the team',
          },
        ],
        unsure: [],
      });
    });
    await t.start();
    await t.done(1);
    expect(t.ended[0].status).toBe('done');
    expect(relationOf(await read('wiki/two.md'))).toBe(
      `livesInRepository: [${WEB}, ${API}]`,
    );
    expect(await read('wiki/people.md')).toBe(
      '---\ntitle: [broken\n---\nAnn and Bob run the team.\n',
    );
    const rec = await readPageLinks(dir);
    expect(rec.answered).not.toContain('wiki/people.md');
    expect(rec.passes[0].linked).toEqual([
      { page: 'wiki/two.md', repository: API },
    ]);
  });

  it('a link already on the page is not the pass’s: Undo leaves it', async () => {
    const t = setup(async () => {
      await write(
        'wiki/orders.md',
        page(
          'Orders',
          'The orders API takes new orders over HTTP.',
          `livesInRepository: [${API}]`,
        ),
      );
      await commitAll('by hand');
      return answer(GOOD);
    });
    await t.start();
    await t.done(1);
    expect((await readPageLinks(dir)).passes[0].linked).toEqual([
      { page: 'wiki/checkout.md', repository: WEB },
    ]);
    await t.actions.undo('b1', dir, 'pass1');
    expect(relationOf(await read('wiki/orders.md'))).toBe(
      `livesInRepository: [${API}]`,
    );
  });

  it('Stop during the second of three batches: the first batch’s links stay, the rest go, the card says how far it got, Undo takes back what was written', async () => {
    // Three batches: six pages of 6,000 characters each, two to a batch with the limit given below.
    for (let i = 0; i < 6; i++)
      await write(
        `wiki/n${i}.md`,
        page(`N${i}`, `Note ${i} is about the orders API. ${'z'.repeat(9000)}`),
      );
    await fs.rm(path.join(dir, 'wiki/orders.md'));
    await fs.rm(path.join(dir, 'wiki/checkout.md'));
    await fs.rm(path.join(dir, 'wiki/people.md'));
    await commitAll();
    let release: (() => void) | null = null;
    const t = setup(
      async (input, call) => {
        const pages = (
          JSON.parse(input.slice('/link '.length)) as {
            pages: { page: string }[];
          }
        ).pages.map((p) => p.page);
        if (call === 2) await new Promise<void>((res) => (release = res));
        return answer({
          links: pages.map((p) => ({
            page: p,
            repository: API,
            reason: 'About the orders API.',
            quote: `${p.slice(5, 7).toUpperCase().replace('N', 'Note ')} is about the orders API`,
          })),
          unsure: [],
        });
      },
      {},
      { maxChars: 12_000, maxPages: 12 },
    );
    const r = await t.start();
    expect(r.batches).toBe(3);
    await vi.waitFor(() => expect(release).not.toBeNull(), {
      timeout: 30_000,
    });
    const view = await t.actions.view('b1', dir, true);
    expect(view.running).toEqual({ done: 2, total: 6 });
    expect(view.offer).toBeNull();
    await t.actions.stop('b1', dir);
    release!();
    await t.done(3);
    await t.settled();
    expect(t.ended.map((j) => j.status).sort()).toEqual([
      'done',
      'stopped',
      'stopped',
    ]);
    expect(t.calls).toHaveLength(2);
    expect(t.runner.jobs('b1').filter((j) => j.status === 'queued')).toEqual(
      [],
    );
    for (const i of [0, 1])
      expect(relationOf(await read(`wiki/n${i}.md`))).toBe(
        `livesInRepository: [${API}]`,
      );
    for (const i of [2, 3, 4, 5])
      expect(relationOf(await read(`wiki/n${i}.md`))).toBeNull();
    const after = await t.actions.view('b1', dir, true);
    expect(after.running).toBeNull();
    expect(after.last).toMatchObject({
      ended: 'stopped',
      linked: 2,
      canUndo: true,
    });
    // The pages it did not reach are offered again, though fewer than 10.
    expect(after.offer).toMatchObject({ pages: 4 });
    expect(await status()).toBe('');
    await t.actions.undo('b1', dir, 'pass1');
    for (const i of [0, 1])
      expect(relationOf(await read(`wiki/n${i}.md`))).toBeNull();
  });

  it('Undo after a hand edit takes out only what the pass added and leaves the rest as the person left it', async () => {
    const t = setup(async () => answer(GOOD));
    await t.start();
    await t.done(1);
    // The person adds a repository of their own and rewrites the body.
    const edited = page(
      'Orders',
      'Rewritten by hand.',
      `livesInRepository: [${API}, ${WEB}]`,
    );
    await write('wiki/orders.md', edited);
    await commitAll('by hand');
    await t.actions.undo('b1', dir, 'pass1');
    expect(await read('wiki/orders.md')).toBe(
      page('Orders', 'Rewritten by hand.', `livesInRepository: [${WEB}]`),
    );
    expect(relationOf(await read('wiki/checkout.md'))).toBeNull();
    expect(await head()).toBe(LINKS_TAKEN_BACK_MESSAGE);
    const rec = await readPageLinks(dir);
    expect(rec.reasons).toEqual({});
    expect(rec.passes[0].undone).toBe(true);
    // Its pages are not asked yet any more, and its open questions are gone.
    expect(rec.answered).toEqual([]);
    expect(rec.unsure).toEqual([]);
    const view = await t.actions.view('b1', dir, true);
    expect(view.last).toMatchObject({ canUndo: false, undone: true });
    // Twice is nothing more.
    await expect(t.actions.undo('b1', dir, 'pass1')).resolves.toBe(0);
  });

  it('Undo touches only the brain’s own wiki pages, whatever the record names', async () => {
    const t = setup(async () => answer(GOOD));
    await t.start();
    await t.done(1);
    const outsideName = `${path.basename(dir)}-outside.md`;
    const outside = path.join(dir, '..', outsideName);
    const text = page('Outside', 'Not a page.', `livesInRepository: [${API}]`);
    await fs.writeFile(outside, text);
    await write('notes.md', text);
    await commitAll('a note');
    try {
      const rec = await readPageLinks(dir);
      rec.passes[0].linked.push(
        { page: `../${outsideName}`, repository: API },
        { page: 'notes.md', repository: API },
        { page: 'wiki/../notes.md', repository: API },
      );
      await writePageLinks(dir, rec);
      await commitAll('a record a colleague changed');
      expect(await t.actions.undo('b1', dir, 'pass1')).toBe(2);
      expect(await fs.readFile(outside, 'utf8')).toBe(text);
      expect(await read('notes.md')).toBe(text);
      expect(relationOf(await read('wiki/orders.md'))).toBeNull();
      expect(await status()).toBe('');
    } finally {
      await fs.rm(outside, { force: true });
    }
  });

  it('Remove takes one link out and remembers it; a later pass never links the pair again', async () => {
    const t = setup(async () => answer(GOOD));
    await t.start();
    await t.done(1);
    await t.actions.remove('b1', dir, 'wiki/orders.md', API);
    expect(relationOf(await read('wiki/orders.md'))).toBeNull();
    expect(await head()).toBe(LINK_REMOVED_MESSAGE);
    const rec = await readPageLinks(dir);
    expect(rec.removed['wiki/orders.md']).toEqual([API]);
    expect(rec.reasons['wiki/orders.md']).toBeUndefined();
    await expect(
      t.actions.remove('b1', dir, 'wiki/nope.md', API),
    ).rejects.toThrow();
  });

  it('Answer yes links the pair with "You said so"; no remembers it; either takes the question away', async () => {
    const t = setup(async () => answer(GOOD));
    await t.start();
    await t.done(1);
    await t.actions.answer('b1', dir, 'wiki/checkout.md', API, true);
    expect(relationOf(await read('wiki/checkout.md'))).toBe(
      `livesInRepository: [${WEB}, ${API}]`,
    );
    expect(await head()).toBe(LINK_ANSWERED_MESSAGE);
    let rec = await readPageLinks(dir);
    expect(rec.reasons['wiki/checkout.md'][API]).toMatchObject({
      reason: SAID_SO,
      pass: null,
    });
    expect(rec.unsure).toEqual([]);
    // A question that is no longer there.
    await expect(
      t.actions.answer('b1', dir, 'wiki/checkout.md', API, false),
    ).rejects.toThrow('answered already');
    // No: into removed.
    rec.unsure.push({
      page: 'wiki/people.md',
      repository: WEB,
      reason: 'Maybe.',
    });
    await fs.writeFile(path.join(dir, PAGE_LINKS_FILE), JSON.stringify(rec));
    await commitAll('test');
    // A "part" that is no repository page is never linked, even when the record asks about it.
    rec.unsure.push({
      page: 'wiki/people.md',
      repository: 'wiki/shellie-repo-fake.md',
      reason: 'x',
    });
    await write(PAGE_LINKS_FILE, JSON.stringify(rec));
    await write('wiki/shellie-repo-fake.md', page('Fake', 'Not a repository.'));
    await commitAll('test');
    await expect(
      t.actions.answer(
        'b1',
        dir,
        'wiki/people.md',
        'wiki/shellie-repo-fake.md',
        true,
      ),
    ).rejects.toThrow('not in this brain');
    await t.actions.answer('b1', dir, 'wiki/people.md', WEB, false);
    rec = await readPageLinks(dir);
    expect(rec.removed['wiki/people.md']).toEqual([WEB]);
    expect(rec.unsure.map((u) => u.repository)).toEqual([
      'wiki/shellie-repo-fake.md',
    ]);
    expect(relationOf(await read('wiki/people.md'))).toBeNull();
  });

  it('an older app that rewrites page-links.json loses only reasons: the links on the pages stay', async () => {
    const t = setup(async () => answer(GOOD));
    await t.start();
    await t.done(1);
    await fs.writeFile(path.join(dir, PAGE_LINKS_FILE), '{}\n');
    await commitAll('older app');
    const view = await t.actions.view('b1', dir, true);
    expect(view.reasons).toEqual({});
    expect(relationOf(await read('wiki/orders.md'))).toBe(
      `livesInRepository: [${API}]`,
    );
    // The linked pages are not asked about again (they have the relation); the page the lost record answered is.
    expect(view.offer).toMatchObject({ pages: 1 });
  });

  it('refuses a second Start while a pass waits or runs, and one with nothing to ask', async () => {
    let release: (() => void) | null = null;
    const t = setup(async () => {
      await new Promise<void>((res) => (release = res));
      return answer({ links: [], unsure: [] });
    });
    await t.start();
    await expect(t.start()).rejects.toThrow(
      'Shellie is already connecting your pages to the parts.',
    );
    await vi.waitFor(() => expect(release).not.toBeNull(), {
      timeout: 30_000,
    });
    release!();
    await t.done(1);
    await expect(t.start()).rejects.toThrow(
      'Every page has been looked at already.',
    );
  });

  it('keeps the batch when a person edits a page outside it during the run, and leaves their edit as it is', async () => {
    const t = setup(async () => {
      await write('wiki/elsewhere.md', 'A person’s new page.\n');
      await write('wiki/shellie-repo-api.md', repoPage('api') + 'More.\n');
      return answer(GOOD);
    });
    await t.start();
    await t.done(1);
    expect(t.ended[0].status).toBe('done');
    expect(relationOf(await read('wiki/orders.md'))).toBe(
      `livesInRepository: [${API}]`,
    );
    expect(await read('wiki/elsewhere.md')).toBe('A person’s new page.\n');
    expect(await status()).toContain('wiki/elsewhere.md');
    expect(await status()).toContain('wiki/shellie-repo-api.md');
  });

  it('a pass started on this computer names it; another computer’s recent pass runs there, an old one was abandoned', async () => {
    const t = setup(async () => answer({ links: [], unsure: [] }));
    const other = (at: string) =>
      JSON.stringify({
        passes: [
          {
            id: 'theirs',
            at,
            repositories: [API],
            pages: ['wiki/orders.md'],
            linked: [],
            ended: 'running',
            computer: 'their-computer',
          },
        ],
      });
    // Started an hour ago on a colleague's computer: running there.
    await write(PAGE_LINKS_FILE, other('2026-12-22T11:00:00.000Z'));
    await commitAll();
    let view = await t.actions.view('b1', dir, true);
    expect(view.runningElsewhere).toBe(true);
    expect(view.running).toBeNull();
    expect(view.offer).toBeNull();
    await expect(t.start()).rejects.toThrow(RUNNING_ELSEWHERE);
    await expect(t.actions.undo('b1', dir, 'theirs')).rejects.toThrow(
      RUNNING_ELSEWHERE,
    );
    expect(await t.actions.stop('b1', dir)).toBeNull();
    // Started three hours ago: abandoned, so this computer may start.
    await write(PAGE_LINKS_FILE, other('2026-12-22T09:00:00.000Z'));
    await commitAll();
    view = await t.actions.view('b1', dir, true);
    expect(view.runningElsewhere).toBe(false);
    expect(view.offer).not.toBeNull();
    await t.start();
    const rec = await readPageLinks(dir);
    expect(rec.passes.map((p) => [p.id, p.ended, p.computer])).toEqual([
      ['theirs', 'stopped', 'their-computer'],
      ['pass1', 'running', 'me'],
    ]);
    await t.done(1);
  });

  it('a pass a quit left running reads as stopped, and Start begins a new one', async () => {
    const t = setup(async () => answer({ links: [], unsure: [] }));
    await write(
      PAGE_LINKS_FILE,
      JSON.stringify({
        passes: [
          {
            id: 'old',
            at: '2026-12-21T10:00:00.000Z',
            repositories: [API],
            pages: ['wiki/orders.md'],
            linked: [],
            ended: 'running',
          },
        ],
      }),
    );
    await commitAll();
    const view = await t.actions.view('b1', dir, true);
    expect(view.running).toBeNull();
    expect(view.last).toMatchObject({ id: 'old', ended: 'stopped' });
    await t.start();
    const rec = await readPageLinks(dir);
    expect(rec.passes.map((p) => [p.id, p.ended])).toEqual([
      ['old', 'stopped'],
      ['pass1', 'running'],
    ]);
    expect(await head()).toBe(LINKS_ASKED_MESSAGE);
    await t.done(1);
  });

  it('never runs without its own rights', async () => {
    const t = setup(async () => answer(GOOD), { rights: () => undefined });
    await t.start();
    await t.done(1);
    expect(t.calls).toHaveLength(0);
    expect(t.ended[0].status).toBe('failed');
  });
});

it('Shellie’s own link commits are never read as a job to run again', () => {
  for (const s of [
    LINKS_ASKED_MESSAGE,
    LINKS_ENDED_MESSAGE,
    LINKS_NOTED_MESSAGE,
    LINKS_TAKEN_BACK_MESSAGE,
    LINK_REMOVED_MESSAGE,
    LINK_ANSWERED_MESSAGE,
  ])
    expect(parseJobSubject(s), s).toBeNull();
});
