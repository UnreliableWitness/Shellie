import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RepositoryRole } from '../../../shared/projectPages';
import { writeRepositoryPage } from '../../../shared/projectPages';
import type { BotPage } from '../../../shared/bots';
import type { Connection, Repo, Task } from '../../../shared/types';
import { GitClient } from '../../services/GitClient';
import {
  cleanupTempRepos,
  commitFile,
  makeRepo,
} from '../../test-helpers/gitRepo';
import type { Tracker } from '../../trackers/Tracker';
import { TrackerError } from '../../trackers/TrackerError';
import { BotStore } from '../BotStore';
import { prepareRun } from '../prepare';
import type { BotJob } from '../run/driver';
import { BuildStore } from './BuildStore';
import type { TriageDeps } from '../triage';
import {
  createImplementWiring,
  PRIVATE_KEPT_MS,
  type ImplementWiringDeps,
} from './wiring';

const NOW = Date.parse('2026-12-22T12:00:00Z');
const bot: BotPage = {
  id: 'implementer',
  name: 'Implementer',
  kind: 'implementer',
  since: '2026-12-01T00:00:00Z',
  job: 'Work as we do here.',
};
const ado = {
  id: 'c1',
  organizationUrl: 'https://dev.azure.com/acme',
  project: 'Shop',
  userUniqueName: 'an@example.com',
} as Connection;
const github = {
  id: 'c1',
  provider: 'github',
  organizationUrl: 'https://github.com/Acme',
  project: 'Roadmap',
  userUniqueName: 'an',
  github: { owner: 'Acme' },
} as Connection;

let data: string;
let brain: string;
let store: BotStore;
let time: number;
let conn: Connection;
let repos: Repo[];
let tasks: Task[];
/** A folder to its remote. */
let remotes: Record<string, string>;
let asked: string[];
let visibility: boolean | null;
/** Of one repository, by name, where it is another. */
let visibilityOf: Record<string, boolean | null | Error>;
let report: unknown;
let verify: () => Promise<Connection>;
let assignedTo: string | null;
/** The number of the one item, and its repository on GitHub. */
let itemRepo: string | null;
let folders: { work: string; repos: string[] }[];
let ids: number;
/** The item's, as the last write left them. */
let tags: string[];
/** Each write moves it. */
let rev: number;
/** What happens while the agent reads. */
let during: () => void;

const item = () => ({
  id: 7,
  rev,
  project: 'Shop',
  repo: itemRepo,
  type: 'Bug',
  title: 'The total is wrong',
  state: 'To Do',
  tags,
  createdDate: '2026-12-10T00:00:00Z',
  changedDate: '2026-12-10T00:00:00Z',
  changedBy: null,
  closedDate: null,
});
const tracker = {
  items: {
    forBot: async () => item(),
    forStart: async () => ({ type: 'Bug', state: 'To Do', assignedTo }),
    typeStates: async () => [{ name: 'To Do', category: 'todo' }],
    pullRequests: async () => [],
    comments: async () => [],
    recent: async () => [],
    details: async () => ({
      title: 'The total is wrong',
      place: 'Shop',
      headline: [],
      texts: [],
      other: [],
      url: null,
      links: [],
      comments: [],
    }),
  },
  marks: {
    updateItemTags: async (_id: number, _rev: number, to: string[]) => {
      tags = to;
      rev += 1;
      return 'ok';
    },
    taggedItems: async (_p: string, o: { all: string[] }) =>
      o.all.includes('triaged') ? [item()] : [],
    staleBotClaims: async () => [],
  },
  repos: {
    isPublic: async (place: string, repo: string) => {
      asked.push(`${place}/${repo}`);
      const own = visibilityOf[repo];
      if (own instanceof Error) throw own;
      return own === undefined ? visibility : own;
    },
  },
} as unknown as Tracker;

const wiring = (over: Partial<ImplementWiringDeps> = {}) =>
  createImplementWiring({
    git: new GitClient(),
    remotes: { remoteUrl: async (p) => remotes[p] ?? null },
    baseBranch: async () => 'main',
    connection: () => conn,
    tracker: () => tracker,
    brainOf: () => ({ dir: brain }),
    repos: () => repos,
    tasks: () => tasks,
    verify: () => verify(),
    triageDeps: () =>
      ({
        store,
        call: async (o: { work: string; out: string }) => {
          during();
          folders.push({
            work: o.work,
            repos: fs.readdirSync(path.join(o.work, 'repos')),
          });
          fs.writeFileSync(
            path.join(o.out, 'report.json'),
            JSON.stringify(report),
          );
          return { sessionId: 's', others: [] };
        },
        usage: () => ({ tokens: 1, eur: 0 }),
        workItemUrl: () => null,
        wait: async () => undefined,
        random: () => 0,
        now: () => time,
        newId: () => `r${(ids += 1)}`,
      }) as unknown as TriageDeps,
    rootOf: (project) => path.join(data, 'bots', project),
    now: () => time,
    ...over,
  });
