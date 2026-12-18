import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BotPage } from '../../../shared/bots';
import { PR_GENRE, prKey, renderPrFinding } from '../../../shared/botPr';
import type {
  BotPr,
  BotPrStatus,
  BotPrVersion,
} from '../../../shared/botTracker';
import { GitClient } from '../../services/GitClient';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { BotStore } from '../BotStore';
import { changedLines, inChange } from './diff';
import {
  forgivePr,
  lookPrs,
  newFindings,
  postPrTry,
  prItem,
  tryPr,
  type PrDeps,
  type PrSeen,
} from './pr';
import { toItemDetails } from '../../trackers/azure/details';
import { azurePrLock } from '../../trackers/azure/prLock';
import { preparePr } from './prepare';
import { checkPrReport } from './report';

const reviewer: BotPage = {
  id: 'pr-reviewer',
  name: 'Pull request reviewer',
  kind: 'custom',
  since: '2026-12-06T00:00:00.000Z',
  job: 'Look for mistakes.',
  blocks: {
    starts: 'pull-request',
    reads: ['pull-requests', 'repos', 'brain', 'work-items'],
    writes: ['pr-comment'],
    tags: [],
    creature: 'crab',
  },
};
const NOW = Date.parse('2026-12-06T12:00:00Z');

let data: string;
let repo: string;
let brain: string;
let store: BotStore;
let head: string;
let prs: BotPr[];
let versions: BotPrVersion[];
let statuses: BotPrStatus[];
let threads: {
  id: number;
  text: string;
  file: string | null;
  line?: number | null;
  body: unknown;
}[];
let nextId: number;
let said: unknown;
let prompts: string[];
let stop: AbortController;
/** Runs when the agent is called: a moment in the middle of a run. */
let during: () => void | Promise<void>;

const pr = (over: Partial<BotPr> = {}): BotPr => ({
  id: 9,
  repo: 'api',
  repoId: 'r1',
  keyRepo: null,
  title: 'Retry uploads',
  description: 'Retries three times.',
  author: 'Anna Peeters',
  source: 'feature/retry',
  target: 'main',
  isDraft: false,
  createdAt: '2026-12-06T10:00:00Z',
  head: null,
  url: 'https://ado.example/pr/9',
  ...over,
});

const deps = (person = 'Ada', over: Partial<PrDeps> = {}): PrDeps => {
  let n = 0;
  return {
    tracker: {
      pulls: {
        open: async () => prs,
        versions: async () => versions,
        workItems: async () => [{ repo: null, id: 12 }],
        threadTexts: async () =>
          threads.map((t) => ({
            id: t.id,
            text: t.text,
            file: t.file,
            line: t.line ?? null,
          })),
        addThread: async (_p, _r, _id, t) => {
          const id = (nextId += 1);
          threads.push({
            id,
            text: t.content,
            file: t.at?.file ?? null,
            line: t.at?.line ?? null,
            body: t,
          });
          return id;
        },
      },
      items: {
        details: async (id) =>
          toItemDetails({
            url: `https://ado.example/items/${id}`,
            fields: { 'System.Title': 'Uploads fail sometimes' },
            links: [],
            comments: [],
          }),
      },
      // The Azure DevOps lock over the statuses this test keeps.
      marks: azurePrLock({
        botPrStatuses: async () => statuses.map((s) => ({ ...s })),
        addPrStatus: async (_p, _r, _id, s) => {
          const id = (nextId += 1);
          statuses.push({
            id,
            genre: s.genre,
            name: s.name,
            state: s.state,
            description: s.description,
            version: s.version,
            createdAt: new Date(NOW).toISOString(),
          });
          return id;
        },
        deletePrStatus: async (_p, _r, _id, statusId) => {
          statuses = statuses.filter((s) => s.id !== statusId);
        },
      }),
    },
    store,
    clone: async (name) => (name === 'api' ? repo : null),
    prepare: (o) =>
      preparePr(
        { git: new GitClient() },
        { root: path.join(data, person, 'pr'), brainDir: brain, ...o },
      ),
    call: async (o) => {
      prompts.push(o.prompt);
      await during();
      if (o.signal.aborted) throw new Error('stopped');
      fs.writeFileSync(path.join(o.out, 'report.json'), JSON.stringify(said));
      return { sessionId: 's1', others: [] };
    },
    usage: () => ({ tokens: 900, eur: 0.01 }),
    wait: async () => undefined,
    random: () => 0,
    now: () => NOW + (n += 1000),
    newId: () => `${person}-${(n += 1)}`,
    claimToken: () => 'ab12cd',
    person,
    ...over,
  };
};
const job = (over: object = {}) => ({
  project: 'c1',
  place: 'Shellie',
  bot: reviewer,
  itemId: prKey(9),
  repo: null,
  model: 'claude-code:haiku',
  signal: stop.signal,
  ...over,
});
const marks = () =>
  statuses
    .filter((s) => s.genre === PR_GENRE)
    .map((s) => `${s.version}:${s.description}`);

