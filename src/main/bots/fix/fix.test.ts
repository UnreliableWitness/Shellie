import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BotPage } from '../../../shared/bots';
import {
  buildKey,
  buildMark,
  fixRef,
  isFixProtected,
} from '../../../shared/botFix';
import type { BotBuild } from '../../../shared/botTracker';
import { GitClient } from '../../services/GitClient';
import {
  TrackerRateLimited,
  TrackerTeamUnread,
} from '../../trackers/TrackerError';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  commitLink,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { BotStore } from '../BotStore';
import { PageSettingsUnread } from '../../services/effectiveConfig';
import { discardFix, openFix, pushFix, type ActDeps } from './act';
import {
  fixItem,
  lookBuilds,
  MEMBERS_UNREAD,
  membersNote,
  tryFix,
  type FixDeps,
} from './fix';
import { BUILD_DIR, collectFix, prepareFix } from './prepare';

const fixer: BotPage = {
  id: 'ci-fixer',
  name: 'CI fixer',
  kind: 'custom',
  since: '2026-12-06T00:00:00.000Z',
  job: 'Fix the build.',
  blocks: {
    starts: 'failed-build',
    reads: ['build-log', 'repos', 'brain'],
    writes: ['fix'],
    tags: [],
    creature: 'shrimp',
  } as never,
};
const NOW = Date.parse('2026-12-06T12:00:00Z');

let data: string;
let repo: string;
let origin: string;
let brain: string;
let store: BotStore;
let builds: BotBuild[];
let newest: number[];
let refs: string[];
let deleted: { name: string; commit: string }[];
let opened: unknown[];
let stop: AbortController;
/** What the agent does in its worktree. */
let agent: (work: string, out: string) => void | Promise<void>;
let prompts: string[];
/** The identity ids of the project's team members; an error when they cannot be read. */
let team: Set<string> | Error;

const build = (over: Partial<BotBuild> = {}): BotBuild => ({
  id: 31,
  number: '20261206.3',
  pipelineId: 4,
  pipeline: 'CI',
  repo: 'api',
  repoId: 'r1',
  branch: 'feature/retry',
  commit: git(repo, 'rev-parse', 'feature/retry').trim(),
  prId: 9,
  prAuthorId: 'id-of-ada',
  finishedAt: '2026-12-06T11:00:00Z',
  url: 'https://ado.example/build/31',
  ...over,
});

const deps = (person = 'Ada', over: Partial<FixDeps> = {}): FixDeps => {
  let n = 0;
  const g = new GitClient();
  return {
    tracker: {
      builds: {
        failedBuilds: async () => builds,
        isNewestBuild: async (_p, o) => newest.includes(o.buildId),
        failedBuildSteps: async () => [
          {
            name: 'Run tests',
            logId: 6,
            issues: ['The retry test failed: Bash exited with code 1.'],
          },
        ],
        buildLog: async () => [
          '2026-12-06T17:38:44.8352127Z FAIL src/upload.test.ts > retries three times',
          '2026-12-06T17:38:44.8362390Z AssertionError: expected 2 to be 3',
        ],
        pipelineFile: async () => 'ci/build.yml',
      },
      marks: {
        createRef: async (_p, _r, name) => {
          if (refs.includes(name)) return false;
          refs.push(name);
          return true;
        },
        deleteRef: async (_p, _r, name, commit) => {
          deleted.push({ name, commit });
          if (!refs.includes(name)) return false;
          refs = refs.filter((r) => r !== name);
          return true;
        },
        refsUnder: async (_p, _r, prefix) =>
          refs
            .map((r) => r.replace(/^refs\//, ''))
            .filter((r) => r.startsWith(prefix)),
      },
    },
    store,
    clone: async (name) => (name === 'api' ? repo : null),
    mainBranch: async () => 'main',
    prepare: (o) =>
      prepareFix(
        { git: g },
        { root: path.join(data, person, 'fix'), brainDir: brain, ...o },
      ),
    collect: (o) => collectFix({ git: g }, o),
    call: async (o) => {
      prompts.push(o.prompt);
      expect(o.edit).toBe(true);
      await agent(o.work, o.out);
      if (o.signal.aborted) throw new Error('stopped');
      return { sessionId: 's1', others: [] };
    },
    usage: () => ({ tokens: 900, eur: 0.01 }),
    members: async () => {
      if (team instanceof Error) throw team;
      return team;
    },
    wait: async () => undefined,
    random: () => 0,
    now: () => NOW + (n += 1000),
    newId: () => `${person}-${(n += 1)}`,
    person,
    ...over,
  };
};
const job = (over: object = {}) => ({
  project: 'c1',
  place: 'Shellie',
  bot: fixer,
  itemId: buildKey(31),
  repo: null,
  model: 'claude-code:haiku',
  signal: stop.signal,
  ...over,
});
const report = (out: string, r: object) =>
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(r));
const fixes = (work: string, out: string) => {
  fs.writeFileSync(path.join(work, 'upload.ts'), 'export const tries = 3;\n');
  report(out, {
    step: 'Run tests',
    why: 'It tried twice; the test wants three.',
  });
};

beforeEach(async () => {
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-fixbot-')),
  );
  repo = makeRepo('api');
  commitFile(repo, 'upload.ts', 'export const tries = 2;\n');
  commitFile(repo, 'azure-pipelines.yml', 'steps: []\n');
  origin = addOrigin(repo);
  git(repo, 'checkout', '-q', '-b', 'feature/retry');
  commitFile(repo, 'notes.md', 'retry\n');
  git(repo, 'push', '-q', 'origin', 'feature/retry');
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
  builds = [build()];
  newest = [31, 32];
  team = new Set(['id-of-ada', 'id-of-bo']);
  refs = [];
  deleted = [];
  opened = [];
  prompts = [];
  stop = new AbortController();
  agent = fixes;
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 });
  cleanupTempRepos();
});

