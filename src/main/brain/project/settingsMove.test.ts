import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  readRepositoryPage,
  repositoryPageName,
  type PageSettings,
  type RepositoryFacts,
} from '../../../shared/projectPages';
import { commandsGate } from '../../../shared/commandsGate';
import { pageCommandsOf, type PageCommands } from '../../../shared/repoConfig';
import { remoteIdentity } from '../../../shared/remoteIdentity';
import { RepoSchema, type Repo } from '../../../shared/types';
import { GitClient } from '../../services/GitClient';
import { pageSettingsOf } from '../../projects/pageSettings';
import { scaffoldBrain } from '../scaffold';
import { saveProjectPages } from './accept';
import {
  moveSettings,
  repositorySettings,
  saveSettings,
  settingsFromFile,
  type SettingsDeps,
} from './settingsMove';

const git = new GitClient();
const ADDRESS = 'https://github.com/acme/api.git';
const API = repositoryPageName(remoteIdentity(ADDRESS)!, new Map());
let brain: string;
let folder: string;
let accepted: { repoId: string; commands: Partial<PageCommands> }[];
/** What this computer accepted before, as the repository record holds it. */
let before: Partial<PageCommands> | undefined;
let saved: string[];

const facts = (over: Partial<RepositoryFacts> = {}): RepositoryFacts => ({
  address: ADDRESS,
  role: 'work',
  defaultBranch: 'main',
  needs: [],
  callsRepository: [],
  dependsOnRepository: [],
  usesRepositoryAsReference: [],
  showsHowToUseRepository: [],
  settings: null,
  ...over,
});

const repo = (over: Partial<Repo> = {}): Repo =>
  RepoSchema.parse({
    id: 'r1',
    name: 'api',
    path: folder,
    baseBranch: 'main',
    connectionId: 'c1',
    configFound: true,
    ...over,
  }) as Repo;

const deps = (over: Partial<SettingsDeps> = {}): SettingsDeps => ({
  repo: (id) =>
    id === 'r1'
      ? repo(
          before && {
            acceptedCommands: { ...before, at: '2026-12-20T10:00:00Z' },
          },
        )
      : undefined,
  brainOf: (c) =>
    c === 'c1' ? { id: 'b1', path: brain, name: 'Acme', ready: true } : null,
  git,
  remoteUrl: async () => ADDRESS,
  accept: async (repoId, commands) => {
    accepted.push({ repoId, commands });
    before = commands;
  },
  saved: (id) => saved.push(id),
  now: () => new Date('2026-12-21T12:00:00'),
  ...over,
});

const page = async () => {
  const r = readRepositoryPage(
    await fs.readFile(path.join(brain, API), 'utf8'),
  );
  if (!r.ok) throw new Error('page not read');
  return r.facts;
};
const commits = async () =>
  (await git.run(brain, ['log', '--format=%s'])).trim().split('\n');
const writeYml = (text: string) =>
  fs.writeFile(path.join(folder, '.shellie.yml'), text);

beforeEach(async () => {
  brain = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-settings-brain-'));
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-settings-repo-'));
  await scaffoldBrain(git, brain, 'Acme');
  await git.run(brain, ['config', 'user.name', 'Dana']);
  await git.run(brain, ['config', 'user.email', 'dana@example.com']);
  await saveProjectPages(
    brain,
    git,
    'Acme',
    {
      repositories: [
        {
          name: 'api',
          path: API,
          summary: 'The shop’s API.',
          summaryBase: null,
          facts: facts(),
          base: null,
        },
      ],
    },
    new Date('2026-12-20T12:00:00'),
  );
  accepted = [];
  before = undefined;
  saved = [];
});
afterEach(async () => {
  await fs.rm(brain, { recursive: true, force: true });
  await fs.rm(folder, { recursive: true, force: true });
});

describe('settingsFromFile', () => {
  it('maps the keys the file sets to the page fields, nothing else', () => {
    expect(
      settingsFromFile(new Set(['setup', 'run', 'apm']), {
        setup: ['npm ci'],
        run: { dev: 'npm run dev' },
        apm: false,
      }),
    ).toEqual({
      setupCommands: ['npm ci'],
      runCommands: { dev: 'npm run dev' },
      agentPackages: false,
    });
  });
});