beforeEach(async () => {
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-prbot-')),
  );
  repo = makeRepo('api');
  commitFile(
    repo,
    'upload.ts',
    ['export function upload() {', '  return send();', '}', ''].join('\n'),
  );
  addOrigin(repo);
  git(repo, 'checkout', '-q', '-b', 'feature/retry');
  commitFile(
    repo,
    'upload.ts',
    [
      'export function upload() {',
      '  while (true) {',
      '    if (send()) return;',
      '  }',
      '}',
      '',
    ].join('\n'),
    'retry',
  );
  git(repo, 'push', '-q', 'origin', 'feature/retry');
  head = git(repo, 'rev-parse', 'HEAD').trim();
  // The colleague is on main: their checkout is never moved.
  git(repo, 'checkout', '-q', 'main');
  brain = makeRepo('brain');
  fs.mkdirSync(path.join(brain, 'wiki'));
  fs.writeFileSync(path.join(brain, 'index.md'), '# Brain\n');
  fs.writeFileSync(path.join(brain, 'wiki', 'retry.md'), '# Retry\n\nThree.\n');
  fs.mkdirSync(path.join(brain, 'ontology'));
  fs.writeFileSync(
    path.join(brain, 'ontology', 'core.yaml'),
    `module: core\nversion: 1\ntypes:\n  doc: { kind: page, description: A page., file: retry* }\nrelations:\n  about: { from: any, to: any }\n`,
  );
  store = new BotStore(data);
  await store.load();
  prs = [pr()];
  versions = [{ id: 1, createdAt: '2026-12-06T10:00:00Z', head, base: null }];
  statuses = [];
  threads = [];
  nextId = 0;
  prompts = [];
  stop = new AbortController();
  during = () => undefined;
  said = {
    summary: 'The retry never ends.',
    findings: [
      {
        file: 'upload.ts',
        line: 2,
        says: 'This loops forever when send fails.',
      },
      { file: 'repos/api/upload.ts', line: 3, says: 'No wait between tries.' },
      { file: 'upload.ts', line: 400, says: 'Not a line of the change.' },
      { file: 'README.md', line: 1, says: 'Not a file of the change.' },
    ],
  };
});
afterEach(() => {
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 });
  cleanupTempRepos();
});

describe('the lines of a change', () => {
  it('are the new side of every hunk', () => {
    const lines = changedLines(
      [
        'diff --git a/a.ts b/a.ts',
        '--- a/a.ts',
        '+++ b/a.ts',
        '@@ -1,3 +1,5 @@',
        ' x',
        '+one',
        '+two',
        ' y',
        ' z',
        '@@ -20 +22 @@ fn',
        '-y',
        '+z',
        'diff --git a/gone.ts b/gone.ts',
        '--- a/gone.ts',
        '+++ /dev/null',
        '@@ -1,2 +0,0 @@',
        '-a',
        '-b',
        'diff --git a/new file.ts b/new file.ts',
        '--- /dev/null',
        '+++ b/new file.ts',
        '@@ -0,0 +1,2 @@',
        '+a',
        '+b',
      ].join('\n'),
    );
    expect([...lines]).toEqual([
      [
        'a.ts',
        [
          [1, 5],
          [22, 22],
        ],
      ],
      ['new file.ts', [[1, 2]]],
    ]);
    expect(inChange(lines, 'a.ts', 5)).toBe(true);
    expect(inChange(lines, 'a.ts', 6)).toBe(false);
    expect(inChange(lines, 'gone.ts', 1)).toBe(false);
  });
});

describe('a line of a file that looks like a header', () => {
  it('names no file and opens no hunk', () => {
    const lines = changedLines(
      [
        'diff --git a/notes.md b/notes.md',
        '--- a/notes.md',
        '+++ b/notes.md',
        '@@ -1,2 +1,5 @@',
        ' one',
        '+++ b/src/secret.ts',
        '+@@ -1,1 +17,5 @@',
        '+diff --git a/x b/x',
        ' two',
        '\\ No newline at end of file',
      ].join('\n'),
    );
    expect([...lines]).toEqual([['notes.md', [[1, 5]]]]);
  });
});