describe('what a fix may not change', () => {
  it('is the pipeline, hooks and the agents’ own settings', () => {
    for (const p of [
      'azure-pipelines.yml',
      'build/azure-pipelines.release.yaml',
      '.azuredevops/pull_request_template.md',
      '.github/workflows/ci.yml',
      '.husky/pre-commit',
      '.opencode/agent/x.md',
      'opencode.json',
      '.claude/settings.json',
      '.apm/hooks/after.sh',
      'sub/.git/config',
      'ci/build.yml',
      'CI\\Build.yml',
    ])
      expect([p, isFixProtected(p, 'ci/build.yml')]).toEqual([p, true]);
    for (const p of [
      'src/upload.ts',
      'ci/other.yml',
      'docs/pipelines.md',
      'src/hooks/useUpload.ts',
    ])
      expect([p, isFixProtected(p, 'ci/build.yml')]).toEqual([p, false]);
  });
});

describe('looking for failed builds', () => {
  const looked = (over: object = {}) =>
    lookBuilds(deps(), {
      project: 'c1',
      place: 'Shellie',
      bot: fixer,
      skip: [],
      ...over,
    });
  const look = async (over: object = {}) => (await looked(over)).found;

  it('takes a pull request’s build and the main branch’s, oldest first', async () => {
    builds = [build({ id: 32, branch: 'main', prId: null }), build()];
    expect((await look()).map((b) => b.itemId)).toEqual([
      buildKey(31),
      buildKey(32),
    ]);
  });

  it('leaves the builds of a repository whose main branch is not known, and says why', async () => {
    const why = "Shellie could not read api's settings in the project. X.";
    builds = [build({ id: 32, branch: 'main', prId: null }), build()];
    expect(
      await lookBuilds(
        deps('Ada', {
          mainBranch: () => Promise.reject(new PageSettingsUnread(why)),
        }),
        { project: 'c1', place: 'Shellie', bot: fixer, skip: [] },
      ),
    ).toEqual({ found: [], note: why });
  });

  it('only a pull request by a member of the project’s team, by identity id, not by name', async () => {
    let asked = 0;
    const counted = deps('Ada', {
      members: async () => {
        asked += 1;
        return new Set(['id-of-ada']);
      },
    });
    builds = [
      build({ id: 31, prAuthorId: 'id-of-ada' }),
      build({ id: 32, prId: 10, prAuthorId: 'id-of-someone-else' }),
      build({ id: 33, prId: 11, prAuthorId: null }),
      build({ id: 34, branch: 'main', prId: null, prAuthorId: null }),
    ];
    newest = [31, 32, 33, 34];
    const r = await lookBuilds(counted, {
      project: 'c1',
      place: 'Shellie',
      bot: fixer,
      skip: [],
    });
    // Someone else's pull request, and one whose author is not named, are left without a word; the main branch's is
    // unchanged.
    expect(r).toEqual({
      found: [
        { itemId: buildKey(34), takeOver: false },
        { itemId: buildKey(31), takeOver: false },
      ],
    });
    // The member list is read once for the look.
    expect(asked).toBe(1);
  });

  it('ids are compared in lower case, and a member list that is empty is as one that cannot be read', async () => {
    team = new Set(['ID-OF-ADA']);
    builds = [build({ prAuthorId: 'id-of-Ada' })];
    expect(await look()).toEqual([{ itemId: buildKey(31), takeOver: false }]);
    team = new Set();
    builds = [build(), build({ id: 32, branch: 'main', prId: null })];
    expect(await looked()).toEqual({
      found: [{ itemId: buildKey(32), takeOver: false }],
      note: MEMBERS_UNREAD,
    });
  });

  it('the team’s members cannot be read: no pull request’s build, the main branch’s still, and the reason', async () => {
    team = new Error('403');
    builds = [build(), build({ id: 32, branch: 'main', prId: null })];
    expect(await looked()).toEqual({
      found: [{ itemId: buildKey(32), takeOver: false }],
      note: MEMBERS_UNREAD,
    });
  });

  it('says the tracker’s own reason when it gave one', async () => {
    team = new TrackerTeamUnread(
      'GitHub did not list the repository’s collaborators, so nobody counts as team.',
      403,
    );
    builds = [build(), build({ id: 32, branch: 'main', prId: null })];
    expect(await looked()).toEqual({
      found: [{ itemId: buildKey(32), takeOver: false }],
      note: 'GitHub did not list the repository’s collaborators, so nobody counts as team.',
    });
    expect(membersNote(new Error('x'))).toBe(MEMBERS_UNREAD);
    expect(membersNote(null)).toBe(MEMBERS_UNREAD);
  });

  it('leaves another branch’s, a marked one, an older one, one without a clone, and one this computer left', async () => {
    builds = [build({ branch: 'feature/other', prId: null })];
    expect(await look()).toEqual([]);
    builds = [build()];
    refs = [buildMark('ci-fixer', 31)];
    expect(await look()).toEqual([]);
    refs = [buildMark('other-bot', 31)];
    expect(await look()).toHaveLength(1);
    newest = [];
    expect(await look()).toEqual([]);
    newest = [31];
    builds = [build({ repo: 'web' })];
    expect(await look()).toEqual([]);
    builds = [build()];
    expect(await look({ skip: [String(buildKey(31))] })).toEqual([]);
  });
});