type Wiring = ReturnType<typeof wiring>;
const look = (w: Wiring) =>
  w.look({
    project: 'c1',
    place: 'Shop',
    bot,
    skip: [],
    postedHere: new Set(),
    pickedHere: new Set(),
    seen: new Map(),
  });
const job = (over: Partial<BotJob> = {}): BotJob => ({
  project: 'c1',
  place: 'Shop',
  bot,
  itemId: 7,
  repo: itemRepo,
  model: 'opencode/x',
  signal: new AbortController().signal,
  ...over,
});
/** A clone on this computer, linked to the project. */
const clone = (name: string, url: string): string => {
  const dir = makeRepo(name);
  repos.push({ id: name, name, path: dir, connectionId: 'c1' } as Repo);
  remotes[dir] = url;
  return dir;
};
const page = (name: string, address: string, role: RepositoryRole) =>
  fs.writeFileSync(
    path.join(brain, 'wiki', `shellie-repo-${name}.md`),
    writeRepositoryPage(
      name,
      {
        address,
        role,
        defaultBranch: 'main',
        needs: [],
        callsRepository: [],
        dependsOnRepository: [],
        usesRepositoryAsReference: [],
        showsHowToUseRepository: [],
        settings: null,
      },
      { summary: 'A repository.', body: '', today: '2026-12-22' },
    ),
  );
const WEB = 'https://dev.azure.com/acme/Shop/_git/web';
const DOCS = 'https://dev.azure.com/acme/Shop/_git/docs';
const UNKNOWN =
  'Shellie cannot tell whether web is public, so this bot does not run here.';
const FOUND = { found: [{ itemId: 7, takeOver: false }] };

beforeEach(async () => {
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-implwiring-')),
  );
  brain = path.join(data, 'brain');
  fs.mkdirSync(path.join(brain, 'wiki'), { recursive: true });
  fs.writeFileSync(path.join(brain, 'index.md'), '# Index\n');
  store = new BotStore(data);
  await store.load();
  time = NOW;
  conn = ado;
  repos = [];
  tasks = [];
  remotes = {};
  asked = [];
  visibility = false;
  visibilityOf = {};
  report = { verdict: 'feature' };
  verify = async () => {
    throw new Error('not asked for');
  };
  assignedTo = null;
  itemRepo = null;
  folders = [];
  ids = 0;
  tags = ['triaged', 'size-s', 'risk-low'];
  rev = 1;
  during = () => undefined;
});
afterEach(() => {
  cleanupTempRepos();
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 10 });
});

describe('the repositories the Implementer works in', () => {
  it('without pages, all of the connection', async () => {
    clone('web', WEB);
    clone('docs', 'https://dev.azure.com/acme/Team/_git/docs');
    expect(await look(wiring())).toEqual(FOUND);
    expect(asked.sort()).toEqual(['shop/web', 'team/docs']);
  });

  it('with pages, those with role work', async () => {
    clone('web', WEB);
    clone('docs', DOCS);
    clone('tool', 'https://dev.azure.com/acme/Shop/_git/tool');
    page('web', WEB, 'work');
    page('docs', DOCS, 'reference');
    expect(await look(wiring())).toEqual(FOUND);
    expect(asked).toEqual(['shop/web']);
  });

  it('one on the pages that this computer does not have is not here', async () => {
    clone('web', WEB);
    page('web', WEB, 'work');
    page('api', 'https://dev.azure.com/acme/Shop/_git/api', 'work');
    expect(await look(wiring())).toEqual({
      found: [],
      note: 'api is not on this computer. Fetch it in the Project view.',
    });
  });

  it('pages that cannot be read do not make every repository work', async () => {
    clone('web', WEB);
    // A folder with a page's name: it is there and does not open.
    fs.mkdirSync(path.join(brain, 'wiki', 'shellie-repo-web.md'));
    expect((await look(wiring())).note).toBe(
      'The project has no repository to work in.',
    );
  });

  it.each<[string, () => void, string[]]>([
    [
      'its own Azure DevOps project, also when it is not the connection’s',
      () => clone('web', 'git@ssh.dev.azure.com:v3/acme/Other%20Team/web'),
      ['other team/web', 'Shop/Shop'],
    ],
    [
      'the repository, on GitHub',
      () => {
        conn = github;
        itemRepo = 'web';
        clone('web', 'https://github.com/acme/web.git');
      },
      ['web/web'],
    ],
  ])('asks who sees it by %s', async (_name, given, places) => {
    given();
    expect((await look(wiring())).note).toBeUndefined();
    // The item's own project too, when it is another.
    expect(asked).toEqual(places);
  });

  it.each<[string, Connection, string]>([
    ['another organization', ado, 'https://dev.azure.com/other/Shop/_git/web'],
    ['another host', ado, 'https://github.com/acme/web'],
    ['another owner', github, 'https://github.com/other/web'],
  ])(
    'of %s nobody here can tell, so the bot stays off',
    async (_name, c, url) => {
      conn = c;
      clone('web', url);
      const r = await look(wiring());
      expect(r.found).toEqual([]);
      expect(r.note).toBe(UNKNOWN);
      expect(asked).toEqual([]);
    },
  );
});