describe('a pull request bot’s report', () => {
  const world = {
    inChange: (f: string, l: number) => f === 'a.ts' && l < 5,
    repo: 'api',
  };
  it('keeps what is on the change, once, and at most ten', () => {
    expect(checkPrReport({ nothing: true }, world)).toEqual({ nothing: true });
    expect(checkPrReport({ findings: [] }, world)).toEqual({
      failed: 'no summary',
    });
    expect(checkPrReport('x', world)).toEqual({ failed: 'no report' });
    const r = checkPrReport(
      {
        summary: ' Fine. ',
        findings: [
          { file: '/a.ts', line: 1, says: 'One.' },
          { file: 'a.ts', line: 1, says: 'Again.' },
          { file: 'repos\\api\\a.ts', line: 2, says: 'Two.' },
          { file: 'a.ts', line: 9, says: 'Off.' },
          { file: 'a.ts', line: 1.5, says: 'Half.' },
          { file: 'a.ts', line: 3 },
          'x',
        ],
      },
      world,
    );
    expect(r).toEqual({
      nothing: false,
      summary: 'Fine.',
      findings: [
        { file: 'a.ts', line: 1, says: 'One.' },
        { file: 'a.ts', line: 2, says: 'Two.' },
      ],
      dropped: 5,
    });
    const many = checkPrReport(
      {
        summary: 'Many.',
        findings: Array.from({ length: 14 }, () => ({
          file: 'a.ts',
          line: 1,
          says: 'x',
        })).map((f, i) => ({
          ...f,
          line: (i % 4) + 1,
          file: i < 4 ? 'a.ts' : 'a.ts',
        })),
      },
      world,
    );
    expect('findings' in many && many.findings.length).toBe(4);
  });
});

describe('looking for pull requests', () => {
  const look = (over: object = {}) =>
    lookPrs(deps(), {
      place: 'Shellie',
      bot: reviewer,
      skip: [],
      ...over,
    });
  const status = (description: string, over: Partial<BotPrStatus> = {}) => ({
    id: (nextId += 1),
    genre: PR_GENRE,
    name: 'pr-reviewer',
    state: 'pending',
    description,
    version: 1,
    createdAt: new Date(NOW).toISOString(),
    ...over,
  });

  it('takes an open pull request whose newest version is the bot’s to read', async () => {
    expect(await look()).toEqual([{ itemId: prKey(9), takeOver: false }]);
  });

  it('leaves what is done, held, failed too often, older than the bot, or in a repository this computer has not', async () => {
    statuses = [status('checked · Bo’s computer', { state: 'succeeded' })];
    expect(await look()).toEqual([]);
    statuses = [status('checking 123456 · Bo’s computer')];
    expect(await look()).toEqual([]);
    // A claim nobody finished in half an hour is nobody's.
    statuses = [
      status('checking 123456 · Bo’s computer', {
        createdAt: new Date(NOW - 31 * 60_000).toISOString(),
      }),
    ];
    expect(await look()).toHaveLength(1);
    statuses = [status('failed'), status('failed'), status('failed')];
    expect(await look()).toEqual([]);
    statuses = [status('failed'), status('failed')];
    expect(await look()).toHaveLength(1);
    // Another bot's mark, and this bot's mark on an earlier version, say nothing.
    statuses = [
      status('checked', { name: 'other-bot' }),
      status('checked', { version: 0 }),
    ];
    expect(await look()).toHaveLength(1);
    statuses = [];
    expect(await look({ skip: [String(prKey(9))] })).toEqual([]);
    versions = [{ ...versions[0], createdAt: '2026-12-05T10:00:00Z' }];
    expect(await look()).toEqual([]);
    versions = [{ ...versions[0], createdAt: '2026-12-06T10:00:00Z' }];
    prs = [pr({ repo: 'web' })];
    expect(await look()).toEqual([]);
  });

  /** The look's deps with the calls to versions and statuses counted. */
  const counted = () => {
    const n = { versions: 0, statuses: 0 };
    const d = deps();
    const { pulls, marks } = d.tracker;
    d.tracker = {
      ...d.tracker,
      pulls: {
        ...pulls,
        versions: (...a) => ((n.versions += 1), pulls.versions(...a)),
      },
      marks: {
        ...marks,
        prMarks: (...a) => ((n.statuses += 1), marks.prMarks(...a)),
      },
    };
    return { d, n };
  };

  it('does not ask for the statuses of a version still too fresh to read', async () => {
    const { d, n } = counted();
    versions = [
      { ...versions[0], createdAt: new Date(NOW - 2 * 60_000).toISOString() },
    ];
    expect(
      await lookPrs(d, { place: 'Shellie', bot: reviewer, skip: [] }),
    ).toEqual([]);
    expect(n.statuses).toBe(0);
  });

  it('asks for the versions again only when the head moved', async () => {
    const { d, n } = counted();
    const seen: PrSeen = new Map();
    const o = { place: 'Shellie', bot: reviewer, skip: [], seen };
    prs = [pr({ head })];
    expect(await lookPrs(d, o)).toHaveLength(1);
    expect(await lookPrs(d, o)).toHaveLength(1);
    expect(n.versions).toBe(1);
    // Statuses change without a push: still asked each time.
    expect(n.statuses).toBe(2);
    statuses = [
      {
        id: 50,
        genre: PR_GENRE,
        name: 'pr-reviewer',
        state: 'succeeded',
        description: 'checked · Bo’s computer',
        version: 1,
        createdAt: new Date(NOW).toISOString(),
      },
    ];
    expect(await lookPrs(d, o)).toEqual([]);
    prs = [pr({ head: 'b'.repeat(40) })];
    // Pushed to, but the version is not listed yet: nothing is kept, the next look asks again.
    expect(await lookPrs(d, o)).toEqual([]);
    expect(seen.has(String(prKey(9)))).toBe(false);
    versions = [...versions, { ...versions[0], id: 2, head: 'b'.repeat(40) }];
    expect(await lookPrs(d, o)).toHaveLength(1);
    expect(await lookPrs(d, o)).toHaveLength(1);
    expect(n.versions).toBe(3);
    expect(seen.get(String(prKey(9)))).toMatchObject({
      head: 'b'.repeat(40),
      version: { id: 2 },
    });
    // A pull request no longer open is forgotten.
    prs = [];
    await lookPrs(d, o);
    expect(seen.size).toBe(0);
  });

  it('asks for the versions each time when the head is not known', async () => {
    const { d, n } = counted();
    const o = {
      place: 'Shellie',
      bot: reviewer,
      skip: [],
      seen: new Map() as PrSeen,
    };
    prs = [pr({ head: null })];
    await lookPrs(d, o);
    await lookPrs(d, o);
    expect(n.versions).toBe(2);
  });
});