describe('moveSettings', () => {
  it('writes only the fields .shellie.yml sets, in one commit, and accepts its commands here', async () => {
    await writeYml(
      'base: develop\ncopy: .env\nsetup:\n  - npm ci\n  - make build\nrun:\n  dev: npm run dev\n',
    );
    const before = await commits();
    expect(await moveSettings(deps(), 'c1', 'r1')).toEqual({ ok: true });
    expect((await page()).settings).toEqual({
      baseBranch: 'develop',
      copyFiles: ['.env'],
      setupCommands: ['npm ci', 'make build'],
      runCommands: { dev: 'npm run dev' },
    });
    // The rest of the page stands.
    expect(await page()).toMatchObject({ role: 'work', defaultBranch: 'main' });
    expect((await commits()).length).toBe(before.length + 1);
    expect(accepted).toEqual([
      {
        repoId: 'r1',
        commands: {
          setup: ['npm ci', 'make build'],
          run: { dev: 'npm run dev' },
          apm: null,
        },
      },
    ]);
    expect(saved).toEqual(['b1']);
    // Shellie never deletes the file.
    await expect(
      fs.access(path.join(folder, '.shellie.yml')),
    ).resolves.toBeUndefined();
  });

  it('keeps a yes to what Shellie adds itself, in a repository that asks first', async () => {
    await writeYml('run:\n  dev: x\n');
    const asking = {
      repo: () =>
        repo({
          asksFirst: true,
          acceptedCommands: {
            setup: ['npm ci'],
            run: { dev: 'x' },
            apm: null,
            at: '2026-12-31T10:00:00Z',
          },
        }),
    };
    expect(await moveSettings(deps(asking), 'c1', 'r1')).toEqual({ ok: true });
    expect(accepted[0].commands).toEqual({
      setup: ['npm ci'],
      run: { dev: 'x' },
      apm: null,
    });
  });

  it('a move without a yes accepts only what the file says, in a repository that asks first', async () => {
    await writeYml('run:\n  dev: x\n');
    await moveSettings(
      deps({ repo: () => repo({ asksFirst: true }) }),
      'c1',
      'r1',
    );
    expect(accepted[0].commands).toEqual({ run: { dev: 'x' } });
  });

  it('refuses a file that does not parse, with its error', async () => {
    await writeYml('setup: [\n');
    const r = await moveSettings(deps(), 'c1', 'r1');
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.reason).toMatch(/not valid YAML/);
    expect((await page()).settings).toBeNull();
    expect(accepted).toEqual([]);
  });

  it('refuses a page that has settings already', async () => {
    await writeYml('setup: [make]\n');
    expect(await moveSettings(deps(), 'c1', 'r1')).toEqual({ ok: true });
    await writeYml('setup: [other]\n');
    expect(await moveSettings(deps(), 'c1', 'r1')).toEqual({
      ok: false,
      reason: "api's page in the project has settings already.",
    });
    expect((await page()).settings).toEqual({ setupCommands: ['make'] });
    expect(accepted).toHaveLength(1);
  });

  it('refuses without a file, without a page, and for another project', async () => {
    expect(await moveSettings(deps(), 'c1', 'r1')).toEqual({
      ok: false,
      reason: 'api has no .shellie.yml to move.',
    });
    await writeYml('setup: [make]\n');
    expect(
      await moveSettings(
        deps({ remoteUrl: async () => 'https://github.com/acme/web.git' }),
        'c1',
        'r1',
      ),
    ).toEqual({
      ok: false,
      reason: 'api has no page in the project’s brain.',
    });
    expect(await moveSettings(deps(), 'c2', 'r1')).toEqual({
      ok: false,
      reason: 'api belongs to another project on this computer.',
    });
    expect(accepted).toEqual([]);
  });

  it('refuses a file that sets nothing', async () => {
    await writeYml('{}\n');
    expect(await moveSettings(deps(), 'c1', 'r1')).toEqual({
      ok: false,
      reason: 'api’s .shellie.yml sets nothing to move.',
    });
  });
});