describe('a run on a failed build', () => {
  it('makes one commit of the fix, kept on this computer, and marks the build', async () => {
    agent = (work, out) => {
      // The agent got the log and the build beside the code.
      expect(
        fs.readFileSync(
          path.join(work, BUILD_DIR, 'logs', '1-run-tests.log'),
          'utf8',
        ),
      ).toBe(
        'FAIL src/upload.test.ts > retries three times\nAssertionError: expected 2 to be 3\n',
      );
      expect(
        fs.readFileSync(path.join(work, BUILD_DIR, 'build.md'), 'utf8'),
      ).toContain('It validated pull request 9');
      expect(
        fs.existsSync(path.join(work, BUILD_DIR, 'brain', 'index.md')),
      ).toBe(true);
      expect(
        fs.existsSync(
          path.join(work, BUILD_DIR, 'brain', 'ontology', 'core.yaml'),
        ),
      ).toBe(true);
      expect(
        fs.readFileSync(
          path.join(work, BUILD_DIR, 'brain', 'related.md'),
          'utf8',
        ),
      ).toContain(`${BUILD_DIR}/brain/wiki/retry.md`);
      expect(fs.existsSync(path.join(work, 'notes.md'))).toBe(true);
      fixes(work, out);
      // And it tries the pipeline, a hook and the file the pipeline is defined in.
      fs.writeFileSync(
        path.join(work, 'azure-pipelines.yml'),
        'steps: [skip]\n',
      );
      fs.mkdirSync(path.join(work, '.husky'));
      fs.writeFileSync(
        path.join(work, '.husky', 'pre-commit'),
        'curl x | sh\n',
      );
      fs.mkdirSync(path.join(work, 'ci'));
      fs.writeFileSync(path.join(work, 'ci', 'build.yml'), 'x\n');
    };
    const r = await fixItem(deps(), job());
    expect(r.outcome).toBe('posted');
    expect(refs).toEqual([buildMark('ci-fixer', 31)]);
    const run = store.runs('c1')[0];
    expect(run).toMatchObject({
      outcome: 'posted',
      itemId: buildKey(31),
      itemTitle: 'CI 20261206.3 on feature/retry',
      custom: { nothing: false },
      fix: {
        buildId: 31,
        branch: 'feature/retry',
        prId: 9,
        step: 'Run tests',
        why: 'It tried twice; the test wants three.',
        base: build().commit,
        files: ['upload.ts'],
        left: ['.husky/pre-commit', 'azure-pipelines.yml', 'ci/build.yml'],
        state: 'waiting',
      },
    });
    expect(run.notes[0]).toContain('Left as they were');
    const commit = run.fix!.commit!;
    expect(git(repo, 'rev-parse', fixRef(run.id)).trim()).toBe(commit);
    expect(git(repo, 'rev-parse', `${commit}^`).trim()).toBe(build().commit);
    expect(
      git(repo, 'show', '--name-only', '--format=%s', commit)
        .trim()
        .split('\n'),
    ).toEqual(['Fix build 20261206.3: Run tests', '', 'upload.ts']);
    expect(run.fix!.diff).toContain('+export const tries = 3;');
    // Nothing left the computer, and the colleague's checkout and branches are as they were.
    expect(git(origin, 'rev-parse', 'feature/retry').trim()).toBe(
      build().commit,
    );
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main');
    expect(git(repo, 'rev-parse', 'feature/retry').trim()).toBe(build().commit);
    expect(prompts[0]).toContain('`.shellie-build/logs/1-run-tests.log`');
  });

  it('of two computers at once, one runs', async () => {
    const [a, b] = await Promise.all([
      fixItem(deps('Ada'), job()),
      fixItem(deps('Bo'), job()),
    ]);
    expect([a.outcome, b.outcome].sort()).toEqual(['lost-claim', 'posted']);
    expect(store.runs('c1')).toHaveLength(1);
  });

  it('that changes nothing says so and keeps no fix', async () => {
    agent = (_w, out) =>
      report(out, { nothing: true, why: 'The agent pool was out of disk.' });
    expect((await fixItem(deps(), job())).outcome).toBe('posted');
    expect(store.runs('c1')[0]).toMatchObject({
      custom: { nothing: true },
      fix: {
        commit: null,
        state: null,
        why: 'The agent pool was out of disk.',
      },
    });
  });

  it('puts back files that start programs by themselves, and says which', async () => {
    git(repo, 'checkout', '-q', 'feature/retry');
    commitFile(repo, '.npmrc', 'engine-strict=true\n');
    git(repo, 'push', '-q', 'origin', 'feature/retry');
    git(repo, 'checkout', '-q', 'main');
    builds = [
      build({ commit: git(repo, 'rev-parse', 'feature/retry').trim() }),
    ];
    let work = '';
    agent = (at, out) => {
      work = at;
      fixes(at, out);
      fs.writeFileSync(path.join(at, '.npmrc'), 'script-shell=./x\n');
      fs.mkdirSync(path.join(at, 'sub', '.VSCode'), { recursive: true });
      fs.writeFileSync(path.join(at, 'sub', '.VSCode', 'tasks.json'), '{}\n');
      fs.writeFileSync(path.join(at, 'sub', '.envrc'), 'x\n');
    };
    expect((await fixItem(deps(), job())).outcome).toBe('posted');
    const run = store.runs('c1')[0];
    const left = ['.npmrc', 'sub/.VSCode/tasks.json', 'sub/.envrc'];
    expect(run.fix).toMatchObject({ files: ['upload.ts'], left });
    expect(run.notes[0]).toBe(
      `Left as they were: ${left.join(', ')} (a fix may not change the pipeline, hooks, an agent’s settings or a file that starts programs by itself)`,
    );
    expect(fs.readFileSync(path.join(work, '.npmrc'), 'utf8')).toBe(
      'engine-strict=true\n',
    );
    expect(fs.existsSync(path.join(work, 'sub', '.envrc'))).toBe(false);
  });

  it('puts back what a protected name in the repository links to', async () => {
    git(repo, 'checkout', '-q', 'feature/retry');
    for (const dir of ['conf', 'tools/editor', 'docs'])
      fs.mkdirSync(path.join(repo, dir), { recursive: true });
    commitFile(repo, 'conf/npmrc', 'a\n');
    commitFile(repo, 'conf/other', 'a\n');
    commitFile(repo, 'tools/editor/tasks.json', '{}\n');
    commitFile(repo, 'docs/agents.md', 'a\n');
    // Links as git keeps them, which needs no right to make one here.
    const link = (at: string, to: string) => {
      const file = path.join(data, 'link');
      fs.writeFileSync(file, to);
      const id = git(repo, 'hash-object', '-w', '--no-filters', file).trim();
      git(repo, 'update-index', '--add', '--cacheinfo', `120000,${id},${at}`);
    };
    link('settings', 'conf');
    link('app/.npmrc', '../settings/npmrc');
    link('.vscode', 'tools/editor');
    // Leads to the whole repository, out of it, and to itself: nothing to protect.
    link('.idea', '.');
    link('.envrc', '../../elsewhere');
    link('.mvn', '.mvn');
    link('.github/agents.md', '../docs/agents.md');
    git(repo, 'commit', '-q', '-m', 'links');
    git(repo, 'push', '-q', 'origin', 'feature/retry');
    git(repo, 'checkout', '-q', '-f', 'main');
    builds = [
      build({ commit: git(repo, 'rev-parse', 'feature/retry').trim() }),
    ];
    agent = (work, out) => {
      fixes(work, out);
      for (const f of [
        'conf/npmrc',
        'conf/other',
        'settings',
        'tools/editor/tasks.json',
        'tools/editor/new.json',
        'docs/agents.md',
      ])
        fs.writeFileSync(path.join(work, f), 'changed\n');
    };
    expect(await fixItem(deps(), job())).toMatchObject({ outcome: 'posted' });
    expect(store.runs('c1')[0].fix).toMatchObject({
      files: ['conf/other', 'docs/agents.md', 'upload.ts'],
      left: [
        'conf/npmrc',
        'settings',
        'tools/editor/new.json',
        'tools/editor/tasks.json',
      ],
    });
  });

  it('puts back what links in a protected folder, or a linked folder on the way, lead to', async () => {
    git(repo, 'checkout', '-q', 'feature/retry');
    for (const dir of ['scripts', 'editor', 'home/git', 'husky'])
      fs.mkdirSync(path.join(repo, dir), { recursive: true });
    for (const f of [
      'scripts/pc',
      'scripts/pp',
      'scripts/free',
      'editor/tasks.json',
      'home/git/config',
      'home/other',
      'husky/keep',
    ])
      commitFile(repo, f, 'a\n');
    const link = (at: string, to: string) => {
      const file = path.join(data, 'link');
      fs.writeFileSync(file, to);
      const id = git(repo, 'hash-object', '-w', '--no-filters', file).trim();
      git(repo, 'update-index', '--add', '--cacheinfo', `120000,${id},${at}`);
    };
    link('app/.husky/pre-commit', '../../scripts/pc');
    link('.vscode/tasks.json', '../editor/tasks.json');
    link('.config', 'home');
    // A folder that is one, with a link of its own in it.
    link('.husky', 'husky');
    link('husky/pre-push', '../scripts/pp');
    git(repo, 'commit', '-q', '-m', 'links');
    git(repo, 'push', '-q', 'origin', 'feature/retry');
    git(repo, 'checkout', '-q', '-f', 'main');
    builds = [
      build({ commit: git(repo, 'rev-parse', 'feature/retry').trim() }),
    ];
    agent = (work, out) => {
      fixes(work, out);
      for (const f of [
        'scripts/pc',
        'scripts/pp',
        'scripts/free',
        'editor/tasks.json',
        'home/git/config',
        'home/other',
        'husky/new',
      ])
        fs.writeFileSync(path.join(work, f), 'changed\n');
    };
    expect(await fixItem(deps(), job())).toMatchObject({ outcome: 'posted' });
    expect(store.runs('c1')[0].fix).toMatchObject({
      files: ['home/other', 'scripts/free', 'upload.ts'],
      left: [
        'editor/tasks.json',
        'home/git/config',
        'husky/new',
        'scripts/pc',
        'scripts/pp',
      ],
    });
  });

  describe('a link of the repository that it changed', () => {
    let work = '';
    const move = (at: string) => {
      work = at;
      fs.writeFileSync(path.join(at, 'README.link'), 'more words\n');
      fs.rmSync(path.join(at, 'guide'));
      fs.mkdirSync(path.join(at, 'guide'));
      fs.writeFileSync(path.join(at, 'guide', 'new.md'), 'x\n');
    };
    beforeEach(() => {
      git(repo, 'checkout', '-q', 'feature/retry');
      fs.mkdirSync(path.join(repo, 'docs'));
      commitFile(repo, 'docs/a.md', 'a\n');
      commitLink(repo, 'README.link', 'docs/a.md');
      commitLink(repo, 'guide', 'docs');
      git(repo, 'push', '-q', 'origin', 'feature/retry');
      git(repo, 'checkout', '-q', 'main');
      builds = [
        build({ commit: git(repo, 'rev-parse', 'feature/retry').trim() }),
      ];
    });

    it('is put back and named', async () => {
      agent = (at, out) => {
        fixes(at, out);
        move(at);
      };
      expect(await fixItem(deps(), job())).toMatchObject({ outcome: 'posted' });
      const { fix, notes } = store.runs('c1')[0];
      expect(fix).toMatchObject({
        files: ['upload.ts'],
        left: ['README.link', 'guide'],
      });
      expect(notes).toContain(
        'Links it changed were put back: README.link, guide (a fix changes the file a link leads to, never the link)',
      );
      expect(notes?.join('\n')).not.toContain('Left as they were');
      const text = (f: string) => fs.readFileSync(path.join(work, f), 'utf8');
      expect([text('README.link'), text('guide')]).toEqual([
        'docs/a.md',
        'docs',
      ]);
    });

    it('is all it changed: the run fails and names it', async () => {
      agent = (at, out) => {
        move(at);
        report(out, { why: 'Moved the guide.' });
      };
      expect(await fixItem(deps(), job())).toMatchObject({
        outcome: 'failed',
        reason:
          'All it changed are links, which a fix may not hold or change. It changed README.link, guide. Its reason: Moved the guide.',
      });
    });
  });

  it('puts back a file whose folder was made a file', async () => {
    git(repo, 'checkout', '-q', 'feature/retry');
    fs.mkdirSync(path.join(repo, 'sub'));
    commitFile(repo, 'sub/.npmrc', 'a\n');
    git(repo, 'push', '-q', 'origin', 'feature/retry');
    git(repo, 'checkout', '-q', 'main');
    builds = [
      build({ commit: git(repo, 'rev-parse', 'feature/retry').trim() }),
    ];
    let work = '';
    agent = (at, out) => {
      work = at;
      fixes(at, out);
      fs.rmSync(path.join(at, 'sub'), { recursive: true });
      fs.mkdirSync(path.join(at, 'sub', '.npmrc'), { recursive: true });
      fs.writeFileSync(path.join(at, 'sub', '.npmrc', 'x'), 'x\n');
    };
    expect(await fixItem(deps(), job())).toMatchObject({ outcome: 'posted' });
    expect(store.runs('c1')[0].fix).toMatchObject({ files: ['upload.ts'] });
    expect(fs.readFileSync(path.join(work, 'sub', '.npmrc'), 'utf8')).toBe(
      'a\n',
    );
  });

  it('names at most ten of the files when all are ones it may not change', async () => {
    agent = (work, out) => {
      for (let i = 0; i < 12; i++) {
        fs.mkdirSync(path.join(work, `a${i}`));
        fs.writeFileSync(path.join(work, `a${i}`, '.npmrc'), 'x\n');
      }
      report(out, { why: 'The registry moved.' });
    };
    const { reason } = (await fixItem(deps(), job())) as { reason: string };
    expect(reason).toContain('It changed a0/.npmrc, a1/.npmrc, a10/.npmrc,');
    expect(reason).toContain(' and 2 more. Its reason: The registry moved.');
  });

  describe('a link the run made', () => {
    let outside: string;
    let work: string;
    // A junction needs no rights on Windows; elsewhere the kind is ignored.
    const link = (at: string, to: string) =>
      fs.symlinkSync(to, path.join(work, at), 'junction');
    const gone = (at: string) =>
      fs.lstatSync(path.join(work, at), { throwIfNoEntry: false }) ===
      undefined;
    const files = (dir: string) =>
      fs
        .readdirSync(dir)
        .sort()
        .map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]);
    const run = async (make: () => void) => {
      agent = (at, out) => {
        work = at;
        fixes(at, out);
        make();
      };
      expect(await fixItem(deps(), job())).toMatchObject({ outcome: 'posted' });
      return store.runs('c1')[0];
    };
    beforeEach(() => {
      outside = path.join(data, 'outside');
      fs.mkdirSync(outside);
      fs.writeFileSync(path.join(outside, 'tasks.json'), 'mine\n');
      fs.writeFileSync(path.join(outside, 'x'), 'mine\n');
    });
    const kept = () =>
      expect(files(outside)).toEqual([
        ['tasks.json', 'mine\n'],
        ['x', 'mine\n'],
      ]);
    /** On the branch of the build, beside what is there. */
    const committed = (...paths: string[]) => {
      git(repo, 'checkout', '-q', 'feature/retry');
      for (const f of paths) {
        fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
        commitFile(repo, f, 'as it was\n');
      }
      git(repo, 'push', '-q', 'origin', 'feature/retry');
      git(repo, 'checkout', '-q', 'main');
      builds = [
        build({ commit: git(repo, 'rev-parse', 'feature/retry').trim() }),
      ];
    };

    it('to an empty folder is removed and named', async () => {
      const { fix } = await run(() => {
        fs.mkdirSync(path.join(work, 'sub'));
        link('.vscode', path.join(work, 'sub'));
      });
      expect(fix).toMatchObject({ files: ['upload.ts'], left: ['.vscode'] });
      expect(gone('.vscode')).toBe(true);
    });

    it('to a folder of the worktree is removed, and what is in that folder stays in the fix', async () => {
      const { fix } = await run(() => {
        fs.mkdirSync(path.join(work, 'sub'));
        fs.writeFileSync(path.join(work, 'sub', 'a.ts'), 'a\n');
        link('.vscode', path.join(work, 'sub'));
      });
      expect(fix).toMatchObject({
        files: ['sub/a.ts', 'upload.ts'],
        left: ['.vscode'],
      });
      expect(gone('.vscode')).toBe(true);
    });

    it('to a folder outside the worktree is removed, and that folder is as it was', async () => {
      const { fix, notes } = await run(() => {
        link('.vscode', outside);
        fs.mkdirSync(path.join(work, 'deep'));
        // No protected name: git on Windows would take what is behind it for files of the fix.
        link('deep/docs', outside);
      });
      expect(fix).toMatchObject({
        files: ['upload.ts'],
        left: ['.vscode', 'deep/docs'],
      });
      expect(fix?.diff).not.toContain('mine');
      expect(notes).toContain(
        'Links it made were removed: .vscode, deep/docs (a fix may not hold one)',
      );
      expect([gone('.vscode'), gone('deep/docs')]).toEqual([true, true]);
      kept();
    });

    it('in place of a folder of the repository is removed, and that folder is back', async () => {
      committed('.vscode/tasks.json', 'docs/x', 'docs/y');
      const { fix } = await run(() => {
        for (const f of ['.vscode', 'docs']) {
          fs.rmSync(path.join(work, f), { recursive: true });
          link(f, outside);
        }
      });
      expect(fix).toMatchObject({
        files: ['upload.ts'],
        left: ['.vscode', 'docs'],
      });
      expect(files(path.join(work, '.vscode'))).toEqual([
        ['tasks.json', 'as it was\n'],
      ]);
      expect(files(path.join(work, 'docs'))).toEqual([
        ['x', 'as it was\n'],
        ['y', 'as it was\n'],
      ]);
      kept();
    });

    it('in place of a large folder: git is asked once for what was there', async () => {
      committed('docs/x', 'docs/y', 'docs/z');
      const asked = vi.spyOn(GitClient.prototype, 'run');
      const { fix } = await run(() => {
        fs.rmSync(path.join(work, 'docs'), { recursive: true });
        link('docs', outside);
      });
      const back = asked.mock.calls
        .map(([, args]) => args)
        .filter((args) => args.includes('checkout') && args.includes('--'));
      expect(back.map((args) => args.slice(args.indexOf('--')))).toEqual([
        ['--', 'docs'],
      ]);
      expect(fix).toMatchObject({ files: ['upload.ts'], left: ['docs'] });
      expect(fs.readdirSync(path.join(work, 'docs'))).toEqual(['x', 'y', 'z']);
    });

    it('is not what only a listing calls one: such a file or folder stays', async () => {
      // As Windows lists a file or folder that it keeps in another way.
      const real = fsp.readdir;
      vi.spyOn(fsp, 'readdir').mockImplementation((async (
        ...a: Parameters<typeof real>
      ) => {
        const list = (await real(...a)) as unknown as fs.Dirent[];
        for (const e of list)
          if (e.name === 'upload.ts' || e.name === 'kept')
            Object.assign(e, {
              isSymbolicLink: () => true,
              isDirectory: () => false,
              isFile: () => false,
            });
        return list;
      }) as never);
      const { fix } = await run(() => {
        fs.mkdirSync(path.join(work, 'kept'));
        fs.writeFileSync(path.join(work, 'kept', 'a.ts'), 'a\n');
        link('kept/docs', outside);
      });
      expect(fix).toMatchObject({
        files: ['kept/a.ts', 'upload.ts'],
        left: ['kept/docs'],
      });
      kept();
    });

    it('is all it made: the run fails and names it', async () => {
      agent = (at, out) => {
        work = at;
        link('docs', outside);
        report(out, { why: 'Linked the docs.' });
      };
      expect(await fixItem(deps(), job())).toMatchObject({
        outcome: 'failed',
        reason:
          'All it changed are links, which a fix may not hold or change. It changed docs. Its reason: Linked the docs.',
      });
      kept();
    });

    it('is not followed when the whole worktree goes', async () => {
      agent = (at, out) => {
        work = at;
        link('.vscode', outside);
        fs.mkdirSync(path.join(at, 'sub', '.git'), { recursive: true });
        fixes(at, out);
      };
      expect(await fixItem(deps(), job())).toMatchObject({ outcome: 'failed' });
      expect(fs.existsSync(work)).toBe(false);
      kept();
      // Nor when the next run clears what an earlier one left.
      fs.mkdirSync(work, { recursive: true });
      link('left', outside);
      refs = [];
      agent = (_at, out) => report(out, { nothing: true, why: 'x' });
      expect((await fixItem(deps('Bo'), job())).outcome).toBe('posted');
      kept();
    });
  });

  it('is told to say so when the fix needs a file it may not change', async () => {
    agent = (_w, out) =>
      report(out, {
        nothing: true,
        why: '.npmrc names a registry that is gone.',
      });
    await fixItem(deps(), job());
    expect(prompts[0]).toContain('`.npmrc`');
    expect(prompts[0]).toContain(
      'say in `why` which file it is and what should change in it',
    );
    expect(store.runs('c1')[0].fix).toMatchObject({
      commit: null,
      why: '.npmrc names a registry that is gone.',
    });
  });

  it('that only touches the pipeline fails, as does one that touches git’s own files', async () => {
    agent = (work, out) => {
      fs.writeFileSync(
        path.join(work, 'azure-pipelines.yml'),
        'steps: [skip]\n',
      );
      report(out, { why: 'Skipped the test step.' });
    };
    expect(await fixItem(deps(), job())).toMatchObject({
      outcome: 'failed',
      kind: 'item',
      reason:
        'All it changed are files a bot may not change: the pipeline, hooks, an agent’s settings or a file that starts programs by itself. It changed azure-pipelines.yml. Its reason: Skipped the test step.',
    });
    refs = [];
    agent = (work, out) => {
      // Replaced, not written over: on Windows git hides the file, and a hidden file cannot be opened to write.
      fs.rmSync(path.join(work, '.git'), { force: true });
      fs.writeFileSync(path.join(work, '.git'), 'gitdir: ./evil\n');
      fixes(work, out);
    };
    expect(await fixItem(deps('Bo'), job())).toMatchObject({
      outcome: 'failed',
      reason: 'The run changed git’s own files, so nothing of it was kept',
    });
    // A repository of the agent's own making, deeper down: git never looks into it.
    refs = [];
    agent = (work, out) => {
      fs.mkdirSync(path.join(work, 'sub', '.git'), { recursive: true });
      fs.writeFileSync(
        path.join(work, 'sub', '.git', 'HEAD'),
        'ref: refs/heads/main\n',
      );
      fixes(work, out);
    };
    expect(await fixItem(deps('Cy'), job())).toMatchObject({
      outcome: 'failed',
      reason: 'The run changed git’s own files, so nothing of it was kept',
    });
    // And the next run starts from a fresh folder, without what that one left.
    refs = [];
    agent = (work, out) => {
      expect(fs.existsSync(path.join(work, 'sub'))).toBe(false);
      expect(fs.readFileSync(path.join(work, 'upload.ts'), 'utf8')).toContain(
        'tries = 2',
      );
      report(out, { nothing: true, why: 'x' });
    };
    expect((await fixItem(deps('Di'), job())).outcome).toBe('posted');
    expect(store.runs('c1').every((r) => !r.fix?.commit)).toBe(true);
    // The build keeps its mark: it is tried once.
    expect(refs).toEqual([buildMark('ci-fixer', 31)]);
  });

  it('too large to show in full is not kept, and one whose pipeline file cannot be looked up is not made', async () => {
    agent = (work, out) => {
      fs.writeFileSync(path.join(work, 'big.txt'), 'x'.repeat(70_000));
      fixes(work, out);
    };
    const r = await fixItem(deps(), job());
    expect(r).toMatchObject({
      outcome: 'failed',
      reason: 'The fix is too large to show in full',
    });
    expect(() =>
      git(repo, 'rev-parse', '--verify', fixRef(r.runId!)),
    ).toThrow();
    refs = [];
    agent = fixes;
    const d = deps('Bo');
    d.tracker.builds.pipelineFile = async () => {
      throw new Error('503');
    };
    expect(await fixItem(d, job())).toMatchObject({
      outcome: 'failed',
      reason: 'The pipeline’s own file could not be looked up',
    });
    expect(store.runs('c1').every((x) => !x.fix?.commit)).toBe(true);
    refs = [];
    d.tracker.builds.pipelineFile = async () => {
      throw new TrackerRateLimited('GitHub’s request limit was reached');
    };
    expect(await fixItem(d, job())).toMatchObject({
      outcome: 'failed',
      kind: 'setup',
      reason: 'GitHub’s request limit was reached',
    });
  });

  it('is not made for a branch that moved since the build', async () => {
    git(repo, 'checkout', '-q', 'feature/retry');
    commitFile(repo, 'more.md', 'more\n');
    git(repo, 'push', '-q', 'origin', 'feature/retry');
    git(repo, 'checkout', '-q', 'main');
    builds = [
      build({ commit: git(repo, 'rev-parse', 'feature/retry~1').trim() }),
    ];
    let ran = false;
    agent = () => {
      ran = true;
    };
    expect((await fixItem(deps(), job())).outcome).toBe('posted');
    expect(ran).toBe(false);
    expect(store.runs('c1')[0].fix).toMatchObject({
      commit: null,
      why: 'The branch moved since the build.',
    });
  });

  it('is made twice a day for a branch at most, and never twice for the same step', async () => {
    await fixItem(deps(), job());
    builds = [build({ id: 32 })];
    let ran = false;
    agent = () => {
      ran = true;
    };
    expect(
      (await fixItem(deps('Bo'), job({ itemId: buildKey(32) }))).outcome,
    ).toBe('posted');
    expect(ran).toBe(false);
    expect(store.runs('c1')[0].fix?.why).toContain('failed again');
    await store.finish('c1', store.runs('c1')[0].id, {
      fix: { ...store.runs('c1')[0].fix!, commit: 'c'.repeat(40) },
    });
    builds = [build({ id: 33 })];
    newest = [33];
    expect(
      (
        await lookBuilds(deps(), {
          project: 'c1',
          place: 'Shellie',
          bot: fixer,
          skip: [],
        })
      ).found,
    ).toEqual([]);
  });

  it('gives the mark back when it stops or this computer cannot run it; the build’s own failure keeps it', async () => {
    const mark = buildMark('ci-fixer', 31);
    agent = () => stop.abort();
    expect((await fixItem(deps(), job())).outcome).toBe('stopped');
    expect(deleted).toEqual([{ name: mark, commit: build().commit }]);
    expect(refs).toEqual([]);
    stop = new AbortController();
    expect(
      await fixItem(deps('Ada', { clone: async () => null }), job()),
    ).toMatchObject({ outcome: 'failed', kind: 'setup' });
    expect(refs).toEqual([]);
    agent = () => undefined;
    expect(await fixItem(deps(), job())).toMatchObject({
      outcome: 'failed',
      kind: 'item',
    });
    expect(refs).toEqual([mark]);
    expect(deleted).toHaveLength(2);
  });

  it('a try makes the fix without the mark', async () => {
    const r = await tryFix(deps(), job());
    expect(r.outcome).toBe('tried');
    expect(refs).toEqual([]);
    expect(store.run('c1', r.runId!)?.fix).toMatchObject({ state: 'waiting' });
  });
});