describe('a run on a pull request', () => {
  it('posts a summary and a comment per line of the change, and marks the version', async () => {
    const r = await prItem(deps(), job());
    expect(r.outcome).toBe('posted');
    expect(threads.map((t) => [t.file, t.text])).toEqual([
      [
        'upload.ts',
        'This loops forever when send fails.\n\nPull request reviewer, by Shellie',
      ],
      [
        'upload.ts',
        'No wait between tries.\n\nPull request reviewer, by Shellie',
      ],
      [
        null,
        'The retry never ends.\n\n2 comments on lines of the change.\n\nPull request reviewer, by Shellie · ran on Ada’s computer · version 1',
      ],
    ]);
    expect(threads[2].body).toMatchObject({ closed: true });
    expect(threads[0].body).toMatchObject({
      closed: false,
      at: { file: 'upload.ts', line: 2, version: 1 },
    });
    expect(marks()).toEqual(['1:checked · Ada’s computer']);
    const run = store.runs('c1')[0];
    expect(run).toMatchObject({
      outcome: 'posted',
      posted: true,
      botId: 'pr-reviewer',
      itemId: prKey(9),
      itemTitle: 'Retry uploads',
      tokens: 900,
      custom: { nothing: false, tags: [] },
      pr: {
        id: 9,
        repo: 'api',
        version: 1,
        findings: [{ line: 2 }, { line: 3 }],
      },
    });
    expect(run.notes).toEqual([
      '2 comments were left out: on a line the change does not have, or more than a bot may leave',
    ]);
    // The agent got the change, the code as the pull request has it, the brain and the linked item.
    const work = path.join(data, 'Ada', 'pr', 'work');
    expect(fs.readFileSync(path.join(work, 'change.diff'), 'utf8')).toContain(
      '+  while (true) {',
    );
    expect(
      fs.readFileSync(path.join(work, 'repos', 'api', 'upload.ts'), 'utf8'),
    ).toContain('while (true)');
    expect(fs.existsSync(path.join(work, 'brain', 'wiki', 'retry.md'))).toBe(
      true,
    );
    expect(
      fs.existsSync(path.join(work, 'brain', 'ontology', 'core.yaml')),
    ).toBe(true);
    expect(
      fs.readFileSync(path.join(work, 'brain', 'related.md'), 'utf8'),
    ).toContain('brain/wiki/retry.md');
    expect(prompts[0]).toContain('`brain/related.md`');
    expect(prompts[0]).toContain('`brain/ontology/`');
    expect(
      fs.readFileSync(path.join(work, 'items', '12.md'), 'utf8'),
    ).toContain('Uploads fail sometimes');
    expect(
      fs.readFileSync(path.join(work, 'pull-request.md'), 'utf8'),
    ).toContain('From branch `feature/retry` into `main`');
    expect(prompts[0]).toContain('`repos/api`');
    expect(prompts[0]).toContain('`items/12.md`');
    // The colleague's own checkout stayed where it was.
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main');
  });

  it('gives a bot only what it reads', async () => {
    const plain = {
      ...reviewer,
      blocks: { ...reviewer.blocks!, reads: ['pull-requests' as const] },
    };
    await prItem(deps(), job({ bot: plain }));
    const work = path.join(data, 'Ada', 'pr', 'work');
    expect(fs.readdirSync(work).sort()).toEqual([
      'change.diff',
      'pull-request.md',
      'repos',
    ]);
    expect(fs.readdirSync(path.join(work, 'repos'))).toEqual([]);
    expect(prompts[0]).not.toContain('brain/');
    expect(prompts[0]).not.toContain('repos/');
  });

  it('of two computers at once, one posts', async () => {
    const [a, b] = await Promise.all([
      prItem(deps('Ada'), job()),
      prItem(deps('Bo'), job()),
    ]);
    expect([a.outcome, b.outcome].sort()).toEqual(['lost-claim', 'posted']);
    expect(threads).toHaveLength(3);
    expect(marks()).toHaveLength(1);
  });

  it('with nothing to say posts nothing and marks the version', async () => {
    said = { nothing: true };
    expect((await prItem(deps(), job())).outcome).toBe('posted');
    expect(threads).toEqual([]);
    expect(marks()).toEqual(['1:checked · Ada’s computer']);
    expect(store.runs('c1')[0]).toMatchObject({
      comment: null,
      custom: { nothing: true },
    });
  });

  it('posts no second summary of a version', async () => {
    during = () => {
      threads.push({
        id: 99,
        text: 'Earlier.\n\nPull request reviewer, by Shellie · ran on Bo’s computer · version 1',
        file: null,
        body: null,
      });
    };
    expect((await prItem(deps(), job())).outcome).toBe('posted');
    expect(threads).toHaveLength(1);
    expect(marks()).toEqual(['1:checked · Ada’s computer']);
    expect(store.runs('c1')[0].notes.at(-1)).toContain('already there');
  });

  it('a version whose commits cannot be fetched fails as the version’s own, three times at most', async () => {
    versions = [{ ...versions[0], head: 'f'.repeat(40) }];
    for (let i = 0; i < 3; i += 1) {
      const r = await prItem(deps(), job());
      expect(r).toMatchObject({ outcome: 'failed', kind: 'item' });
    }
    expect(marks()).toEqual(['1:failed', '1:failed', '1:failed']);
    expect((await prItem(deps(), job())).outcome).toBe('lost-claim');
    expect(
      await lookPrs(deps(), { place: 'Shellie', bot: reviewer, skip: [] }),
    ).toEqual([]);
  });

  it('a report that is none fails the same way; a stop gives the claim back', async () => {
    said = { findings: [] };
    expect(await prItem(deps(), job())).toMatchObject({
      outcome: 'failed',
      kind: 'item',
      reason: 'The bot handed back no summary',
    });
    expect(marks()).toEqual(['1:failed']);
    statuses = [];
    during = () => stop.abort();
    expect((await prItem(deps(), job())).outcome).toBe('stopped');
    expect(marks()).toEqual([]);
    expect(threads).toEqual([]);
  });

  it('a post that broke off halfway is finished by the next run, each comment once', async () => {
    let calls = 0;
    const breaking = deps('Ada');
    const add = breaking.tracker.pulls.addThread;
    breaking.tracker.pulls.addThread = async (...a) => {
      if ((calls += 1) === 2) throw new Error('503');
      return add(...a);
    };
    expect(await prItem(breaking, job())).toMatchObject({
      outcome: 'failed',
      kind: 'setup',
    });
    // One comment on a line is up; no summary, no mark, no claim.
    expect(threads.map((t) => t.file)).toEqual(['upload.ts']);
    expect(marks()).toEqual([]);
    expect((await prItem(deps('Bo'), job())).outcome).toBe('posted');
    expect(threads.map((t) => t.file)).toEqual([
      'upload.ts',
      'upload.ts',
      null,
    ]);
    expect(new Set(threads.map((t) => t.text)).size).toBe(3);
    expect(marks()).toEqual(['1:checked · Bo’s computer']);
  });

  it('a fetch this computer’s git refused is the setup’s fault, and marks nothing on the pull request', async () => {
    versions = [{ ...versions[0], head: 'f'.repeat(40) }];
    const d = deps('Ada', {
      prepare: (o) =>
        preparePr(
          {
            git: {
              run: (...a) => new GitClient().run(...a),
              fetch: async () => {
                throw new Error('git fetch timed out after 30 s');
              },
            },
          },
          { root: path.join(data, 'Ada', 'pr'), brainDir: brain, ...o },
        ),
    });
    expect(await prItem(d, job())).toMatchObject({
      outcome: 'failed',
      kind: 'setup',
      reason: expect.stringContaining('could not be fetched'),
    });
    expect(marks()).toEqual([]);
  });

  it('a branch named like a git option is never handed to git', async () => {
    const fetched: string[] = [];
    prs = [pr({ source: '--upload-pack=x' })];
    const d = deps('Ada', {
      prepare: (o) =>
        preparePr(
          {
            git: {
              run: (...a) => new GitClient().run(...a),
              fetch: async (_cwd, ref) => {
                fetched.push(ref);
                return true as never;
              },
            },
          },
          { root: path.join(data, 'Ada', 'pr'), brainDir: brain, ...o },
        ),
    });
    await prItem(d, job());
    expect(fetched).toEqual(['origin/main']);
  });

  it('a version left after three failures is given back', async () => {
    versions = [{ ...versions[0], head: 'f'.repeat(40) }];
    for (let i = 0; i < 3; i += 1) await prItem(deps(), job());
    expect(store.skippedItems('c1', 3_600_000)).toEqual([String(prKey(9))]);
    versions = [{ ...versions[0], head }];
    const tried = await tryPr(deps(), job());
    expect(
      await postPrTry(deps(), {
        project: 'c1',
        place: 'Shellie',
        runId: tried.runId!,
        bot: reviewer,
      }),
    ).toEqual({
      ok: false,
      reason:
        'This version failed three times and is left alone; give it back on its run’s page first',
    });
    await forgivePr(deps(), {
      place: 'Shellie',
      itemId: prKey(9),
      repo: null,
      botId: 'pr-reviewer',
    });
    expect(marks()).toEqual([]);
    expect((await prItem(deps(), job())).outcome).toBe('posted');
    expect(store.skippedItems('c1', 3_600_000)).toEqual([]);
  });

  it('a pull request that closed meanwhile is nobody’s', async () => {
    prs = [];
    expect(await prItem(deps(), job())).toEqual({
      outcome: 'lost-claim',
      runId: null,
    });
  });
});