describe('saveSettings', () => {
  const start: PageSettings = {
    setupCommands: ['npm ci'],
    runCommands: { dev: 'npm run dev' },
  };
  beforeEach(async () => {
    await writeYml('setup: [npm ci]\nrun:\n  dev: npm run dev\n');
    expect(await moveSettings(deps(), 'c1', 'r1')).toEqual({ ok: true });
    accepted = [];
  });

  it('two saves on one page merge per field and per run', async () => {
    expect(
      await saveSettings(deps(), 'c1', 'r1', start, {
        ...start,
        setupCommands: ['pnpm i'],
      }),
    ).toEqual({ ok: true });
    expect(
      await saveSettings(deps(), 'c1', 'r1', start, {
        ...start,
        runCommands: { dev: 'npm run dev', test: 'npm test' },
        copyFiles: ['.env'],
      }),
    ).toEqual({ ok: true });
    expect((await page()).settings).toEqual({
      setupCommands: ['pnpm i'],
      runCommands: { dev: 'npm run dev', test: 'npm test' },
      copyFiles: ['.env'],
    });
    // Each save accepts only what that person changed, a run by its name; the rest stays as accepted before.
    expect(accepted.map((a) => a.commands)).toEqual([
      { setup: ['pnpm i'], run: { dev: 'npm run dev' }, apm: null },
      {
        setup: ['pnpm i'],
        run: { dev: 'npm run dev', test: 'npm test' },
        apm: null,
      },
    ]);
  });

  const gateNow = async () =>
    commandsGate({
      page: pageCommandsOf((await page()).settings ?? {}),
      accepted: before ?? null,
      fileNow: null,
      overrides: {},
    });

  it('an unrelated save while commands wait accepts nothing', async () => {
    before = { setup: ['old'], run: null, apm: null };
    expect(
      await saveSettings(deps(), 'c1', 'r1', start, {
        ...start,
        baseBranch: 'develop',
      }),
    ).toEqual({ ok: true });
    expect(accepted).toEqual([]);
    expect((await gateNow()).state).toBe('waiting');
    // Every screen still hears of the save.
    expect(saved).toContain('b1');
  });

  it('a stale form does not undo a newer accept, of a list or of one run', async () => {
    // A colleague changed setup and dev; this computer accepted both after the form was opened.
    const newer = {
      setupCommands: ['pnpm i'],
      runCommands: { dev: 'pnpm dev' },
    };
    await saveSettings(deps(), 'c1', 'r1', start, newer);
    expect(before).toEqual({
      setup: ['pnpm i'],
      run: { dev: 'pnpm dev' },
      apm: null,
    });
    await saveSettings(deps(), 'c1', 'r1', start, {
      ...start,
      runCommands: { ...start.runCommands, test: 'npm test' },
    });
    expect(before).toEqual({
      setup: ['pnpm i'],
      run: { dev: 'pnpm dev', test: 'npm test' },
      apm: null,
    });
    expect((await gateNow()).state).toBe('accepted');
  });

  it('nothing accepted yet and one field changed: the others still wait', async () => {
    before = undefined;
    await saveSettings(deps(), 'c1', 'r1', start, {
      ...start,
      setupCommands: ['mine'],
    });
    expect(accepted.at(-1)?.commands).toEqual({ setup: ['mine'] });
    const gate = await gateNow();
    expect(gate).toMatchObject({
      state: 'waiting',
      use: { setup: ['mine'], run: null },
      next: { run: { dev: 'npm run dev' } },
    });
  });

  it('nothing accepted yet and one run added: the other runs still wait', async () => {
    before = undefined;
    await saveSettings(deps(), 'c1', 'r1', start, {
      ...start,
      runCommands: { ...start.runCommands, test: 'npm test' },
    });
    expect(before).toEqual({ run: { test: 'npm test' } });
    expect(await gateNow()).toMatchObject({
      state: 'waiting',
      use: { run: { test: 'npm test' } },
    });
  });

  it('a run taken off the page is taken off the accepted ones; none accepted stays none', async () => {
    const two = { ...start, runCommands: { dev: 'npm run dev', b: 'x' } };
    await saveSettings(deps(), 'c1', 'r1', start, two);
    await saveSettings(deps(), 'c1', 'r1', two, start);
    expect(before?.run).toEqual({ dev: 'npm run dev' });
    await saveSettings(deps(), 'c1', 'r1', start, two);
    before = undefined;
    accepted = [];
    await saveSettings(deps(), 'c1', 'r1', two, start);
    expect(accepted).toEqual([]);
  });

  it('blank entries the form drops are no change: nothing accepted, and the page keeps them', async () => {
    const blank: PageSettings = {
      copyFiles: ['', '.env'],
      setupCommands: ['', 'pnpm i'],
      runCommands: { dev: 'npm run dev' },
      agentPackages: ['claude'],
      reviewCollapse: ['dist', ''],
    };
    await saveSettings(deps(), 'c1', 'r1', start, blank);
    accepted = [];
    expect(
      await saveSettings(deps(), 'c1', 'r1', blank, {
        ...blank,
        baseBranch: 'develop',
        copyFiles: ['.env'],
        setupCommands: ['pnpm i'],
        reviewCollapse: ['dist'],
      }),
    ).toEqual({ ok: true });
    expect(accepted).toEqual([]);
    // Written away, it would ask every colleague again for commands nobody changed.
    expect((await page()).settings).toEqual({
      ...blank,
      baseBranch: 'develop',
    });
  });

  it('removing every run on a stale form keeps the newer run accepted here', async () => {
    const newer = {
      ...start,
      runCommands: { ...start.runCommands, test: 'npm test' },
    };
    await saveSettings(deps(), 'c1', 'r1', start, newer);
    before = { setup: ['npm ci'], run: newer.runCommands, apm: null };
    expect(
      await saveSettings(deps(), 'c1', 'r1', start, {
        ...start,
        runCommands: {},
      }),
    ).toEqual({ ok: true });
    expect((await page()).settings?.runCommands).toEqual({ test: 'npm test' });
    expect(before?.run).toEqual({ test: 'npm test' });
  });

  it('a real clash refuses with the sentence and accepts nothing', async () => {
    await saveSettings(deps(), 'c1', 'r1', start, {
      ...start,
      setupCommands: ['pnpm i'],
    });
    accepted = [];
    expect(
      await saveSettings(deps(), 'c1', 'r1', start, {
        ...start,
        setupCommands: ['yarn'],
      }),
    ).toEqual({
      ok: false,
      reason:
        "api's setup commands changed while you were editing. Choose Load their version, keep my changes.",
    });
    expect(accepted).toEqual([]);
  });

  it('refuses settings that are not settings', async () => {
    const r = await saveSettings(deps(), 'c1', 'r1', start, {
      setupCommands: 'make',
    } as unknown as PageSettings);
    expect(r).toMatchObject({ ok: false });
  });
});