describe('whether a repository is private', () => {
  it('is kept for ten minutes for the look, and asked again before every run', async () => {
    clone('web', WEB);
    const w = wiring();
    await look(w);
    time += PRIVATE_KEPT_MS - 1;
    await look(w);
    expect(asked).toHaveLength(1);
    await w.tryRun(job({ shadow: true }));
    expect(asked).toHaveLength(2);
    await w.tryRun(job());
    expect(asked).toHaveLength(3);
    visibility = true;
    // The kept answer says private; the run is not taken in by it.
    expect(await w.run(job())).toMatchObject({
      outcome: 'lost-claim',
      runId: null,
    });
    expect(asked).toHaveLength(4);
    expect((await look(w)).note).toContain('web is public');
  });

  it('is asked at the next look when the ten minutes are over', async () => {
    clone('web', WEB);
    const w = wiring();
    await look(w);
    time += PRIVATE_KEPT_MS;
    await look(w);
    expect(asked).toHaveLength(2);
  });

  it.each<[boolean | null, string]>([
    [
      true,
      'web is public, so anyone could give this bot work. It does not run here.',
    ],
    [null, UNKNOWN],
  ])('%s is never kept', async (answer, note) => {
    clone('web', WEB);
    visibility = answer;
    const w = wiring();
    await look(w);
    expect((await look(w)).note).toBe(note);
    expect(asked).toHaveLength(2);
    visibility = false;
    expect(await look(w)).toEqual(FOUND);
  });
});

describe('an issue in a public repository of the project', () => {
  const said = {
    public:
      'docs is public, so anyone could give this bot work. It does not run here.',
    unknown:
      'Shellie cannot tell whether docs is public, so this bot does not run here.',
  };
  const gone = new TrackerError('not-found', 'No such repository', 404);
  beforeEach(() => {
    conn = github;
    clone('web', 'https://github.com/acme/web');
    clone('docs', 'https://github.com/acme/docs');
    page('web', 'https://github.com/acme/web', 'work');
    page('docs', 'https://github.com/acme/docs', 'reference');
    itemRepo = 'docs';
    report = {
      verdict: 'unclear',
      questions: [{ question: 'Which?', why: 'Two.', otherwise: 'One.' }],
    };
  });

  it.each<[string, boolean | null | Error, string]>([
    ['public', true, said.public],
    ['unknown', null, said.unknown],
    ['not found', gone, said.unknown],
  ])('gives no work and gets no question: %s', async (_name, docs, reason) => {
    const w = wiring();
    const { runId } = await w.tryRun(job());
    expect(folders).toHaveLength(1);
    expect(await look(w)).toMatchObject({ found: [{ itemId: 7 }] });

    visibilityOf = { docs };
    // The kept answer says private; a run, a try and a post are not taken in by it.
    const left = { outcome: 'lost-claim', reason, runId: null };
    expect(await w.run(job())).toEqual(left);
    expect(await w.tryRun(job({ shadow: true }))).toEqual(left);
    expect(await w.tryRun(job())).toMatchObject({
      outcome: 'failed',
      reason,
    });
    expect(
      await w.post({ project: 'c1', place: 'Shop', runId: runId! }),
    ).toEqual({ ok: false, reason });
    expect(folders).toHaveLength(1);
    // From then on the look passes it over, without a note: the rest of the project goes on.
    expect(await look(w)).toEqual({ found: [] });
  });
});