describe('a try on a pull request', () => {
  it('posts nothing, and can be posted while the version stands', async () => {
    const d = deps();
    const r = await tryPr(d, job());
    expect(r.outcome).toBe('tried');
    expect(threads).toEqual([]);
    expect(marks()).toEqual([]);
    const run = store.run('c1', r.runId!)!;
    expect(run).toMatchObject({
      outcome: 'tried',
      posted: false,
      comment: expect.stringContaining('The retry never ends.'),
      pr: { id: 9, version: 1 },
    });
    const about = {
      project: 'c1',
      place: 'Shellie',
      runId: run.id,
      bot: reviewer,
    };
    expect(await postPrTry(d, about)).toEqual({ ok: true });
    expect(threads).toHaveLength(3);
    expect(marks()).toEqual(['1:checked · Ada’s computer']);
    expect(store.run('c1', run.id)).toMatchObject({
      outcome: 'posted',
      posted: true,
    });
    expect(await postPrTry(d, about)).toEqual({
      ok: false,
      reason: 'There is nothing to post',
    });
  });

  it('is not posted after new commits, nor when it was a draft’s', async () => {
    const d = deps();
    const r = await tryPr(d, job());
    versions = [...versions, { ...versions[0], id: 2 }];
    expect(
      await postPrTry(d, {
        project: 'c1',
        place: 'Shellie',
        runId: r.runId!,
        bot: reviewer,
      }),
    ).toEqual({
      ok: false,
      reason: 'The pull request got new commits since this try; try it again',
    });
    const draft = await tryPr(d, job({ draft: true }));
    expect(
      await postPrTry(d, {
        project: 'c1',
        place: 'Shellie',
        runId: draft.runId!,
        bot: reviewer,
      }),
    ).toMatchObject({ ok: false });
    expect(threads).toEqual([]);
  });
});