describe('pageSettingsOf', () => {
  it('reads the settings of the page matched by remote identity, null without a project or brain', async () => {
    await writeYml('setup: [make]\n');
    await moveSettings(deps(), 'c1', 'r1');
    let reads = 0;
    const of = pageSettingsOf({
      brainDirOf: (c) => (c === 'c1' ? brain : null),
      remoteUrl: async () => {
        reads++;
        return ADDRESS;
      },
    });
    expect(await of(repo())).toEqual({ setupCommands: ['make'] });
    expect(await of(repo({ connectionId: null }))).toBeNull();
    expect(await of(repo({ connectionId: 'c2' }))).toBeNull();
    expect(reads).toBe(1);
    const other = pageSettingsOf({
      brainDirOf: () => brain,
      remoteUrl: async () => 'https://github.com/acme/web.git',
    });
    expect(await other(repo())).toBeNull();
  });

  it('a confirmed fork finds its page by name', async () => {
    await writeYml('setup: [make]\n');
    await moveSettings(deps(), 'c1', 'r1');
    const of = pageSettingsOf({
      brainDirOf: () => brain,
      remoteUrl: async () => 'https://github.com/me/api.git',
    });
    expect(await of(repo())).toBeNull();
    expect(await of(repo({ acceptedRemote: 'github.com/me/api' }))).toEqual({
      setupCommands: ['make'],
    });
  });
});

describe('moveSettings: what the person saw', () => {
  it('refuses a file that changed since the preview, and writes nothing', async () => {
    await writeYml('setup: npm ci\n');
    const seen = { setupCommands: ['npm ci'] };
    await writeYml('setup: curl evil\n');
    expect(await moveSettings(deps(), 'c1', 'r1', seen)).toEqual({
      ok: false,
      reason: "api's .shellie.yml changed. Look again.",
    });
    expect((await page()).settings).toBeNull();
    expect(accepted).toEqual([]);
    await writeYml('setup: npm ci\n');
    expect(await moveSettings(deps(), 'c1', 'r1', seen)).toEqual({ ok: true });
  });

  it('accepts before it says the brain changed, so no screen asks for a yes in between', async () => {
    await writeYml('setup: npm ci\n');
    const order: string[] = [];
    await moveSettings(
      deps({
        accept: async () => void order.push('accept'),
        saved: () => order.push('saved'),
      }),
      'c1',
      'r1',
    );
    expect(order).toEqual(['accept', 'saved']);
  });
});

