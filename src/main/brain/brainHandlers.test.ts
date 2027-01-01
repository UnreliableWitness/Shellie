import { fakeCrypto } from '../test-helpers/fakeCrypto';
import { SITE, fakeConfluence, json } from './confluence/fakeConfluence';
import { SiteStore } from './confluence/SiteStore';
import { repositoryPageName } from '../../shared/projectPages';
import { remoteIdentity } from '../../shared/remoteIdentity';
import { ASK_LEFT_BY_QUIT } from '../../shared/brainAsk';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WAYS_SKILLS_NOT_READY } from '../../shared/ways';
import { updateConflicts } from './conflicts';
import { LessonStore } from './lessons/LessonStore';
import { LESSON_BUSY, LESSON_EMPTY } from './lessons/lessonPages';
import { WaysQueue } from './ways/WaysQueue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunInput } from './runRecorder';
import type { BrainRun } from '../../shared/brainRuns';
import type {
  AdoWikiPage,
  BrainJob,
  BrainJobKind,
  BrainWiki,
} from '../../shared/brain';
import type { GitHubClient } from '../trackers/github/GitHubClient';
import { TrackerError } from '../trackers/TrackerError';
import { BUSY } from './share/share';
import { agentReady, findingKey, NEWER_AGENT_WORDS } from '../../shared/brain';
import { updateTidy } from './tidy';
import type { Repo, Task } from '../../shared/types';
import { isFile } from '../fsRetry';
import { GitClient, GitError } from '../services/GitClient';
import {
  cleanupTempRepos,
  commitFile,
  git as sh,
  makeRepo,
} from '../test-helpers/gitRepo';
import { realGit, realGitFor } from '../test-helpers/useFakeGit';
import { BrainStore } from './BrainStore';
import {
  createBrainHandlers,
  TEAMS_FAILED_PUBLIC,
  PROJECT_FAILED_PUBLIC,
  WAYS_FAILED_PUBLIC,
  type BrainHandlerDeps,
} from './brainHandlers';
import { commitJobOutput, discardJobOutput } from './jobOutput';
import { parsePage } from './pages';
import { acquireLock, releaseLock } from './state';
import { isBrainFolder, scaffoldBrain } from './scaffold';
import { TEMPLATES_VERSION } from './templates';
import { parseSourceFrontmatter } from './sourceFile';
import { readMail } from './convert/mail';
import {
  readMembers,
  readOrigin,
  readShared,
  upsertMember,
  writeOrigin,
} from './share/files';
import { NEWER_SHELLIE } from '../../shared/brainShare';
import { SHARED_FACTS_MESSAGE, OUTSIDE_EDIT_MESSAGE } from './brainCommits';
import { createBrainAzure, type BrainAzureDeps } from './azure/service';
import { writeRunningPages } from './azure/traffic/disk';
import { renderTraffic } from './azure/traffic/files';
import { withTraffic } from '../../shared/running';
import type { AzureReadResult } from '../../shared/brainAzure';
import { RunLog } from './runLog';
import { onBrainGitIdle } from './gitMutex';
import { syncFolder } from './share/folder/exchange';
import { FolderSync } from './share/folder/FolderSync';
import { readMarker } from './share/folder/layout';
import { beginScrub } from './share/folder/scrubMarker';
import { MarkerReads } from './share/folder/markers';
import { withHungLooks } from './share/folder/testHelpers';
import { PrivateMessageError } from '../telemetry/privateMessage';
import { sentTelemetry } from '../test-helpers/sentTelemetry';
import { EMPTY_RECORD, readRecord } from './ontology/proposal';
import type { CostRecord } from '../../shared/ledger';

// real git: a brain shared through a folder runs the exchange (bundles, fetches, merges), which is tested with real git
realGitFor('a Teams folder');
// real git: the wiki mirror is a clone made with git
realGitFor('refresh');
// one real-git happy path for a brain's own commits
realGitFor("commits a job's output, so it is not an outside edit");
// real git: a share runs the leak scan, which streams a diff from a git process of its own (secrets/leakScan.ts)
realGitFor(
  'makes the repo through the connection of a GitHub project, and counts a refusal as cannotCreate',
  "writes the project's board into origin.json through brain:share",
  'has telemetry know both forms of the repo name before a share can fail with them',
);
// real git: these ask what new commits changed (newCommits.ts), a log the fake does not write
realGitFor(
  'accepting the only gap of a source leaves no picture finding for it',
  'deciding on the ontology',
  'tidyRetry gives the set-aside findings back to the next tidy',
  'tidyTakeBack puts the pages back and sets their findings aside; a refusal is an error',
  'working out how the repositories relate',
);

// Making a brain is setup here, not the subject (scaffold.test.ts runs the real one): copied from one made once.
vi.mock('./scaffold', async (original) => {
  const real = await original<typeof import('./scaffold')>();
  const { copiedScaffold } = await import('../test-helpers/brainTemplate');
  return { ...real, scaffoldBrain: copiedScaffold(real.scaffoldBrain) };
});
// Counted, to see that a dropped mail is parsed once.
vi.mock('./convert/mail', async (original) => {
  const real = await original<typeof import('./convert/mail')>();
  return { ...real, readMail: vi.fn(real.readMail) };
});

const NEW = {
  name: 'Acme',
  connectionId: 'c1',
  project: 'Acme',
  path: null,
  wiki: null,
  agent: 'claude' as const,
};

const isEmptyOrMissingDir = (dir: string) =>
  fs.readdir(dir).then(
    (l) => l.length === 0,
    () => true,
  );