describe('a quiet pull request, and a growing wait', () => {
  const look = () =>
    lookPrs(deps(), { place: 'Shellie', bot: reviewer, skip: [] });
  const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
  const checked = (version: number) => ({
    id: (nextId += 1),
    genre: PR_GENRE,
    name: 'pr-reviewer',
    state: 'succeeded',
    description: 'checked · Bo’s computer',
    version,
    createdAt: ago(300),
  });

  it('is not read before it has been quiet ten minutes', async () => {
    versions = [{ ...versions[0], createdAt: ago(5) }];
    expect(await look()).toEqual([]);
    expect((await prItem(deps(), job())).outcome).toBe('lost-claim');
    expect(threads).toEqual([]);
    expect(marks()).toEqual([]);
    versions = [{ ...versions[0], createdAt: ago(11) }];
    expect(await look()).toHaveLength(1);
  });

  it('waits thirty minutes after one review, two hours after two or more', async () => {
    statuses = [checked(1)];
    versions = [{ ...versions[0], id: 2, createdAt: ago(20) }];
    expect(await look()).toEqual([]);
    versions = [{ ...versions[0], id: 2, createdAt: ago(31) }];
    expect(await look()).toHaveLength(1);
    statuses = [checked(1), checked(2)];
    versions = [{ ...versions[0], id: 3, createdAt: ago(90) }];
    expect(await look()).toEqual([]);
    statuses = [checked(1), checked(2), checked(2)];
    versions = [{ ...versions[0], id: 3, createdAt: ago(121) }];
    expect(await look()).toHaveLength(1);
  });

  it('a try reads at once, quiet or not', async () => {
    versions = [{ ...versions[0], createdAt: ago(1) }];
    expect((await tryPr(deps(), job())).outcome).toBe('tried');
  });
});