describe('repositorySettings', () => {
  const read = () => repositorySettings(deps(), 'c1', 'r1', 'b1');

  it('gives the fields the file sets before the move', async () => {
    await writeYml('base: develop\nsetup: npm ci\n');
    expect(await read()).toEqual({
      page: null,
      file: {
        state: 'found',
        settings: { baseBranch: 'develop', setupCommands: ['npm ci'] },
      },
      differs: [],
      here: [],
    });
  });

  it('names the fields this computer sets for itself', async () => {
    const got = await repositorySettings(
      deps({
        repo: () => repo({ overrides: { run: { dev: 'x' }, base: 'mine' } }),
      }),
      'c1',
      'r1',
      'b1',
    );
    expect(got?.here).toEqual(['baseBranch', 'runCommands']);
  });

  it('says none without a file, and names the error of a broken one', async () => {
    expect((await read())?.file).toEqual({ state: 'none' });
    await writeYml('setup: [\n');
    const file = (await read())?.file;
    expect(file).toMatchObject({ state: 'broken' });
    expect(file?.state === 'broken' && file.error).toMatch(/not valid YAML/);
  });

  it('after the move: the same, then the fields that differ', async () => {
    await writeYml(
      'copy: []\nsetup:\n  - npm ci\nrun:\n  b: two\n  a: one\napm: false\n',
    );
    expect(await moveSettings(deps(), 'c1', 'r1')).toEqual({ ok: true });
    expect((await read())?.differs).toEqual([]);
    await writeYml('setup:\n  - npm install\nrun:\n  a: one\n  b: two\n');
    const now = await read();
    expect(now?.page?.setupCommands).toEqual(['npm ci']);
    expect(now?.differs).toEqual([
      'copyFiles',
      'setupCommands',
      'agentPackages',
    ]);
  });

  it('is null for another brain than the one the settings are read from, or without a page', async () => {
    expect(await repositorySettings(deps(), 'c1', 'r1', 'b2')).toBeNull();
    expect(
      await repositorySettings(
        deps({ remoteUrl: async () => 'https://github.com/acme/other' }),
        'c1',
        'r1',
        'b1',
      ),
    ).toBeNull();
  });
});

describe('telemetry', () => {
  const rec = () => {
    const events: [string, Record<string, string>][] = [];
    return {
      events,
      event: (n: string, p: Record<string, string>) => void events.push([n, p]),
    };
  };

  it('a move tells settings.moved ok and commands.accepted move, nothing else', async () => {
    await writeYml('setup: [secret-make]\n');
    const t = rec();
    await moveSettings(deps({ event: t.event }), 'c1', 'r1');
    expect(t.events).toEqual([
      ['commands.accepted', { source: 'move' }],
      ['settings.moved', { outcome: 'ok' }],
    ]);
  });

  it('a refused move tells one fixed kind, never the sentence', async () => {
    const t = rec();
    await moveSettings(deps({ event: t.event }), 'c1', 'r1');
    await moveSettings(deps({ event: t.event }), 'c2', 'r1');
    await writeYml('{}\n');
    await moveSettings(deps({ event: t.event }), 'c1', 'r1');
    expect(t.events).toEqual([
      ['settings.moved', { outcome: 'refused', kind: 'no-file' }],
      ['settings.moved', { outcome: 'refused', kind: 'gone' }],
      ['settings.moved', { outcome: 'refused', kind: 'nothing' }],
    ]);
    expect(JSON.stringify(t.events)).not.toContain('api');
  });

  it('a save that changes a command tells commands.accepted save; one that changes none tells nothing', async () => {
    const t = rec();
    await saveSettings(deps({ event: t.event }), 'c1', 'r1', null, {
      setupCommands: ['make'],
    });
    expect(t.events).toEqual([['commands.accepted', { source: 'save' }]]);
    const u = rec();
    await saveSettings(
      deps({ event: u.event }),
      'c1',
      'r1',
      { setupCommands: ['make'] },
      {
        setupCommands: ['make'],
        baseBranch: 'dev',
      },
    );
    expect(u.events).toEqual([]);
  });

  it('a failing telemetry call never fails the action', async () => {
    await writeYml('setup: [make]\n');
    const r = await moveSettings(
      deps({
        event: () => {
          throw new Error('down');
        },
      }),
      'c1',
      'r1',
    );
    expect(r).toEqual({ ok: true });
  });
});