describe('what a run sends to telemetry', () => {
  let sent: [string, unknown][];
  const measured = () =>
    wiring({ event: (name, props) => sent.push([name, props]) });
  const CHECK = { step: 'clear', ms: 0, tokens: 1 };
  beforeEach(() => {
    sent = [];
    clone('web', WEB);
  });

  it.each<[string, (w: Wiring) => Promise<unknown>]>([
    ['live', (w) => w.run(job())],
    ['practice', (w) => w.tryRun(job({ shadow: true }))],
    ['try', (w) => w.tryRun(job())],
  ])(
    'is one event for a run (%s) with what it came to, and none for a look',
    async (mode, go) => {
      const w = measured();
      await look(w);
      expect(sent).toEqual([]);
      await go(w);
      expect(sent).toEqual([
        [
          'bot.implement',
          { ...CHECK, mode, outcome: 'feature', round: 0, ways: 0 },
        ],
      ]);
    },
  );

  it.each<[string, () => void]>([
    ['failed', () => (report = {})],
    ['lost-claim', () => (during = () => (assignedTo = 'bo@example.com'))],
  ])('is there too for a run that ended %s', async (outcome, given) => {
    given();
    expect((await measured().run(job())).outcome).toBe(outcome);
    expect(sent).toEqual([
      ['bot.implement', { ...CHECK, mode: 'live', outcome }],
    ]);
  });

  it('is nothing for a check that never started', async () => {
    visibility = true;
    await measured().run(job());
    await measured().tryRun(job());
    expect(sent).toEqual([]);
  });

  it('never fails the run', async () => {
    const w = wiring({
      event: () => {
        throw new Error('no telemetry');
      },
    });
    expect((await w.tryRun(job())).outcome).toBe('tried');
  });
});

describe('what builds', () => {
  const CLEAR = {
    verdict: 'clear',
    criteria: [{ text: 'The total is right', from: { item: true } }],
    repositories: ['web'],
    approach: 'Change the sum.',
    questions: [],
  };
  const builder = async () => {
    const builds = new BuildStore(data, () => time);
    await builds.load();
    const begun: string[] = [];
    return {
      builds,
      begun,
      free: () => true,
      begin: (b: { id: string }) => begun.push(b.id),
      taskOf: () => null,
    };
  };

  it('is given nothing without a builder', async () => {
    clone('web', WEB);
    report = CLEAR;
    const w = wiring();
    await w.run(job());
    expect(tags).toEqual([
      'triaged',
      'size-s',
      'risk-low',
      'implementer-clear',
    ]);
    expect(store.runs('c1')[0].implement?.given).not.toHaveProperty('rev');
    expect(await w.putRight('c1')).toEqual([]);
    expect(w.built).toBeUndefined();
  });

  it('settles at a look what a dropped connection left', async () => {
    clone('web', WEB);
    report = CLEAR;
    const b = await builder();
    await wiring({ builder: { ...b, free: () => false } }).run(job());
    const w = wiring({ builder: b });
    const { marks, items } = tracker;
    const real = { write: marks.updateItemTags, read: items.forBot };
    const offline = async () => {
      throw new Error('offline');
    };
    marks.updateItemTags = async (...a) => {
      await real.write(...a);
      items.forBot = offline;
      marks.updateItemTags = offline;
      throw new Error('offline');
    };
    const run = store.runs('c1')[0].id;
    try {
      await expect(w.run(job({ cleared: { run } }))).rejects.toThrow('offline');
    } finally {
      marks.updateItemTags = real.write;
      items.forBot = real.read;
    }
    expect(b.builds.all('c1')).toMatchObject([{ state: 'failed' }]);
    expect(tags).toContain('implementer-working');
    await look(w);
    expect(b.builds.all('c1')).toEqual([]);
    expect(tags).toContain('implementer-clear');
    expect(tags).not.toContain('implementer-working');
  });

  it('gets the item, and knows the build’s own task from any other', async () => {
    clone('web', WEB);
    report = CLEAR;
    const b = await builder();
    const w = wiring({ builder: b });
    await w.run(job());
    const [build] = b.builds.all('c1');
    expect(b.begun).toEqual([build.id]);
    expect(tags).toContain('implementer-working');
    expect(w.built?.('c1', store.runs('c1')[0])).toMatchObject({
      implement: { result: 'clear' },
    });
    const { hasTask } = await w.itemDeps('c1');
    tasks = [
      {
        id: 't1',
        status: 'ready',
        repoId: 'web',
        workItem: { id: '7', type: 'Bug', title: 'x', url: null },
        botBuild: build.id,
      } as unknown as Task,
    ];
    expect(hasTask(null, 7)).toBe(true);
    expect(hasTask(null, 7, build)).toBe(false);
    expect(hasTask(null, 7, { id: 'b9', taskId: null })).toBe(true);
    expect(hasTask(null, 7, { id: 'b9', taskId: 't1' })).toBe(false);
  });
});