describe('brain handlers', () => {
  const git = new GitClient();
  let userData: string;
  let brains: BrainStore;
  let broadcasts: [string, unknown][];
  let events: [string, unknown][];
  let remembered: string[];
  let enqueued: [
    string,
    BrainJobKind,
    string | null,
    { background?: boolean; target?: string; byHand?: boolean }?,
  ][];
  let pending: BrainJob[];
  let released: string[];
  const roomChanged = vi.fn();
  let killed: string[];
  let opened: string[];
  let openArgs: [string | null | undefined, string | undefined][];
  let openAgents: (string | undefined)[];
  let pages: AdoWikiPage[];
  let tasks: Task[];
  let asked: unknown[][];
  let stopped: string[];
  let marked: string[];
  let h: ReturnType<typeof createBrainHandlers>;
  let deps: BrainHandlerDeps;

  const job = (brainId: string, kind: BrainJobKind, source: string | null) =>
    ({
      id: `j${enqueued.length}`,
      brainId,
      kind,
      source,
      status: 'queued',
      startedAt: null,
      endedAt: null,
      sessionId: null,
      result: null,
      error: null,
      background: false,
      agent: 'claude',
      model: null,
      replays: 0,
    }) satisfies BrainJob;

  beforeEach(async () => {
    userData = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-brainh-')),
    );
    brains = new BrainStore(path.join(userData, 'brains.json'));
    await brains.load();
    broadcasts = [];
    events = [];
    remembered = [];
    enqueued = [];
    pending = [];
    released = [];
    killed = [];
    opened = [];
    openArgs = [];
    openAgents = [];
    pages = [];
    tasks = [];
    asked = [];
    stopped = [];
    marked = [];
    roomChanged.mockClear();
    deps = {
      brains,
      git,
      runner: {
        enqueue: (id, kind, source = null, opts) => {
          enqueued.push(opts ? [id, kind, source, opts] : [id, kind, source]);
          return job(id, kind, source);
        },
        jobs: () => pending,
        running: () => false,
        resume: vi.fn(),
        dropQueued: () => 0,
        held: () => false,
        release: (id) => {
          released.push(id);
        },
        roomChanged,
        stopJob: (_id, jobId) => jobId === 'j-running',
        markByHand: (_id, jobId) => {
          marked.push(jobId);
          return true;
        },
      },
      asks: {
        ask: async (...args) => {
          asked.push(args);
          return { ok: false, refused: 'cap', message: 'cap' };
        },
        stop: (key) => {
          stopped.push(key);
        },
      },
      terminals: {
        open: async (id, resume, prompt, agent) => {
          opened.push(id);
          openArgs.push([resume, prompt]);
          openAgents.push(agent);
          return { id: 't', kind: 'claude' as const, label: 'x' };
        },
        kill: async (id) => {
          killed.push(id);
          return true;
        },
      },
      home: {
        get: () => null,
        save: async () => {
          throw new Error('not here');
        },
        remove: async () => undefined,
        token: async () => {
          throw new Error('not here');
        },
      },
      mirrorAuth: () => async () => ({}),
      tracker: () => ({
        wiki: {
          wikis: async () => [],
          wikiPages: async () => pages,
        },
      }),
      connections: {
        get: () =>
          ({
            id: 'c1',
            organizationUrl: 'https://dev.azure.com/org/',
            project: 'Default',
            user: null,
          }) as ReturnType<BrainHandlerDeps['connections']['get']>,
        list: () => [],
        token: async () => 'token',
      },
      task: (id) => {
        const t = tasks.find((x) => x.id === id);
        if (!t) throw new Error(`Unknown task ${id}`);
        return t;
      },
      repos: () => [{ id: 'r1', connectionId: 'c1' } as Repo],
      ledgerToday: () => ({ tokens: 0, costEur: 0 }),
      broadcast: (e, p) => broadcasts.push([e, p]),
      pickFolder: async () => '/picked',
      openPath: async () => '',
      userData,
      remember: (v) => remembered.push(...v),
      event: (n, p) => events.push([n, p]),
    };
    h = createBrainHandlers(deps);
  });
  afterEach(async () => {
    cleanupTempRepos();
    await fs.rm(userData, { recursive: true, force: true });
  });

  it('tells when a repository is left out of a brain’s project, or proposed again', async () => {
    const told: string[] = [];
    h = createBrainHandlers({ ...deps, leftOutChanged: (id) => told.push(id) });
    expect(
      await h['brain:project:setLeftOut']('b1', 'github.com/acme/api', true),
    ).toEqual(['github.com/acme/api']);
    expect(told).toEqual(['b1']);
    expect(
      await h['brain:project:setLeftOut']('b1', 'github.com/acme/api', false),
    ).toEqual([]);
    expect(told).toEqual(['b1', 'b1']);
  });

  it('has no join link for a brain shared through a Teams folder', async () => {
    const v = await h['brain:create'](NEW);
    await brains.patch(v.id, {
      sharing: {
        home: 'folder',
        remoteUrl: '',
        repositoryId: '',
        homeOrganizationUrl: 'https://dev.azure.com/o',
        homeProject: 'p',
        joinedAt: '2026-12-18T09:00:00.000Z',
        lastPullAt: null,
        lastPushAt: null,
        status: 'ok',
        heldFile: null,
      },
    });
    expect(await h['brain:joinLink'](v.id)).toBeNull();
    expect((await h['brain:get'](v.id)).sharing?.ahead).toBe(0);
  });

  it('tells the project’s own repository of a new brain, never of a brain folder that was there', async () => {
    const made: string[] = [];
    h = createBrainHandlers({
      ...deps,
      ownPages: { created: async (b) => void made.push(b.id) },
    });
    const v = await h['brain:create'](NEW);
    expect(made).toEqual([v.id]);
    await h['brain:create']({ ...NEW, path: v.path });
    expect(made).toEqual([v.id]);
  });

  it('create gives the brain an id of its own, and a brain folder keeps the one it was shared with', async () => {
    const v = await h['brain:create'](NEW);
    const id = brains.get(v.id)?.projectId;
    expect(id).toEqual(expect.any(String));
    const again = await h['brain:create']({ ...NEW, path: v.path });
    expect(brains.get(again.id)?.projectId).not.toBe(id);
    await writeOrigin(v.path, {
      format: 1,
      organizationUrl: 'https://github.com/acme',
      project: 'Shop',
      name: 'Shop',
      keeper: { installId: 'i', name: 'Ann' },
      sharedAt: '2027-01-01T09:00:00.000Z',
      projectId: 'p-1',
    });
    const shared = await h['brain:create']({ ...NEW, path: v.path });
    expect(brains.get(shared.id)?.projectId).toBe('p-1');
  });

  it('create scaffolds a brain under userData and lists it', async () => {
    const v = await h['brain:create'](NEW);
    expect(v.path).toBe(path.join(userData, 'brains', v.id));
    expect(await isBrainFolder(v.path)).toBe(true);
    expect(v.templatesVersion).toBe(TEMPLATES_VERSION);
    expect(v.health).toBeNull();
    expect((await h['brain:get'](v.id)).health?.outsideEdits).toEqual([]);
    expect(v.jobs).toEqual([]);
    const listed = await h['brain:list']();
    expect(listed.map((b) => b.id)).toEqual([v.id]);
    // Lists carry no health (no git, ledger or source reads).
    expect(listed[0].health).toBeNull();
    expect(broadcasts.at(-1)).toEqual(['brain:changed', { brainId: v.id }]);
    expect(events).toContainEqual([
      'brain.created',
      { wiki: false, wikiKind: 'none', agent: 'claude' },
    ]);
    expect(remembered).toEqual(expect.arrayContaining(['Acme', v.path]));
  });

  it('offers no wiki import for a GitHub project, in words', async () => {
    const asked: string[] = [];
    h = createBrainHandlers({
      ...deps,
      tracker: () => {
        asked.push('tracker');
        return deps.tracker('c1');
      },
      connections: {
        ...deps.connections,
        get: () => ({
          organizationUrl: 'https://github.com/acme',
          project: 'Roadmap',
          user: null,
          provider: 'github',
        }),
      },
    });
    const only =
      'A wiki can be read into a brain for Azure DevOps projects only.';
    await expect(h['brain:wikis']('g1', 'Roadmap')).rejects.toThrow(only);
    await expect(h['brain:wikiPages']('g1', 'Roadmap', 'w1')).rejects.toThrow(
      only,
    );
    expect(asked).toEqual([]);
  });

  describe('brain:model', () => {
    const made = () =>
      h['brain:create']({
        name: 'Models',
        connectionId: 'c1',
        project: 'P',
        path: null,
        wiki: null,
        agent: 'claude',
      });

    it('keeps a model that answers, for one kind of work or for the brain, and the standard again', async () => {
      const testModel = vi.fn(async () => null);
      h = createBrainHandlers({ ...deps, testModel });
      const { id } = await made();
      const kept = () => brains.get(id)!.options;
      expect(
        await h['brain:model'](id, 'reading', 'claude-code:haiku'),
      ).toEqual({ ok: true });
      expect(testModel).toHaveBeenCalledWith('claude-code:haiku', 'c1');
      expect(kept().workModels).toEqual({ reading: 'claude-code:haiku' });
      expect(kept().model).toBe('sonnet');
      await h['brain:model'](id, 'reading', null);
      expect(testModel).toHaveBeenCalledTimes(1);
      expect(kept().workModels).toEqual({});
      await h['brain:model'](id, null, 'zai/glm-5');
      expect(kept()).toMatchObject({
        agent: 'opencode',
        opencodeModel: 'zai/glm-5',
      });
      // Jobs held for the old agent's skills may run on the new one.
      expect(released).toEqual([id]);
    });

    it('swaps the first and the second without testing them again', async () => {
      const testModel = vi.fn(async (): Promise<null> => null);
      h = createBrainHandlers({ ...deps, testModel });
      const { id } = await made();
      await h['brain:second'](id, 'zai/glm-5');
      testModel.mockClear();
      await h['brain:swap'](id);
      expect(brains.get(id)!.options).toMatchObject({
        agent: 'opencode',
        opencodeModel: 'zai/glm-5',
        secondModel: 'claude-code:sonnet',
      });
      expect(testModel).not.toHaveBeenCalled();
    });

    it('lets a brain held for a newer agent go on once a model is picked', async () => {
      h = createBrainHandlers({ ...deps, testModel: async () => null });
      const { id } = await made();
      const newer = () =>
        brains.patch(id, {
          options: { ...brains.get(id)!.options, newerAgent: 'codex-next' },
        });
      await newer();
      // The same agent as the one it reads, so only the hold changes.
      await h['brain:model'](id, null, 'claude-code:opus');
      expect(brains.get(id)!.options.newerAgent).toBeUndefined();
      expect(released).toEqual([id]);
      await h['brain:second'](id, 'claude-code:haiku');
      await newer();
      await h['brain:swap'](id);
      expect(brains.get(id)!.options).toMatchObject({ model: 'haiku' });
      expect(brains.get(id)!.options.newerAgent).toBeUndefined();
      // The unknown one cannot be kept as the second.
      expect(brains.get(id)!.options.secondModel).toBeUndefined();
      expect(released).toEqual([id, id]);
    });

    it('does not swap in a second model that it cannot run', async () => {
      const { id } = await made();
      const astra = 'codex:no model';
      for (const newerAgent of ['codex-next', undefined]) {
        await brains.patch(id, {
          options: {
            ...brains.get(id)!.options,
            secondModel: astra,
            newerAgent,
          },
        });
        const was = brains.get(id)!.options;
        await h['brain:swap'](id);
        expect(brains.get(id)!.options).toEqual(was);
      }
      expect(released).toEqual([]);
    });

    it('lets an update that names the agent or the model take the place of a newer agent', async () => {
      const { id } = await made();
      for (const options of [
        { agent: 'claude' as const },
        { model: 'opus' as const },
      ]) {
        await brains.patch(id, {
          options: { ...brains.get(id)!.options, newerAgent: 'codex-next' },
        });
        await h['brain:update'](id, { options });
        expect(brains.get(id)!.options.newerAgent).toBeUndefined();
      }
      expect(released).toEqual([id, id]);
      // Anything else leaves it.
      await brains.patch(id, {
        options: { ...brains.get(id)!.options, newerAgent: 'codex-next' },
      });
      await h['brain:update'](id, { options: { dailyEurCap: 2 } });
      expect(brains.get(id)!.options.newerAgent).toBe('codex-next');
    });

    it('says why a brain with a newer agent holds its jobs', async () => {
      h = createBrainHandlers({
        ...deps,
        runner: { ...deps.runner, held: () => true },
      });
      const { id } = await made();
      await brains.patch(id, {
        options: { ...brains.get(id)!.options, newerAgent: 'codex-next' },
      });
      expect((await h['brain:get'](id)).health?.queueHeld).toBe(
        NEWER_AGENT_WORDS,
      );
    });

    it('takes a Codex model that answers, and swaps it with the second', async () => {
      const testModel = vi.fn(async () => null);
      h = createBrainHandlers({ ...deps, testModel });
      const { id } = await made();
      const astra = 'codex:gpt-6.3-astra';
      expect(await h['brain:model'](id, null, astra)).toEqual({ ok: true });
      expect(testModel).toHaveBeenCalledWith(astra, expect.anything());
      expect(brains.get(id)!.options).toMatchObject({
        agent: 'codex',
        codexModel: 'gpt-6.3-astra',
        model: 'sonnet',
      });
      expect(released).toEqual([id]);
      expect(
        await h['brain:model'](id, 'wiki', 'claude-code:haiku'),
      ).toMatchObject({ ok: false, message: 'This brain runs on Codex' });
      await h['brain:second'](id, 'claude-code:opus');
      await h['brain:swap'](id);
      expect(brains.get(id)!.options).toMatchObject({
        agent: 'claude',
        model: 'opus',
        secondModel: astra,
      });
      await h['brain:swap'](id);
      expect(brains.get(id)!.options).toMatchObject({
        agent: 'codex',
        codexModel: 'gpt-6.3-astra',
        secondModel: 'claude-code:opus',
      });
      const refused = await h['brain:model'](id, null, 'codex:no model');
      expect(refused.ok).toBe(false);
    });

    it('asks for new skills on Codex as on Claude Code, and not for Codex itself', async () => {
      const { id, path: dir } = await made();
      await fs.writeFile(
        path.join(dir, '.claude', 'skills', 'lint', 'SKILL.md'),
        'An old skill.\n',
      );
      await brains.patch(id, { templatesVersion: 6 });
      const said = async () => ({
        ready: agentReady(brains.get(id)!),
        held: (await h['brain:get'](id)).health?.queueHeld,
        old: (await h['brain:templateDiff'](id))
          .filter((d) => d.status !== 'same')
          .map((d) => d.path),
        tidy: await h['brain:run'](id, 'tidy').catch((e: Error) => e.message),
      });
      const onClaude = await said();
      expect(onClaude).toEqual({
        ready: true,
        held: null,
        old: ['.claude/skills/lint/SKILL.md'],
        tidy: 'Update skills to tidy',
      });
      await h['brain:model'](id, null, 'codex:gpt-6.3-astra');
      expect(await said()).toEqual(onClaude);
      await h['brain:model'](id, null, 'zai/glm-5');
      expect((await said()).ready).toBe(false);
    });

    it('captures with a model by its own agent’s name for it', async () => {
      const { id } = await made();
      // Each a text of its own: one the brain has already is not captured again.
      let n = 0;
      const add = (model: string) =>
        h['brain:addText'](id, `Notes ${++n}`, model, 'note', undefined, model);
      const last = () => enqueued.at(-1)![3];
      // A model of another agent, chosen before the brain went to this one: the brain's own.
      await add('gpt-5.6-luna');
      expect(last()).toEqual({ byHand: true });
      await add('zai/glm-5');
      expect(last()).toEqual({ byHand: true });
      await h['brain:model'](id, null, 'zai/glm-5');
      await add('opus');
      expect(last()).toEqual({ byHand: true });
      await h['brain:model'](id, null, 'codex:gpt-6.3-astra');
      await add('gpt-5.6-luna');
      expect(enqueued.at(-1)).toEqual([
        id,
        'capture',
        expect.any(String),
        { model: 'gpt-5.6-luna', byHand: true },
      ]);
      await add('opus');
      expect(last()).toEqual({ byHand: true });
      await expect(add('-m x')).rejects.toThrow('Unknown model');
      // Done again after the brain went to another agent, it is on the model of that one.
      pending = [
        {
          ...job(id, 'capture', 'sources/a.md'),
          status: 'done',
          agent: 'codex',
          model: 'gpt-5.6-luna',
        },
      ];
      await h['brain:model'](id, null, 'claude-code:opus');
      await h['brain:run'](id, 'capture', 'sources/a.md', 'gpt-5.6-luna');
      expect(enqueued.at(-1)).toEqual([
        id,
        'capture',
        'sources/a.md',
        { byHand: true },
      ]);
      // It was queued with that model, and ran after the brain went to the other agent.
      pending = [{ ...pending[0]!, agent: 'claude' }];
      await h['brain:run'](id, 'capture', 'sources/a.md', 'gpt-5.6-luna');
      expect(enqueued.at(-1)).toEqual([
        id,
        'capture',
        'sources/a.md',
        { byHand: true },
      ]);
      await expect(
        h['brain:run'](id, 'capture', 'sources/a.md', 'gpt 5; rm'),
      ).rejects.toThrow('Unknown model gpt 5; rm');
    });

    it('keeps a second model of any agent that answers, and drops it again', async () => {
      const testModel = vi.fn(async (m: string) =>
        m === 'zai/glm-5' ? null : { message: 'No such model' },
      );
      h = createBrainHandlers({ ...deps, testModel });
      const { id } = await made();
      expect(await h['brain:second'](id, 'zai/glm-5')).toEqual({ ok: true });
      expect(brains.get(id)!.options).toMatchObject({
        agent: 'claude',
        secondModel: 'zai/glm-5',
      });
      expect(roomChanged).toHaveBeenCalled();
      expect(await h['brain:second'](id, 'claude-code:haiku')).toMatchObject({
        ok: false,
      });
      expect(brains.get(id)!.options.secondModel).toBe('zai/glm-5');
      // The first one changes, the second stays.
      await h['brain:update'](id, { options: { dailyEurCap: 2 } });
      expect(brains.get(id)!.options.secondModel).toBe('zai/glm-5');
      await h['brain:second'](id, null);
      expect(brains.get(id)!.options.secondModel).toBeUndefined();
    });

    it('changes nothing for one that fails, is of the other agent, or has no price under a limit in euros', async () => {
      const testModel = vi.fn(async () => ({ message: 'No such model' }));
      h = createBrainHandlers({
        ...deps,
        testModel,
        modelPriced: (m) => m !== 'zai/glm-5',
      });
      const { id } = await made();
      const before = brains.get(id)!.options;
      expect(await h['brain:model'](id, 'wiki', 'claude-code:haiku')).toEqual({
        ok: false,
        message: 'No such model',
      });
      expect(await h['brain:model'](id, 'wiki', 'zai/glm-5')).toMatchObject({
        ok: false,
        message: 'This brain runs on Claude Code',
      });
      expect(await h['brain:model'](id, null, 'x y')).toMatchObject({
        ok: false,
      });
      expect(brains.get(id)!.options).toEqual(before);
      await h['brain:update'](id, { options: { dailyEurCap: 2 } });
      expect(roomChanged).toHaveBeenCalled();
      testModel.mockClear();
      expect(await h['brain:model'](id, null, 'zai/glm-5')).toMatchObject({
        ok: false,
      });
      expect(testModel).not.toHaveBeenCalled();
    });
  });

  describe('brain:ontology:map', () => {
    it('returns the map of a brain: its kinds, counts and no proposal yet', async () => {
      const v = await h['brain:create'](NEW);
      await fs.mkdir(path.join(v.path, 'wiki'), { recursive: true });
      await fs.writeFile(
        path.join(v.path, 'ontology', 'acme.yaml'),
        'module: acme\nversion: 1\ntypes:\n  thing: { kind: page, description: A thing., file: thing-* }\n',
      );
      await fs.writeFile(
        path.join(v.path, 'wiki', 'thing-a.md'),
        '---\ntitle: A\n---\n\nBody\n',
      );
      const m = await h['brain:ontology:map'](v.id);
      expect(m.kinds.find((k) => k.name === 'thing')).toMatchObject({
        module: 'acme',
        own: true,
        count: 1,
      });
      expect(m.proposal).toBeNull();
    });

    it('returns an empty map for a brain without ontology/, and what loaded for a broken module', async () => {
      const v = await h['brain:create'](NEW);
      await fs.writeFile(
        path.join(v.path, 'ontology', 'bad.yaml'),
        'module: [',
      );
      const broken = await h['brain:ontology:map'](v.id);
      expect(broken.kinds.length).toBeGreaterThan(0);
      await fs.rm(path.join(v.path, 'ontology'), { recursive: true });
      expect(await h['brain:ontology:map'](v.id)).toEqual({
        kinds: [],
        relations: [],
        questions: [],
        proposal: null,
        proposalInvalid: null,
        backfill: null,
        canTakeBack: false,
        proposeGaveUp: false,
        proposedBefore: false,
        keptHere: true,
        keeper: null,
      });
    });
  });

  describe('the project', () => {
    it('the view proposes from the connection, a save writes the pages and sends counts only, a failure only its fixed words', async () => {
      const v = await h['brain:create'](NEW);
      const view = await h['brain:project:get'](v.id);
      expect(view.ready).toBe(true);
      expect(view.project).toMatchObject({
        state: 'proposed',
        facts: {
          name: 'Acme',
          tracker: {
            kind: 'azure-devops',
            organization: 'org',
            project: 'Acme',
          },
          signIns: ['Azure DevOps org'],
        },
      });
      const facts = {
        address: 'https://dev.azure.com/org/Acme/_git/api',
        role: 'work' as const,
        defaultBranch: 'main',
        needs: [],
        callsRepository: [],
        dependsOnRepository: [],
        usesRepositoryAsReference: [],
        showsHowToUseRepository: [],
        settings: null,
      };
      const apiPage = repositoryPageName(
        remoteIdentity(facts.address)!,
        new Map(),
      );
      const r = await h['brain:project:save'](v.id, {
        project: { facts: view.project.facts!, base: null },
        repositories: [
          {
            name: 'api',
            path: apiPage,
            summary: 'The API.',
            summaryBase: null,
            facts,
            base: null,
          },
        ],
      });
      expect(r.saved).toEqual(['wiki/shellie-project.md', apiPage]);
      expect(events).toContainEqual([
        'brain.project',
        {
          action: 'saved',
          work: 1,
          reference: 0,
          sample: 0,
          created: 2,
          changed: 0,
        },
      ]);
      const e = await h['brain:project:save'](v.id, {
        repositories: [
          {
            name: 'web',
            path: 'wiki/shellie-repo-web.md',
            base: null,
            summary: '',
            summaryBase: null,
            facts: {
              ...facts,
              address: 'https://u:p@dev.azure.com/org/Acme/_git/web',
            },
          },
        ],
      }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(PrivateMessageError);
      expect(e).toMatchObject({ publicMessage: PROJECT_FAILED_PUBLIC });
    });
  });

  describe('what finished work taught', () => {
    const FOUND = {
      title: 'Times are local: always',
      rule: 'Read the time as local time.',
      happened: 'Parcels came too early.',
      cause: '',
      fix: '',
      repository: 'wiki/shellie-repo-shop.md',
    };
    const withLesson = async () => {
      const store = new LessonStore(path.join(userData, 'lessons.json'));
      h = createBrainHandlers({ ...deps, lessons: store });
      const v = await h['brain:create'](NEW);
      await store.add(
        v.id,
        { work: 'item-7', from: 'Orders', at: '2026-12-25T09:00:00.000Z' },
        [FOUND, { ...FOUND, title: 'Another' }],
      );
      return { v, store, ids: store.waiting(v.id).map((l) => l.id) };
    };
    it('says that what waits changed when settling only let one go', async () => {
      const queue = new WaysQueue(path.join(userData, 'ways.json'));
      h = createBrainHandlers({
        ...deps,
        ways: {
          queue,
          hooks: { lookAt: () => null },
        } as unknown as NonNullable<typeof deps.ways>,
      });
      const v = await h['brain:create'](NEW);
      const way = { known: null, when: '', steps: [], ends: '' };
      const gone = { keep: 'wiki/way-a.md', drop: ['wiki/way-b.md'] };
      const outside = [{ do: 'Ask the API.', needs: '', outside: true }];
      await queue.stageDone(
        v.id,
        {
          work: 'item-7',
          title: 'Orders',
          from: 'finish',
          ways: [
            { ...way, merge: gone },
            { ...way, when: 'An API is asked.', steps: outside },
          ],
        },
        ['s1'],
      );
      broadcasts = [];
      expect(await h['brain:ways:settle'](v.id)).toBe(0);
      expect(queue.staged(v.id)[0].ways).toHaveLength(1);
      expect(broadcasts).toContainEqual(['brain:changed', { brainId: v.id }]);
    });

    it('tells what the task taught once it is answered', async () => {
      const store = new LessonStore(path.join(userData, 'lessons.json'));
      const queue = new WaysQueue(path.join(userData, 'ways.json'));
      h = createBrainHandlers({
        ...deps,
        lessons: store,
        task: () =>
          ({
            id: 't1',
            connectionId: 'c1',
            workItem: { project: 'Acme' },
          }) as Task,
        ways: {
          queue,
          hooks: { lookAt: () => null },
        } as unknown as NonNullable<typeof deps.ways>,
      });
      const v = await h['brain:create'](NEW);
      expect(await h['brain:taught']('t1')).toBeNull();
      const ids = await store.add(
        v.id,
        { work: 'item-7', from: 'Orders', at: '2026-12-25T09:00:00.000Z' },
        [FOUND, { ...FOUND, title: 'Another' }],
      );
      await queue.foundFacts(v.id, 't1', ids);
      const done = { brainId: v.id, state: 'done', ways: 0, held: 0, waits: 0 };
      expect(await h['brain:taught']('t1')).toEqual({
        ...done,
        facts: 0,
        asks: 2,
      });
      await h['brain:lessons:answer'](v.id, ids[0], FOUND);
      await h['brain:lessons:answer'](v.id, ids[1], null);
      expect(await h['brain:taught']('t1')).toEqual({
        ...done,
        facts: 1,
        asks: 0,
      });
      // One that takes no work any more says nothing.
      await brains.patch(v.id, { archived: true });
      expect(await h['brain:taught']('t1')).toBeNull();
    });

    const lessonPages = async (dir: string) =>
      (await fs.readdir(path.join(dir, 'wiki'))).filter((f) =>
        f.startsWith('lesson-'),
      );

    it('becomes a page in a commit of its own on a yes, with the words the person made of it', async () => {
      const { v, store, ids } = await withLesson();
      await h['brain:lessons:answer'](v.id, ids[0], {
        ...FOUND,
        rule: 'Read it as local time,\nalways.',
      });
      const [name] = await lessonPages(v.path);
      expect(name).toMatch(
        /^lesson-\d{4}-\d\d-\d\d-times-are-local-always\.md$/,
      );
      const page = parsePage(
        `wiki/${name}`,
        await fs.readFile(path.join(v.path, 'wiki', name), 'utf8'),
      );
      expect(page.title).toBe(FOUND.title);
      expect(page.summary).toBe('Read it as local time, always.');
      const text = await fs.readFile(path.join(v.path, 'wiki', name), 'utf8');
      expect(text).toContain(
        'livesInRepository:\n  - wiki/shellie-repo-shop.md',
      );
      expect(text).toContain('## What happened\n\nParcels came too early.');
      expect(text).not.toContain('## Cause');
      expect(sh(v.path, 'log', '-1', '--format=%s').trim()).toBe(
        'Brain: lesson kept',
      );
      expect(sh(v.path, 'status', '--porcelain').trim()).toBe('');
      expect(
        await fs.readFile(path.join(v.path, 'index.md'), 'utf8'),
      ).toContain(name);
      expect((await h['brain:lessons:list'](v.id)).map((l) => l.id)).toEqual([
        ids[1],
      ]);
      expect(store.leftOut(v.id)).toEqual([]);
      // Answered again, in another window: nothing more.
      await h['brain:lessons:answer'](v.id, ids[0], FOUND);
      expect(await lessonPages(v.path)).toHaveLength(1);
    });

    it('writes nothing on a no, and remembers it', async () => {
      const { v, store, ids } = await withLesson();
      const head = sh(v.path, 'rev-parse', 'HEAD');
      await h['brain:lessons:answer'](v.id, ids[0], null);
      expect(sh(v.path, 'rev-parse', 'HEAD')).toBe(head);
      expect(store.leftOut(v.id)).toEqual([FOUND.title]);
    });

    it('waits on when it cannot be kept: no rule, a secret, or a job that holds the brain', async () => {
      const { v, store, ids } = await withLesson();
      const keep = (over: object) =>
        h['brain:lessons:answer'](v.id, ids[0], { ...FOUND, ...over });
      await expect(keep({ rule: ' ' })).rejects.toThrow(LESSON_EMPTY);
      await expect(keep({ fix: `ghp_${'a1B2'.repeat(9)}` })).rejects.toThrow(
        /secret/,
      );
      await acquireLock(v.path);
      await expect(keep({})).rejects.toThrow(LESSON_BUSY);
      expect(store.waiting(v.id)).toHaveLength(2);
      expect(await lessonPages(v.path)).toEqual([]);
    });
  });

  describe('ways of working', () => {
    const page = 'wiki/way-small-steps.md';
    /** A brain that learned one way, with a stand-in for main's part and one made-up session. */
    const withWay = async () => {
      const trained: string[][] = [];
      h = createBrainHandlers({
        ...deps,
        ways: {
          queue: new WaysQueue(path.join(userData, 'ways.json')),
          hooks: {
            train: async (_id, works) => {
              trained.push(works.map((w) => w.work));
              return works.length;
            },
            stopTraining: async () => 0,
            paused: () => null,
            takeBack: async () => undefined,
            reflectPass: async () => undefined,
            reflectRunning: () => false,
            lookAt: () => null,
          },
          sessions: async () => [
            {
              agent: 'claude',
              id: 's1',
              folder: '/made-up/api',
              branch: 'feature/basket',
              first: 0,
              last: 0,
              typed: 3,
              title: null,
            },
          ],
          ownRuns: async () => ({
            folders: [],
            sessionIds: new Set(),
            titles: [],
          }),
          tasks: () => [],
          repos: () => [
            { id: 'r1', connectionId: 'c1', path: '/made-up/api' } as Repo,
          ],
          topOf: async () => null,
          claudeKeepsDays: async () => null,
        },
      });
      const v = await h['brain:create'](NEW);
      await fs.mkdir(path.join(v.path, 'wiki'), { recursive: true });
      await fs.writeFile(
        path.join(v.path, page),
        '---\ntitle: Small steps\ntype: shellieWay\nwhen: A change is large.\n---\n\nSplit it.\n',
      );
      sh(v.path, 'add', '-A');
      sh(v.path, 'commit', '-q', '-m', 'way');
      return { v, trained };
    };

    it('reads only repositories of the brain’s own project', async () => {
      const { v, trained } = await withWay();
      await brains.patch(v.id, { project: 'Default' });
      broadcasts = [];
      expect(await h['brain:ways:train'](v.id)).toEqual({ work: 1 });
      expect(broadcasts).toContainEqual(['brain:changed', { brainId: v.id }]);
      await brains.patch(v.id, { project: 'Another' });
      expect(await h['brain:ways:train'](v.id)).toEqual({ work: 0 });
      expect(trained).toEqual([['branch-feature-basket'], []]);
      expect(events.at(-1)).toEqual([
        'brain.ways',
        {
          action: 'train',
          work: 0,
          ways: 0,
          changes: 0,
          dropped: 0,
          fromReviews: 0,
        },
      ]);
    });

    it('proposes again what was left out, and tells the window', async () => {
      const { v } = await withWay();
      broadcasts = [];
      await h['brain:ways:forget'](v.id);
      expect(broadcasts).toContainEqual(['brain:changed', { brainId: v.id }]);
      expect(events.at(-1)).toMatchObject(['brain.ways', { action: 'forget' }]);
    });

    it('pins a way, and is off on older skills and for an archived brain', async () => {
      const { v } = await withWay();
      await h['brain:ways:set'](v.id, page, 'pinned');
      expect(await h['brain:ways:view'](v.id)).toMatchObject({
        ready: true,
        ways: [{ page, state: 'pinned' }],
      });
      await brains.patch(v.id, { templatesVersion: 22 });
      expect(await h['brain:ways:view'](v.id)).toEqual({
        ready: false,
        ways: [],
        training: { state: 'idle', done: 0, of: 0, reason: null },
        staged: [],
        waits: [],
        byItself: null,
        week: { proven: [], doubtful: [], cameBack: [] },
        notWanted: 0,
      });
      await expect(h['brain:ways:forget'](v.id)).rejects.toThrow(
        WAYS_SKILLS_NOT_READY,
      );
      await expect(h['brain:ways:survey'](v.id)).rejects.toThrow(
        WAYS_SKILLS_NOT_READY,
      );
      await expect(h['brain:ways:set'](v.id, page, null)).rejects.toThrow(
        WAYS_SKILLS_NOT_READY,
      );
      await brains.patch(v.id, {
        templatesVersion: TEMPLATES_VERSION,
        archived: true,
      });
      await expect(h['brain:ways:train'](v.id)).rejects.toThrow('archived');
    });

    it('tells telemetry nothing of why a call failed', async () => {
      const { v } = await withWay();
      const e = await h['brain:ways:set'](
        v.id,
        'wiki/way-gone.md',
        'pinned',
      ).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(PrivateMessageError);
      expect(e).toMatchObject({ publicMessage: WAYS_FAILED_PUBLIC });
    });
  });

  describe('connecting pages to the parts', () => {
    /** A brain with one repository page and one page to ask about, committed. */
    const withPages = async () => {
      const v = await h['brain:create'](NEW);
      const put = async (rel: string, text: string) => {
        await fs.mkdir(path.dirname(path.join(v.path, rel)), {
          recursive: true,
        });
        await fs.writeFile(path.join(v.path, rel), text);
      };
      await put(
        'wiki/shellie-repo-api.md',
        '---\ntype: shellieRepository\ntitle: api\nsummary: The API.\nrole: work\n---\n# api\n',
      );
      await put(
        'wiki/orders.md',
        '---\ntitle: Orders\nsummary: Orders.\n---\n# Orders\n\nThe orders API takes new orders.\n',
      );
      sh(v.path, 'add', '-A');
      sh(v.path, 'commit', '-q', '-m', 'pages');
      return v;
    };

    it('offers the pass with its estimate, starts it by hand on this computer, and says so in counts only', async () => {
      h = createBrainHandlers(deps);
      const v = await withPages();
      const view = await h['brain:links:view'](v.id);
      expect(view.offer).toMatchObject({
        pages: 1,
        repositories: 1,
      });
      expect(view.offer?.tokens).toBeGreaterThan(8000);
      broadcasts = [];
      const r = await h['brain:links:start'](v.id);
      expect(r).toEqual({ pages: 1, batches: 1, repositories: 1 });
      const queued = enqueued.filter((e) => e[1] === 'link');
      expect(queued).toHaveLength(1);
      expect(queued[0][3]).toMatchObject({ byHand: true });
      expect(
        JSON.parse((queued[0][3] as { input: string }).input),
      ).toMatchObject({
        pages: ['wiki/orders.md'],
      });
      expect(events).toContainEqual([
        'brain.links',
        { action: 'started', pages: 1, batches: 1, repositories: 1 },
      ]);
      expect(broadcasts).toContainEqual(['brain:changed', { brainId: v.id }]);
      // Only from the brain's Home, which prepares the batches.
      await expect(h['brain:run'](v.id, 'link' as never)).rejects.toThrow(
        'Ask for this on the brain’s Home',
      );
    });

    it('lets a member of a shared brain start it: no keeper check', async () => {
      const v = await withPages();
      await writeOrigin(v.path, {
        format: 1,
        organizationUrl: 'https://dev.azure.com/org',
        project: 'Default',
        name: 'Acme',
        keeper: { installId: 'someone-else', name: 'Dries' },
        sharedAt: '2026-11-13T09:00:00.000Z',
      });
      await brains.patch(v.id, {
        sharing: {
          home: 'company',
          remoteUrl: 'https://dev.azure.com/org/Default/_git/acme',
          repositoryId: 'r',
          homeOrganizationUrl: 'https://dev.azure.com/org',
          homeProject: 'Default',
          joinedAt: '2026-11-13T09:00:00.000Z',
          lastPullAt: null,
          lastPushAt: null,
          status: 'ok',
          heldFile: null,
        },
      });
      await h['brain:links:start'](v.id);
      expect(enqueued.filter((e) => e[1] === 'link')).toHaveLength(1);
    });

    it('says whether the brain’s skills can connect pages, and still works out the offer when they cannot', async () => {
      const v = await withPages();
      expect((await h['brain:links:view'](v.id)).ready).toBe(true);
      await brains.patch(v.id, { templatesVersion: 20 });
      const view = await h['brain:links:view'](v.id);
      expect(view.ready).toBe(false);
      expect(view.offer).toMatchObject({ pages: 1, repositories: 1 });
    });

    it('is refused on older skills with a sentence that says to update them', async () => {
      const v = await withPages();
      await brains.patch(v.id, { templatesVersion: 20 });
      await expect(h['brain:links:start'](v.id)).rejects.toThrow(
        'Update skills to connect your pages to the parts',
      );
      expect(enqueued.filter((e) => e[1] === 'link')).toEqual([]);
    });

    it('Remove, Answer, Undo and Stop tell the window, and telemetry counts only', async () => {
      const v = await withPages();
      await h['brain:links:start'](v.id);
      // The pass's job is gone (as after a quit): Stop closes the pass.
      broadcasts = [];
      expect(await h['brain:links:stop'](v.id)).toEqual({ done: 1, total: 1 });
      expect(broadcasts).toContainEqual(['brain:changed', { brainId: v.id }]);
      const passId = (
        JSON.parse(
          await fs.readFile(path.join(v.path, 'brain/page-links.json'), 'utf8'),
        ) as { passes: { id: string; ended: string }[] }
      ).passes[0];
      expect(passId.ended).toBe('stopped');
      broadcasts = [];
      expect(await h['brain:links:undo'](v.id, passId.id)).toBe(0);
      expect(broadcasts).toContainEqual(['brain:changed', { brainId: v.id }]);
      await h['brain:links:remove'](
        v.id,
        'wiki/orders.md',
        'wiki/shellie-repo-api.md',
      );
      await expect(
        h['brain:links:answer'](
          v.id,
          'wiki/orders.md',
          'wiki/shellie-repo-api.md',
          true,
        ),
      ).rejects.toThrow('answered already');
      expect(
        events.filter((e) => e[0] === 'brain.links').map((e) => e[1]),
      ).toEqual([
        { action: 'started', pages: 1, batches: 1, repositories: 1 },
        { action: 'stopped', done: 1, total: 1 },
        { action: 'undone', links: 0 },
        { action: 'removed' },
      ]);
    });
  });

  describe('working out how the repositories relate', () => {
    const shared = {
      home: 'company' as const,
      remoteUrl: 'https://dev.azure.com/org/Default/_git/acme',
      repositoryId: 'r',
      homeOrganizationUrl: 'https://dev.azure.com/org',
      homeProject: 'Default',
      joinedAt: '2026-11-13T09:00:00.000Z',
      lastPullAt: null,
      lastPushAt: null,
      status: 'ok' as const,
      heldFile: null,
    };
    /** A clone of the brain's project on this computer, so the pass has a folder to read. */
    const withClone = () => {
      const repo = makeRepo('api');
      sh(
        repo,
        'remote',
        'add',
        'origin',
        'https://dev.azure.com/org/Acme/_git/api',
      );
      h = createBrainHandlers({
        ...deps,
        repos: () => [
          {
            id: 'r1',
            connectionId: 'c1',
            name: 'api',
            path: repo,
            baseBranch: 'main',
            discovered: false,
          } as Repo,
        ],
      });
      return repo;
    };

    it('queues the pass by hand with the repositories by identity and their folders, counts only to telemetry', async () => {
      const repo = withClone();
      const v = await h['brain:create'](NEW);
      await h['brain:project:relate'](v.id);
      expect(enqueued.at(-1)).toEqual([
        v.id,
        'relate',
        null,
        {
          input: JSON.stringify([
            {
              repository: 'dev.azure.com/org/acme/api',
              folder: repo,
              role: 'work',
            },
          ]),
          byHand: true,
        },
      ]);
      expect(events).toContainEqual([
        'brain.project',
        { action: 'relateAsked', repositories: 1, here: 1 },
      ]);
    });

    it('is refused while one waits or runs, with nothing on this computer, and on a shared brain another computer keeps', async () => {
      const v = await h['brain:create'](NEW);
      await expect(h['brain:project:relate'](v.id)).rejects.toThrow(
        'None of these repositories is on this computer',
      );
      withClone();
      pending = [{ ...job(v.id, 'relate', null), status: 'paused' }];
      await expect(h['brain:project:relate'](v.id)).rejects.toThrow(
        'Shellie is already working out how the parts fit.',
      );
      pending = [];
      await writeOrigin(v.path, {
        format: 1,
        organizationUrl: 'https://dev.azure.com/org',
        project: 'Default',
        name: 'Acme',
        keeper: { installId: 'someone-else', name: 'Dries' },
        sharedAt: '2026-11-13T09:00:00.000Z',
      });
      await brains.patch(v.id, { sharing: shared });
      await expect(h['brain:project:relate'](v.id)).rejects.toThrow(
        "Dries's Shellie keeps this brain and runs its agent passes; ask there.",
      );
      await brains.patch(v.id, { templatesVersion: 19 });
      await expect(h['brain:project:relate'](v.id)).rejects.toThrow(
        'Update skills',
      );
      expect(enqueued.filter((e) => e[1] === 'relate')).toEqual([]);
      // Only from the Project view, with its repositories.
      await expect(h['brain:run'](v.id, 'relate' as never)).rejects.toThrow(
        'Ask for this on the Project view',
      );
    });

    it('a run by hand never learns ways of working: it has no work to read', async () => {
      const v = await h['brain:create'](NEW);
      await expect(h['brain:run'](v.id, 'ways' as never)).rejects.toThrow(
        'Shellie learns ways of working from finished work',
      );
    });

    it('gives the waiting suggestions, no figure without a pass, and dismisses them', async () => {
      const v = await h['brain:create'](NEW);
      expect(await h['brain:project:suggestions'](v.id)).toEqual({
        suggestions: null,
        lastPass: null,
      });
      const file = {
        format: 1,
        at: '2026-12-01T10:00:00.000Z',
        repositories: [
          {
            repository: 'dev.azure.com/org/acme/api',
            read: true,
            role: null,
            summary: { value: 'The API.', reason: 'Its README.' },
            needs: [],
            relations: [],
          },
        ],
      };
      await fs.writeFile(
        path.join(v.path, 'brain', 'project-relations.json'),
        JSON.stringify(file),
      );
      await git.run(v.path, ['add', '-A']);
      await git.run(v.path, [
        'commit',
        '-q',
        '-m',
        'Brain: project relations suggested',
      ]);
      expect((await h['brain:project:suggestions'](v.id)).suggestions).toEqual(
        file,
      );
      await h['brain:project:dismissSuggestions'](v.id, file.at, null);
      expect(
        (await h['brain:project:suggestions'](v.id)).suggestions,
      ).toBeNull();
      expect(events).toContainEqual([
        'brain.project',
        { action: 'suggestionsDismissed', all: true, repositories: 0 },
      ]);
    });
  });

  describe('the ontology as text', () => {
    const TEXT =
      'A widget is a page, in files named widget-*.\n  It must have an owner.';

    it('reads, checks and saves the text, and asks for tagging', async () => {
      const tagged: string[] = [];
      h = createBrainHandlers({
        ...deps,
        ontology: {
          queueBackfill: async () => {},
          queueTagging: async (_id: string, which: string) => {
            tagged.push(which);
            return which === 'all' ? 0 : 2;
          },
        },
      });
      const v = await h['brain:create'](NEW);
      await fs.mkdir(path.join(v.path, 'wiki'), { recursive: true });
      await fs.writeFile(
        path.join(v.path, 'wiki', 'widget-a.md'),
        '---\ntitle: A\n---\n\nBody\n',
      );
      await git.run(v.path, ['add', '-A']);
      await git.run(v.path, [
        'commit',
        '-q',
        '-m',
        'Brain: capture sources/a.md',
      ]);

      expect((await h['brain:ontology:text'](v.id)).own).toBe('');
      const bad = await h['brain:ontology:check'](v.id, 'It is.', false);
      expect('problems' in bad && bad.problems).toHaveLength(1);
      const ok = await h['brain:ontology:check'](v.id, TEXT, false);
      expect('map' in ok && ok.stopFitting).toBe(1);

      await h['brain:ontology:save'](v.id, TEXT, false, 0);
      expect((await git.run(v.path, ['log', '-1', '--format=%s'])).trim()).toBe(
        'Brain: ontology edited',
      );
      expect((await h['brain:ontology:text'](v.id)).own).toBe(TEXT);
      expect(events).toContainEqual([
        'brain.ontology',
        { action: 'edited', kinds: 1, relations: 0 },
      ]);

      await h['brain:ontology:tag'](v.id, 'unfit');
      expect(tagged).toEqual(['unfit']);
      expect(events).toContainEqual([
        'brain.ontology',
        { action: 'tagAsked', which: 'unfit' },
      ]);
      await expect(
        h['brain:ontology:tag'](v.id, 'some' as 'all'),
      ).rejects.toThrow();
      // Nothing to tag is said, not passed over in silence, and not counted as asked.
      const asked = events.length;
      await expect(h['brain:ontology:tag'](v.id, 'all')).rejects.toThrow(
        'There is nothing to tag',
      );
      expect(events).toHaveLength(asked);
    });

    it('checks a draft after the map was read with no git, and answers as a check that read everything', async () => {
      const v = await h['brain:create'](NEW);
      await fs.mkdir(path.join(v.path, 'wiki'), { recursive: true });
      await fs.writeFile(
        path.join(v.path, 'wiki', 'widget-a.md'),
        '---\ntitle: A\n---\n\nBody\n',
      );
      await git.run(v.path, ['add', '-A']);
      await git.run(v.path, [
        'commit',
        '-q',
        '-m',
        'Brain: capture sources/a.md',
      ]);
      // A first check with nothing kept reads everything itself.
      const fresh = await createBrainHandlers(deps)['brain:ontology:check'](
        v.id,
        TEXT,
        false,
      );

      await h['brain:ontology:map'](v.id);
      const run = vi.spyOn(git, 'run');
      try {
        const first = await h['brain:ontology:check'](v.id, TEXT, false);
        const again = await h['brain:ontology:check'](v.id, TEXT, false);
        expect(run).not.toHaveBeenCalled();
        expect('map' in first && first.stopFitting).toBe(1);
        expect(first).toEqual(fresh);
        expect(again).toEqual(first);
      } finally {
        run.mockRestore();
      }
    });
  });

  describe('deciding on the ontology', () => {
    const PROPOSAL = {
      format: 1,
      at: '2026-12-14T10:00:00Z',
      pagesRead: 22,
      questions: [],
      candidates: [
        {
          name: 'vendor',
          kind: 'page',
          description: 'A vendor.',
          count: 3,
          pages: [],
          examples: [],
          sameAs: null,
        },
        {
          name: 'meeting',
          kind: 'page',
          description: 'A meeting again.',
          count: 1,
          pages: [],
          examples: [],
          sameAs: null,
        },
      ],
      relations: [],
    };
    let queued: string[];
    const proposed = async () => {
      const v = await h['brain:create'](NEW);
      await fs.writeFile(
        path.join(v.path, 'brain', 'ontology-proposal.json'),
        JSON.stringify(PROPOSAL),
      );
      await git.run(v.path, ['add', '-A']);
      await git.run(v.path, ['commit', '-q', '-m', 'Brain: ontology proposal']);
      return v;
    };
    const subject = async (dir: string) =>
      (await git.run(dir, ['log', '-1', '--format=%s'])).trim();
    /** The waiting proposal's id, as the tab has it from the map. */
    const idOf = async (id: string) =>
      (await h['brain:ontology:map'](id)).proposal?.id ?? '';
    beforeEach(() => {
      queued = [];
      h = createBrainHandlers({
        ...deps,
        ontology: {
          queueBackfill: async (id) => {
            queued.push(id);
          },
          queueTagging: async () => 0,
        },
      });
    });

    it('reading the map or the status starts no send of a shared brain (no git lock is taken)', async () => {
      const v = await proposed();
      // Accepted: the map reads which pages were added after the accept.
      await h['brain:ontology:accept'](
        v.id,
        { vendor: 'keep' },
        await idOf(v.id),
      );
      await new Promise((r) => setTimeout(r, 20));
      const idle: string[] = [];
      const stop = onBrainGitIdle((dir) => idle.push(dir));
      try {
        await h['brain:ontology:map'](v.id);
        await h['brain:ontology:status'](v.id);
        await new Promise((r) => setTimeout(r, 20));
      } finally {
        stop();
      }
      expect(idle).toEqual([]);
    });

    it('the map draws the waiting proposal, and one that cannot be read says why', async () => {
      const v = await proposed();
      const m = await h['brain:ontology:map'](v.id);
      expect(m.proposal).toMatchObject({ at: PROPOSAL.at, pagesRead: 22 });
      expect(m.proposal?.id).toMatch(/^[0-9a-f]{16}$/);
      expect(m.kinds.find((k) => k.name === 'vendor')?.proposed).toBe(true);
      expect(m.canTakeBack).toBe(false);
      await fs.writeFile(
        path.join(v.path, 'brain', 'ontology-proposal.json'),
        '{ nope',
      );
      const bad = await h['brain:ontology:map'](v.id);
      expect(bad.proposal).toBeNull();
      expect(bad.proposalInvalid).toBe(
        'The proposal Shellie wrote cannot be read. Propose again.',
      );
    });

    it('accept writes the module, says what it left out, starts the back-fill and offers Take back', async () => {
      const v = await proposed();
      const r = await h['brain:ontology:accept'](
        v.id,
        { vendor: 'keep', meeting: 'keep' },
        await idOf(v.id),
      );
      expect(r.skipped).toEqual([
        { name: 'meeting', reason: 'A kind of that name is already there.' },
      ]);
      expect(await subject(v.path)).toBe('Brain: ontology accepted');
      expect(queued).toEqual([v.id]);
      expect(events).toContainEqual([
        'brain.ontology',
        { action: 'accepted', kept: 1, dropped: 1 },
      ]);
      const m = await h['brain:ontology:map'](v.id);
      expect(m.canTakeBack).toBe(true);
      expect(m.backfill).toMatchObject({ running: false, offered: 0 });
      expect(m.kinds.find((k) => k.name === 'vendor')?.module).toBe('acme');

      await h['brain:ontology:takeBack'](v.id);
      expect(await subject(v.path)).toBe('Brain: ontology taken back');
      expect(events).toContainEqual([
        'brain.ontology',
        { action: 'takenBack', pages: 0 },
      ]);
      expect((await h['brain:ontology:map'](v.id)).canTakeBack).toBe(false);
      await expect(h['brain:ontology:takeBack'](v.id)).rejects.toThrow(
        'There is no accepted ontology to take back.',
      );
    });

    it('accept refuses a proposal other than the one decided on', async () => {
      const v = await proposed();
      await expect(
        h['brain:ontology:accept'](
          v.id,
          { vendor: 'keep' },
          '2026-12-13T08:00:00Z',
        ),
      ).rejects.toThrow(
        'The proposal changed. Look at it again before you accept.',
      );
      expect(await subject(v.path)).toBe('Brain: ontology proposal');
      expect(queued).toEqual([]);
    });

    it('status says what waits without the map: no proposal, a valid one, one that cannot be used, Take back', async () => {
      const v = await h['brain:create'](NEW);
      expect(await h['brain:ontology:status'](v.id)).toEqual({
        proposalWaits: false,
        proposalInvalid: null,
        canTakeBack: false,
        backfill: null,
        proposeGaveUp: false,
      });
      await fs.writeFile(
        path.join(v.path, 'brain', 'ontology-proposal.json'),
        JSON.stringify(PROPOSAL),
      );
      await git.run(v.path, ['add', '-A']);
      await git.run(v.path, ['commit', '-q', '-m', 'Brain: ontology proposal']);
      expect(await h['brain:ontology:status'](v.id)).toMatchObject({
        proposalWaits: true,
        proposalInvalid: null,
      });
      await h['brain:ontology:accept'](
        v.id,
        { vendor: 'keep' },
        await idOf(v.id),
      );
      expect(await h['brain:ontology:status'](v.id)).toEqual({
        proposalWaits: false,
        proposalInvalid: null,
        canTakeBack: true,
        backfill: { running: false, waitingUntil: null, unsure: [] },
        proposeGaveUp: false,
      });
      await fs.writeFile(
        path.join(v.path, 'brain', 'ontology-proposal.json'),
        '{ nope',
      );
      expect(await h['brain:ontology:status'](v.id)).toMatchObject({
        proposalWaits: false,
        proposalInvalid:
          'The proposal Shellie wrote cannot be read. Propose again.',
      });
    });

    it('accept refuses nothing kept, and choices it cannot read', async () => {
      const v = await proposed();
      await expect(
        h['brain:ontology:accept'](v.id, { vendor: 'drop' }, await idOf(v.id)),
      ).rejects.toThrow('Keep at least one candidate Shellie can add.');
      await expect(
        h['brain:ontology:accept'](
          v.id,
          { vendor: 'maybe' } as unknown as Record<string, 'keep'>,
          await idOf(v.id),
        ),
      ).rejects.toThrow('The choices could not be read.');
      expect(queued).toEqual([]);
    });

    it('dismiss removes the proposal', async () => {
      const v = await proposed();
      await h['brain:ontology:dismiss'](v.id);
      expect(await subject(v.path)).toBe('Brain: ontology dismissed');
      expect(events).toContainEqual([
        'brain.ontology',
        { action: 'dismissed' },
      ]);
    });

    it('proposeAgain leaves the waiting proposal in place and queues a proposal with the questions, even with the option off', async () => {
      const v = await proposed();
      await h['brain:update'](v.id, { options: { proposeOntology: false } });
      const head = await subject(v.path);
      await h['brain:ontology:proposeAgain'](v.id, [' Who owns it? ', '']);
      // The new job writes its own over it; until then (or when it fails, is stopped or refused) it stays.
      expect(await subject(v.path)).toBe(head);
      expect(
        JSON.parse(
          await fs.readFile(
            path.join(v.path, 'brain', 'ontology-proposal.json'),
            'utf8',
          ),
        ),
      ).toEqual(PROPOSAL);
      expect(enqueued.at(-1)).toEqual([
        v.id,
        'ontology',
        null,
        { target: 'propose', input: '["Who owns it?"]', byHand: true },
      ]);
      await h['brain:ontology:proposeAgain'](v.id, []);
      expect(enqueued.at(-1)?.[3]).toEqual({
        target: 'propose',
        byHand: true,
      });
    });

    it('proposeAgain by a person clears the count of failed proposals, so Shellie proposes by itself again', async () => {
      const v = await proposed();
      await fs.writeFile(
        path.join(v.path, 'brain', 'ontology.json'),
        JSON.stringify({ ...EMPTY_RECORD, proposeFailures: 2 }),
      );
      await git.run(v.path, ['add', '-A']);
      await git.run(v.path, ['commit', '-q', '-m', 'Brain: ontology record']);
      expect((await h['brain:ontology:status'](v.id)).proposeGaveUp).toBe(true);
      await h['brain:ontology:proposeAgain'](v.id, []);
      expect((await readRecord(v.path)).proposeFailures).toBe(0);
      expect((await h['brain:ontology:status'](v.id)).proposeGaveUp).toBe(
        false,
      );
      expect((await git.run(v.path, ['status', '--porcelain'])).trim()).toBe(
        '',
      );
    });

    it('proposeAgain refuses unsafe questions, old skills, a busy ontology and a brain kept elsewhere', async () => {
      const v = await proposed();
      await expect(
        h['brain:ontology:proposeAgain'](v.id, ['Who owns `x`?']),
      ).rejects.toThrow('A question may not contain a backtick or an @.');
      pending = [{ ...job(v.id, 'ontology', null), status: 'running' }];
      await expect(h['brain:ontology:proposeAgain'](v.id, [])).rejects.toThrow(
        'Shellie is working on the ontology; try again when that is done.',
      );
      await expect(h['brain:ontology:takeBack'](v.id)).rejects.toThrow(
        'Shellie is working on the ontology',
      );
      // One that waits for a budget would hold the person up until tomorrow.
      const held = job(v.id, 'ontology', null);
      pending = [{ ...held, status: 'queued', waitsFor: 'today' }];
      await expect(h['brain:ontology:dismiss'](v.id)).rejects.toThrow(
        'It starts now; try again when it is done.',
      );
      expect(marked).toEqual([held.id]);
      pending = [{ ...held, status: 'running' }];
      await expect(
        h['brain:ontology:accept'](v.id, { vendor: 'keep' }, await idOf(v.id)),
      ).rejects.toThrow('Shellie is working on the ontology');
      // A proposal being made would land on top of a dismissal.
      await expect(h['brain:ontology:dismiss'](v.id)).rejects.toThrow(
        'Shellie is working on the ontology',
      );
      pending = [];
      await brains.patch(v.id, { templatesVersion: 17 });
      await expect(h['brain:ontology:proposeAgain'](v.id, [])).rejects.toThrow(
        'Update skills to propose an ontology',
      );
      await brains.patch(v.id, { templatesVersion: TEMPLATES_VERSION });
      await writeOrigin(v.path, {
        format: 1,
        organizationUrl: 'https://dev.azure.com/org',
        project: 'Default',
        name: 'Acme',
        keeper: { installId: 'someone-else', name: 'Dries' },
        sharedAt: '2026-11-13T09:00:00.000Z',
      });
      await brains.patch(v.id, {
        sharing: {
          home: 'company',
          remoteUrl: 'https://dev.azure.com/org/Default/_git/acme',
          repositoryId: 'r',
          homeOrganizationUrl: 'https://dev.azure.com/org',
          homeProject: 'Default',
          joinedAt: '2026-11-13T09:00:00.000Z',
          lastPullAt: null,
          lastPushAt: null,
          status: 'ok',
          heldFile: null,
        },
      });
      await expect(h['brain:ontology:proposeAgain'](v.id, [])).rejects.toThrow(
        "Dries's Shellie keeps this brain and proposes its ontology; ask there.",
      );
      expect(enqueued).toEqual([]);
      // Any member may accept.
      await h['brain:ontology:accept'](
        v.id,
        { vendor: 'keep' },
        await idOf(v.id),
      );
      expect(queued).toEqual([v.id]);
    });

    it('a refused take back sends telemetry no page name; the person reads it whole', async () => {
      const v = await proposed();
      await h['brain:ontology:accept'](
        v.id,
        { vendor: 'keep' },
        await idOf(v.id),
      );
      const page = path.join(v.path, 'wiki', 'steering-committee.md');
      await fs.mkdir(path.dirname(page), { recursive: true });
      await fs.writeFile(page, '---\ntitle: Steering committee\n---\n# S\n');
      await git.run(v.path, ['add', '-A']);
      await git.run(v.path, [
        'commit',
        '-q',
        '-m',
        'Brain: ontology apply (1 page)',
      ]);
      await fs.writeFile(page, '---\ntitle: Steering committee\n---\n# S2\n');
      await git.run(v.path, ['commit', '-q', '-am', 'Edited by hand']);
      const t = sentTelemetry();
      try {
        expect(
          await t.call('brain:ontology:takeBack', () =>
            h['brain:ontology:takeBack'](v.id),
          ),
        ).toMatch(/These changed since the ontology was accepted: .*steering/i);
        const { text, exceptions } = await t.sent();
        expect(exceptions).toBe(1);
        expect(text).not.toMatch(/steering/i);
        expect(text).toContain('brain:ontology:takeBack');
      } finally {
        t.undo();
      }
    });

    it('continue starts the back-fill again', async () => {
      const v = await h['brain:create'](NEW);
      await h['brain:ontology:continue'](v.id);
      expect(queued).toEqual([v.id]);
    });

    it('continue by hand ends the day’s wait after a failed batch before it queues the next', async () => {
      const v = await h['brain:create'](NEW);
      await fs.writeFile(
        path.join(v.path, 'brain', 'ontology.json'),
        JSON.stringify({
          ...EMPTY_RECORD,
          backfill: true,
          failedAt: new Date().toISOString(),
        }),
      );
      await git.run(v.path, ['add', '-A']);
      await git.run(v.path, ['commit', '-q', '-m', 'Brain: ontology record']);
      let waited: string | null = 'unread';
      h = createBrainHandlers({
        ...deps,
        ontology: {
          queueBackfill: async () => {
            waited = (await readRecord(v.path)).failedAt;
          },
          queueTagging: async () => 0,
        },
      });
      await h['brain:ontology:continue'](v.id);
      expect(waited).toBeNull();
      expect((await git.run(v.path, ['status', '--porcelain'])).trim()).toBe(
        '',
      );
    });

    it('the map says tagging while a batch is queued or running here, or between batches on the flag', async () => {
      const v = await proposed();
      await h['brain:ontology:accept'](
        v.id,
        { vendor: 'keep' },
        await idOf(v.id),
      );
      const flag = async (backfill: boolean) =>
        fs.writeFile(
          path.join(v.path, 'brain', 'ontology.json'),
          JSON.stringify({ ...(await readRecord(v.path)), backfill }),
        );
      // Between two batches: the next waits for the scheduler's next look.
      await flag(true);
      const m = await h['brain:ontology:map'](v.id);
      expect(m.backfill).toMatchObject({ running: true });
      expect(m.keptHere).toBe(true);
      // Stopped: no flag, no batch here.
      await flag(false);
      expect((await h['brain:ontology:map'](v.id)).backfill?.running).toBe(
        false,
      );
      pending = [
        {
          ...job(v.id, 'ontology', null),
          status: 'queued',
          target: 'apply',
        },
      ];
      expect((await h['brain:ontology:map'](v.id)).backfill?.running).toBe(
        true,
      );
    });
  });

  describe('Azure', () => {
    const env = {
      name: 'dev',
      subscriptionId: '11111111-2222-3333-4444-555555555555',
      subscriptionName: 'Sub',
      resourceGroups: ['rg-app'],
    };
    const many = Array.from({ length: 80 }, (_, i) => `r${i}`);
    const result: AzureReadResult = {
      ok: true,
      problem: null,
      at: '2026-12-12T09:00:00.000Z',
      environments: [
        {
          name: 'dev',
          resources: 80,
          changed: 1,
          added: 2,
          removed: 0,
          notRefreshed: null,
          failed: many,
          notReadable: many,
          genericOnly: many,
        },
      ],
      committed: false,
    };
    let azCalls: string[][];
    const azure = (read: BrainAzureDeps['read']) =>
      createBrainHandlers({
        ...deps,
        azure: createBrainAzure({
          brains,
          git,
          run: async (args) => {
            azCalls.push(args);
            return {
              code: 0,
              stdout: '{"user":{"name":"me@example.com"}}',
              stderr: '',
            };
          },
          read,
          jobRunning: () => false,
          changed: (brainId) => deps.broadcast('brain:changed', { brainId }),
          progress: (id, progress) => broadcasts.push([id, progress]),
          event: deps.event,
        }),
      });
    beforeEach(() => {
      azCalls = [];
    });

    it('runs one read for two calls at once, and keeps a trimmed result on the record', async () => {
      let finish!: (r: AzureReadResult) => void;
      const read = vi.fn(
        (o: Parameters<NonNullable<BrainAzureDeps['read']>>[0]) => {
          o.onProgress?.({ environment: 'dev', done: 1, total: 80 });
          return new Promise<AzureReadResult>((r) => (finish = r));
        },
      );
      const ha = azure(read);
      const v = await h['brain:create'](NEW);
      await ha['brain:azure:save'](v.id, { environments: [env] });
      const first = ha['brain:azure:read'](v.id);
      const second = ha['brain:azure:read'](v.id);
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      expect((await ha['brain:azure:status'](v.id)).reading).toEqual({
        environment: 'dev',
        done: 1,
        total: 80,
      });
      finish(result);
      expect(await first).toBe(await second);
      expect(read).toHaveBeenCalledTimes(1);
      const kept = brains.get(v.id)?.azureLast;
      expect(kept?.environments[0]).toMatchObject({
        resources: 80,
        changed: 1,
        added: 2,
      });
      expect(kept?.environments[0].failed).toHaveLength(50);
      expect(kept?.environments[0].notReadable).toHaveLength(50);
      expect(kept?.environments[0].genericOnly).toHaveLength(50);
      expect(broadcasts.at(-2)).toEqual([v.id, null]);
      expect(events).toContainEqual([
        'brain.azure.read',
        expect.objectContaining({
          ok: true,
          problem: 'none',
          environments: 1,
          resources: 80,
          changed: 3,
          by: 'button',
        }),
      ]);
    });

    it('a stopped read resolves not ok and keeps nothing', async () => {
      const read = vi.fn(
        (o: Parameters<NonNullable<BrainAzureDeps['read']>>[0]) =>
          new Promise<AzureReadResult>((_r, reject) =>
            o.signal?.addEventListener('abort', () =>
              reject(new Error('aborted')),
            ),
          ),
      );
      const ha = azure(read);
      const v = await h['brain:create'](NEW);
      await ha['brain:azure:save'](v.id, { environments: [env] });
      const p = ha['brain:azure:read'](v.id);
      await vi.waitFor(() => expect(read).toHaveBeenCalled());
      await ha['brain:azure:stop'](v.id);
      expect(await p).toMatchObject({
        ok: false,
        problem: null,
        committed: false,
      });
      expect(brains.get(v.id)?.azureLast).toBeNull();
    });

    it('status asks az only for a brain with environments, or when asked; lists the read environments', async () => {
      const ha = azure(vi.fn());
      const v = await h['brain:create'](NEW);
      expect(await ha['brain:azure:status'](v.id)).toMatchObject({
        az: 'unknown',
        account: null,
        overviews: [],
      });
      expect(azCalls).toEqual([]);
      expect(await ha['brain:azure:status'](v.id, true)).toMatchObject({
        az: 'ok',
      });
      expect(azCalls).toHaveLength(1);
      await fs.mkdir(path.join(v.path, 'sources', 'azure', 'dev'), {
        recursive: true,
      });
      await fs.mkdir(path.join(v.path, 'sources', 'azure', 'qa'));
      await fs.writeFile(
        path.join(v.path, 'sources', 'azure', 'dev', 'overview.md'),
        '# Azure: dev\n',
      );
      expect((await ha['brain:azure:status'](v.id)).overviews).toEqual(['dev']);
    });

    it('refuses to save or read on skills before v17', async () => {
      const read = vi.fn();
      const ha = azure(read);
      const v = await h['brain:create'](NEW);
      await brains.patch(v.id, { templatesVersion: 16 });
      await expect(
        ha['brain:azure:save'](v.id, { environments: [env] }),
      ).rejects.toThrow("Update this brain's skills to read Azure");
      await expect(ha['brain:azure:read'](v.id)).rejects.toThrow(
        "Update this brain's skills to read Azure",
      );
      expect(read).not.toHaveBeenCalled();
    });

    it('a brain file with a poisoned group reads as no environments: no read, no az', async () => {
      const read = vi.fn();
      const ha = azure(read);
      const v = await h['brain:create'](NEW);
      for (const group of ['x&calc', '-x']) {
        await fs.mkdir(path.join(v.path, 'brain'), { recursive: true });
        await fs.writeFile(
          path.join(v.path, 'brain', 'azure.json'),
          JSON.stringify({
            environments: [{ ...env, resourceGroups: [group] }],
          }),
        );
        await expect(ha['brain:azure:read'](v.id)).rejects.toThrow(
          'no Azure environments',
        );
        expect((await ha['brain:azure:status'](v.id)).config).toEqual({
          environments: [],
        });
      }
      expect(read).not.toHaveBeenCalled();
      // No read started: no progress, not even its end.
      expect(broadcasts.filter(([k]) => k === v.id)).toEqual([]);
    });

    it('choices refuses a subscription id that is not a GUID, without running az', async () => {
      const ha = azure(vi.fn());
      const v = await h['brain:create'](NEW);
      await expect(
        ha['brain:azure:choices'](v.id, 's1 & calc'),
      ).rejects.toThrow('not an Azure subscription id');
      await expect(ha['brain:azure:choices'](v.id, '--help')).rejects.toThrow();
      expect(azCalls).toEqual([]);
    });

    it('keeps what a person said of a service on its page, in one commit of its own', async () => {
      const ha = azure(vi.fn());
      const v = await h['brain:create'](NEW);
      const dir = brains.get(v.id)!.path;
      const REPO = 'wiki/shellie-repo-shop.md';
      await fs.writeFile(
        path.join(dir, REPO),
        '---\ntitle: shop\ntype: shellieRepository\naddress: https://github.com/acme/shop\n---\n\n# shop\n',
      );
      const figures = path.join(dir, 'sources/azure/dev/traffic');
      await fs.mkdir(figures, { recursive: true });
      await fs.writeFile(
        path.join(figures, 'shop.md'),
        renderTraffic(
          {
            service: 'shop',
            logged: 'shop',
            file: null,
            answered: [],
            routes: [],
            otherRoutes: 0,
            calls: [],
            otherSystems: 0,
          },
          'dev',
        ),
      );
      await writeRunningPages(dir, { environments: [] }, '2026-12-29');
      const view = await ha['brain:services:list'](v.id);
      expect(view.services).toMatchObject([
        { name: 'shop', suggestion: REPO, answer: null },
      ]);
      const { page } = view.services[0];
      await expect(
        ha['brain:services:answer'](v.id, { [page]: 'wiki/nope.md' }),
      ).rejects.toThrow('not in this brain any more');
      const after = await ha['brain:services:answer'](v.id, { [page]: REPO });
      expect(after.services[0].answer).toBe(REPO);
      expect(
        (await git.run(dir, ['log', '-1', '--name-only', '--format=%s']))
          .split('\n')
          .filter(Boolean),
      ).toEqual(['Brain: repositories of the services', page]);
      expect(events).toContainEqual([
        'brain.services.answered',
        { services: 1 },
      ]);
    });

    it('does not keep a yes to traffic on skills that know no services', async () => {
      const ha = azure(vi.fn());
      const v = await h['brain:create'](NEW);
      await brains.patch(v.id, { templatesVersion: 32 });
      await expect(
        ha['brain:azure:save'](v.id, {
          environments: [withTraffic(env, true)],
        }),
      ).rejects.toThrow("Update this brain's skills");
      await ha['brain:azure:save'](v.id, { environments: [env] });
    });

    it('a stop during the config read is not lost, and the daily read leaves the brain alone for an hour', async () => {
      const read = vi.fn();
      const svc = createBrainAzure({
        brains,
        git,
        run: async () => ({ code: 0, stdout: '{}', stderr: '' }),
        read,
        jobRunning: () => false,
        changed: () => undefined,
        progress: () => undefined,
        event: deps.event,
      });
      const v = await h['brain:create'](NEW);
      await svc.save(v.id, { environments: [env] });
      const p = svc.read(v.id);
      svc.stop(v.id);
      expect(await p).toMatchObject({ ok: false, problem: null });
      expect(read).not.toHaveBeenCalled();
      expect(brains.get(v.id)?.azureLast).toBeNull();
      expect(await svc.pass(v.id)).toBeNull();
      expect(read).not.toHaveBeenCalled();
    });

    it('a read that throws is kept as a failed read and counted', async () => {
      const ha = azure(
        vi.fn(async () => {
          throw new Error('ERROR: rg-app secret words');
        }),
      );
      const v = await h['brain:create'](NEW);
      await ha['brain:azure:save'](v.id, { environments: [env] });
      expect(await ha['brain:azure:read'](v.id)).toMatchObject({
        ok: false,
        problem: 'failed',
      });
      expect(brains.get(v.id)?.azureLast).toMatchObject({
        ok: false,
        problem: 'failed',
      });
      expect(events).toContainEqual([
        'brain.azure.read',
        expect.objectContaining({ ok: false, problem: 'failed' }),
      ]);
    });

    describe('run log', () => {
      const withRuns = (
        read: BrainAzureDeps['read'],
        record: (run: RunInput) => void,
      ) =>
        createBrainAzure({
          brains,
          git,
          run: async () => ({ code: 0, stdout: '{}', stderr: '' }),
          read,
          jobRunning: () => false,
          changed: () => undefined,
          progress: () => undefined,
          event: deps.event,
          runs: { record },
        });
      const two: AzureReadResult = {
        ...result,
        committed: true,
        environments: [
          result.environments[0],
          { ...result.environments[0], name: 'qa', changed: 3, removed: 4 },
        ],
      };

      it('logs a read that committed as an azure run by hand, its counts summed, once per read', async () => {
        const recorded: RunInput[] = [];
        const svc = withRuns(
          vi.fn(async () => two),
          (r) => recorded.push(r),
        );
        const v = await h['brain:create'](NEW);
        await svc.save(v.id, { environments: [env] });
        await svc.read(v.id);
        expect(recorded).toEqual([
          {
            id: 'azure-2026-12-12T09:00:00.000Z',
            brainId: v.id,
            channel: 'azure',
            outcome: 'changed',
            startedAt: expect.any(String),
            byHand: true,
            counts: { changed: 4, added: 4, removed: 4 },
          },
        ]);
      });

      it('logs a daily read that committed nothing as nothing, not by hand', async () => {
        const recorded: RunInput[] = [];
        const svc = withRuns(
          vi.fn(async () => result),
          (r) => recorded.push(r),
        );
        const v = await h['brain:create'](NEW);
        await svc.save(v.id, { environments: [env] });
        await svc.pass(v.id);
        expect(recorded).toEqual([
          expect.objectContaining({
            channel: 'azure',
            outcome: 'nothing',
            byHand: false,
          }),
        ]);
      });

      it('logs a failed read as failed', async () => {
        const recorded: RunInput[] = [];
        const svc = withRuns(
          vi.fn(async () => {
            throw new Error('az broke');
          }),
          (r) => recorded.push(r),
        );
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        const v = await h['brain:create'](NEW);
        await svc.save(v.id, { environments: [env] });
        await svc.read(v.id);
        error.mockRestore();
        expect(recorded).toEqual([
          expect.objectContaining({
            channel: 'azure',
            outcome: 'failed',
            counts: { changed: 0, added: 0, removed: 0 },
          }),
        ]);
      });

      it('logs a read the person stopped as stopped, by hand as it was started', async () => {
        const recorded: RunInput[] = [];
        const read = vi.fn(
          (o: Parameters<NonNullable<BrainAzureDeps['read']>>[0]) =>
            new Promise<AzureReadResult>((_r, reject) =>
              o.signal?.addEventListener('abort', () =>
                reject(new Error('aborted')),
              ),
            ),
        );
        const svc = withRuns(read, (r) => recorded.push(r));
        const v = await h['brain:create'](NEW);
        await svc.save(v.id, { environments: [env] });
        const p = svc.read(v.id);
        await vi.waitFor(() => expect(read).toHaveBeenCalled());
        svc.stop(v.id);
        const out = await p;
        // Stopped before it started reading: a run too, not by the scheduler.
        const early = svc.pass(v.id);
        expect(await early).toBeNull();
        expect(recorded).toEqual([
          {
            id: `azure-${out.at}`,
            brainId: v.id,
            channel: 'azure',
            outcome: 'stopped',
            startedAt: expect.any(String),
            byHand: true,
            counts: {},
          },
        ]);
      });

      it('logs a read stopped while its config was read as stopped', async () => {
        const recorded: RunInput[] = [];
        const svc = withRuns(vi.fn(), (r) => recorded.push(r));
        const v = await h['brain:create'](NEW);
        await svc.save(v.id, { environments: [env] });
        const p = svc.read(v.id);
        svc.stop(v.id);
        await p;
        expect(recorded).toEqual([
          expect.objectContaining({
            channel: 'azure',
            outcome: 'stopped',
            byHand: true,
          }),
        ]);
      });

      it('a record that throws does not fail the read', async () => {
        const svc = withRuns(
          vi.fn(async () => result),
          () => {
            throw new Error('disk full');
          },
        );
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        const v = await h['brain:create'](NEW);
        await svc.save(v.id, { environments: [env] });
        expect(await svc.read(v.id)).toMatchObject({ ok: true });
        expect(brains.get(v.id)?.azureLast).not.toBeNull();
        expect(error).toHaveBeenCalled();
        error.mockRestore();
      });
    });

    it('refuses a read without environments', async () => {
      const read = vi.fn();
      const ha = azure(read);
      const v = await h['brain:create'](NEW);
      await expect(ha['brain:azure:read'](v.id)).rejects.toThrow(
        'no Azure environments',
      );
      expect(read).not.toHaveBeenCalled();
    });

    it('save rejects a config that fails the schema, in plain words, and commits a good one alone', async () => {
      const ha = azure(vi.fn());
      const v = await h['brain:create'](NEW);
      await expect(
        ha['brain:azure:save'](v.id, {
          environments: [{ ...env, resourceGroups: [] }],
        }),
      ).rejects.toThrow(
        'Each environment needs a name, a subscription and at least one resource group, each a name Azure allows.',
      );
      // Never a name in the words (an IPC error's message reaches telemetry), the shape before the folders.
      for (const config of [
        { environments: [env, { ...env, name: 'DEV' }] },
        {
          environments: [
            env,
            { ...env, name: 'DEV', resourceGroups: ['x&calc'] },
          ],
        },
      ]) {
        const e = (await ha['brain:azure:save'](v.id, config).catch(
          (x: unknown) => x,
        )) as Error;
        expect(e.message).not.toMatch(/dev|rg-app|calc/i);
      }
      await expect(
        ha['brain:azure:save'](v.id, {
          environments: [env, { ...env, name: 'DEV' }],
        }),
      ).rejects.toThrow(
        'Two environments would share one folder; give them different names.',
      );
      // Names a shell could read as its own, or as a flag, are refused.
      for (const group of ['x&calc', '-x', 'x|y', 'rg.'])
        await expect(
          ha['brain:azure:save'](v.id, {
            environments: [{ ...env, resourceGroups: [group] }],
          }),
        ).rejects.toThrow('a name Azure allows');
      await expect(
        ha['brain:azure:save'](v.id, {
          environments: [{ ...env, subscriptionId: 's1&calc' }],
        }),
      ).rejects.toThrow('a name Azure allows');
      expect(
        await fs
          .stat(path.join(v.path, 'brain', 'azure.json'))
          .catch(() => null),
      ).toBeNull();

      const s = await ha['brain:azure:save'](v.id, { environments: [env] });
      expect(s.config.environments).toEqual([env]);
      expect(s).toMatchObject({ az: 'ok', account: 'me@example.com' });
      expect(
        (await git.run(v.path, ['log', '-1', '--format=%s', '--name-only']))
          .trim()
          .split('\n')
          .filter(Boolean),
      ).toEqual(['Brain: Azure environments', 'brain/azure.json']);
      // The same choice again: no second commit.
      const head = await git.run(v.path, ['rev-parse', 'HEAD']);
      await ha['brain:azure:save'](v.id, { environments: [env] });
      expect(await git.run(v.path, ['rev-parse', 'HEAD'])).toBe(head);
      // az account show was asked once for the two statuses (once a minute at most).
      expect(
        azCalls.filter((a) => a[0] === 'account' && a[1] === 'show'),
      ).toHaveLength(1);
    });
  });

  it('syncNow pulls then pushes a shared brain, and leaves a local one alone; a scrub of a held one folds and sends', async () => {
    const calls: string[] = [];
    const hs = createBrainHandlers({
      ...deps,
      sync: {
        pull: async (id, o) => {
          calls.push(`pull ${id}${o?.byHand ? ' by hand' : ''}`);
        },
        push: async (id, o) => {
          calls.push(`push ${id}${o?.byHand ? ' by hand' : ''}`);
        },
        squashUnsent: async (id) => {
          calls.push(`squash ${id}`);
          return true;
        },
      },
    });
    const v = await hs['brain:create'](NEW);
    await hs['brain:syncNow'](v.id);
    expect(calls).toEqual([]);
    const b = brains.get(v.id);
    await brains.patch(v.id, {
      sharing: {
        home: 'company',
        remoteUrl: 'https://dev.azure.com/o/p/_git/r',
        repositoryId: 'r',
        homeOrganizationUrl: 'https://dev.azure.com/o',
        homeProject: 'p',
        joinedAt: b?.createdAt ?? '',
        lastPullAt: null,
        lastPushAt: null,
        status: 'ok',
        heldFile: null,
      },
    });
    await hs['brain:syncNow'](v.id);
    // Sync now is the person's: its pull and push are logged by hand.
    expect(calls).toEqual([`pull ${v.id} by hand`, `push ${v.id} by hand`]);
    // A scrub of a brain whose push is held folds the unsent commits, then sends.
    calls.length = 0;
    await hs['brain:scrub'](v.id, 'not-in-this-brain-1234');
    expect(calls).toEqual([]);
    const held = brains.get(v.id)?.sharing;
    if (held)
      await brains.patch(v.id, {
        sharing: { ...held, status: 'held', heldFile: 'sources/s.md' },
      });
    await hs['brain:scrub'](v.id, 'not-in-this-brain-1234');
    expect(calls).toEqual([`squash ${v.id}`, `push ${v.id}`]);
  });

  it('pendingJoin hands over the link opened before the renderer asked, once', async () => {
    expect(await h['brain:pendingJoin']()).toBeNull();
    let pending: string | null = 'shellie://join?x';
    h = createBrainHandlers({
      ...deps,
      takePendingJoin: () => {
        const link = pending;
        pending = null;
        return link;
      },
    });
    expect(await h['brain:pendingJoin']()).toBe('shellie://join?x');
    expect(await h['brain:pendingJoin']()).toBeNull();
  });

  it('create stores the chosen agent and OpenCode model', async () => {
    const v = await h['brain:create']({
      ...NEW,
      agent: 'opencode',
      opencodeModel: 'opencode/big-pickle',
    });
    expect(v.options.agent).toBe('opencode');
    expect(v.options.opencodeModel).toBe('opencode/big-pickle');
    expect(events).toContainEqual([
      'brain.created',
      { wiki: false, wikiKind: 'none', agent: 'opencode' },
    ]);
    const plain = await h['brain:create'](NEW);
    expect(plain.options.agent).toBe('claude');
    expect(plain.options.opencodeModel).toBeNull();
  });

  it('create adopts an existing brain folder and refuses a non-empty other folder', async () => {
    const existing = path.join(userData, 'mine');
    await scaffoldBrain(git, existing, 'Old name');
    const v = await h['brain:create']({ ...NEW, path: existing });
    expect(v.path).toBe(existing);
    expect(v.templatesVersion).toBe(0);
    const other = path.join(userData, 'other');
    await fs.mkdir(other);
    await fs.writeFile(path.join(other, 'x.txt'), 'x');
    await expect(h['brain:create']({ ...NEW, path: other })).rejects.toThrow(
      'Folder is not empty and not a brain',
    );
    const empty = path.join(userData, 'empty');
    await fs.mkdir(empty);
    const e = await h['brain:create']({ ...NEW, path: empty });
    expect(await isBrainFolder(e.path)).toBe(true);
  });

  it('addText writes a source and enqueues a capture', async () => {
    const v = await h['brain:create'](NEW);
    broadcasts = [];
    const r = await h['brain:addText'](
      v.id,
      'Kick-off notes',
      'Kick-off',
      'note',
    );
    expect(r.ok).toBe(true);
    expect(enqueued).toHaveLength(1);
    const [id, kind, source] = enqueued[0];
    expect([id, kind]).toEqual([v.id, 'capture']);
    expect(source).toMatch(/^sources\/.+\.md$/);
    expect(source).toBe(r.ok ? r.path : null);
    // The person added it: the capture is by hand.
    expect(enqueued[0][3]).toEqual({ byHand: true });
    expect(broadcasts).toContainEqual(['brain:changed', { brainId: v.id }]);
    expect(events).toContainEqual([
      'brain.source.added',
      {
        type: 'note',
        format: 'text',
        sizeKb: '<10',
        outcome: 'ok',
        images: '0',
        noted: false,
      },
    ]);
  });

  it('a note given with pasted text or a file lands in the source frontmatter', async () => {
    const v = await h['brain:create'](NEW);
    const t = await h['brain:addText'](
      v.id,
      'Kick-off notes',
      'Kick-off',
      'note',
      'Rough notes, the dates are guesses',
    );
    if (!t.ok) throw new Error(t.message);
    expect(await fs.readFile(path.join(v.path, t.path), 'utf8')).toContain(
      'note: Rough notes, the dates are guesses\n',
    );
    const file = path.join(userData, 'sow.md');
    await fs.writeFile(file, '# SOW\n\nbody\n');
    const [f] = await h['brain:addFiles'](v.id, [
      {
        path: file,
        type: 'sow',
        note: '  Signed version; supersedes the draft  ',
      },
    ]);
    if (!f.ok) throw new Error(f.message);
    expect(await fs.readFile(path.join(v.path, f.path), 'utf8')).toContain(
      'note: Signed version; supersedes the draft\n',
    );
    const rows = await h['brain:sources'](v.id);
    expect(rows.map((r) => r.note).sort()).toEqual([
      'Rough notes, the dates are guesses',
      'Signed version; supersedes the draft',
    ]);
    expect(
      events
        .filter((e) => e[0] === 'brain.source.added')
        .map((e) => (e[1] as { noted: boolean }).noted),
    ).toEqual([true, true]);
  });

  it('files can be kept without queuing their captures, for when the agent cannot run yet', async () => {
    const v = await h['brain:create'](NEW);
    const file = path.join(userData, 'rules.md');
    await fs.writeFile(file, '# Rules\n\nbody\n');
    const [f] = await h['brain:addFiles'](
      v.id,
      [{ path: file, type: 'doc' }],
      undefined,
      { capture: false },
    );
    expect(f.ok).toBe(true);
    expect(enqueued).toEqual([]);
  });

  describe('a mail with attachments', () => {
    const eml = (parts: Record<string, string>) =>
      [
        'From: Anna Example <anna@customer.example>',
        'To: Bob Example <bob@example.com>',
        'Subject: Quote',
        'Date: Thu, 24 Dec 2026 08:15:00 +0000',
        `Message-ID: <m-${Math.random().toString(36).slice(2)}@customer.example>`,
        'MIME-Version: 1.0',
        'Content-Type: multipart/mixed; boundary="MIX"',
        '',
        '--MIX',
        'Content-Type: text/plain',
        '',
        'See attached.',
        ...Object.entries(parts).flatMap(([name, text]) => [
          '--MIX',
          `Content-Type: text/plain; name="${name}"`,
          `Content-Disposition: attachment; filename="${name}"`,
          '',
          text,
        ]),
        '--MIX--',
        '',
      ].join('\r\n');
    const drop = async (parts: Record<string, string>) => {
      const file = path.join(userData, 'quote.eml');
      await fs.writeFile(file, eml(parts));
      return file;
    };
    const tempFolders = async () =>
      (await fs.readdir(os.tmpdir())).filter((n) =>
        n.startsWith('shellie-mail-'),
      );

    it('adds the mail, then each ticked attachment tied to it, with the mail note', async () => {
      const v = await h['brain:create'](NEW);
      const file = await drop({
        'a.md': '# A\n\nalpha\n',
        'b.md': '# B\n\nbeta\n',
      });
      const before = await tempFolders();
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail', note: 'Signed' },
      ]);
      expect(out.map((r) => r.ok)).toEqual([true, true, true]);
      const [mail, a, b] = out.map((r) => (r.ok ? r.path : ''));
      const mailText = await fs.readFile(path.join(v.path, mail), 'utf8');
      expect(mailText).toContain('attachments:');
      expect(mailText).toMatch(/name: a\.md\n\s+added: true/);
      const aText = await fs.readFile(path.join(v.path, a), 'utf8');
      expect(aText).toContain(`attached_to: ${mail}`);
      expect(aText).toContain('note: Signed');
      expect(await fs.readFile(path.join(v.path, b), 'utf8')).toContain(
        `attached_to: ${mail}`,
      );
      expect(enqueued.map((e) => e[2])).toEqual([mail, a, b]);
      expect(await tempFolders()).toEqual(before);
    });

    it('reads and parses the dropped mail once', async () => {
      const v = await h['brain:create'](NEW);
      const file = await drop({ 'a.md': '# A\n\nalpha\n' });
      vi.mocked(readMail).mockClear();
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail' },
      ]);
      expect(out.map((r) => r.ok)).toEqual([true, true]);
      expect(readMail).toHaveBeenCalledTimes(1);
    });

    it('adds only the mail when none is ticked and says why in its front matter', async () => {
      const v = await h['brain:create'](NEW);
      const file = await drop({ 'a.md': '# A\n\nalpha\n' });
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail', attachments: [] },
      ]);
      expect(out).toHaveLength(1);
      const text = await fs.readFile(
        path.join(v.path, out[0].ok ? out[0].path : ''),
        'utf8',
      );
      expect(text).toMatch(/name: a\.md\n\s+added: false\n\s+reason: /);
    });

    it('refuses an attachment with a secret, names it, and keeps the mail', async () => {
      const v = await h['brain:create'](NEW);
      const file = await drop({
        'ok.md': '# Ok\n\nfine\n',
        'keys.md': 'key AKIAIOSFODNN7EXAMPLE\n',
      });
      const before = await tempFolders();
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail' },
      ]);
      expect(out.map((r) => r.ok)).toEqual([true, true, false]);
      const bad = out[2];
      expect(!bad.ok && bad.reason).toBe('secret');
      expect(!bad.ok && bad.message).toMatch(/^keys\.md \(in quote\.eml\): /);
      expect(await tempFolders()).toEqual(before);
    });

    it('sends one brain.mail.added per mail, with buckets only and no address, subject or file name', async () => {
      const v = await h['brain:create'](NEW);
      const file = await drop({
        'secret-plan.md': '# Plan\n\nalpha\n',
        'keys.md': 'key AKIAIOSFODNN7EXAMPLE\n',
      });
      events.length = 0;
      await h['brain:addFiles'](v.id, [{ path: file, type: 'mail' }]);
      expect(events.filter((e) => e[0] === 'brain.mail.added')).toEqual([
        [
          'brain.mail.added',
          {
            format: 'eml',
            outcome: 'ok',
            offered: '1-10',
            ticked: '1-10',
            added: '1-10',
          },
        ],
      ]);
      expect(events.length).toBeGreaterThan(1);
      const text = JSON.stringify(events);
      for (const secret of [
        '@',
        'Quote',
        'secret-plan',
        'keys.md',
        'quote.eml',
        'anna',
      ])
        expect(text).not.toContain(secret);
    });

    it('reports a refused mail with no attachments added', async () => {
      const v = await h['brain:create'](NEW);
      const file = await drop({ 'a.md': '# A\n\nalpha\n' });
      await h['brain:addFiles'](v.id, [{ path: file, type: 'mail' }]);
      events.length = 0;
      await h['brain:addFiles'](v.id, [{ path: file, type: 'mail' }]);
      expect(events.filter((e) => e[0] === 'brain.mail.added')).toEqual([
        [
          'brain.mail.added',
          {
            format: 'eml',
            outcome: 'duplicate',
            offered: '1-10',
            ticked: '1-10',
            added: '0',
          },
        ],
      ]);
    });

    it('adds no attachment when the mail itself is refused', async () => {
      const v = await h['brain:create'](NEW);
      const file = await drop({ 'a.md': '# A\n\nalpha\n' });
      await h['brain:addFiles'](v.id, [{ path: file, type: 'mail' }]);
      const again = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail' },
      ]);
      expect(again).toHaveLength(1);
      expect(!again[0].ok && again[0].reason).toBe('duplicate');
    });

    const fmOf = async (dir: string, rel: string) => {
      const text = await fs.readFile(path.join(dir, rel), 'utf8');
      return parseSourceFrontmatter(text);
    };
    const originals = async (dir: string) =>
      (await fs.readdir(path.join(dir, 'sources'))).filter((n) =>
        /\.(eml|msg)$/.test(n),
      );
    const everInGit = (dir: string) =>
      sh(dir, 'log', '--all', '--name-only', '--format=');

    it('leaves the mail file out when an attachment is refused for a secret, and says what became of each', async () => {
      const v = await h['brain:create'](NEW);
      const file = await drop({
        'ok.md': '# Ok\n\nfine\n',
        'keys.md': 'key AKIAIOSFODNN7EXAMPLE\n',
        'later.md': '# Later\n\nnot now\n',
      });
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail', attachments: ['ok.md', 'keys.md'] },
      ]);
      expect(out.map((r) => r.ok)).toEqual([true, true, false]);
      const mail = out[0].ok ? out[0].path : '';
      const ok = out[1].ok ? out[1].path : '';
      const fm = await fmOf(v.path, mail);
      expect(fm?.attachments).toEqual([
        { name: 'ok.md', added: true, source: ok },
        {
          name: 'keys.md',
          added: false,
          reason: 'It looks like it holds a password or key',
        },
        {
          name: 'later.md',
          added: false,
          reason: 'Not chosen when the mail was added',
        },
      ]);
      expect(fm?.original_kept).toBe(false);
      expect(await originals(v.path)).toEqual([]);
      // Never committed at all, not only gone from the tree.
      expect(everInGit(v.path)).not.toMatch(/\.eml/);
      expect(sh(v.path, 'log', '-1', '--format=%s').trim()).toBe(
        'Brain: mail attachments noted',
      );
      expect(sh(v.path, 'status', '--porcelain').trim()).toBe('');
    });

    it('keeps the mail file when every attachment went in', async () => {
      const v = await h['brain:create'](NEW);
      const file = await drop({ 'a.md': '# A\n\nalpha\n' });
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail' },
      ]);
      const mail = out[0].ok ? out[0].path : '';
      const fm = await fmOf(v.path, mail);
      expect(fm?.original_kept).toBeUndefined();
      expect(fm?.attachments).toEqual([
        { name: 'a.md', added: true, source: out[1].ok ? out[1].path : '' },
      ]);
      expect(await originals(v.path)).toEqual([
        path.basename(mail).replace(/\.md$/, '.eml'),
      ]);
      expect(sh(v.path, 'status', '--porcelain').trim()).toBe('');
    });

    it('keeps the mail file as written when git rewrites line endings (autocrlf), and the attributes with it', async () => {
      const v = await h['brain:create'](NEW);
      sh(v.path, 'config', 'core.autocrlf', 'true');
      // Mixed line endings, as a real mail has: the case git's autocrlf would rewrite.
      const file = await drop({ 'a.md': '# A\r\n\r\nalpha\n' });
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail' },
      ]);
      expect(out.map((r) => r.ok)).toEqual([true, true]);
      expect(await originals(v.path)).toHaveLength(1);
      expect(sh(v.path, 'status', '--porcelain').trim()).toBe('');
      const attrs = await fs.readFile(
        path.join(v.path, '.gitattributes'),
        'utf8',
      );
      expect(attrs.split('\n').filter(Boolean)).toEqual([
        '*.eml -text',
        '*.msg binary',
      ]);
      expect(sh(v.path, 'ls-files', '.gitattributes').trim()).toBe(
        '.gitattributes',
      );
    });

    it('keeps the lines of an existing .gitattributes, and adds the mail lines once for a second mail', async () => {
      const v = await h['brain:create'](NEW);
      await fs.writeFile(path.join(v.path, '.gitattributes'), '*.md text');
      sh(v.path, 'add', '.gitattributes');
      sh(v.path, 'commit', '-q', '-m', 'attrs');
      await h['brain:addFiles'](v.id, [
        { path: await drop({ 'a.md': '# A\n\nalpha\n' }), type: 'mail' },
      ]);
      await h['brain:addFiles'](v.id, [
        { path: await drop({ 'b.md': '# B\n\nbeta\n' }), type: 'mail' },
      ]);
      expect(await originals(v.path)).toHaveLength(2);
      const attrs = await fs.readFile(
        path.join(v.path, '.gitattributes'),
        'utf8',
      );
      expect(attrs.split('\n').filter(Boolean)).toEqual([
        '*.md text',
        '*.eml -text',
        '*.msg binary',
      ]);
      expect(sh(v.path, 'status', '--porcelain').trim()).toBe('');
    });

    it('keeps the mail file of a mail without attachments, in its own add', async () => {
      const v = await h['brain:create'](NEW);
      const file = await drop({});
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail' },
      ]);
      expect(out.map((r) => r.ok)).toEqual([true]);
      expect(await originals(v.path)).toHaveLength(1);
      expect(sh(v.path, 'log', '-1', '--format=%s')).toMatch(
        /^Brain: add source /,
      );
    });

    it('notes a duplicate attachment as in the brain, and one with no text as left out', async () => {
      const v = await h['brain:create'](NEW);
      const own = path.join(userData, 'a.md');
      await fs.writeFile(own, '# A\n\nalpha\n');
      const [first] = await h['brain:addFiles'](v.id, [
        { path: own, type: 'doc' },
      ]);
      const file = await drop({ 'a.md': '# A\n\nalpha\n', 'blank.md': '' });
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail' },
      ]);
      expect(out.map((r) => r.ok)).toEqual([true, false, false]);
      expect(!out[1].ok && out[1].reason).toBe('duplicate');
      expect(!out[2].ok && out[2].reason).toBe('needs-ocr');
      const fm = await fmOf(v.path, out[0].ok ? out[0].path : '');
      expect(fm?.attachments).toEqual([
        { name: 'a.md', added: true, source: first.ok ? first.path : '' },
        {
          name: 'blank.md',
          added: false,
          reason: 'It has no text Shellie can read',
        },
      ]);
      expect(fm?.original_kept).toBe(false);
    });

    it('refuses a mail whose secret hides where the Markdown does not reach', async () => {
      const v = await h['brain:create'](NEW);
      const file = path.join(userData, 'hidden.eml');
      await fs.writeFile(
        file,
        [
          'From: Anna Example <anna@customer.example>',
          'Subject: Hi',
          'Message-ID: <hidden-1@customer.example>',
          'Content-Type: text/html; charset=utf-8',
          '',
          '<p>Hello</p><!-- AKIAIOSFODNN7EXAMPLE -->',
          '',
        ].join('\r\n'),
      );
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail' },
      ]);
      expect(out).toHaveLength(1);
      expect(!out[0].ok && out[0].reason).toBe('secret');
      expect(!out[0].ok && out[0].message).toMatch(/^hidden\.eml: looks like/);
      expect(await fs.readdir(path.join(v.path, 'sources'))).toEqual([
        '.gitkeep',
      ]);
      expect(enqueued).toEqual([]);
    });

    it('queues the captures after the attachments are noted: the mail first, then its attachments', async () => {
      const v = await h['brain:create'](NEW);
      const file = await drop({
        'a.md': '# A\n\nalpha\n',
        'b.md': '# B\n\nbeta\n',
      });
      const heads: string[] = [];
      const push = enqueued.push.bind(enqueued);
      enqueued.push = (...items) => {
        heads.push(sh(v.path, 'log', '-1', '--format=%s').trim());
        return push(...items);
      };
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail' },
      ]);
      expect(enqueued.map((e) => e[2])).toEqual(
        out.map((r) => (r.ok ? r.path : '')),
      );
      expect(heads).toEqual([
        'Brain: mail attachments noted',
        'Brain: mail attachments noted',
        'Brain: mail attachments noted',
      ]);
    });

    it('updates skills older than mails before adding a mail', async () => {
      const v = await h['brain:create'](NEW);
      await brains.patch(v.id, { templatesVersion: 21 });
      const file = await drop({});
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail' },
      ]);
      expect(brains.get(v.id)?.templatesVersion).toBe(TEMPLATES_VERSION);
      expect(out[0].ok && out[0].warnings).toEqual([]);
      expect(enqueued.map((e) => e[2])).toEqual([out[0].ok ? out[0].path : '']);
    });

    it('adds a mail without its capture when the skills cannot be updated, and says so', async () => {
      const v = await h['brain:create'](NEW);
      await brains.patch(v.id, { templatesVersion: 21 });
      // The skills folder cannot be written: the update fails.
      await fs.rm(path.join(v.path, '.claude'), { recursive: true });
      await fs.writeFile(path.join(v.path, '.claude'), 'not a folder');
      const file = await drop({ 'a.md': '# A\n\nalpha\n' });
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail' },
      ]);
      expect(out.map((r) => r.ok)).toEqual([true, true]);
      expect(brains.get(v.id)?.templatesVersion).toBe(21);
      expect(out[0].ok && out[0].warnings).toEqual([
        "Added. Shellie captures mails once this brain's skills are updated.",
      ]);
      // The attachment is no mail: it is captured as any file.
      expect(enqueued.map((e) => e[2])).toEqual([out[1].ok ? out[1].path : '']);
    });

    it('a brain on older skills adding no mail is left alone', async () => {
      const v = await h['brain:create'](NEW);
      await brains.patch(v.id, { templatesVersion: 21 });
      const file = path.join(userData, 'n.md');
      await fs.writeFile(file, '# N\n\nnote\n');
      await h['brain:addFiles'](v.id, [{ path: file, type: 'doc' }]);
      expect(brains.get(v.id)?.templatesVersion).toBe(21);
    });

    it('a mail file always goes in as a mail; another file never does', async () => {
      const v = await h['brain:create'](NEW);
      const file = await drop({});
      const other = path.join(userData, 'n.md');
      await fs.writeFile(other, '# N\n\nnote\n');
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'doc' },
        { path: other, type: 'mail' },
      ]);
      expect(out[0].ok).toBe(true);
      expect(
        (await fmOf(v.path, out[0].ok ? out[0].path : ''))?.content_type,
      ).toBe('mail');
      expect(out[1]).toEqual({
        ok: false,
        reason: 'unsupported',
        message:
          'n.md: only an Outlook mail (.eml or .msg) can go in as a mail; pick another type',
      });
    });

    it("counts Outlook's page dropped for a mail as unsupported, with no attachments", async () => {
      const v = await h['brain:create'](NEW);
      const page = path.join(userData, 'page.eml');
      await fs.copyFile(
        path.join(
          __dirname,
          'convert',
          '__fixtures__',
          'mail',
          'outlook-page.eml',
        ),
        page,
      );
      events.length = 0;
      const out = await h['brain:addFiles'](v.id, [
        { path: page, type: 'mail' },
      ]);
      expect(!out[0].ok && out[0].reason).toBe('unsupported');
      expect(!out[0].ok && out[0].message).toMatch(
        /^page\.eml: This file is Outlook's page/,
      );
      expect(events.filter((e) => e[0] === 'brain.mail.added')).toEqual([
        [
          'brain.mail.added',
          {
            format: 'eml',
            outcome: 'unsupported',
            offered: '0',
            ticked: '0',
            added: '0',
          },
        ],
      ]);
    });

    it('says in plain words when a mail cannot be read, and counts it', async () => {
      const v = await h['brain:create'](NEW);
      events.length = 0;
      const out = await h['brain:addFiles'](v.id, [
        { path: path.join(userData, 'gone.msg'), type: 'mail' },
      ]);
      expect(out).toEqual([
        {
          ok: false,
          reason: 'unsupported',
          message: "gone.msg: Shellie can't read this mail.",
        },
      ]);
      expect(events.filter((e) => e[0] === 'brain.mail.added')).toEqual([
        [
          'brain.mail.added',
          {
            format: 'msg',
            outcome: 'unsupported',
            offered: '0',
            ticked: '0',
            added: '0',
          },
        ],
      ]);
    });

    it('peeks at a mail: header and the attachments worth offering', async () => {
      const file = await drop({ 'a.md': 'x' });
      const r = await h['brain:mailPeek'](file);
      expect(r).toMatchObject({
        ok: true,
        subject: 'Quote',
        attachments: [{ name: 'a.md', ticked: true }],
      });
      expect(
        await h['brain:mailPeek'](path.join(userData, 'nope.eml')),
      ).toEqual({
        ok: false,
        message:
          "Shellie can't open this mail: the file is gone or can't be read.",
      });
    });

    it('odd attachment names never lose the batch', async () => {
      const v = await h['brain:create'](NEW);
      const file = await drop({
        '...md': '# Dots\n\none\n',
        'bad\u0001name.md': '# Ctl\n\ntwo\n',
        [`${'x'.repeat(300)}.md`]: '# Long\n\nthree\n',
      });
      const other = path.join(userData, 'next.md');
      await fs.writeFile(other, '# Next\n\nfour\n');
      const before = await tempFolders();
      const out = await h['brain:addFiles'](v.id, [
        { path: file, type: 'mail' },
        { path: other, type: 'doc' },
      ]);
      expect(out[0].ok).toBe(true);
      expect(out.at(-1)?.ok).toBe(true);
      for (const r of out.slice(1, -1))
        if (!r.ok) expect(r.message).toMatch(/ \(in quote\.eml\): /);
      expect(out).toHaveLength(5);
      expect(await tempFolders()).toEqual(before);
    });
  });

  it('a model given with text, files or a capture run reaches the capture only', async () => {
    const v = await h['brain:create'](NEW);
    const t = await h['brain:addText'](
      v.id,
      'Notes',
      'Kick-off',
      'note',
      undefined,
      'opus',
    );
    const file = path.join(userData, 'deck.md');
    await fs.writeFile(file, '# Deck\n\nbody\n');
    const [f] = await h['brain:addFiles'](
      v.id,
      [{ path: file, type: 'deck' }],
      'haiku',
    );
    if (!t.ok || !f.ok) throw new Error('not added');
    await h['brain:run'](v.id, 'capture', t.path, 'anthropic/claude-opus');
    await h['brain:run'](v.id, 'lint', undefined, 'opus');
    expect(enqueued).toEqual([
      [v.id, 'capture', t.path, { model: 'opus', byHand: true }],
      [v.id, 'capture', f.path, { model: 'haiku', byHand: true }],
      // Claude Code has no model of that name.
      [v.id, 'capture', t.path, { byHand: true }],
      [v.id, 'lint', null, { byHand: true }],
    ]);
  });

  it('refuses what is no model of any agent, before adding anything', async () => {
    const v = await h['brain:create'](NEW);
    await expect(
      h['brain:addText'](
        v.id,
        'Notes',
        'Kick-off',
        'note',
        undefined,
        'gpt 5; rm',
      ),
    ).rejects.toThrow('Unknown model gpt 5; rm');
    const file = path.join(userData, 'a.md');
    await fs.writeFile(file, '# A\n');
    await expect(
      h['brain:addFiles'](v.id, [{ path: file, type: 'doc' }], 'sonnet 4'),
    ).rejects.toThrow('Unknown model');
    expect(enqueued).toEqual([]);
    expect(await h['brain:sources'](v.id)).toEqual([]);
  });

  it('addFiles reports unsupported files without enqueueing', async () => {
    const v = await h['brain:create'](NEW);
    const bad = path.join(userData, 'notes.xyz');
    const good = path.join(userData, 'notes.md');
    await fs.writeFile(bad, 'x');
    await fs.writeFile(good, '# Notes\n\nbody\n');
    const r = await h['brain:addFiles'](v.id, [
      { path: bad, type: 'doc' },
      { path: good, type: 'doc' },
    ]);
    expect(r[0]).toMatchObject({ ok: false, reason: 'unsupported' });
    expect(r[1].ok).toBe(true);
    expect(enqueued.map((e) => e[1])).toEqual(['capture']);
    expect(events.filter((e) => e[0] === 'brain.source.added')).toEqual([
      [
        'brain.source.added',
        {
          type: 'doc',
          format: 'other',
          sizeKb: '<10',
          outcome: 'unsupported',
          images: '0',
          noted: false,
        },
      ],
      [
        'brain.source.added',
        {
          type: 'doc',
          format: 'md',
          sizeKb: '<10',
          outcome: 'ok',
          images: '0',
          noted: false,
        },
      ],
    ]);
  });

  it('asks the brain from a task with the work item as context, and stops it', async () => {
    const v = await h['brain:create'](NEW);
    tasks = [
      {
        id: 't9',
        name: 'invoice-export',
        workItem: {
          id: '412',
          project: 'Acme',
          title: 'Export invoices as CSV',
        },
      },
      { id: 't10', name: 'spike', workItem: null },
    ] as unknown as Task[];
    expect(
      await h['brain:ask'](v.id, 't9', 'Who\nknows?', null, 't9', null),
    ).toEqual({
      ok: false,
      refused: 'cap',
      message: 'cap',
    });
    await h['brain:ask'](v.id, 't10', 'Why?', 's1', 't10', 'claude');
    // From the brain's own page: no task, the question as asked, under the page's key.
    await h['brain:ask'](
      v.id,
      null,
      'What\nis decided?',
      null,
      `brain:${v.id}`,
      null,
    );
    expect(asked).toEqual([
      [
        't9',
        v.id,
        'Who knows? (Asked from the task for work item 412: Export invoices as CSV.)',
        null,
        null,
      ],
      ['t10', v.id, 'Why? (Asked from the task "spike".)', 's1', 'claude'],
      [`brain:${v.id}`, v.id, 'What is decided?', null, null],
    ]);
    await expect(
      h['brain:ask']('nope', 't9', 'Why?', null, 't9', null),
    ).rejects.toThrow();
    await expect(
      h['brain:ask'](v.id, 't9', 'Why?', null, '', null),
    ).rejects.toThrow('The question has no asker');
    await h['brain:askStop']('t9');
    expect(stopped).toEqual(['t9']);
  });

  it('refuses a question whose key is not its asker', async () => {
    const v = await h['brain:create'](NEW);
    tasks = [{ id: 't9', name: 'x', workItem: null }] as unknown as Task[];
    await expect(
      h['brain:ask'](v.id, 't9', 'Why?', null, 't10', null),
    ).rejects.toThrow('The question has no asker');
    await expect(
      h['brain:ask'](v.id, null, 'Why?', null, 'brain:other', null),
    ).rejects.toThrow('The question has no asker');
    expect(asked).toEqual([]);
  });

  it('gives the kept threads to a window that asks again, with what was being answered as not finished', async () => {
    const exchange = (status: 'done' | 'running') => ({
      id: status,
      question: 'Why?',
      status,
      startedAt: 1,
      answer: null,
      error: null,
      refused: null,
    });
    const kept = [
      {
        id: 'a',
        brainId: 'b1',
        taskId: 't9',
        startedAt: 1,
        current: true,
        exchanges: [exchange('done'), exchange('running')],
      },
      {
        id: 'b',
        brainId: 'b1',
        taskId: null,
        startedAt: 1,
        current: true,
        exchanges: [exchange('done')],
      },
    ];
    deps.askThreads = { list: () => kept, save: async () => undefined };
    const out = await h['brainAsk:load']();
    // The window that asked is gone (a reload): its run is stopped and the question could not finish.
    expect(stopped).toEqual(['t9']);
    expect(out[0].exchanges.map((e) => e.status)).toEqual(['done', 'failed']);
    expect(out[0].exchanges[1].error).toBe(ASK_LEFT_BY_QUIT);
    expect(out[1]).toEqual(kept[1]);
    // What is kept is not changed by reading it.
    expect(kept[0].exchanges[1].status).toBe('running');
  });

  it('serves pages, search, relevance and opening a source', async () => {
    const v = await h['brain:create'](NEW);
    await fs.writeFile(
      path.join(v.path, 'wiki', 'component-billing.md'),
      '---\ntitle: Billing\nsummary: Invoices go out monthly.\nsources: [sources/k.md]\n---\n\n# Billing\n\nInvoices go out monthly.\n',
    );
    await fs.writeFile(
      path.join(v.path, 'wiki', 'account.md'),
      '---\ntitle: Acme\nsummary: Who.\nsources: [sources/k.md]\n---\n\n# Acme\n\nSee [billing](component-billing.md).\n',
    );
    const rows = await h['brain:pages'](v.id);
    expect(rows.map((r) => [r.path, r.type, r.linkedFrom])).toEqual([
      ['wiki/account.md', 'account', []],
      ['wiki/component-billing.md', 'component', ['wiki/account.md']],
    ]);
    expect(await h['brain:book'](v.id)).toBeNull();
    const hits = await h['brain:search'](v.id, 'invoices');
    expect(hits.map((x) => [x.path, x.anchor])).toEqual([
      ['wiki/component-billing.md', 'billing'],
    ]);
    const worktree = await fs.mkdtemp(path.join(userData, 'task-'));
    await fs.mkdir(path.join(worktree, '.shellie'));
    await fs.writeFile(
      path.join(worktree, '.shellie', 'task.md'),
      '# Task\n\nTouches the billing export.\n\n## Context: Acme\nnot counted invoices\n',
    );
    tasks = [
      {
        id: 't9',
        name: 'export',
        connectionId: 'c1',
        repoId: 'r1',
        worktreePath: worktree,
        workItem: { project: 'Acme', title: 'Fix the invoice export' },
      },
    ] as unknown as Task[];
    expect(await h['brain:relevant'](v.id, 't9')).toEqual([
      'wiki/component-billing.md',
    ]);
    // Nothing to count without the task's sessions; with them, what its agent read of this brain.
    expect((await h['brain:taskUse'](v.id, 't9')).sessions).toBe(0);
    const transcript = path.join(worktree, 'session.jsonl');
    await fs.writeFile(
      transcript,
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              id: 't1',
              name: 'Read',
              input: {
                file_path: path.join(v.path, 'wiki', 'component-billing.md'),
              },
            },
          ],
        },
      }),
    );
    const counting = createBrainHandlers({
      ...deps,
      claudeSessionFiles: (task) => (task.id === 't9' ? [transcript] : []),
    });
    expect(await counting['brain:taskUse'](v.id, 't9')).toMatchObject({
      reads: 1,
      files: ['wiki/component-billing.md'],
      sessions: 1,
    });
    await expect(
      h['brain:openSource'](v.id, 'wiki/account.md'),
    ).rejects.toThrow(/under sources/);
    await expect(
      h['brain:openSource'](v.id, 'sources/../SCHEMA.md'),
    ).rejects.toThrow(/under sources/);
    await fs.writeFile(path.join(v.path, 'sources/k.pdf'), 'x');
    await expect(
      h['brain:openSource'](v.id, 'sources/k.pdf'),
    ).resolves.toBeUndefined();
  });

  it.skipIf(process.platform === 'win32')(
    'opens the real file behind a source, and only when that is a document under sources too',
    async () => {
      const opened: string[] = [];
      h = createBrainHandlers({
        ...deps,
        openPath: async (p) => {
          opened.push(p);
          return '';
        },
      });
      const v = await h['brain:create'](NEW);
      const at = (rel: string) => path.join(v.path, rel);
      await fs.mkdir(at('sources/more'), { recursive: true });
      const outside = path.join(userData, 'outside.pdf');
      await fs.writeFile(outside, 'x');
      await fs.writeFile(at('sources/run.command'), 'x');
      await fs.writeFile(at('wiki/page.md'), 'x');
      await fs.writeFile(at('sources/real.pdf'), 'x');
      await fs.symlink(outside, at('sources/out.pdf'));
      await fs.symlink('run.command', at('sources/program.pdf'));
      await fs.symlink('../wiki/page.md', at('sources/page.md'));
      await fs.symlink(userData, at('sources/folder'));
      await fs.symlink('../real.pdf', at('sources/more/same.pdf'));
      for (const rel of [
        'sources/out.pdf',
        'sources/program.pdf',
        'sources/page.md',
        'sources/folder/outside.pdf',
        'sources/gone.pdf',
      ])
        await expect(h['brain:openSource'](v.id, rel), rel).rejects.toThrow();
      expect(opened).toEqual([]);
      await h['brain:openSource'](v.id, 'sources/more/same.pdf');
      expect(opened).toEqual([await fs.realpath(at('sources/real.pdf'))]);
    },
  );

  it("forTask resolves by connection and the work item's project", async () => {
    const v = await h['brain:create'](NEW);
    tasks = [
      {
        id: 't1',
        connectionId: null,
        repoId: 'r1',
        workItem: { project: 'Acme' },
      },
      { id: 't2', connectionId: 'c1', repoId: 'r1', workItem: null },
      {
        id: 't3',
        connectionId: 'c2',
        repoId: 'r1',
        workItem: { project: 'Acme' },
      },
      { id: 't4', connectionId: 'c1', repoId: 'r1', workItem: {} },
    ] as unknown as Task[];
    expect((await h['brain:forTask']('t1'))?.id).toBe(v.id);
    expect((await h['brain:forTask']('t1'))?.health).toBeNull();
    expect(await h['brain:forTask']('t3')).toBeNull();
    // A work item without a stored project (older refs): the connection's project.
    expect(await h['brain:forTask']('t4')).toBeNull();
    const d = await h['brain:create']({ ...NEW, project: 'Default' });
    expect((await h['brain:forTask']('t4'))?.id).toBe(d.id);
    // No work item: the connection's project, as for a blank task with a repo (#359).
    expect((await h['brain:forTask']('t2'))?.id).toBe(d.id);
  });

  it("forTask uses the connection's project for a work item stored with an empty project (#370)", async () => {
    tasks = [
      { id: 't5', connectionId: 'c1', repoId: 'r1', workItem: { project: '' } },
    ] as unknown as Task[];
    const d = await h['brain:create']({ ...NEW, project: 'Default' });
    expect((await h['brain:forTask']('t5'))?.id).toBe(d.id);
  });

  it("forNewTask names the brain a task being made gets, the connection's without a project", async () => {
    expect(await h['brain:forNewTask']('c1', null)).toBeNull();
    await h['brain:create'](NEW);
    const d = await h['brain:create']({
      ...NEW,
      name: 'Hub',
      project: 'Default',
    });
    expect(await h['brain:forNewTask']('c1', 'Acme')).toBe('Acme');
    expect(await h['brain:forNewTask']('c1', null)).toBe('Hub');
    expect(await h['brain:forNewTask'](null, 'Acme')).toBeNull();
    await h['brain:update'](d.id, { options: { contextInTaskMd: false } });
    expect(await h['brain:forNewTask']('c1', null)).toBeNull();
  });

  it('sources lists the brain sources with their captured state', async () => {
    const v = await h['brain:create'](NEW);
    const r = await h['brain:addText'](v.id, 'Notes', 'Kick-off', 'note');
    if (!r.ok) throw new Error('add failed');
    expect(await h['brain:sources'](v.id)).toEqual([
      expect.objectContaining({ path: r.path, type: 'note', captured: false }),
    ]);
  });

  it('read refuses a path outside the brain', async () => {
    const v = await h['brain:create'](NEW);
    await expect(h['brain:read'](v.id, '../x')).rejects.toThrow();
    expect((await h['brain:read'](v.id, 'SCHEMA.md')).text).toContain('#');
  });

  it('run queues a job and terminal opens the brain terminal', async () => {
    const v = await h['brain:create'](NEW);
    expect((await h['brain:run'](v.id, 'lint')).kind).toBe('lint');
    expect(enqueued).toEqual([[v.id, 'lint', null, { byHand: true }]]);
    expect((await h['brain:terminal'](v.id)).kind).toBe('claude');
    expect(opened).toEqual([v.id]);
    await h['brain:terminal'](v.id, 'sess', 'What is in scope?');
    expect(openArgs.at(-1)).toEqual(['sess', 'What is in scope?']);
    await h['brain:terminal'](v.id, 'ses_1', undefined, 'opencode');
    expect(openAgents).toEqual([undefined, undefined, 'opencode']);
    await expect(h['brain:run']('nope', 'lint')).rejects.toThrow(
      'Unknown brain',
    );
  });

  describe('Run now sync and the book', () => {
    const book = JSON.stringify({ chapters: [{ title: 'A', pages: [] }] });
    const setup = async (opts: { page?: boolean; book?: boolean } = {}) => {
      const v = await h['brain:create'](NEW);
      if (opts.page ?? true)
        await fs.writeFile(
          path.join(v.path, 'wiki', 'account.md'),
          '---\ntitle: Acme\nsummary: Who.\nsources: [sources/k.md]\n---\n',
        );
      if (opts.book)
        await fs.writeFile(path.join(v.path, 'brain', 'book.json'), book);
      enqueued.length = 0;
      return v;
    };

    it('queues the sync, then one background book job, when the wiki has pages and no book', async () => {
      const v = await setup();
      await h['brain:run'](v.id, 'sync');
      expect(enqueued).toEqual([
        [v.id, 'sync', null, { byHand: true }],
        // Run now's book job waits in the background lane, and is still by hand.
        [v.id, 'sync', null, { background: true, byHand: true }],
      ]);
    });

    it('queues no book job when one appears while the reads are in flight', async () => {
      const v = await setup();
      const read = fs.readFile.bind(fs);
      // A book job is queued (by the scheduler, say) while the page reads are in flight.
      const spy = vi.spyOn(fs, 'readFile').mockImplementation((async (
        ...a: unknown[]
      ) => {
        const r = await (read as (...a: unknown[]) => unknown)(...a);
        pending = [{ ...job(v.id, 'sync', null), background: true }];
        return r;
      }) as never);
      try {
        await h['brain:run'](v.id, 'sync');
      } finally {
        spy.mockRestore();
      }
      expect(enqueued).toEqual([[v.id, 'sync', null, { byHand: true }]]);
    });

    it('queues no book job with a valid book, with one pending, for an empty wiki, on old skills, or for other kinds', async () => {
      const withBook = await setup({ book: true });
      await h['brain:run'](withBook.id, 'sync');
      expect(enqueued).toEqual([[withBook.id, 'sync', null, { byHand: true }]]);

      const busy = await setup();
      pending = [{ ...job(busy.id, 'sync', null), background: true }];
      for (const status of ['queued', 'running', 'paused'] as const) {
        pending[0].status = status;
        enqueued.length = 0;
        await h['brain:run'](busy.id, 'sync');
        expect(enqueued).toEqual([[busy.id, 'sync', null, { byHand: true }]]);
      }
      pending = [];

      const empty = await setup({ page: false });
      await h['brain:run'](empty.id, 'sync');
      expect(enqueued).toEqual([[empty.id, 'sync', null, { byHand: true }]]);

      const old = await setup();
      await brains.patch(old.id, { templatesVersion: 7 });
      await h['brain:run'](old.id, 'sync');
      expect(enqueued).toEqual([[old.id, 'sync', null, { byHand: true }]]);

      const lint = await setup();
      await h['brain:run'](lint.id, 'lint');
      expect(enqueued).toEqual([[lint.id, 'lint', null, { byHand: true }]]);
    });
  });

  it('refuses a pictures job on a brain whose skills are older than v6', async () => {
    const v = await h['brain:create'](NEW);
    await brains.patch(v.id, { templatesVersion: 5 });
    await expect(
      h['brain:run'](v.id, 'pictures', 'sources/a.md'),
    ).rejects.toThrow('Update skills to re-evaluate pictures');
    expect(enqueued).toEqual([]);
    await brains.patch(v.id, { templatesVersion: 6 });
    await h['brain:run'](v.id, 'pictures', 'sources/a.md');
    expect(enqueued).toEqual([
      [v.id, 'pictures', 'sources/a.md', { byHand: true }],
    ]);
  });

  it('removes a source and queues a retract; refuses while a job runs', async () => {
    const v = await h['brain:create'](NEW);
    const r = await h['brain:addText'](v.id, 'to go', 'Gone', 'note');
    if (!r.ok) throw new Error(r.message);
    enqueued.length = 0;
    await h['brain:removeSource'](v.id, r.path);
    expect(enqueued).toEqual([[v.id, 'retract', r.path, { byHand: true }]]);
    expect((await h['brain:sources'](v.id)).map((s) => s.path)).toEqual([]);
    expect((await git.run(v.path, ['log', '-1', '--format=%s'])).trim()).toBe(
      `Brain: remove source ${r.path}`,
    );
  });

  it("serves a source's pictures and accepts a drop in a commit of its own", async () => {
    const v = await h['brain:create'](NEW);
    const r = await h['brain:addText'](v.id, 'Deck', 'Deck', 'note');
    if (!r.ok) throw new Error(r.message);
    const assets = r.path.replace(/\.md$/, '-assets');
    await fs.mkdir(path.join(v.path, assets));
    await fs.writeFile(path.join(v.path, assets, 'slide-1.png'), 'png');
    await fs.writeFile(
      path.join(v.path, 'brain/pictures-dropped.json'),
      JSON.stringify({
        [r.path]: {
          dropped: [
            {
              where: 'slide 9, picture 2',
              reason: 'EMF converts on Windows only',
              fix: 'Save it as PNG',
              accepted: null,
            },
          ],
          tiny: 0,
        },
      }),
    );
    await git.run(v.path, ['add', '-A']);
    await git.run(v.path, ['commit', '-q', '-m', 'Brain: add pictures']);

    const pics = await h['brain:pictures'](v.id, r.path);
    expect(pics.source).toBe(r.path);
    expect(pics.counts).toMatchObject({ total: 2, missing: 1, dropped: 1 });
    expect(pics.rows.map((x) => [x.path, x.status])).toEqual([
      [`${assets}/slide-1.png`, 'missing'],
      [null, 'dropped'],
    ]);
    const other = await h['brain:addText'](v.id, 'Plain', 'Plain', 'note');
    if (!other.ok) throw new Error(other.message);
    expect(await h['brain:pictures'](v.id, other.path)).toMatchObject({
      counts: { total: 0, missing: 0, dropped: 0 },
      rows: [],
    });
    await fs.mkdir(path.join(v.path, 'sources/wiki/.attachments'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(v.path, 'sources/wiki/.attachments/a.png'),
      'png',
    );
    expect(
      (await h['brain:pictures'](v.id, 'sources/wiki')).rows.map((x) => x.path),
    ).toEqual(['sources/wiki/.attachments/a.png']);
    await expect(h['brain:pictures'](v.id, '../outside.md')).rejects.toThrow(
      'Only a source under sources/ has pictures',
    );

    const commits = async () =>
      Number((await git.run(v.path, ['rev-list', '--count', 'HEAD'])).trim());
    const before = await commits();
    broadcasts = [];
    await h['brain:acceptDrop'](v.id, r.path, 'slide 9, picture 2');
    expect(await commits()).toBe(before + 1);
    expect((await git.run(v.path, ['log', '-1', '--format=%s'])).trim()).toBe(
      'Brain: accepted dropped picture',
    );
    expect(
      (await git.run(v.path, ['show', '--name-only', '--format=', 'HEAD']))
        .trim()
        .split('\n'),
    ).toEqual(['brain/pictures-dropped.json']);
    expect(
      (
        await git.run(v.path, [
          'status',
          '--porcelain',
          '--',
          'brain/pictures-dropped.json',
        ])
      ).trim(),
    ).toBe('');
    expect(broadcasts).toContainEqual(['brain:changed', { brainId: v.id }]);
    const after = await h['brain:pictures'](v.id, r.path);
    expect(after.counts).toMatchObject({ dropped: 0, accepted: 1 });
    // Only the missing picture is left to flag.
    expect(
      (await h['brain:get'](v.id)).health?.findings.filter(
        (f) => f.kind === 'picture' && f.page === r.path,
      ),
    ).toEqual([
      expect.objectContaining({ detail: '1 picture not interpreted' }),
    ]);

    await expect(
      h['brain:acceptDrop'](v.id, r.path, 'slide 1, picture 1'),
    ).rejects.toThrow('Unknown dropped picture');
    expect(await commits()).toBe(before + 1);
  });

  it('accepting the only gap of a source leaves no picture finding for it', async () => {
    const v = await h['brain:create'](NEW);
    const r = await h['brain:addText'](v.id, 'Deck', 'Deck', 'note');
    if (!r.ok) throw new Error(r.message);
    await fs.writeFile(
      path.join(v.path, 'brain/pictures-dropped.json'),
      JSON.stringify({
        [r.path]: {
          dropped: [{ where: 'page 2', reason: 'r', fix: 'f', accepted: null }],
          tiny: 0,
        },
      }),
    );
    const pictureFindings = async () =>
      (await h['brain:get'](v.id)).health?.findings.filter(
        (f) => f.kind === 'picture',
      );
    expect(await pictureFindings()).toHaveLength(1);
    await h['brain:acceptDrop'](v.id, r.path, 'page 2');
    expect(await pictureFindings()).toEqual([]);
    const update = await h['brain:update'](v.id, { archived: true });
    expect(update.archived).toBe(true);
    await expect(h['brain:acceptDrop'](v.id, r.path, 'page 2')).rejects.toThrow(
      'archived',
    );
  });

  it('scrubs a value through the handler', async () => {
    const v = await h['brain:create'](NEW);
    const r = await h['brain:addText'](
      v.id,
      'the code is Zx9!secret ok',
      'S',
      'note',
    );
    if (!r.ok) throw new Error(r.message);
    expect(await h['brain:scrub'](v.id, 'Zx9!secret')).toEqual({
      files: 1,
      skipped: 0,
    });
    expect((await h['brain:read'](v.id, r.path)).text).toContain('REDACTED');
  });

  it('scrubs what the secret check finds in the given files, everywhere in the brain', async () => {
    const v = await h['brain:create'](NEW);
    // As the wiki mirror writes them: a drop with a secret is refused.
    const dir = brains.get(v.id)!.path;
    const a = 'sources/wiki/Setup.md';
    const b = 'wiki/setup.md';
    await fs.mkdir(path.join(dir, 'sources/wiki'), { recursive: true });
    await fs.writeFile(
      path.join(dir, a),
      'conn: Server=db;Password=Zx9!Qw7#Lk2p;\n',
    );
    await fs.writeFile(
      path.join(dir, b),
      '# Setup\n\nThe same one again: Zx9!Qw7#Lk2p\n',
    );
    expect(
      await h['brain:scrubFound'](v.id, [a, '../outside.md', '/etc/x']),
    ).toEqual({ values: 1, files: 2 });
    expect(await fs.readFile(path.join(dir, a), 'utf8')).toContain(
      'Password=REDACTED;',
    );
    expect(await fs.readFile(path.join(dir, b), 'utf8')).not.toContain(
      'Zx9!Qw7#Lk2p',
    );
    expect(await h['brain:scrubFound'](v.id, [a])).toEqual({
      values: 0,
      files: 0,
    });
  });

  it('an archived brain refuses sources, jobs and refreshes until restored, and is no task brain', async () => {
    const v = await h['brain:create'](NEW);
    const archived = await h['brain:update'](v.id, { archived: true });
    expect(archived.archived).toBe(true);
    await expect(h['brain:addText'](v.id, 'x', 'X', 'note')).rejects.toThrow(
      /archived/,
    );
    await expect(h['brain:run'](v.id, 'lint')).rejects.toThrow(/archived/);
    await expect(h['brain:refresh'](v.id)).resolves.toMatchObject({
      ok: false,
      message: expect.stringMatching(/archived/),
    });
    expect(brains.forProject(NEW.connectionId, NEW.project)).toEqual([]);
    const back = await h['brain:update'](v.id, { archived: false });
    expect(back.archived).toBe(false);
    expect(
      brains.forProject(NEW.connectionId, NEW.project).map((b) => b.id),
    ).toEqual([v.id]);
  });

  it('does not restore a brain into a project that has one by now', async () => {
    const v = await h['brain:create'](NEW);
    await h['brain:update'](v.id, { archived: true });
    await h['brain:create'](NEW);
    await expect(h['brain:update'](v.id, { archived: false })).rejects.toThrow(
      'This project has a brain already. Archive that one first.',
    );
    expect(brains.get(v.id)?.archived).toBe(true);
  });

  it('rebuilds index.md from the pages when a job commits, and on brain:get when no job runs', async () => {
    const v = await h['brain:create'](NEW);
    const index = () => fs.readFile(path.join(v.path, 'index.md'), 'utf8');
    expect(await index()).toBe('# Acme brain\n\n(no pages yet)\n');
    // A job wrote a page: its commit lists it.
    await fs.writeFile(
      path.join(v.path, 'wiki', 'account.md'),
      '---\ntitle: Acme\nsummary: Who they are.\nsources: [sources/k.md]\n---\n',
    );
    await commitJobOutput(git, v.path, 'Brain: capture sources/k.md', v.name);
    expect(await index()).toBe(
      '# Acme brain\n\n- [Acme](wiki/account.md): Who they are.\n',
    );
    expect((await git.run(v.path, ['status', '--porcelain'])).trim()).toBe('');
    // A page added by hand: the next Health read lists it and commits only the index.
    await fs.writeFile(
      path.join(v.path, 'wiki', 'glossary.md'),
      '---\ntitle: Glossary\nsummary: Terms.\nsources: [sources/k.md]\n---\n',
    );
    const view = await h['brain:get'](v.id);
    expect(await index()).toContain('- [Glossary](wiki/glossary.md): Terms.');
    expect(view.health?.pages).toBe(2);
    expect(view.health?.outsideEdits).toEqual(['wiki/glossary.md']);
    expect((await git.run(v.path, ['log', '-1', '--format=%s'])).trim()).toBe(
      'Brain: index',
    );
    expect(
      (await git.run(v.path, ['show', '--name-only', '--format=', 'HEAD']))
        .trim()
        .split('\n'),
    ).toEqual(['index.md']);
    // Nothing changed: no new commit.
    const head = (await git.run(v.path, ['rev-parse', 'HEAD'])).trim();
    await h['brain:get'](v.id);
    expect((await git.run(v.path, ['rev-parse', 'HEAD'])).trim()).toBe(head);
  });

  it("commits a job's output, so it is not an outside edit", async () => {
    const v = await h['brain:create'](NEW);
    await fs.writeFile(path.join(v.path, 'wiki', 'account.md'), '# A\n');
    await fs.appendFile(path.join(v.path, 'log.md'), '- captured\n');
    expect((await h['brain:get'](v.id)).health?.outsideEdits).toEqual([
      'wiki/account.md',
    ]);
    await commitJobOutput(git, v.path, 'Brain: capture sources/a.md');
    expect((await h['brain:get'](v.id)).health?.outsideEdits).toEqual([]);
    expect((await git.run(v.path, ['log', '-1', '--format=%s'])).trim()).toBe(
      'Brain: capture sources/a.md',
    );
    // Nothing to commit: no empty commit.
    const count = async () =>
      (await git.run(v.path, ['rev-list', '--count', 'HEAD'])).trim();
    const n = await count();
    await commitJobOutput(git, v.path, 'Brain: lint');
    expect(await count()).toBe(n);
  });

  it('stops a job of a brain that is there', async () => {
    const v = await h['brain:create'](NEW);
    expect(await h['brain:stopJob'](v.id, 'j-running')).toBe(true);
    expect(await h['brain:stopJob'](v.id, 'j-done')).toBe(false);
    await expect(h['brain:stopJob']('nope', 'j-running')).rejects.toThrow();
  });

  it('puts back what a stopped job wrote, and leaves the sources and the rest alone', async () => {
    // real git: a stopped job's files are set aside with git stash
    realGit();
    const v = await h['brain:create'](NEW);
    await commitJobOutput(git, v.path, OUTSIDE_EDIT_MESSAGE);
    const log = await fs.readFile(path.join(v.path, 'log.md'), 'utf8');
    // What the job wrote before it was stopped: a new page, a changed log.
    await fs.writeFile(path.join(v.path, 'wiki', 'half.md'), '# Half\n');
    await fs.appendFile(path.join(v.path, 'log.md'), '- half a capture\n');
    // Not the job's: a source added meanwhile.
    await fs.writeFile(path.join(v.path, 'sources', 'new.md'), 'mine\n');
    await discardJobOutput(git, v.path);
    expect(await fs.readFile(path.join(v.path, 'log.md'), 'utf8')).toBe(log);
    await expect(
      fs.access(path.join(v.path, 'wiki', 'half.md')),
    ).rejects.toThrow();
    expect(
      await fs.readFile(path.join(v.path, 'sources', 'new.md'), 'utf8'),
    ).toBe('mine\n');
  });

  it('sets aside what a stopped job made new, a whole new folder too, so the next job does not commit it', async () => {
    // real git: a stopped job's files are set aside with git stash
    realGit();
    const v = await h['brain:create'](NEW);
    await commitJobOutput(git, v.path, OUTSIDE_EDIT_MESSAGE);
    // A first long read: its folder is new, nothing of it is tracked.
    await fs.mkdir(path.join(v.path, 'reads'), { recursive: true });
    await fs.writeFile(path.join(v.path, 'reads', 'half.md'), '# Half\n');
    await fs.writeFile(path.join(v.path, 'brain', 'reads.json'), '{}');
    await discardJobOutput(git, v.path);
    await expect(
      fs.access(path.join(v.path, 'reads', 'half.md')),
    ).rejects.toThrow();
    expect((await git.run(v.path, ['status', '--porcelain'])).trim()).toBe('');
    // Not lost: kept aside in the brain's own git.
    expect(await git.run(v.path, ['stash', 'list'])).toContain('stopped');
    // Nothing to set aside: nothing happens.
    await discardJobOutput(git, v.path);
    expect(
      (await git.run(v.path, ['stash', 'list'])).trim().split('\n'),
    ).toHaveLength(1);
  });

  it('an outside edit committed before a job stays an outside edit after the job', async () => {
    const v = await h['brain:create'](NEW);
    await fs.writeFile(path.join(v.path, 'wiki', 'by-hand.md'), '# Mine\n');
    await commitJobOutput(git, v.path, OUTSIDE_EDIT_MESSAGE);
    // The job writes its own page and commits.
    await fs.writeFile(path.join(v.path, 'wiki', 'agent.md'), '# Agent\n');
    await commitJobOutput(git, v.path, 'Brain: capture sources/a.md');
    expect((await h['brain:get'](v.id)).health?.outsideEdits).toEqual([
      'wiki/by-hand.md',
    ]);
    const subjects = (await git.run(v.path, ['log', '--format=%s', '-2']))
      .trim()
      .split('\n');
    expect(subjects).toEqual([
      'Brain: capture sources/a.md',
      OUTSIDE_EDIT_MESSAGE,
    ]);
  });

  it('commits job output of an adopted brain that lacks some of its paths', async () => {
    const v = await h['brain:create'](NEW);
    await git.run(v.path, ['rm', '-q', '-r', '--', 'index.md', 'wiki']);
    await git.run(v.path, ['commit', '-q', '-m', 'Trim']);
    await fs.appendFile(path.join(v.path, 'log.md'), '- captured\n');
    await commitJobOutput(git, v.path, 'Brain: lint');
    expect((await git.run(v.path, ['log', '-1', '--format=%s'])).trim()).toBe(
      'Brain: lint',
    );
  });

  it('commits the pictures a job marked as nothing to record', async () => {
    const v = await h['brain:create'](NEW);
    const skipped = 'brain/pictures-skipped.json';
    await fs.writeFile(
      path.join(v.path, skipped),
      '{"sources/a-assets/p-1.png":{"reason":"logo","at":"2026-11-07T10:00:00Z"}}\n',
    );
    await commitJobOutput(git, v.path, 'Brain: pictures sources/a.md');
    expect(
      (
        await git.run(v.path, ['show', '--name-only', '--format=', 'HEAD'])
      ).trim(),
    ).toBe(skipped);
  });

  it('commits the book a job wrote, with the pages it added', async () => {
    const v = await h['brain:create'](NEW);
    await fs.writeFile(
      path.join(v.path, 'wiki', 'subject-mission.md'),
      '# M\n',
    );
    await fs.writeFile(
      path.join(v.path, 'brain', 'book.json'),
      '{"chapters":[]}\n',
    );
    await commitJobOutput(git, v.path, 'Brain: sync');
    expect(
      (await git.run(v.path, ['show', '--name-only', '--format=', 'HEAD']))
        .trim()
        .split('\n')
        .sort(),
    ).toEqual(['brain/book.json', 'index.md', 'wiki/subject-mission.md']);
  });

  it('job output commits leave other files alone', async () => {
    const v = await h['brain:create'](NEW);
    await fs.writeFile(path.join(v.path, 'notes.txt'), 'mine\n');
    await fs.writeFile(path.join(v.path, 'wiki', 'p.md'), '# P\n');
    await commitJobOutput(git, v.path, 'Brain: lint');
    expect((await git.run(v.path, ['status', '--porcelain'])).trim()).toBe(
      '?? notes.txt',
    );
  });

  it('delete with deleteFolder removes the folder and kills the terminal', async () => {
    const v = await h['brain:create'](NEW);
    await brains.patch(v.id, {
      terminal: { id: 'brain-term', kind: 'claude', label: 'x' },
    });
    await h['brain:delete'](v.id, true);
    expect(killed).toEqual(['brain-term']);
    expect(brains.list()).toEqual([]);
    await expect(fs.stat(v.path)).rejects.toThrow();
    expect(broadcasts.at(-1)).toEqual(['brain:changed', { brainId: v.id }]);
    expect(events).toContainEqual(['brain.deleted', { folder: true }]);
  });

  it('sends brain.share with the home, outcome and host only', async () => {
    const v = await h['brain:create'](NEW);
    await expect(
      h['brain:share']({ brainId: v.id, home: 'company', repoName: ' ' }),
    ).rejects.toThrow('Enter a repo name');
    await fs.writeFile(path.join(v.path, 'wiki', 'mine.md'), '# Mine\n');
    await expect(
      h['brain:share']({ brainId: v.id, home: 'customer', repoName: 'r' }),
    ).resolves.toEqual({ status: 'syncing' });
    await expect(
      h['brain:share']({
        brainId: v.id,
        home: 'customer',
        repoName: 'r',
        afterSync: true,
      }),
    ).resolves.toEqual({ status: 'changed' });
    expect(events.filter((e) => e[0] === 'brain.share')).toEqual([
      ['brain.share', { home: 'company', outcome: 'failed', host: 'azure' }],
      ['brain.share', { home: 'customer', outcome: 'syncing', host: 'azure' }],
      ['brain.share', { home: 'customer', outcome: 'changed', host: 'azure' }],
    ]);
  });

  it('makes the repo through the connection of a GitHub project, and counts a refusal as cannotCreate', async () => {
    const calls: string[] = [];
    h = createBrainHandlers({
      ...deps,
      connections: {
        ...deps.connections,
        get: () => ({
          organizationUrl: 'https://github.com/acme',
          project: 'Roadmap',
          user: null,
          provider: 'github',
        }),
      },
      githubProject: (connectionId) => ({
        client: {
          rest: async (method: string, at: string) => {
            calls.push(`${connectionId} ${method} ${at}`);
            throw new TrackerError('http', 'Forbidden', 403);
          },
        } as unknown as GitHubClient,
        scope: {
          owner: 'acme',
          ownerKind: 'organization',
          board: null,
          repos: async () => [],
        },
      }),
    });
    const v = await h['brain:create'](NEW);
    await expect(
      h['brain:share']({
        brainId: v.id,
        home: 'customer',
        repoName: 'Acme brain',
      }),
    ).resolves.toMatchObject({ status: 'cannotCreate' });
    expect(calls).toEqual(['c1 POST /orgs/acme/repos']);
    expect(events.filter((e) => e[0] === 'brain.share')).toEqual([
      [
        'brain.share',
        { home: 'customer', outcome: 'cannotCreate', host: 'github' },
      ],
    ]);
  });

  it('says what kind of host a pasted address is on, and never the address', async () => {
    const v = await h['brain:create'](NEW);
    for (const repoUrl of [
      'https://github.com/anna-k/harbor-goods',
      'git@gitlab.example:anna-k/harbor-goods.git',
      'harbor goods',
    ])
      await h['brain:share']({
        brainId: v.id,
        home: 'repo',
        repoName: '',
        repoUrl,
      }).catch(() => undefined);
    const shares = events.filter((e) => e[0] === 'brain.share');
    expect(shares.map((e) => (e[1] as { host?: string }).host)).toEqual([
      'github',
      'other',
      'other',
    ]);
    expect(JSON.stringify(shares)).not.toMatch(/anna|harbor|example/);
  });

  /** The handlers for a GitHub project whose GitHub answers as `rest` does. */
  const onGithub = (
    rest: (method: string, at: string) => Promise<unknown>,
    over: Partial<BrainHandlerDeps> = {},
  ) =>
    createBrainHandlers({
      ...deps,
      connections: {
        ...deps.connections,
        get: () => ({
          organizationUrl: 'https://github.com/acme',
          project: 'Roadmap',
          user: null,
          provider: 'github',
        }),
      },
      githubProject: () => ({
        client: { rest } as unknown as GitHubClient,
        scope: {
          owner: 'acme',
          ownerKind: 'organization',
          board: {
            number: 7,
            id: 'b',
            title: 'Roadmap',
            statusFieldId: null,
            iterationFieldId: null,
          },
          repos: async () => [],
        },
      }),
      ...over,
    });

  it("writes the project's board into origin.json through brain:share", async () => {
    const server = path.join(userData, 'server.git');
    await git.run(userData, ['init', '-q', '--bare', '-b', 'main', server]);
    h = onGithub(async (method) =>
      method === 'POST' ? { private: true, clone_url: server } : {},
    );
    const v = await h['brain:create'](NEW);
    await expect(
      h['brain:share']({
        brainId: v.id,
        home: 'customer',
        repoName: 'Acme brain',
      }),
    ).resolves.toMatchObject({ status: 'shared' });
    expect(
      JSON.parse(
        await fs.readFile(path.join(v.path, 'brain', 'origin.json'), 'utf8'),
      ),
    ).toMatchObject({ board: 7 });
  });

  it('has telemetry know both forms of the repo name before a share can fail with them', async () => {
    let known: string[] = [];
    h = onGithub(async () => {
      known = [...remembered];
      throw new TrackerError('conflict', 'name already exists', 422);
    });
    const v = await h['brain:create'](NEW);
    await expect(
      h['brain:share']({
        brainId: v.id,
        home: 'customer',
        repoName: ' Contoso Webshop brain ',
      }),
    ).rejects.toThrow('Contoso-Webshop-brain already exists');
    expect(known).toEqual(
      expect.arrayContaining([
        'Contoso Webshop brain',
        'Contoso-Webshop-brain',
      ]),
    );
  });

  it("finds the brains of a GitHub project's team through brain:discover", async () => {
    const connection = {
      id: 'g1',
      organizationUrl: 'https://github.com/acme',
      project: 'Renamed',
      user: null,
      provider: 'github' as const,
      github: {
        owner: 'acme',
        ownerKind: 'organization' as const,
        board: {
          number: 7,
          id: 'b',
          title: 'Renamed',
          statusFieldId: null,
          iterationFieldId: null,
        },
      },
    };
    const origin = {
      format: 1,
      organizationUrl: 'https://github.com/acme',
      project: 'Roadmap',
      name: 'Acme brain',
      keeper: { installId: 'x', name: 'Dries' },
      sharedAt: '2026-11-13T10:00:00.000Z',
      board: 7,
    };
    const asked: string[] = [];
    h = createBrainHandlers({
      ...deps,
      connections: {
        ...deps.connections,
        list: () => [connection],
      },
      githubProject: (connectionId) => {
        asked.push(connectionId);
        return {
          client: {
            restAll: async () => [
              {
                name: 'acme-brain',
                clone_url: 'https://github.com/acme/acme-brain.git',
                topics: ['shellie-brain'],
              },
            ],
            rest: async () => ({
              content: Buffer.from(JSON.stringify(origin)).toString('base64'),
            }),
          } as unknown as GitHubClient,
          scope: { ...connection.github, repos: async () => [] },
        };
      },
    });
    expect(await h['brain:discover']('g1')).toMatchObject([
      { name: 'Acme brain' },
    ]);
    expect(asked).toEqual(['g1']);
  });

  describe("a GitHub brain's readers and access", () => {
    const sharing = {
      home: 'customer' as const,
      remoteUrl: 'https://github.com/acme/acme-brain.git',
      repositoryId: '',
      homeOrganizationUrl: 'https://github.com/acme',
      homeProject: 'acme-brain',
      joinedAt: '2026-12-22T00:00:00.000Z',
      lastPullAt: null,
      lastPushAt: null,
      status: 'ok' as const,
      heldFile: null,
    };

    /** The handlers for a shared brain on acme, kept by `keeper`; `calls` is what went to GitHub. */
    const kept = async (
      o: {
        sharing?: object;
        keeper?: string;
        owner?: string;
        /** The project repo's direct collaborators. */
        people?: string[];
        /** What GitHub answers to giving `at`; an invitation comes back as a body. */
        put?: (at: string) => unknown;
      } = {},
    ) => {
      const calls: string[] = [];
      h = createBrainHandlers({
        ...deps,
        installId: 'me-1',
        connections: {
          ...deps.connections,
          get: () => ({
            organizationUrl: 'https://github.com/acme',
            project: 'Roadmap',
            user: null,
            provider: 'github',
          }),
        },
        githubProject: () => ({
          client: {
            restAll: async (at: string) => {
              calls.push(at);
              return at ===
                '/repos/acme/webshop/collaborators?affiliation=direct'
                ? (o.people ?? ['bert']).map((login) => ({
                    login,
                    permissions: { push: true },
                  }))
                : [];
            },
            rest: async (method: string, at: string) => {
              calls.push(method === 'GET' ? at : `${method} ${at}`);
              return method === 'GET' ? { login: 'me' } : o.put?.(at);
            },
          } as unknown as GitHubClient,
          scope: {
            owner: o.owner ?? 'acme',
            ownerKind: 'organization',
            board: null,
            repos: async () => ['webshop'],
          },
        }),
      });
      const v = await h['brain:create'](NEW);
      await brains.patch(v.id, { sharing: { ...sharing, ...o.sharing } });
      await writeOrigin(v.path, {
        format: 1,
        name: 'Acme brain',
        organizationUrl: 'https://github.com/acme',
        project: 'Roadmap',
        keeper: { installId: o.keeper ?? 'me-1', name: 'Dries' },
        sharedAt: '2026-12-22T00:00:00.000Z',
      });
      return { id: v.id, calls };
    };

    it("lists the project's people for the keeper, and has telemetry know them", async () => {
      const { id } = await kept();
      expect(await h['brain:access'](id)).toMatchObject({
        status: 'ok',
        rows: [{ id: 'user:bert', writes: ['webshop'], has: null }],
        pageUrl: 'https://github.com/acme/acme-brain/settings/access',
      });
      expect(remembered).toEqual(
        expect.arrayContaining(['acme', 'acme-brain', 'bert']),
      );
    });

    it('gives access on the brain repo to an id of a list read anew', async () => {
      const { id, calls } = await kept();
      await h['brain:access'](id);
      calls.length = 0;
      expect(
        await h['brain:giveAccess'](id, [
          'user:mallory',
          'user:bert',
          'user:bert',
        ]),
      ).toEqual([
        {
          id: 'user:mallory',
          ok: false,
          message: "Not one of this project's people any more",
        },
        { id: 'user:bert', ok: true, invited: false },
      ]);
      expect(calls).toContain(
        '/repos/acme/webshop/collaborators?affiliation=direct',
      );
      expect(calls.filter((c) => c.startsWith('PUT '))).toEqual([
        'PUT /repos/acme/acme-brain/collaborators/bert',
      ]);
    });

    it('counts what a press gave, invited and failed, once, without a name', async () => {
      const { id } = await kept({
        people: ['anna-k', 'bert', 'carol'],
        put: (at) => {
          if (at.endsWith('/bert')) return { id: 1 };
          if (at.endsWith('/carol'))
            throw new TrackerError('http', 'Forbidden', 403);
          return undefined;
        },
      });
      await h['brain:access'](id);
      expect(events.filter((e) => e[0] === 'brain.access')).toEqual([]);
      await h['brain:giveAccess'](id, [
        'user:anna-k',
        'user:bert',
        'user:carol',
        'user:mallory',
      ]);
      expect(events.filter((e) => e[0] === 'brain.access')).toEqual([
        ['brain.access', { given: 1, invited: 1, failed: 2 }],
      ]);
    });

    it('counts nothing for a press that failed as a whole', async () => {
      const { id } = await kept({ keeper: 'someone-else' });
      await expect(h['brain:giveAccess'](id, ['user:bert'])).rejects.toThrow();
      expect(events.filter((e) => e[0] === 'brain.access')).toEqual([]);
    });

    it.each([
      [
        'anyone but the keeper',
        { keeper: 'someone-else' },
        'Only the keeper of this brain can give others access to it',
      ],
      [
        'a brain in a repo of its own',
        { sharing: { home: 'repo' } },
        'This brain does not live with a GitHub project',
      ],
      [
        'a brain in Azure DevOps',
        {
          sharing: {
            homeOrganizationUrl: 'https://dev.azure.com/contoso',
          },
        },
        'This brain does not live with a GitHub project',
      ],
      [
        'a brain of another owner than the project is connected to',
        { owner: 'globex' },
        "The brain's repo belongs to acme, and this project is connected to globex now. Give access on GitHub instead.",
      ],
    ])('refuses %s, and asks GitHub nothing', async (_, o, message) => {
      const { id, calls } = await kept(o);
      await expect(h['brain:access'](id)).rejects.toThrow(message);
      await expect(h['brain:giveAccess'](id, ['user:bert'])).rejects.toThrow(
        message,
      );
      expect(calls).toEqual([]);
    });

    it('refuses ids that are not a short list of short texts', async () => {
      const { id, calls } = await kept();
      for (const ids of ['user:bert', [7], ['x'.repeat(300)]])
        await expect(
          h['brain:giveAccess'](id, ids as string[]),
        ).rejects.toThrow();
      expect(calls).toEqual([]);
    });

    it('says who can read a brain before it is shared', async () => {
      await kept();
      expect(await h['brain:readers']('c1')).toEqual({ unknown: 'acme' });
    });

    it('names everyone of an Azure DevOps project', async () => {
      h = createBrainHandlers({
        ...deps,
        connections: {
          ...deps.connections,
          get: () => ({
            organizationUrl: 'https://dev.azure.com/contoso',
            project: 'Webshop',
            user: null,
          }),
        },
      });
      expect(await h['brain:readers']('c1')).toEqual({
        everyone: 'contoso/Webshop',
      });
    });

    it.each([
      [
        'is gone',
        () => {
          throw new Error('Unknown connection c1');
        },
        '',
      ],
      [
        'has to be connected again',
        () => ({
          organizationUrl: 'https://github.com/acme',
          project: 'Roadmap',
          user: null,
          provider: 'github' as const,
        }),
        'acme',
      ],
    ])(
      'does not know who can read it when the connection %s',
      async (_, get, owner) => {
        h = createBrainHandlers({
          ...deps,
          connections: { ...deps.connections, get },
          githubProject: () => {
            throw new TrackerError('http', 'Connect this project again.');
          },
        });
        expect(await h['brain:readers']('c1')).toEqual({ unknown: owner });
      },
    );
  });

  it("has telemetry know the repo of a join's address before the join can fail with it", async () => {
    const link = 'https://github.com/contoso/webshop-brain.git';
    const refused = {
      ...deps,
      git: {
        run: async () => {
          throw new Error('no such repo');
        },
      } as unknown as GitClient,
    };
    for (const channel of ['brain:previewJoin', 'brain:join'] as const) {
      remembered.length = 0;
      h = createBrainHandlers(refused);
      await expect(h[channel](link)).rejects.toThrow('contoso/webshop-brain');
      expect(remembered).toEqual(
        expect.arrayContaining(['contoso', 'webshop-brain']),
      );
    }
  });

  it('has telemetry know the owner and name of a pasted repo address before a share can fail with them', async () => {
    h = createBrainHandlers({
      ...deps,
      runner: { ...deps.runner, running: () => true },
    });
    const v = await h['brain:create'](NEW);
    await expect(
      h['brain:share']({
        brainId: v.id,
        home: 'repo',
        repoName: '',
        repoUrl: 'git@github.com:contoso-team/secret-brain.git',
      }),
    ).rejects.toThrow(BUSY);
    expect(remembered).toEqual(
      expect.arrayContaining(['contoso-team', 'secret-brain']),
    );
    expect(remembered).not.toContain('');
  });

  it.each([
    [
      'customer',
      'https://dev.azure.com/o',
      'org=https%3A%2F%2Fdev.azure.com%2Fo&project=p&repo=r1',
    ],
    [
      'customer',
      'https://github.com/acme',
      'url=https%3A%2F%2Fgithub.com%2Facme%2Fb.git',
    ],
  ] as const)(
    'gives the join link of a %s home at %s',
    async (home, at, query) => {
      const v = await h['brain:create'](NEW);
      await brains.patch(v.id, {
        sharing: {
          home,
          remoteUrl: 'https://github.com/acme/b.git',
          repositoryId: 'r1',
          homeOrganizationUrl: at,
          homeProject: 'p',
          joinedAt: '2026-12-22T09:00:00.000Z',
          lastPullAt: null,
          lastPushAt: null,
          status: 'ok',
          heldFile: null,
        },
      });
      expect(await h['brain:joinLink'](v.id)).toBe(`shellie://join?${query}`);
    },
  );

  it("refuses a join for a GitHub tracker on the connect screens' sign-in when there is none", async () => {
    const project = {
      fetch: [],
      leaveOut: [],
      signInForTracker: { signIn: true as const },
    };
    await expect(
      h['brain:join']('not a link', undefined, 'link', project),
    ).rejects.toThrow('Sign in with GitHub first.');
    let forgot = 0;
    const signedIn = createBrainHandlers({
      ...deps,
      githubConnect: {
        token: () => 'gho_secret',
        login: () => 'anna',
        forget: () => forgot++,
      },
    });
    // With a sign-in the join goes on (and fails on the link here); made or not, the join lets go of its token.
    await expect(
      signedIn['brain:join']('not a link', undefined, 'link', project),
    ).rejects.toThrow('This is not a Shellie join link');
    expect(forgot).toBe(1);
  });

  it('another account and an invitation work with a sign-in that was only just made', async () => {
    const accepted: unknown[] = [];
    let held: string | null = 'gho_held';
    const own = createBrainHandlers({
      ...deps,
      github: {
        store: {
          user: () => null,
          token: async () => null,
          clear: async () => undefined,
          set: async () => undefined,
        },
        api: { accept: async (...a: unknown[]) => void accepted.push(a) },
        signOut: async () => undefined,
      } as never,
      githubConnect: {
        token: () => held,
        login: () => held && 'anna',
        forget: () => (held = null),
      },
    });
    await own['brain:githubSignIn:acceptInvitation'](7);
    expect(accepted).toEqual([['gho_held', 7]]);
    await own['brain:githubSignIn:signOut']();
    expect(held).toBeNull();
  });

  it('says whether a join of a link runs in main, and that it sets up a project page', async () => {
    expect(await h['brain:joinRunning']('not a link')).toBeNull();
    const join = h['brain:join']('not a link ', undefined, 'link', {
      fetch: [],
      leaveOut: [],
      seen: 's',
    });
    expect(await h['brain:joinRunning']('not a link')).toEqual({
      project: true,
    });
    await expect(join).rejects.toThrow('This is not a Shellie join link');
    expect(await h['brain:joinRunning']('not a link')).toBeNull();
  });

  it('sends brain.join with how it was opened and the outcome only', async () => {
    await expect(
      h['brain:join']('not a link', undefined, 'card'),
    ).rejects.toThrow('This is not a Shellie join link');
    await expect(h['brain:join']('not a link')).rejects.toThrow();
    expect(events.filter((e) => e[0] === 'brain.join')).toEqual([
      ['brain.join', { via: 'card', outcome: 'failed' }],
      ['brain.join', { via: 'link', outcome: 'failed' }],
    ]);
  });

  describe('a Teams folder', () => {
    let root: string;
    let parent: string;
    let asked: string[];
    let work: BrainHandlerDeps;

    beforeEach(async () => {
      root = path.join(userData, 'OneDrive - Contoso');
      parent = path.join(root, 'Webshop - General');
      await fs.mkdir(parent, { recursive: true });
      asked = [];
      work = {
        ...deps,
        installId: 'a1a1a1aa-1',
        connections: {
          ...deps.connections,
          list: () => [
            {
              id: 'c1',
              organizationUrl: 'https://dev.azure.com/org/',
              project: NEW.project,
              user: null,
            },
          ],
        },
        teams: {
          oneDrive: async () => ({
            installed: true,
            running: true,
            accounts: [{ kind: 'work', name: 'Contoso', root }],
            libraries: [],
          }),
          oneDriveRunning: async () => true,
          markers: new MarkerReads(),
          openTeams: async () => void asked.push('teams'),
          openOneDrive: async () => void asked.push('onedrive'),
          probeGit: async () => {
            asked.push('git');
            return { state: 'ok', detail: '2.47.1' };
          },
          workDir: (id) => path.join(userData, 'brain-work', id),
        },
      };
      h = createBrainHandlers(work);
    });

    it('is looked for, shared to and joined from; telemetry names neither folder, brain nor project', async () => {
      expect(await h['brain:teams:look']()).toMatchObject({
        oneDrive: 'ok',
        git: 'ok',
        folders: [{ path: parent }],
        brains: [],
      });
      const v = await h['brain:create'](NEW);
      const r = await h['brain:shareFolder']({ brainId: v.id, parent });
      if (r.status !== 'shared') throw new Error(r.status);
      expect(broadcasts).toContainEqual([
        'brain:shareProgress',
        { brainId: v.id, step: 'uploading', percent: null },
      ]);
      expect(remembered).toContain(r.folder);
      await brains.patch(v.id, { archived: true });
      const b = await h['brain:joinFolder']({ folder: r.folder, via: 'card' });
      expect(b.sharing?.folder?.path).toBe(r.folder);
      expect(b.sharing?.folder?.synced).toBe(true);
      expect(broadcasts).toContainEqual([
        'brain:joinProgress',
        { folder: r.folder, read: 1, of: 1 },
      ]);
      expect((await h['brain:teams:look']()).brains).toMatchObject([
        { path: r.folder, alreadyHave: true },
      ]);
      expect((await h['brain:teams:inspect'](r.folder)).synced).toBe(true);
      // a good git is asked about once
      expect(asked).toEqual(['git']);
      expect(events.filter((e) => /^brain\.(share|join)$/.test(e[0]))).toEqual([
        ['brain.share', { home: 'folder', outcome: 'shared' }],
        ['brain.join', { home: 'folder', via: 'card', outcome: 'joined' }],
      ]);
    });

    it('a share to a folder nothing syncs says so', async () => {
      const own = path.join(userData, 'Own');
      await fs.mkdir(own);
      const v = await h['brain:create'](NEW);
      expect(
        await h['brain:shareFolder']({ brainId: v.id, parent: own }),
      ).toMatchObject({ status: 'shared', synced: false });
      expect(brains.get(v.id)?.sharing?.folder?.synced).toBe(false);
    });

    it('a failure shows its reason to the person only', async () => {
      const gone = path.join(parent, 'gone');
      const e = await h['brain:joinFolder']({
        folder: gone,
        via: 'folder',
      }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(PrivateMessageError);
      expect(e).toMatchObject({
        message: 'This folder holds no shared brain.',
        publicMessage: TEAMS_FAILED_PUBLIC,
      });
      const v = await h['brain:create'](NEW);
      await expect(
        h['brain:shareFolder']({ brainId: v.id, parent: gone }),
      ).rejects.toBeInstanceOf(PrivateMessageError);
      expect(events.filter((x) => /^brain\.(share|join)$/.test(x[0]))).toEqual([
        ['brain.join', { home: 'folder', via: 'folder', outcome: 'failed' }],
        ['brain.share', { home: 'folder', outcome: 'failed' }],
      ]);
    });

    it('is filled again, its lost marker first', async () => {
      const filled: [string, boolean][] = [];
      let marker = '';
      h = createBrainHandlers({
        ...work,
        sync: {
          pull: async () => undefined,
          push: async () => undefined,
          squashUnsent: async () => false,
          fillAgain: async (id) => {
            filled.push([id, await isFile(marker)]);
          },
        },
      });
      const v = await h['brain:create'](NEW);
      const r = await h['brain:shareFolder']({ brainId: v.id, parent });
      if (r.status !== 'shared') throw new Error(r.status);
      marker = path.join(r.folder, 'Shellie', 'brain.json');
      await h['brain:fillFolderAgain'](v.id);
      await fs.rm(r.folder, { recursive: true });
      await h['brain:fillFolderAgain'](v.id);
      expect(filled).toEqual([
        [v.id, true],
        [v.id, true],
      ]);
    });

    const SECRET = 'Zx9!hunter-secret';
    const shared = async () => {
      const v = await h['brain:create'](NEW);
      const r = await h['brain:shareFolder']({ brainId: v.id, parent });
      if (r.status !== 'shared') throw new Error(r.status);
      return { id: v.id, dir: v.path, folder: r.folder };
    };
    const page = async (dir: string, rel: string, text: string) => {
      await fs.writeFile(path.join(dir, rel), text);
      await git.run(dir, ['add', '--', rel]);
      await git.run(dir, ['commit', '-q', '-m', `add ${rel}`]);
    };
    /** The handlers with the real syncer; `follow`: a git write is followed by a sync, as in the app. */
    const withSync = () => {
      const sync = new FolderSync({
        brains,
        git,
        runner: () => ({
          ...deps.runner,
          jobs: () => [],
          fail: () => true,
        }),
        changed: () => undefined,
        commitOutsideEdits: async () => undefined,
        installId: 'a1a1a1aa-1',
        personName: () => 'Anna',
        oneDrive: work.teams!.oneDrive,
        workDir: work.teams!.workDir,
        markers: work.teams!.markers,
      });
      h = createBrainHandlers({ ...work, sync });
      return sync;
    };

    it('says how many commits wait to be sent', async () => {
      const { id, dir } = await shared();
      const ahead = async () => (await h['brain:get'](id)).sharing?.ahead;
      expect(await ahead()).toBe(0);
      await page(dir, 'sources/a.md', 'a\n');
      await page(dir, 'sources/b.md', 'b\n');
      expect(await ahead()).toBe(2);
      expect((await h['brain:list']())[0].sharing?.ahead).toBeUndefined();
    });

    it('Sync now is one sync by hand', async () => {
      const { id } = await shared();
      const calls: unknown[] = [];
      h = createBrainHandlers({
        ...work,
        sync: {
          pull: async (...a) => void calls.push(['pull', ...a]),
          push: async (...a) => void calls.push(['push', ...a]),
          squashUnsent: async () => false,
        },
      });
      await h['brain:syncNow'](id);
      expect(calls).toEqual([['pull', id, { byHand: true }]]);
    });

    it('a scrub of a held brain cleans what was not sent, then sends it', async () => {
      const { id, dir } = await shared();
      const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
      const sync = withSync();
      await page(dir, 'sources/a.md', `a ${token}\n`);
      await sync.pull(id);
      expect(brains.get(id)?.sharing).toMatchObject({
        status: 'held',
        heldFile: 'sources/a.md',
      });
      expect(await h['brain:scrub'](id, token)).toEqual({
        files: 1,
        skipped: 0,
      });
      await vi.waitFor(
        () =>
          expect(brains.get(id)?.sharing).toMatchObject({
            status: 'ok',
            heldFile: null,
          }),
        { timeout: 10_000 },
      );
      expect((await h['brain:get'](id)).sharing?.ahead).toBe(0);
      await sync.pull(id);
      expect(await git.run(dir, ['log', '-p', 'HEAD'])).not.toContain(token);
    });

    it('a scrub says that files already sent keep the value', async () => {
      const { id, dir } = await shared();
      const sync = withSync();
      await page(dir, 'sources/a.md', `a ${SECRET}\n`);
      await sync.pull(id);
      const note =
        "Files already sent stay in the Teams folder and in SharePoint's history. Change the secret itself.";
      expect(await h['brain:scrub'](id, SECRET)).toEqual({
        files: 1,
        skipped: 0,
        sentBefore: true,
        note,
      });
      await page(dir, 'sources/b.md', `b ghp_${'z9Y8x7W6v5'.repeat(4)}\n`);
      await sync.pull(id);
      expect(await h['brain:scrubFound'](id, ['sources/b.md'])).toEqual({
        values: 1,
        files: 1,
      });
      // the sync the scrub started, or it outlives the test
      await sync.pull(id);
    });

    it('a scrub that stops halfway says that nothing is sent, and the brain is not shared anew before it is done', async () => {
      const { id, dir } = await shared();
      await page(dir, 'sources/a.md', `a ${SECRET}\n`);
      const bad = new GitClient();
      const real = bad.run.bind(bad);
      vi.spyOn(bad, 'run').mockImplementation((cwd, args, o) =>
        args.includes('commit-tree')
          ? Promise.reject(new Error(`no ${SECRET}`))
          : real(cwd, args, o),
      );
      h = createBrainHandlers({ ...work, git: bad });
      await expect(h['brain:scrub'](id, SECRET)).rejects.toThrow(
        'The scrub stopped halfway. Nothing is sent until you remove the secret again.',
      );
      h = createBrainHandlers(work);
      await h['brain:stopSharing'](id);
      await fs.rm(path.join(parent, 'Shellie brain - Acme'), {
        recursive: true,
      });
      await expect(
        h['brain:shareFolder']({ brainId: id, parent }),
      ).rejects.toThrow('Nothing is sent until you remove the secret again');
      await h['brain:scrub'](id, SECRET);
      expect(
        (await h['brain:shareFolder']({ brainId: id, parent })).status,
      ).not.toBe('secrets');
    });

    const note = (dir: string) => path.join(dir, '.git', 'shellie-scrub.json');

    it('a hold with a note nobody can read is released by the person, and what waits is sent', async () => {
      const { id, dir } = await shared();
      const sync = withSync();
      await page(dir, 'sources/a.md', 'a\n');
      await fs.writeFile(note(dir), '{ half');
      await sync.pull(id);
      expect(brains.get(id)?.sharing).toMatchObject({
        status: 'held',
        heldReason: 'scrub',
      });
      await h['brain:releaseHold'](id);
      expect(await isFile(note(dir))).toBe(false);
      expect(brains.get(id)?.sharing).toMatchObject({
        status: 'ok',
        heldReason: null,
      });
      expect((await h['brain:get'](id)).sharing?.ahead).toBe(0);
      // the second press of a double one finds nothing to release
      await expect(h['brain:releaseHold'](id)).rejects.toThrow(
        'This brain has no unfinished removal of a secret',
      );
    });

    it('the note counts, also before a sync saw it; the secrets check still holds the brain', async () => {
      const { id, dir } = await shared();
      withSync();
      const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
      await page(dir, 'sources/a.md', `a ${token}\n`);
      await fs.writeFile(note(dir), '{ half');
      await h['brain:releaseHold'](id);
      const held = {
        status: 'held',
        heldReason: 'secret',
        heldFile: 'sources/a.md',
      };
      expect(brains.get(id)?.sharing).toMatchObject(held);
      await expect(h['brain:releaseHold'](id)).rejects.toThrow(
        'This brain is held for another reason now',
      );
      expect(brains.get(id)?.sharing).toMatchObject(held);
    });

    it('a hold for another reason is not released with a note the person was not asked about', async () => {
      const { id, dir } = await shared();
      const sync = withSync();
      const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
      await page(dir, 'sources/a.md', `a ${token}\n`);
      await sync.pull(id);
      expect(brains.get(id)?.sharing?.heldReason).toBe('secret');
      // a scrub that broke off, before a sync saw it
      await fs.writeFile(note(dir), '{ half');
      await expect(h['brain:releaseHold'](id)).rejects.toThrow(
        'This brain is held for another reason now',
      );
      expect(await isFile(note(dir))).toBe(true);
      await sync.pull(id);
      expect(brains.get(id)?.sharing?.heldReason).toBe('scrub');
      await h['brain:releaseHold'](id);
      expect(await isFile(note(dir))).toBe(false);
    });

    it('a released brain is not held any more when the sync after it fails', async () => {
      const { id, dir } = await shared();
      let away = false;
      const markers = new MarkerReads((folder) =>
        away
          ? Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' }))
          : readMarker(folder),
      );
      work = { ...work, teams: { ...work.teams!, markers } };
      const sync = withSync();
      await page(dir, 'sources/a.md', 'a\n');
      await fs.writeFile(note(dir), '{ half');
      await sync.pull(id);
      expect(brains.get(id)?.sharing?.heldReason).toBe('scrub');
      away = true;
      await h['brain:releaseHold'](id);
      expect(brains.get(id)?.sharing).toMatchObject({
        status: 'pending',
        heldReason: null,
        heldFile: null,
      });
      away = false;
      await sync.pull(id, { byHand: true });
      expect(brains.get(id)?.sharing?.status).toBe('ok');
    });

    it('a brain that stopped sharing is released without a sync, and can be shared anew', async () => {
      const { id, dir, folder } = await shared();
      await h['brain:stopSharing'](id);
      await fs.rm(folder, { recursive: true });
      await fs.writeFile(note(dir), '{ half');
      const pull = vi.fn(async () => undefined);
      h = createBrainHandlers({
        ...work,
        sync: { pull, push: pull, squashUnsent: async () => false },
      });
      await expect(
        h['brain:shareFolder']({ brainId: id, parent }),
      ).rejects.toThrow('Nothing is sent until you remove the secret again');
      await h['brain:releaseHold'](id);
      expect(pull).not.toHaveBeenCalled();
      expect(
        (await h['brain:shareFolder']({ brainId: id, parent })).status,
      ).toBe('shared');
    });

    it('a release keeps what changed in the record meanwhile', async () => {
      const { id, dir } = await shared();
      await fs.writeFile(note(dir), '{ half');
      const patch = (over: object, folder: object = {}) => {
        const sharing = brains.get(id)!.sharing!;
        return brains.patch(id, {
          sharing: {
            ...sharing,
            ...over,
            folder: { ...sharing.folder!, ...folder },
          },
        });
      };
      await patch({ status: 'held', heldReason: 'scrub' });
      const slow = new GitClient();
      const real = slow.run.bind(slow);
      vi.spyOn(slow, 'run').mockImplementation(async (cwd, args, o) => {
        if (args.includes('--git-dir')) await patch({}, { left: 3 });
        return real(cwd, args, o);
      });
      h = createBrainHandlers({ ...work, git: slow });
      await h['brain:releaseHold'](id);
      expect(brains.get(id)?.sharing).toMatchObject({
        status: 'pending',
        heldReason: null,
        folder: { left: 3 },
      });
    });

    it('a scrub done again says that it ended the hold, once', async () => {
      const { id, dir } = await shared();
      await beginScrub(git, dir, [SECRET], true);
      expect(await h['brain:scrub'](id, 'Other!value1')).toEqual({
        files: 0,
        skipped: 0,
      });
      expect(await h['brain:scrub'](id, SECRET)).toEqual({
        files: 0,
        skipped: 0,
        released: true,
      });
      expect(await h['brain:scrub'](id, SECRET)).toEqual({
        files: 0,
        skipped: 0,
      });
    });

    it('a scrub that could not scan a large file that waits says so, and the brain is held', async () => {
      const { id, dir } = await shared();
      const sync = withSync();
      await page(dir, 'sources/a.txt', '0123456789abcde\n'.repeat(1_400_000));
      expect(await h['brain:scrub'](id, SECRET)).toEqual({
        files: 0,
        skipped: 1,
        note: '1 file over 20 MB was not scanned. Nothing is sent until you have checked it.',
      });
      await sync.pull(id);
      expect(brains.get(id)?.sharing).toMatchObject({
        status: 'held',
        heldReason: 'scrub',
      });
    });

    it('a brain with an unfinished scrub is not filled again, its marker neither', async () => {
      const { id, dir, folder } = await shared();
      const fillAgain = vi.fn(async () => undefined);
      h = createBrainHandlers({
        ...work,
        sync: {
          pull: async () => undefined,
          push: async () => undefined,
          squashUnsent: async () => false,
          fillAgain,
        },
      });
      await fs.rm(folder, { recursive: true });
      await beginScrub(git, dir, [SECRET], true);
      await expect(h['brain:fillFolderAgain'](id)).rejects.toThrow(
        'Nothing is sent until you remove the secret again.',
      );
      expect(fillAgain).not.toHaveBeenCalled();
      await expect(fs.readdir(folder)).rejects.toThrow('ENOENT');
    });

    it('its folder is chosen again and lost jobs are dismissed by the syncer; only the person hears why not', async () => {
      const { id, folder } = await shared();
      const calls: unknown[] = [];
      const sync = {
        pull: async () => undefined,
        push: async () => undefined,
        squashUnsent: async () => false,
        relink: async (...a: unknown[]) => void calls.push(['relink', ...a]),
        dismissLeft: async (...a: unknown[]) => void calls.push(['left', ...a]),
      };
      h = createBrainHandlers({ ...work, sync });
      remembered.length = 0;
      await h['brain:relinkFolder'](id, folder);
      await h['brain:dismissLeft'](id);
      expect(calls).toEqual([
        ['relink', id, folder],
        ['left', id],
      ]);
      expect(remembered).toContain(folder);
      const refuse = async () => {
        throw new Error(`no ${folder}`);
      };
      h = createBrainHandlers({
        ...work,
        sync: { ...sync, relink: refuse, dismissLeft: refuse },
      });
      for (const call of [
        h['brain:relinkFolder'](id, folder),
        h['brain:dismissLeft'](id),
      ])
        await expect(call).rejects.toMatchObject({
          message: `no ${folder}`,
          publicMessage: TEAMS_FAILED_PUBLIC,
        });
    });

    it('a release waits for a sync that holds the brain, and is refused during a job', async () => {
      const { id, dir } = await shared();
      await fs.writeFile(note(dir), '{ half');
      await acquireLock(dir);
      const releasing = h['brain:releaseHold'](id);
      await new Promise((r) => setTimeout(r, 400));
      expect(await isFile(note(dir))).toBe(true);
      await releaseLock(dir);
      await releasing;
      expect(await isFile(note(dir))).toBe(false);

      await fs.writeFile(note(dir), '{ half');
      h = createBrainHandlers({
        ...work,
        runner: { ...work.runner, running: () => true },
      });
      await expect(h['brain:releaseHold'](id)).rejects.toThrow(
        'A brain job is running',
      );
      expect(await isFile(note(dir))).toBe(true);
    });

    it('a release that fails is said in plain words, and telemetry gets none of it', async () => {
      const { id, dir } = await shared();
      await fs.writeFile(note(dir), '{ half');
      const bad = new GitClient();
      const real = bad.run.bind(bad);
      vi.spyOn(bad, 'run').mockImplementation((cwd, args, o) =>
        args.includes('--git-dir')
          ? Promise.reject(new GitError(args, `fatal: '${dir}'`, 128))
          : real(cwd, args, o),
      );
      h = createBrainHandlers({ ...work, git: bad });
      const e = await h['brain:releaseHold'](id).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(PrivateMessageError);
      expect(e).toMatchObject({
        message:
          "The brain's own folder on this computer could not be read or changed. Check that it is still there and that there is room on the disk, then try again.",
        publicMessage: TEAMS_FAILED_PUBLIC,
      });
      expect(await isFile(note(dir))).toBe(true);
    });

    it('a scrub waits for a sync that holds the brain', async () => {
      const { id, dir } = await shared();
      await acquireLock(dir);
      let done = false;
      const scrubbing = h['brain:scrub'](id, SECRET).then(() => (done = true));
      await new Promise((r) => setTimeout(r, 400));
      expect(done).toBe(false);
      await releaseLock(dir);
      await scrubbing;
    });

    it('a take-over asks the folder, not a server', async () => {
      const { id, dir } = await shared();
      const origin = await readOrigin(dir);
      await writeOrigin(dir, {
        ...origin!,
        keeper: { installId: 'b2b2b2bb-2', name: 'Bert' },
      });
      await git.run(dir, ['commit', '-qam', 'Brain: keeper']);
      const off = { ...work.teams!, oneDriveRunning: async () => false };
      h = createBrainHandlers({ ...work, teams: off });
      await expect(h['brain:takeOver'](id)).rejects.toThrow(
        "OneDrive isn't running",
      );
      // the looks of a guide that hang do not keep it waiting
      h = createBrainHandlers({
        ...work,
        teams: { ...work.teams!, markers: withHungLooks() },
      });
      await expect(h['brain:takeOver'](id)).rejects.toThrow(
        "The keeper's Shellie sent changes in the last 14 days",
      );
      // its marker is read by the app's one reader, which gives up in time
      const away = new MarkerReads(() =>
        Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' })),
      );
      h = createBrainHandlers({
        ...work,
        teams: { ...work.teams!, markers: away },
      });
      await expect(h['brain:takeOver'](id)).rejects.toThrow(
        'OneDrive has not brought the files',
      );
    });

    it('opening the page makes no commit when another version wrote the same pages differently', async () => {
      const { id, dir } = await shared();
      const bert = {
        ...work,
        installId: 'b2b2b2bb-2',
        userData: path.join(userData, 'bert'),
        brains: new BrainStore(path.join(userData, 'bert.json')),
        teams: {
          ...work.teams!,
          workDir: (x: string) => path.join(userData, 'bert-work', x),
        },
      };
      await fs.mkdir(bert.userData);
      await bert.brains.load();
      const h2 = createBrainHandlers(bert);
      const b = await h2['brain:joinFolder']({
        folder: brains.get(id)!.sharing!.folder!.path,
        via: 'folder',
      });
      const exchange = async (d: BrainHandlerDeps, x: string) => {
        const { path: at, sharing } = d.brains.get(x)!;
        const marker = await readMarker(sharing!.folder!.path);
        await syncFolder(
          {
            git,
            dir: at,
            folder: sharing!.folder!.path,
            work: d.teams!.workDir(x),
            installDir: sharing!.folder!.installDir,
            root: marker!.root,
          },
          {
            me: { installId: d.installId!, keeper: false },
            now: new Date(),
            mayStillSend: async () => true,
          },
        );
      };
      await page(dir, 'wiki/a.md', '# A\n\nA page.\n');
      await h['brain:get'](id);
      await exchange(work, id);
      await exchange(bert, b.id);
      await exchange(work, id);
      // Bert's Shellie is another version, and writes the index its own way
      const theirs = (
        await fs.readFile(path.join(b.path, 'index.md'), 'utf8')
      ).replace(/- \[A\].*/, '* [A](wiki/a.md) by another version');
      await page(b.path, 'index.md', theirs);
      await exchange(bert, b.id);
      await exchange(work, id);
      const head = (d: string) => git.run(d, ['rev-parse', 'HEAD']);
      const at = await head(dir);
      expect(await head(b.path)).toBe(at);
      await h['brain:get'](id);
      await h2['brain:get'](b.id);
      expect(await head(dir)).toBe(at);
      expect(await head(b.path)).toBe(at);
      expect(await git.run(dir, ['status', '--porcelain'])).toBe('');

      // a page that index.md does not list yet is still put in, once
      await page(dir, 'wiki/b.md', '# B\n\nAnother.\n');
      await h['brain:get'](id);
      const then = await head(dir);
      expect(await git.run(dir, ['log', '-1', '--format=%s'])).toBe(
        'Brain: index\n',
      );
      await exchange(work, id);
      await exchange(bert, b.id);
      await h2['brain:get'](b.id);
      await h['brain:get'](id);
      expect(await head(b.path)).toBe(then);
      expect(await head(dir)).toBe(then);
    });

    it('is not synced once archived, stopped or deleted; deleting takes its scratch folder too', async () => {
      const { id, dir, folder } = await shared();
      const sync = withSync();
      const files = async () =>
        (await fs.readdir(folder, { recursive: true })).length;
      const before = await files();
      await page(dir, 'sources/a.md', 'a\n');
      await h['brain:update'](id, { archived: true });
      await sync.pull(id, { byHand: true });
      expect(await files()).toBe(before);
      await h['brain:update'](id, { archived: false });
      await h['brain:stopSharing'](id);
      await sync.pull(id, { byHand: true });
      expect(await files()).toBe(before);
      const scratch = work.teams!.workDir(id);
      const other = work.teams!.workDir('other');
      await fs.mkdir(path.join(scratch, 'line'), { recursive: true });
      await fs.mkdir(other, { recursive: true });
      await h['brain:delete'](id, false);
      expect(await fs.readdir(path.dirname(scratch))).toEqual(['other']);
      await sync.pull(id, { byHand: true });
      expect(await files()).toBe(before);
    });

    it('opens the app that is asked for', async () => {
      await h['brain:teams:open']('teams');
      await h['brain:teams:open']('onedrive');
      expect(asked).toEqual(['teams', 'onedrive']);
    });
  });

  it('delete without deleteFolder keeps the folder', async () => {
    const v = await h['brain:create'](NEW);
    await h['brain:delete'](v.id, false);
    expect(await isBrainFolder(v.path)).toBe(true);
    expect(brains.list()).toEqual([]);
  });

  describe('brain:runs', () => {
    let log: RunLog;
    let records: CostRecord[];
    const logged = (
      brainId: string,
      over: Partial<BrainRun> = {},
    ): BrainRun => ({
      id: 'r1',
      brainId,
      channel: 'wiki',
      outcome: 'changed',
      startedAt: null,
      at: new Date().toISOString(),
      sessionId: null,
      byHand: true,
      agent: false,
      counts: {},
      ...over,
    });
    beforeEach(() => {
      log = new RunLog({ dir: path.join(userData, 'brain-runs') });
      records = [];
      h = createBrainHandlers({
        ...deps,
        runLog: log,
        runLedger: async () => ({
          records,
          sessionOf: (id) => (id === 'c1' ? 's1' : null),
        }),
      });
    });

    it('brain:runs gives the runs with their tokens and since', async () => {
      const v = await h['brain:create'](NEW);
      const first = new Date(Date.now() - 60_000).toISOString();
      await log.append(logged(v.id, { id: 'a', at: first }));
      await log.append(
        logged(v.id, {
          id: 'b',
          channel: 'files',
          sessionId: 's1',
          agent: true,
        }),
      );
      records = [
        {
          id: 'c1',
          at: new Date().toISOString(),
          inputTokens: 10,
          outputTokens: 5,
          cacheReadTokens: 0,
          cacheWrite5mTokens: 0,
          cacheWrite1hTokens: 0,
          costEur: 0.25,
          attribution: {
            level: 'brain',
            brainId: v.id,
            organization: 'o',
            project: 'p',
          },
        } as CostRecord,
      ];
      const view = await h['brain:runs'](v.id);
      expect(view.since).toBe(first);
      expect(view.runs).toEqual([
        { ...logged(v.id, { id: 'a', at: first }), tokens: 0, costEur: 0 },
        expect.objectContaining({ id: 'b', tokens: 15, costEur: 0.25 }),
      ]);
    });

    it('brain:runs gives the runs by end time, and since is the earliest, whatever the line order', async () => {
      const v = await h['brain:create'](NEW);
      const base = Date.now();
      const t = (min: number) => new Date(base - min * 60_000).toISOString();
      await log.append(logged(v.id, { id: 'early', at: t(30) }));
      await log.append(logged(v.id, { id: 'late', at: t(1) }));
      await log.append(logged(v.id, { id: 'mid', at: t(10) }));
      // A rewritten line (a job turned failed) moves to the end of the file.
      await log.append(
        logged(v.id, { id: 'early', at: t(30), outcome: 'failed' }),
      );
      const view = await h['brain:runs'](v.id);
      expect(view.runs.map((r) => r.id)).toEqual(['early', 'mid', 'late']);
      expect(view.since).toBe(t(30));
    });

    it('a refresh of a brain with no wiki chosen is not a run', async () => {
      const recorded: unknown[] = [];
      const hr = createBrainHandlers({
        ...deps,
        runs: { record: (r) => recorded.push(r) },
      });
      const v = await hr['brain:create'](NEW);
      expect(await hr['brain:refresh'](v.id)).toMatchObject({ ok: false });
      expect(recorded).toEqual([]);
    });

    it('brain:runs of an unknown brain throws like the other brain calls', async () => {
      await expect(h['brain:get']('nope')).rejects.toThrow(
        'Unknown brain nope',
      );
      await expect(h['brain:runs']('nope')).rejects.toThrow(
        'Unknown brain nope',
      );
    });

    it('brain:runs is empty with since null for a brain that never ran', async () => {
      const v = await h['brain:create'](NEW);
      expect(await h['brain:runs'](v.id)).toEqual({ since: null, runs: [] });
    });

    it('deleting a brain removes its run log, archiving does not', async () => {
      const kept = await h['brain:create'](NEW);
      const gone = await h['brain:create'](NEW);
      await log.append(logged(kept.id));
      await log.append(logged(gone.id));
      await h['brain:update'](kept.id, { archived: true });
      await h['brain:delete'](gone.id, false);
      const dir = path.join(userData, 'brain-runs');
      expect(await fs.readdir(dir)).toEqual([`${kept.id}.jsonl`]);
      expect((await log.read(kept.id)).map((r) => r.id)).toEqual(['r1']);
    });
  });

  it('update merges options and keeps the rest', async () => {
    const v = await h['brain:create'](NEW);
    const u = await h['brain:update'](v.id, {
      name: 'Acme NV',
      options: { weeklyDigest: true },
    });
    expect(u.name).toBe('Acme NV');
    expect(u.options.weeklyDigest).toBe(true);
    expect(u.options.dailyTokenCap).toBe(500_000);
    expect(remembered).toContain('Acme NV');
  });

  it('tidy queues a tidy, once, and on older skills updates them first', async () => {
    const v = await h['brain:create'](NEW);
    await h['brain:tidy'](v.id);
    expect(enqueued).toEqual([[v.id, 'tidy', null, { byHand: true }]]);
    // A tidy already waiting (the automatic one): none is queued, the waiting one becomes the person's.
    pending = [{ ...job(v.id, 'tidy', null), id: 'auto-tidy' }];
    await h['brain:tidy'](v.id);
    expect(enqueued).toHaveLength(1);
    expect(marked).toEqual(['auto-tidy']);
    pending = [];

    // Skills from before /tidy: updated in the same click.
    await brains.patch(v.id, { templatesVersion: 10 });
    await fs.rm(path.join(v.path, '.claude', 'skills', 'tidy'), {
      recursive: true,
    });
    await expect(h['brain:run'](v.id, 'tidy')).rejects.toThrow(
      'Update skills to tidy',
    );
    await h['brain:tidy'](v.id);
    expect(brains.get(v.id)?.templatesVersion).toBe(TEMPLATES_VERSION);
    expect(
      await fs.readFile(
        path.join(v.path, '.claude', 'skills', 'tidy', 'SKILL.md'),
        'utf8',
      ),
    ).toContain('tidied: <n>');
    expect(enqueued.at(-1)).toEqual([v.id, 'tidy', null, { byHand: true }]);
  });

  it('tidyRetry gives the set-aside findings back to the next tidy', async () => {
    const v = await h['brain:create'](NEW);
    await fs.writeFile(path.join(v.path, 'wiki', 'bare.md'), '# Bare\n');
    const key = findingKey({
      kind: 'frontmatter',
      page: 'wiki/bare.md',
      detail: 'no frontmatter',
    });
    await updateTidy(v.path, () => ({
      version: 1,
      findings: { [key]: { attempts: 2 } },
    }));
    expect((await h['brain:get'](v.id)).health?.tidy.setAside).toHaveLength(1);
    await h['brain:tidyRetry'](v.id);
    const health = (await h['brain:get'](v.id)).health;
    expect(health?.tidy.setAside).toEqual([]);
    expect(health?.tidy.fixable).toHaveLength(1);
  });

  it('tidyTakeBack puts the pages back and sets their findings aside; a refusal is an error', async () => {
    const v = await h['brain:create'](NEW);
    const page = path.join(v.path, 'wiki', 'bare.md');
    await fs.writeFile(page, '# Bare\n');
    await git.run(v.path, ['add', '-A']);
    await git.run(v.path, [
      'commit',
      '-q',
      '-m',
      'Brain: capture sources/a.md',
    ]);
    await fs.writeFile(
      page,
      '---\ntitle: Bare\nsummary: A page.\nsources: []\n---\n# Bare\n',
    );
    await git.run(v.path, ['add', '-A']);
    await git.run(v.path, ['commit', '-q', '-m', 'Brain: tidy']);
    const tidy = (await git.run(v.path, ['rev-parse', 'HEAD'])).trim();
    expect((await h['brain:get'](v.id)).health?.tidy.last?.commit).toBe(tidy);

    await h['brain:tidyTakeBack'](v.id, tidy);
    expect(await fs.readFile(page, 'utf8')).toBe('# Bare\n');
    const health = (await h['brain:get'](v.id)).health;
    // Not fixed again at the next check: the person took it back.
    expect(health?.tidy.fixable).toEqual([]);
    expect(health?.tidy.setAside.map((f) => f.page)).toEqual(['wiki/bare.md']);
    expect(health?.tidy.last).toBeNull();
    await expect(h['brain:tidyTakeBack'](v.id, tidy)).rejects.toThrow(
      'These pages changed since: bare',
    );
  });

  it('a brain of this machine whose skills are newer than this Shellie is not updated back, and says to update Shellie', async () => {
    const v = await h['brain:create'](NEW);
    await brains.patch(v.id, { templatesVersion: TEMPLATES_VERSION + 1 });
    expect((await h['brain:get'](v.id)).newerShellie).toBe(true);
    await expect(
      h['brain:updateTemplates'](v.id, ['SCHEMA.md']),
    ).rejects.toThrow(
      "A newer Shellie updated this brain's skills: update Shellie.",
    );
    expect(brains.get(v.id)?.templatesVersion).toBe(TEMPLATES_VERSION + 1);
  });

  it('updateTemplates rewrites managed files and bumps the version', async () => {
    const existing = path.join(userData, 'mine');
    await scaffoldBrain(git, existing, 'Acme');
    const v = await h['brain:create']({ ...NEW, path: existing });
    await fs.writeFile(path.join(existing, 'SCHEMA.md'), 'edited');
    expect(
      (await h['brain:templateDiff'](v.id)).find((d) => d.path === 'SCHEMA.md')
        ?.status,
    ).toBe('changed');
    await h['brain:updateTemplates'](v.id, ['SCHEMA.md']);
    expect(
      (await h['brain:templateDiff'](v.id)).find((d) => d.path === 'SCHEMA.md')
        ?.status,
    ).toBe('same');
    expect(brains.get(v.id)?.templatesVersion).toBe(TEMPLATES_VERSION);
    expect(released).toEqual([v.id]);
  });

  it.each(['archive', 'delete'] as const)(
    'leave takes the member out, pushes, makes the brain local, then %s',
    async (then) => {
      // real git: leaving pushes to a shared brain's remote
      realGit();
      const existing = path.join(userData, 'joined');
      await scaffoldBrain(git, existing, 'Acme');
      const v = await h['brain:create']({ ...NEW, path: existing });
      await writeOrigin(existing, {
        format: 1,
        organizationUrl: 'https://dev.azure.com/org',
        project: 'Default',
        name: 'Acme',
        keeper: { installId: 'someone-else', name: 'Dries' },
        sharedAt: '2026-11-13T09:00:00.000Z',
      });
      await upsertMember(existing, {
        installId: 'me-1',
        name: 'Ann',
        joinedAt: '2026-11-13T09:00:00.000Z',
      });
      await git.run(existing, ['add', '-A']);
      await git.run(existing, ['commit', '-q', '-m', 'Brain: joined']);
      await brains.patch(v.id, {
        sharing: {
          home: 'company',
          remoteUrl: 'https://dev.azure.com/org/Default/_git/acme',
          repositoryId: 'r',
          homeOrganizationUrl: 'https://dev.azure.com/org',
          homeProject: 'Default',
          joinedAt: '2026-11-13T09:00:00.000Z',
          lastPullAt: null,
          lastPushAt: null,
          status: 'ok',
          heldFile: null,
        },
      });
      const pushed: string[] = [];
      const hs = createBrainHandlers({
        ...deps,
        installId: 'me-1',
        sync: {
          pull: async () => undefined,
          push: async (id) => {
            pushed.push(id);
          },
          squashUnsent: async () => false,
        },
      });
      await hs['brain:leave'](v.id, then, true);
      expect(pushed).toEqual([v.id]);
      expect((await readMembers(existing))?.members ?? []).toEqual([]);
      if (then === 'archive')
        expect(brains.get(v.id)).toMatchObject({
          archived: true,
          sharing: null,
        });
      else {
        expect(brains.get(v.id)).toBeUndefined();
        expect(await isEmptyOrMissingDir(existing)).toBe(true);
      }
    },
  );

  it('on a shared brain, updateTemplates sends the version to everyone, and a newer brain refuses it', async () => {
    // real git: a shared brain syncs with git
    realGit();
    const existing = path.join(userData, 'shared');
    await scaffoldBrain(git, existing, 'Acme');
    const v = await h['brain:create']({ ...NEW, path: existing });
    await writeOrigin(existing, {
      format: 1,
      organizationUrl: 'https://dev.azure.com/org',
      project: 'Default',
      name: 'Acme',
      keeper: { installId: 'someone-else', name: 'Dries' },
      sharedAt: '2026-11-13T09:00:00.000Z',
    });
    await brains.patch(v.id, {
      templatesVersion: TEMPLATES_VERSION - 1,
      sharing: {
        home: 'company',
        remoteUrl: 'https://dev.azure.com/org/Default/_git/acme',
        repositoryId: 'r',
        homeOrganizationUrl: 'https://dev.azure.com/org',
        homeProject: 'Default',
        joinedAt: '2026-11-13T09:00:00.000Z',
        lastPullAt: null,
        lastPushAt: null,
        status: 'ok',
        heldFile: null,
      },
    });
    await h['brain:updateTemplates'](v.id, ['SCHEMA.md']);
    expect((await readShared(existing))?.templatesVersion).toBe(
      TEMPLATES_VERSION,
    );
    expect((await git.run(existing, ['log', '-1', '--format=%s'])).trim()).toBe(
      SHARED_FACTS_MESSAGE,
    );
    expect((await h['brain:get'](v.id)).keeper).toMatchObject({
      name: 'Dries',
      me: false,
    });

    // Commits not on the server yet: all of them before the first fetch, then those past origin/main.
    const total = Number(
      (await git.run(existing, ['rev-list', '--count', 'HEAD'])).trim(),
    );
    expect((await h['brain:get'](v.id)).sharing?.ahead).toBe(total);
    await git.run(existing, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    expect((await h['brain:get'](v.id)).sharing?.ahead).toBe(0);
    await git.run(existing, [
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'one more',
    ]);
    expect((await h['brain:get'](v.id)).sharing?.ahead).toBe(1);

    const run = vi.spyOn(git, 'run');
    // Opened again with nothing committed: only what is not committed yet costs git.
    expect((await h['brain:get'](v.id)).sharing?.ahead).toBe(1);
    expect(run.mock.calls.map(([, args]) => args.includes('status'))).toEqual([
      true,
    ]);
    run.mockClear();
    // The list refetches on every brain change: it names the keeper but starts no git to count.
    const listed = (await h['brain:list']()).find((b) => b.id === v.id);
    expect(listed?.sharing?.ahead).toBeUndefined();
    expect(listed?.keeper).toMatchObject({ name: 'Dries' });
    expect(
      run.mock.calls.filter(([, args]) =>
        ['rev-list', 'rev-parse'].includes(args[0]),
      ),
    ).toEqual([]);
    run.mockRestore();

    await brains.patch(v.id, { templatesVersion: TEMPLATES_VERSION + 1 });
    expect((await h['brain:get'](v.id)).newerShellie).toBe(true);
    await expect(
      h['brain:updateTemplates'](v.id, ['SCHEMA.md']),
    ).rejects.toThrow(NEWER_SHELLIE);
  });

  it('update releases held jobs only when the agent changes', async () => {
    const v = await h['brain:create'](NEW);
    await h['brain:update'](v.id, { options: { weeklyDigest: true } });
    await h['brain:update'](v.id, { options: { agent: 'claude' } });
    expect(released).toEqual([]);
    await h['brain:update'](v.id, { options: { agent: 'opencode' } });
    expect(released).toEqual([v.id]);
  });

  describe('long reads', () => {
    const setup = async () => {
      const v = await h['brain:create'](NEW);
      await fs.writeFile(
        path.join(v.path, 'wiki', 'subject-orders.md'),
        '---\ntitle: Orders\nsummary: s\nsources: [sources/k.md]\n---\n\nAn order.\n',
      );
      await fs.writeFile(
        path.join(v.path, 'brain', 'book.json'),
        JSON.stringify({
          chapters: [{ title: 'Orders', pages: ['wiki/subject-orders.md'] }],
        }),
      );
      enqueued.length = 0;
      return v;
    };
    const read =
      '---\ntitle: Order to invoice\nchapter: Orders\npages:\n  - wiki/subject-orders.md\n---\n\nAn order is a promise.\n';

    it('lists none for a new brain, then the long read with its chapter', async () => {
      const v = await setup();
      expect(await h['brain:reads'](v.id)).toEqual({ reads: [], letters: [] });
      await fs.mkdir(path.join(v.path, 'reads'));
      await fs.writeFile(path.join(v.path, 'reads', 'order.md'), read);
      const r = await h['brain:reads'](v.id);
      expect(r.reads).toHaveLength(1);
      expect(r.reads[0]).toMatchObject({
        path: 'reads/order.md',
        title: 'Order to invoice',
        chapter: 'Orders',
        stale: [],
      });
    });

    it('queues a write for a chapter, a topic and an update, with the target as the job carries it', async () => {
      const v = await setup();
      await fs.mkdir(path.join(v.path, 'reads'));
      await fs.writeFile(path.join(v.path, 'reads', 'order.md'), read);
      await h['brain:write'](v.id, 'chapter:orders');
      await h['brain:write'](v.id, 'topic: Credit notes ');
      await h['brain:write'](v.id, 'reads/order.md');
      expect(enqueued).toEqual([
        [v.id, 'write', null, { target: 'chapter:Orders', byHand: true }],
        [v.id, 'write', null, { target: 'topic:Credit notes', byHand: true }],
        [v.id, 'write', null, { target: 'reads/order.md', byHand: true }],
      ]);
    });

    it('queues one write per target at a time', async () => {
      const v = await setup();
      const waiting = { ...job(v.id, 'write', null), target: 'chapter:Orders' };
      pending = [waiting];
      expect(await h['brain:write'](v.id, 'chapter:Orders')).toBe(waiting);
      expect(enqueued).toEqual([]);
      pending = [{ ...waiting, status: 'done' }];
      await h['brain:write'](v.id, 'chapter:Orders');
      expect(enqueued).toHaveLength(1);
    });

    it('refuses on old skills, for an archived brain, and for a target that does not hold', async () => {
      const v = await setup();
      await expect(h['brain:write'](v.id, 'chapter:Nope')).rejects.toThrow(
        'The book has no such chapter',
      );
      await expect(h['brain:write'](v.id, 'wiki/account.md')).rejects.toThrow(
        'not something to write a long read on',
      );
      await expect(h['brain:write'](v.id, 'reads/nope.md')).rejects.toThrow(
        'That long read is gone',
      );
      await brains.patch(v.id, { templatesVersion: 9 });
      await expect(h['brain:write'](v.id, 'chapter:Orders')).rejects.toThrow(
        'Update skills to write long reads',
      );
      await brains.patch(v.id, { templatesVersion: 10, archived: true });
      await expect(h['brain:write'](v.id, 'chapter:Orders')).rejects.toThrow(
        'archived',
      );
      expect(enqueued).toEqual([]);
    });

    it('Run now never queues a write', async () => {
      const v = await setup();
      await expect(h['brain:run'](v.id, 'write' as never)).rejects.toThrow(
        'A long read needs something to write about',
      );
    });

    it("commits a job's long reads and their record with its output", async () => {
      const v = await setup();
      await commitJobOutput(git, v.path, 'Brain: sync', v.name);
      await fs.mkdir(path.join(v.path, 'reads', 'letters'), {
        recursive: true,
      });
      await fs.writeFile(path.join(v.path, 'reads', 'order.md'), read);
      await fs.writeFile(
        path.join(v.path, 'reads', 'letters', '2026-11-11-order.md'),
        '---\nread: reads/order.md\n---\n',
      );
      await fs.writeFile(
        path.join(v.path, 'brain', 'reads.json'),
        '{ "reads": {} }\n',
      );
      await commitJobOutput(git, v.path, 'Brain: write', v.name);
      expect(
        (await git.run(v.path, ['show', '--name-only', '--format=%s', 'HEAD']))
          .trim()
          .split('\n')
          .filter(Boolean),
      ).toEqual([
        'Brain: write',
        'brain/reads.json',
        'reads/letters/2026-11-11-order.md',
        'reads/order.md',
      ]);
    });
  });

  describe('settling conflicts', () => {
    const conflict = {
      id: 'contradiction:wiki/a.md+wiki/b.md:go-live',
      question: 'When does Acme go live?',
      claims: {
        a: { page: 'wiki/a.md', quote: '12 January' },
        b: { page: 'wiki/b.md', quote: '2 February' },
      },
    };
    const decision = {
      id: conflict.id,
      kind: 'contradiction' as const,
      page: 'wiki/a.md',
      question: conflict.question,
      detail: 'go-live differs',
      claims: null,
      choice: 'b' as const,
      text: null,
      why: 'steerco',
      answer: null,
    };
    const withFinding = async () => {
      const v = await h['brain:create'](NEW);
      await fs.writeFile(
        path.join(v.path, 'brain', 'state.json'),
        JSON.stringify({
          schemaVersion: 1,
          findings: [
            {
              kind: 'contradiction',
              page: 'wiki/a.md',
              detail: 'go-live differs',
              at: '2026-11-10T08:00:00.000Z',
              conflict,
            },
          ],
        }),
      );
      return v;
    };

    it('lists open conflicts, then parks one', async () => {
      const v = await withFinding();
      expect((await h['brain:conflicts'](v.id)).open.map((c) => c.id)).toEqual([
        conflict.id,
      ]);
      await h['brain:park'](v.id, conflict.id, 'Which date?');
      const parked = await h['brain:conflicts'](v.id);
      expect(parked.open).toEqual([]);
      expect(parked.parked[0]).toMatchObject({
        id: conflict.id,
        question: 'Which date?',
      });
    });

    it('settle records the decision as pending and queues one settle job for it', async () => {
      const v = await withFinding();
      await h['brain:park'](v.id, conflict.id, 'Which date?');
      broadcasts = [];
      await h['brain:settle'](v.id, decision);
      expect(enqueued).toEqual([
        [v.id, 'settle', null, { conflict: conflict.id, byHand: true }],
      ]);
      const c = await h['brain:conflicts'](v.id);
      expect(c.open).toEqual([]);
      expect(c.parked).toEqual([]);
      expect(c.settled[0]).toMatchObject({
        id: conflict.id,
        status: 'pending',
        choice: 'b',
      });
      expect(broadcasts).toContainEqual(['brain:changed', { brainId: v.id }]);
      // A settle already queued for it is not queued twice.
      pending = [{ ...job(v.id, 'settle', null), conflict: conflict.id }];
      await h['brain:settle'](v.id, decision);
      expect(enqueued).toHaveLength(1);
    });

    it('refuses a settle on skills older than v9, or a decision that is not one', async () => {
      const v = await withFinding();
      await brains.patch(v.id, { templatesVersion: 8 });
      await expect(h['brain:settle'](v.id, decision)).rejects.toThrow(
        'Update skills to settle conflicts here',
      );
      await brains.patch(v.id, { templatesVersion: TEMPLATES_VERSION });
      await expect(
        h['brain:settle'](v.id, { ...decision, choice: 'maybe' } as never),
      ).rejects.toThrow();
      expect(enqueued).toEqual([]);
      await expect(h['brain:run'](v.id, 'settle' as never)).rejects.toThrow();
    });

    it('Retry queues a failed settle again from the decision it kept', async () => {
      const v = await withFinding();
      await updateConflicts(v.path, () => ({
        version: 1,
        conflicts: {
          [conflict.id]: {
            settled: {
              at: new Date().toISOString(),
              status: 'failed',
              decision,
              page: null,
              error: 'boom',
            },
          },
        },
      }));
      await h['brain:settleRetry'](v.id, conflict.id);
      expect(enqueued).toEqual([
        [v.id, 'settle', null, { conflict: conflict.id, byHand: true }],
      ]);
      expect((await h['brain:conflicts'](v.id)).settled[0]).toMatchObject({
        status: 'pending',
        error: null,
      });
    });

    it('a settled raised conflict stays hidden and a failed settle of it can be retried', async () => {
      const v = await h['brain:create'](NEW);
      await updateConflicts(v.path, () => ({
        version: 1,
        conflicts: {
          [conflict.id]: {
            raised: {
              finding: {
                kind: 'contradiction',
                page: 'wiki/a.md',
                detail: 'go-live differs',
                at: '2026-11-10T08:00:00.000Z',
                conflict,
              },
              by: 'dream',
              at: '2026-11-10T09:00:00.000Z',
            },
          },
        },
      }));
      expect((await h['brain:conflicts'](v.id)).open).toHaveLength(1);
      await h['brain:settle'](v.id, decision);
      expect((await h['brain:conflicts'](v.id)).open).toEqual([]);
      await updateConflicts(v.path, (f) => ({
        ...f,
        conflicts: {
          [conflict.id]: {
            ...f.conflicts[conflict.id],
            settled: { ...f.conflicts[conflict.id].settled!, status: 'failed' },
          },
        },
      }));
      await h['brain:settleRetry'](v.id, conflict.id);
      const c = await h['brain:conflicts'](v.id);
      expect(c.open).toEqual([]);
      expect(c.settled[0]).toMatchObject({ status: 'pending' });
    });

    it("keeps someone's answer with its conflict: a source with no capture, the conflict open again with it", async () => {
      const v = await withFinding();
      await h['brain:park'](v.id, conflict.id, 'Which date?');
      const r = await h['brain:answer'](v.id, conflict.id, 'Yes, 2 February.');
      expect(r.path).toMatch(/^sources\/.*answer-when-does-acme-go-live/);
      expect(enqueued).toEqual([]);
      const c = await h['brain:conflicts'](v.id);
      expect(c.parked).toEqual([]);
      expect(c.open[0]).toMatchObject({
        id: conflict.id,
        answer: { path: r.path, text: 'Yes, 2 February.' },
      });
      expect(c.answers).toEqual([r.path]);
      expect(await fs.readFile(path.join(v.path, r.path), 'utf8')).toContain(
        'Yes, 2 February.',
      );
    });

    it('commits brain/conflicts.json with each park and settle', async () => {
      const v = await withFinding();
      await h['brain:park'](v.id, conflict.id, 'Which date?');
      await h['brain:settle'](v.id, decision);
      const log = await git.run(v.path, [
        'log',
        '--format=%s',
        '-2',
        '--',
        'brain/conflicts.json',
      ]);
      expect(log.trim().split('\n')).toEqual([
        'Brain: settle conflict',
        'Brain: park conflict',
      ]);
      expect(
        (
          await git.run(v.path, [
            'status',
            '--porcelain',
            '--',
            'brain/conflicts.json',
          ])
        ).trim(),
      ).toBe('');
    });

    it('adds an answer as a source without queuing a capture', async () => {
      const v = await withFinding();
      const r = await h['brain:addText'](
        v.id,
        'Yes, 2 February.',
        'Answer: When?',
        'note',
        'Answer to a conflict',
        undefined,
        { capture: false },
      );
      expect(r.ok).toBe(true);
      expect(enqueued).toEqual([]);
    });
  });

  describe('refresh', () => {
    let wikiRepo: string;
    let wiki: BrainWiki;
    beforeEach(() => {
      wikiRepo = makeRepo('wiki');
      sh(wikiRepo, 'checkout', '-q', '-b', 'wikiMaster');
      sh(wikiRepo, 'config', 'core.quotepath', 'false');
      commitFile(wikiRepo, 'Home.md', '# Home\n');
      wiki = {
        wikiId: 'w1',
        wikiName: 'Acme.wiki',
        type: 'projectWiki',
        repositoryId: 'r',
        gitUrl: wikiRepo,
        version: 'wikiMaster',
        mappedPath: '/',
        rootPath: '/Home',
      };
      pages = [{ path: '/Home', gitItemPath: '/Home.md' }];
    });

    it('mirrors the root page, stamps lastRefreshAt and enqueues a sync when asked', async () => {
      const v = await h['brain:create']({ ...NEW, wiki });
      await h['brain:update'](v.id, { options: { syncAfterRefresh: true } });
      const r = await h['brain:refresh'](v.id);
      expect(r).toMatchObject({ ok: true, added: 1, pages: 1 });
      expect(brains.get(v.id)?.lastRefreshAt).not.toBeNull();
      // The sync follows the refresh by itself: not by hand, even when the Refresh button was pressed.
      expect(enqueued).toEqual([[v.id, 'sync', null, { cause: 'refresh' }]]);
      const text = await fs.readFile(
        path.join(v.path, 'sources', 'wiki', 'Home.md'),
        'utf8',
      );
      expect(text).toContain(
        'https://dev.azure.com/org/Acme/_wiki/wikis/w1?pagePath=%2FHome',
      );
      expect(events.find((e) => e[0] === 'brain.refresh')?.[1]).toMatchObject({
        wiki: 'azure',
        outcome: 'ok',
        pages: '1-10',
      });
      // Nothing changed: no second sync.
      await h['brain:refresh'](v.id);
      expect(enqueued).toHaveLength(1);
    });

    it('queues a pictures job for the mirror when its attachments changed', async () => {
      await fs.mkdir(path.join(wikiRepo, '.attachments'), { recursive: true });
      await fs.writeFile(path.join(wikiRepo, '.attachments/a.png'), 'png');
      sh(wikiRepo, 'add', '-A');
      sh(wikiRepo, 'commit', '-q', '-m', 'attachment');
      commitFile(wikiRepo, 'Home.md', '# Home\n![a](/.attachments/a.png)\n');
      const v = await h['brain:create']({ ...NEW, wiki });
      await h['brain:update'](v.id, { options: { syncAfterRefresh: true } });
      expect(await h['brain:refresh'](v.id)).toMatchObject({
        ok: true,
        attachments: 1,
      });
      expect(enqueued).toEqual([
        [v.id, 'sync', null, { cause: 'refresh' }],
        [v.id, 'pictures', 'sources/wiki'],
      ]);
      // The same attachment again: nothing queued.
      await h['brain:refresh'](v.id);
      expect(enqueued).toHaveLength(2);
    });

    it("on a colleague's machine a refresh shares its date but queues no sync or pictures job", async () => {
      await fs.mkdir(path.join(wikiRepo, '.attachments'), { recursive: true });
      await fs.writeFile(path.join(wikiRepo, '.attachments/a.png'), 'png');
      sh(wikiRepo, 'add', '-A');
      sh(wikiRepo, 'commit', '-q', '-m', 'attachment');
      commitFile(wikiRepo, 'Home.md', '# Home\n![a](/.attachments/a.png)\n');
      const v = await h['brain:create']({ ...NEW, wiki });
      await h['brain:update'](v.id, { options: { syncAfterRefresh: true } });
      await writeOrigin(v.path, {
        format: 1,
        organizationUrl: 'https://dev.azure.com/org',
        project: 'Default',
        name: 'Acme',
        keeper: { installId: 'someone-else', name: 'Dries' },
        sharedAt: '2026-11-13T09:00:00.000Z',
      });
      await brains.patch(v.id, {
        sharing: {
          home: 'company',
          remoteUrl: 'https://dev.azure.com/org/Default/_git/acme',
          repositoryId: 'r',
          homeOrganizationUrl: 'https://dev.azure.com/org',
          homeProject: 'Default',
          joinedAt: '2026-11-13T09:00:00.000Z',
          lastPullAt: null,
          lastPushAt: null,
          status: 'ok',
          heldFile: null,
        },
      });
      expect(await h['brain:refresh'](v.id)).toMatchObject({
        ok: true,
        added: 1,
        attachments: 1,
      });
      expect(enqueued).toEqual([]);
      const at = brains.get(v.id)?.lastRefreshAt;
      expect(at).not.toBeNull();
      expect((await readShared(v.path))?.lastRefreshAt).toBe(at);
    });

    it('queues no pictures job for the mirror on a brain whose skills are older than v6', async () => {
      await fs.mkdir(path.join(wikiRepo, '.attachments'), { recursive: true });
      await fs.writeFile(path.join(wikiRepo, '.attachments/a.png'), 'png');
      sh(wikiRepo, 'add', '-A');
      sh(wikiRepo, 'commit', '-q', '-m', 'attachment');
      commitFile(wikiRepo, 'Home.md', '# Home\n![a](/.attachments/a.png)\n');
      const v = await h['brain:create']({ ...NEW, wiki });
      await brains.patch(v.id, { templatesVersion: 5 });
      expect(await h['brain:refresh'](v.id)).toMatchObject({
        ok: true,
        attachments: 1,
      });
      expect(enqueued).toEqual([]);
    });

    it('refuses while a brain job holds the lock, and works after it is released', async () => {
      const v = await h['brain:create']({ ...NEW, wiki });
      const head = async () =>
        (await git.run(v.path, ['rev-parse', 'HEAD'])).trim();
      const before = await head();
      expect(await acquireLock(v.path)).toBe(true);
      expect(await h['brain:refresh'](v.id)).toEqual({
        ok: false,
        message: 'A brain job is running; try again later',
      });
      expect(await head()).toBe(before);
      expect(events.some((e) => e[0] === 'brain.refresh')).toBe(false);
      await releaseLock(v.path);
      expect(await h['brain:refresh'](v.id)).toMatchObject({ ok: true });
      expect(await head()).not.toBe(before);
    });

    it('fails when the root page is gone', async () => {
      const v = await h['brain:create']({ ...NEW, wiki });
      pages = [];
      expect(await h['brain:refresh'](v.id)).toEqual({
        ok: false,
        message: 'Root page not found: /Home',
      });
      expect(brains.get(v.id)?.lastRefreshAt).toBeNull();
      expect(events.find((e) => e[0] === 'brain.refresh')?.[1]).toMatchObject({
        outcome: 'failed',
      });
    });

    describe('from Confluence', () => {
      const space = {
        kind: 'confluence' as const,
        siteUrl: SITE,
        spaceId: '1',
        spaceKey: 'HB',
        spaceName: 'Handbook',
        rootPageId: null,
        rootTitle: null,
      };
      let sites: SiteStore;
      let recorded: RunInput[];
      let fake: ReturnType<typeof fakeConfluence>;
      beforeEach(async () => {
        sites = new SiteStore(path.join(userData, 'sites.json'), fakeCrypto());
        await sites.set({
          siteUrl: SITE,
          email: 'ann@acme.example',
          token: 'secret-token',
          apiBase: SITE,
        });
        recorded = [];
        fake = fakeConfluence({
          pages: [
            { id: '10', title: 'Payroll', body: '<p>Hi</p>' },
            { id: '11', title: 'Closed', parentId: '10' },
          ],
          restrictions: { '11': 'VIEW_RESTRICTED' },
        });
        h = createBrainHandlers({
          ...deps,
          confluence: { sites, fetchImpl: fake.fetch, wait: async () => {} },
          runs: { record: (run) => recorded.push(run) },
        });
      });
      const following = async () => {
        const v = await h['brain:create'](NEW);
        await brains.patch(v.id, { confluence: space });
        return v;
      };
      const share = async (id: string, dir: string, keeper: string) => {
        await writeOrigin(dir, {
          format: 1,
          organizationUrl: 'https://dev.azure.com/org',
          project: 'Default',
          name: 'Acme',
          keeper: { installId: keeper, name: 'Dries' },
          sharedAt: '2026-11-13T09:00:00.000Z',
        });
        await brains.patch(id, {
          sharing: {
            home: 'company',
            remoteUrl: 'https://dev.azure.com/org/Default/_git/acme',
            repositoryId: 'r',
            homeOrganizationUrl: 'https://dev.azure.com/org',
            homeProject: 'Default',
            joinedAt: '2026-11-13T09:00:00.000Z',
            lastPullAt: null,
            lastPushAt: null,
            status: 'ok',
            heldFile: null,
          },
        });
      };

      it('is logged and followed up as the other wiki is, and tells nobody what was read', async () => {
        const v = await following();
        await h['brain:update'](v.id, { options: { syncAfterRefresh: true } });
        expect(await h['brain:refresh'](v.id)).toMatchObject({
          ok: true,
          added: 1,
          leftOut: 1,
        });
        expect(brains.get(v.id)?.lastRefreshAt).not.toBeNull();
        expect(enqueued).toEqual([[v.id, 'sync', null, { cause: 'refresh' }]]);
        expect(recorded).toEqual([
          expect.objectContaining({
            channel: 'wiki',
            outcome: 'changed',
            byHand: true,
            counts: {
              added: 1,
              changed: 0,
              removed: 0,
              pictures: 0,
              leftOut: 1,
            },
          }),
        ]);
        const sent = events.find((e) => e[0] === 'brain.refresh')?.[1];
        expect(sent).toEqual({
          wiki: 'confluence',
          outcome: 'ok',
          pages: '1-10',
          ms: expect.any(Number),
        });
        expect((await h['brain:get'](v.id)).confluenceSignedInAt).toEqual(
          expect.any(String),
        );
        expect((await h['brain:get'](v.id)).confluenceEmail).toBe(
          'ann@acme.example',
        );
      });

      it('leaves in the run log what only a person can put right', async () => {
        const v = await following();
        fake.site.before = () => json({}, 401);
        expect(await h['brain:refresh'](v.id)).toMatchObject({ ok: false });
        await sites.remove(SITE);
        expect(await h['brain:refresh'](v.id)).toMatchObject({ ok: false });
        expect(recorded.map((r) => [r.outcome, r.counts])).toEqual([
          ['failed', { signIn: 1 }],
          ['failed', { signIn: 1 }],
        ]);
        expect(brains.get(v.id)?.lastRefreshAt).toBeNull();
      });

      it('refreshes once when the button and the scheduler ask together', async () => {
        const v = await following();
        const [a, b] = await Promise.all([
          h['brain:refresh'](v.id),
          h['brain:refresh'](v.id, true),
        ]);
        expect(a).toBe(b);
        expect(
          fake.requests.filter((r) => r.url.includes('/spaces/1/pages')),
        ).toHaveLength(1);
      });

      it('is chosen for a new brain, and for one there is', async () => {
        const v = await h['brain:create']({ ...NEW, wiki: space });
        expect(brains.get(v.id)).toMatchObject({
          wiki: null,
          confluence: space,
        });
        expect(events.find((e) => e[0] === 'brain.created')?.[1]).toEqual({
          wiki: true,
          wikiKind: 'confluence',
          agent: 'claude',
        });
        await h['brain:update'](v.id, { wiki });
        expect(brains.get(v.id)).toMatchObject({ wiki, confluence: null });
        await h['brain:update'](v.id, { wiki: space });
        expect(brains.get(v.id)).toMatchObject({
          wiki: null,
          confluence: space,
        });
        await expect(
          h['brain:update'](v.id, {
            wiki: { ...space, siteUrl: 'https://evil.example' },
          }),
        ).rejects.toThrow();
      });

      it("a colleague of the keeper can choose the project's wiki, not Confluence", async () => {
        const v = await h['brain:create'](NEW);
        await share(v.id, v.path, 'someone-else');
        await expect(h['brain:update'](v.id, { wiki: space })).rejects.toThrow(
          'Only Dries can choose Confluence for this brain',
        );
        expect(brains.get(v.id)?.confluence).toBeNull();
        await h['brain:update'](v.id, { wiki });
        expect(brains.get(v.id)?.wiki).toEqual(wiki);
      });

      it('sends no reason of a failed Confluence call to telemetry', async () => {
        const e = await h['confluence:spaces'](
          'https://other.atlassian.net',
        ).catch((x: unknown) => x);
        expect(e).toBeInstanceOf(PrivateMessageError);
        expect((e as Error).message).toContain('other.atlassian.net');
        expect((e as PrivateMessageError).publicMessage).not.toContain('other');
      });

      it("is the keeper's alone on a shared brain", async () => {
        const v = await following();
        await share(v.id, v.path, 'someone-else');
        expect(await h['brain:refresh'](v.id)).toEqual({
          ok: false,
          message: "This brain is refreshed on Dries's Shellie",
        });
        expect(fake.requests).toEqual([]);
        expect(recorded).toEqual([]);
        expect(events.some((e) => e[0] === 'brain.refresh')).toBe(false);
      });
    });

    it('fails without a wiki', async () => {
      const v = await h['brain:create'](NEW);
      expect(await h['brain:refresh'](v.id)).toMatchObject({ ok: false });
    });

    describe('run log', () => {
      let recorded: RunInput[];
      beforeEach(() => {
        recorded = [];
        h = createBrainHandlers({
          ...deps,
          runs: { record: (run) => recorded.push(run) },
        });
      });

      it('logs a refresh that changed the mirror as a wiki run by hand, with its counts', async () => {
        const v = await h['brain:create']({ ...NEW, wiki });
        await h['brain:refresh'](v.id);
        expect(recorded).toEqual([
          {
            brainId: v.id,
            channel: 'wiki',
            outcome: 'changed',
            startedAt: expect.any(String),
            byHand: true,
            counts: { added: 1, changed: 0, removed: 0, pictures: 0 },
          },
        ]);
        // Nothing new the second time: a run that changed nothing.
        await h['brain:refresh'](v.id);
        expect(recorded[1]).toMatchObject({
          channel: 'wiki',
          outcome: 'nothing',
          counts: { added: 0, changed: 0, removed: 0, pictures: 0 },
        });
      });

      it("logs the scheduler's refresh as not by hand", async () => {
        const v = await h['brain:create']({ ...NEW, wiki });
        await h['brain:refresh'](v.id, true);
        expect(recorded).toEqual([
          expect.objectContaining({ outcome: 'changed', byHand: false }),
        ]);
      });

      it('logs a failed refresh', async () => {
        const v = await h['brain:create']({ ...NEW, wiki });
        pages = [];
        await h['brain:refresh'](v.id);
        expect(recorded).toEqual([
          expect.objectContaining({
            channel: 'wiki',
            outcome: 'failed',
            counts: {},
          }),
        ]);
      });

      it('logs a refresh whose lock could not be taken as failed', async () => {
        const v = await h['brain:create']({ ...NEW, wiki });
        // A folder where the lock file goes: taking the lock throws.
        await fs.mkdir(path.join(v.path, 'brain', 'lock'), { recursive: true });
        expect(await h['brain:refresh'](v.id)).toMatchObject({ ok: false });
        expect(recorded).toEqual([
          expect.objectContaining({ channel: 'wiki', outcome: 'failed' }),
        ]);
      });

      it('busy or archived records nothing', async () => {
        const v = await h['brain:create']({ ...NEW, wiki });
        expect(await acquireLock(v.path)).toBe(true);
        expect(await h['brain:refresh'](v.id)).toMatchObject({ ok: false });
        await releaseLock(v.path);
        await h['brain:update'](v.id, { archived: true });
        expect(await h['brain:refresh'](v.id)).toMatchObject({ ok: false });
        expect(recorded).toEqual([]);
      });

      it('a record that throws does not fail the refresh', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        h = createBrainHandlers({
          ...deps,
          runs: {
            record: () => {
              throw new Error('disk full');
            },
          },
        });
        const v = await h['brain:create']({ ...NEW, wiki });
        expect(await h['brain:refresh'](v.id)).toMatchObject({ ok: true });
        expect(error).toHaveBeenCalled();
        error.mockRestore();
      });
    });
  });
});