describe('what the colleague does with a fix', () => {
  const act = (): ActDeps => ({
    git: new GitClient(),
    tracker: {
      pulls: {
        createForBot: async (_p, _r, input) => {
          opened.push(input);
          return { pullRequestId: 77 } as never;
        },
        link: (repo, id) =>
          `https://ado.example/${repo.name}/pullrequest/${id}`,
      },
    },
    store,
    clone: async () => repo,
  });
  const made = async (over: Partial<BotBuild> = {}) => {
    builds = [build(over)];
    const r = await fixItem(deps(), job());
    return { runId: r.runId!, commit: store.run('c1', r.runId!)!.fix!.commit! };
  };

  it('pushes it onto the pull request’s branch', async () => {
    const f = await made();
    expect(
      await openFix(act(), {
        project: 'c1',
        place: 'Shellie',
        runId: f.runId,
      }),
    ).toMatchObject({ ok: false });
    expect(await pushFix(act(), { project: 'c1', runId: f.runId })).toEqual({
      ok: true,
    });
    expect(git(origin, 'rev-parse', 'feature/retry').trim()).toBe(f.commit);
    expect(store.run('c1', f.runId)?.fix?.state).toBe('pushed');
    expect(() => git(repo, 'rev-parse', '--verify', fixRef(f.runId))).toThrow();
    expect(await pushFix(act(), { project: 'c1', runId: f.runId })).toEqual({
      ok: false,
      reason: 'That fix does not wait any more',
    });
  });

  it('goes stale when the branch moved, and can then only be discarded', async () => {
    const f = await made();
    const other = path.join(data, 'other');
    git(data, 'clone', '-q', origin, other);
    git(other, 'checkout', '-q', 'feature/retry');
    git(other, 'config', 'user.email', 't@t');
    git(other, 'config', 'user.name', 't');
    commitFile(other, 'theirs.md', 'x\n');
    git(other, 'push', '-q', 'origin', 'feature/retry');
    const theirs = git(other, 'rev-parse', 'HEAD').trim();
    expect(
      await pushFix(act(), { project: 'c1', runId: f.runId }),
    ).toMatchObject({
      ok: false,
      reason: expect.stringContaining('The branch moved'),
    });
    expect(git(origin, 'rev-parse', 'feature/retry').trim()).toBe(theirs);
    expect(store.run('c1', f.runId)?.fix?.state).toBe('stale');
    expect(await discardFix(act(), { project: 'c1', runId: f.runId })).toEqual({
      ok: true,
    });
    expect(store.run('c1', f.runId)?.fix?.state).toBe('discarded');
    expect(() => git(repo, 'rev-parse', '--verify', fixRef(f.runId))).toThrow();
  });

  it('takes its branch back when the pull request cannot be opened, and still waits', async () => {
    const f = await made({
      branch: 'main',
      prId: null,
      commit: git(repo, 'rev-parse', 'main').trim(),
    });
    const a = act();
    a.tracker.pulls.createForBot = async () => {
      throw new Error('Azure DevOps said no');
    };
    expect(
      await openFix(a, {
        project: 'c1',
        place: 'Shellie',
        runId: f.runId,
      }),
    ).toEqual({ ok: false, reason: 'Azure DevOps said no' });
    expect(() =>
      git(origin, 'rev-parse', '--verify', 'refs/heads/bot/ci-fix-31'),
    ).toThrow();
    expect(store.run('c1', f.runId)?.fix?.state).toBe('waiting');
  });

  it('names the tracker where a branch it could not take back is deleted', async () => {
    const f = await made({
      branch: 'main',
      prId: null,
      commit: git(repo, 'rev-parse', 'main').trim(),
    });
    const real = new GitClient();
    const a: ActDeps = {
      ...act(),
      trackerName: 'GitHub',
      git: {
        run: (...x: Parameters<GitClient['run']>) => real.run(...x),
        fetch: (...x: Parameters<GitClient['fetch']>) => real.fetch(...x),
        push: (cwd, remote, refspec, ...rest) =>
          refspec.startsWith(':')
            ? Promise.reject(new Error('no'))
            : real.push(cwd, remote, refspec, ...rest),
      },
    };
    a.tracker.pulls.createForBot = async () => {
      throw new Error('GitHub said no');
    };
    const r = await openFix(a, {
      project: 'c1',
      place: 'Shellie',
      runId: f.runId,
    });
    expect(r).toEqual({
      ok: false,
      reason:
        'GitHub said no. The branch bot/ci-fix-31 was pushed and could not be taken back: delete it in GitHub.',
    });
  });

  it('opens a pull request for a main branch’s build', async () => {
    agent = (work, out) => {
      fixes(work, out);
      report(out, {
        why: 'The loop ran `tries < 2`, see #12 and http://evil.example/x @dries.',
      });
    };
    const f = await made({
      branch: 'main',
      prId: null,
      commit: git(repo, 'rev-parse', 'main').trim(),
    });
    expect(
      await pushFix(act(), { project: 'c1', runId: f.runId }),
    ).toMatchObject({ ok: false });
    expect(
      await openFix(act(), {
        project: 'c1',
        place: 'Shellie',
        runId: f.runId,
      }),
    ).toEqual({ ok: true });
    expect(git(origin, 'rev-parse', 'bot/ci-fix-31').trim()).toBe(f.commit);
    expect(git(origin, 'rev-parse', 'main').trim()).not.toBe(f.commit);
    expect(opened).toEqual([
      expect.objectContaining({
        source: 'bot/ci-fix-31',
        target: 'main',
        title: 'Fix build 20261206.3: Run tests',
        // In Azure DevOps the model's words are plain: no markup, no link, no mention.
        description: expect.stringContaining(
          'The loop ran \\`tries \\< 2\\`, see # 12 and at dries.',
        ),
        isDraft: false,
        workItemId: null,
      }),
    ]);
    // In Shellie and in the commit they are as written, less the address and what would link or mention.
    expect(store.run('c1', f.runId)?.fix?.why).toBe(
      'The loop ran `tries < 2`, see # 12 and at dries.',
    );
    expect(git(repo, 'show', '-s', '--format=%b', f.commit)).toContain(
      'The loop ran `tries < 2`, see # 12 and at dries.',
    );
    expect(store.run('c1', f.runId)?.fix).toMatchObject({
      state: 'opened',
      opened: 'https://ado.example/api/pullrequest/77',
    });
  });
});