describe('a later review of a pull request', () => {
  const name = reviewer.name;
  let first: string;
  /** Version 1 was read and commented on; version 2 adds a counter. */
  beforeEach(() => {
    first = head;
    git(repo, 'checkout', '-q', 'feature/retry');
    commitFile(
      repo,
      'upload.ts',
      [
        'export function upload() {',
        '  let tries = 0;',
        '  while (true) {',
        '    if (send()) return;',
        '    tries += 1;',
        '    log(tries);',
        '  }',
        '}',
        '',
      ].join('\n'),
      'count',
    );
    git(repo, 'push', '-q', 'origin', 'feature/retry');
    head = git(repo, 'rev-parse', 'HEAD').trim();
    git(repo, 'checkout', '-q', 'main');
    versions = [
      { id: 1, createdAt: '2026-12-06T09:00:00Z', head: first, base: null },
      { id: 2, createdAt: '2026-12-06T11:00:00Z', head, base: null },
    ];
    statuses = [
      {
        id: (nextId += 1),
        genre: PR_GENRE,
        name: 'pr-reviewer',
        state: 'succeeded',
        description: 'checked · Bo’s computer',
        version: 1,
        createdAt: '2026-12-06T09:20:00Z',
      },
    ];
    threads = [
      {
        id: (nextId += 1),
        text: renderPrFinding('This loops forever when send fails.', name),
        file: '/upload.ts',
        line: 3,
        body: null,
      },
      {
        id: (nextId += 1),
        text: renderPrFinding('No wait between tries.', name),
        file: '/upload.ts',
        line: 4,
        body: null,
      },
    ];
  });

  it('with nothing new posts nothing, not even a summary, and marks the version', async () => {
    said = {
      summary: 'Still loops.',
      findings: [
        // On a line it commented on before, in other words.
        { file: 'upload.ts', line: 3, says: 'The loop still never ends.' },
        // The same words, another line, other spaces and case.
        { file: 'upload.ts', line: 5, says: 'no wait  between tries.' },
      ],
    };
    expect((await prItem(deps(), job())).outcome).toBe('posted');
    expect(threads).toHaveLength(2);
    expect(marks()).toEqual([
      '1:checked · Bo’s computer',
      '2:checked · Ada’s computer',
    ]);
    const run = store.runs('c1')[0];
    expect(run).toMatchObject({ comment: null, custom: { nothing: true } });
    expect(run.notes).toContain(
      'Nothing new since version 1: nothing was posted, the version was only marked',
    );
    // It was told what it read last, and given what changed since.
    expect(prompts[0]).toContain('You read version 1');
    expect(prompts[0]).toContain('`since.diff`');
    const since = fs.readFileSync(
      path.join(data, 'Ada', 'pr', 'work', 'since.diff'),
      'utf8',
    );
    expect(since).toContain('+    log(tries);');
    expect(since).not.toContain('+  while (true) {');
  });

  it('posts at most three new comments and a summary that says since which version', async () => {
    said = {
      summary: 'The counter is never read.',
      findings: [2, 5, 6, 7].map((line) => ({
        file: 'upload.ts',
        line,
        says: `New thing on line ${line}.`,
      })),
    };
    expect((await prItem(deps(), job())).outcome).toBe('posted');
    const added = threads.slice(2);
    expect(added.map((t) => t.line)).toEqual([2, 5, 6, null]);
    expect(added.at(-1)!.text).toMatch(
      /^Since version 1: The counter is never read\.\n\n3 comments on lines of the change\./,
    );
    expect(added[0].body).toMatchObject({ closed: false });
    expect(store.runs('c1')[0].notes).toContain(
      '1 more left out: a later review leaves 3 comments at most',
    );
  });

  it('an earlier head that is not here leaves the whole change, with the same rules', async () => {
    versions = [{ ...versions[0], head: 'e'.repeat(40) }, versions[1]];
    said = {
      summary: 'Again.',
      findings: [{ file: 'upload.ts', line: 3, says: 'Loops.' }],
    };
    expect((await prItem(deps(), job())).outcome).toBe('posted');
    expect(threads).toHaveLength(2);
    expect(prompts[0]).toContain('You read version 1');
    expect(prompts[0]).not.toContain('`since.diff`');
    expect(
      fs.existsSync(path.join(data, 'Ada', 'pr', 'work', 'since.diff')),
    ).toBe(false);
  });

  it('of two computers at once, one reads it', async () => {
    said = {
      summary: 'New.',
      findings: [{ file: 'upload.ts', line: 6, says: 'Logs every try.' }],
    };
    const [a, b] = await Promise.all([
      prItem(deps('Ada'), job()),
      prItem(deps('Bo'), job()),
    ]);
    expect([a.outcome, b.outcome].sort()).toEqual(['lost-claim', 'posted']);
    expect(threads).toHaveLength(4);
    expect(marks().filter((m) => m.startsWith('2:'))).toHaveLength(1);
  });

  it('a try shows what a real run would post', async () => {
    said = {
      summary: 'Some.',
      findings: [
        { file: 'upload.ts', line: 3, says: 'Loops.' },
        { file: 'upload.ts', line: 6, says: 'Logs every try.' },
      ],
    };
    const r = await tryPr(deps(), job());
    expect(store.run('c1', r.runId!)).toMatchObject({
      outcome: 'tried',
      comment: expect.stringMatching(/^Since version 1: Some\./),
      pr: { findings: [{ line: 6 }] },
    });
    expect(threads).toHaveLength(2);
  });
});

describe('what the bot said before', () => {
  const name = reviewer.name;
  const t = (file: string, line: number | null, says: string, by = name) => ({
    text: renderPrFinding(says, by),
    file: `/${file}`,
    line,
  });
  it('a finding on the same file and line, or with the same words, is said; on another file or by another bot it is new', () => {
    const f = (file: string, line: number, says: string) => ({
      file,
      line,
      says,
    });
    expect(
      newFindings(
        [
          f('a.ts', 3, 'Something else entirely.'),
          f('a.ts', 9, '  the  KEY is hard-coded. '),
          f('b.ts', 9, 'The key is hard-coded.'),
          f('a.ts', 20, 'Divides by zero.'),
          f('a.ts', 30, 'A new thing.'),
        ],
        [
          t('a.ts', 3, 'Loops forever.'),
          t('a.ts', 12, 'The key is hard-coded.'),
          t('a.ts', 20, 'Divides by zero.', 'Scope guard'),
        ],
        name,
      ).map((x) => `${x.file}:${x.line}`),
    ).toEqual(['b.ts:9', 'a.ts:20', 'a.ts:30']);
  });
});