describe('who is signed in', () => {
  beforeEach(() => {
    clone('web', WEB);
    conn = { ...ado, userUniqueName: null };
    assignedTo = 'an@example.com';
  });

  it('is looked up when the connection was saved without the name', async () => {
    verify = async () => ado;
    expect(await look(wiring())).toEqual(FOUND);
  });

  it('is asked once when the check of the sign-in gives no name', async () => {
    let checks = 0;
    verify = async () => {
      checks += 1;
      return { ...ado, userUniqueName: null };
    };
    const w = wiring();
    expect(await look(w)).toEqual({ found: [] });
    expect(await look(w)).toEqual({ found: [] });
    expect(checks).toBe(1);
  });

  it('is asked again after a check that failed', async () => {
    let checks = 0;
    verify = async () => {
      checks += 1;
      if (checks === 1) throw new Error('offline');
      return ado;
    };
    const w = wiring();
    expect(await look(w)).toEqual({ found: [] });
    expect(await look(w)).toEqual(FOUND);
  });

  it('stays unknown when that fails', async () => {
    verify = async () => {
      throw new Error('offline');
    };
    expect(await look(wiring())).toEqual({ found: [] });
    assignedTo = null;
    expect(await look(wiring())).toEqual(FOUND);
  });
});

describe('whose an item is', () => {
  const task = (over: Partial<Task>, of: object = {}) =>
    ({
      id: 't',
      repoId: 'web',
      connectionId: null,
      status: 'done',
      workItem: { id: '7', type: 'Bug', title: 'x', url: null, ...of },
      ...over,
    }) as Task;

  it('the signed-in person’s own item is taken, a colleague’s is not', async () => {
    clone('web', WEB);
    assignedTo = 'An@example.com';
    expect(await look(wiring())).toEqual(FOUND);
    assignedTo = 'bo@example.com';
    expect(await look(wiring())).toEqual({ found: [] });
  });

  it.each<[string, Connection, Task, boolean]>([
    ['a finished task', ado, task({}), true],
    ['a task of the connection', ado, task({ connectionId: 'c1' }), true],
    ['another connection’s task', ado, task({ connectionId: 'c2' }), false],
    ['another item’s task', ado, task({}, { id: '8' }), false],
    ['a task without an item', ado, task({ workItem: null }), false],
    ['the issue in its repository', github, task({}, { project: 'Web' }), true],
    [
      'the number in another repository',
      github,
      task({}, { project: 'api' }),
      false,
    ],
    [
      'an issue typed by hand, of no known repository',
      github,
      task({}, { project: null }),
      true,
    ],
  ])('%s', async (_name, c, t, taken) => {
    conn = c;
    if (c === github) {
      itemRepo = 'web';
      clone('web', 'https://github.com/acme/web');
    } else clone('web', WEB);
    tasks = [t];
    expect((await look(wiring())).found).toHaveLength(taken ? 0 : 1);
  });
});

describe('the run folder', () => {
  it('holds the work repositories only, and leaves the other bots’ folder as it is', async () => {
    const web = clone('web', WEB);
    const docs = clone('docs', DOCS);
    commitFile(web, 'sum.ts', 'one\n');
    page('web', WEB, 'work');
    page('docs', DOCS, 'reference');
    const root = path.join(data, 'bots', 'c1');
    const triage = () =>
      prepareRun(
        { git: new GitClient(), baseBranch: async () => 'main' },
        {
          root,
          item: {
            title: 'x',
            place: 'Shop',
            headline: [],
            texts: [],
            other: [],
            url: null,
            links: [],
            comments: [],
          } as never,
          itemId: 7,
          brainDir: brain,
          repos: [
            { name: 'web', path: web },
            { name: 'docs', path: docs },
          ],
          recent: [],
        },
      );
    await triage();
    const w = wiring();
    expect((await w.tryRun(job({ shadow: true }))).outcome).toBe('tried');
    expect(folders).toEqual([
      { work: path.join(root, 'implement', 'work'), repos: ['web'] },
    ]);
    const there = (...p: string[]) => fs.existsSync(path.join(root, ...p));
    expect(there('work', 'repos', 'web', 'sum.ts')).toBe(true);
    expect(there('work', 'repos', 'docs', 'README.md')).toBe(true);
    expect((await triage()).repos).toEqual(['web', 'docs']);
    expect(there('implement', 'work', 'repos', 'web', 'sum.ts')).toBe(true);
  });
});
