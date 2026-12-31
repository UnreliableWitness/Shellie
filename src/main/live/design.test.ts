import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Brain, BrainJob } from '../../shared/brain';
import type { AzureConfig } from '../../shared/brainAzure';
import { LIVE_STEPS_FILE } from '../../shared/liveSteps';
import { runningIn, writeRunningPages } from '../brain/azure/traffic/disk';
import { renderTraffic } from '../brain/azure/traffic/files';
import type { ServiceTraffic } from '../brain/azure/traffic/model';
import { TEMPLATES_VERSION } from '../brain/templates';
import { GitClient } from '../services/GitClient';
import { cleanupTempRepos, git, makeRepo } from '../test-helpers/gitRepo';
import { createLiveDesign, type LiveDesignDeps } from './design';
import { mergeRecipes } from './recipeFile';
import { createRunningHere } from './running';

const SHOP = 'wiki/shellie-service-shop.md';
const COURIER = 'wiki/shellie-service-courier.md';
const usual = { perDay: 1000, ms: 100, fails: 1 };
const answer = {
  steps: [
    {
      name: 'Order',
      about: 'Somebody orders.',
      parts: [{ service: SHOP, routes: ['POST /orders', 'GET /made-up'] }],
    },
    {
      name: 'Deliver',
      about: 'It is brought.',
      parts: [{ service: COURIER, routes: null }],
    },
  ],
  names: { [SHOP]: 'The shop' },
};

describe('designing the live view', () => {
  let dir: string;
  let folder: string;
  let brain: Brain;
  let jobs: BrainJob[];
  let events: Record<string, unknown>[];
  let deps: LiveDesignDeps;
  const service = (name: string, routes: string[]): ServiceTraffic => ({
    service: name,
    logged: `${name}-prod`,
    file: null,
    answered: [],
    routes: routes.map((r) => ({ name: r, ...usual })),
    otherRoutes: 0,
    calls: [],
    otherSystems: 0,
  });
  const put = async (s: ServiceTraffic) => {
    const file = path.join(dir, `sources/azure/prod/traffic/${s.service}.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, renderTraffic(s, 'prod'));
    await writeRunningPages(dir, await deps.config(dir), '2026-12-31');
  };
  /** The job as the runner does it, with this answer. */
  const run = async (said: unknown) => {
    const d = createLiveDesign(deps);
    await d.start('c1', 'More about paying');
    const job = jobs[0]!;
    job.status = 'running';
    const prompt = await d.hooks.promptFor(job);
    const rights = d.hooks.rights(job);
    job.result =
      typeof said === 'string'
        ? said
        : `Here it is.\n\`\`\`json\n${JSON.stringify(said)}\n\`\`\``;
    try {
      await d.hooks.commit(job);
      job.status = 'done';
    } catch (e) {
      job.status = 'failed';
      job.error = (e as Error).message;
    }
    d.hooks.afterJob(job);
    return { d, job, prompt, rights };
  };
  const inBrain = () => fs.existsSync(path.join(dir, LIVE_STEPS_FILE));

  beforeEach(async () => {
    dir = makeRepo('brain');
    folder = path.join(makeRepo('data'), 'live-designs');
    fs.mkdirSync(path.join(dir, 'wiki'));
    fs.writeFileSync(
      path.join(dir, 'wiki/shellie-project.md'),
      '---\ntitle: Shop\ntype: shellieProject\n---\n\n# Shop\n\nWe sell bikes.\n',
    );
    fs.writeFileSync(
      path.join(dir, 'wiki/glossary.md'),
      '---\ntitle: Words\ntype: glossary\n---\n\n# Words\n\nA rider is a courier.\n',
    );
    brain = {
      id: 'b/1',
      path: dir,
      templatesVersion: TEMPLATES_VERSION,
      options: { agent: 'claude', model: 'sonnet' },
    } as Brain;
    jobs = [];
    events = [];
    const config: AzureConfig = {
      environments: [
        {
          name: 'prod',
          subscriptionId: 's',
          subscriptionName: 'S',
          resourceGroups: ['rg'],
        },
      ],
    };
    deps = {
      git: new GitClient(),
      brain: () => brain,
      byId: () => brain,
      config: async () => config,
      runner: () => ({
        jobs: () => jobs,
        enqueue: (brainId, kind, _source, o) => {
          const job = {
            id: `j${jobs.length}`,
            brainId,
            kind,
            status: 'queued',
            input: o?.input,
            byHand: o?.byHand,
          } as BrainJob;
          // Newest first, as the runner has them.
          jobs.unshift(job);
          return job;
        },
        stopJob: (_b, id) => {
          jobs.find((j) => j.id === id)!.status = 'stopped';
          return true as never;
        },
      }),
      folder,
      event: (e) => void events.push(e),
      changed: () => undefined,
      now: () => new Date('2026-12-31T10:00:00.000Z'),
      opencodeConfigs: () => [],
    };
    await put(service('shop', ['POST /orders', 'GET /cart']));
    await put(service('courier', ['GET /track']));
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'pages');
  });
  afterEach(cleanupTempRepos);

  it('gives the agent what runs and what the project says, and no tools', async () => {
    const { prompt, rights, job } = await run(answer);
    expect(job.byHand).toBe(true);
    const text = prompt as string;
    expect(text.startsWith('/steps {')).toBe(true);
    const input = JSON.parse(text.slice('/steps '.length));
    expect(input).toMatchObject({
      wish: 'More about paying',
      project: expect.stringContaining('We sell bikes.'),
      glossary: [{ title: 'Words', text: expect.stringContaining('rider') }],
    });
    expect(input.services).toHaveLength(2);
    expect(input.services[0]).toMatchObject({
      page: SHOP,
      name: 'shop',
      routes: [
        { name: 'POST /orders', perDay: 1000 },
        { name: 'GET /cart', perDay: 1000 },
      ],
    });
    expect(rights).toMatchObject({ claudeTools: '', claudeFlags: [] });
  });

  it('names no model for a brain on an agent only a newer Shellie knows', async () => {
    brain.options = { ...brain.options, newerAgent: 'codex-next' };
    const v = await createLiveDesign(deps).view('c1');
    expect(v!.runsOn).toBe('an unknown agent');
  });

  it('lets a design wait outside the brain, until somebody keeps it', async () => {
    const { d, job } = await run(answer);
    expect(job.error).toBeUndefined();
    const v = (await d.view('c1'))!;
    expect(v).toMatchObject({
      ready: true,
      runsOn: 'Claude Code · Sonnet',
      work: null,
      problem: null,
      kept: null,
    });
    expect(v.made!.steps[0]!.parts).toEqual([
      { service: SHOP, routes: ['POST /orders'] },
    ]);
    expect(await d.wanted({ id: brain.id, path: dir })).toEqual(
      new Set([SHOP, COURIER]),
    );
    expect(inBrain()).toBe(false);
    expect(git(dir, 'status', '--porcelain').trim()).toBe('');

    await expect(d.keep('c1', 'another')).rejects.toThrow(/not there/);
    await d.keep('c1', v.made!.at);
    expect(await d.view('c1')).toMatchObject({ kept: v.made, made: null });
    expect(git(dir, 'log', '-1', '--format=%s').trim()).toBe(
      'Brain: live view kept',
    );
    expect(git(dir, 'status', '--porcelain').trim()).toBe('');

    await put(service('mail', []));
    expect((await d.view('c1'))!.since).toEqual({ services: 1, routes: 0 });

    await d.off('c1');
    expect(inBrain()).toBe(false);
    expect((await d.view('c1'))!.kept).toBeNull();
    expect(events.map((e) => e.action)).toEqual([
      'asked',
      'made',
      'kept',
      'off',
    ]);
  });

  it('shares the live view’s read of what runs, and gives the agent a fresh one', async () => {
    const read = vi.fn(runningIn);
    const here = createRunningHere(() => 0, read);
    deps = { ...deps, runningHere: here.read };
    const { d } = await run(answer);
    await d.keep('c1', (await d.view('c1'))!.made!.at);
    read.mockClear();
    await put(service('mail', []));
    for (let i = 0; i < 3; i++)
      expect((await d.view('c1'))!.since).toEqual({ services: 0, routes: 0 });
    expect(read).toHaveBeenCalledTimes(0);
    here.clear();
    expect((await d.view('c1'))!.since).toEqual({ services: 1, routes: 0 });
    await d.view('c1');
    expect(read).toHaveBeenCalledTimes(1);

    await put(service('stock', []));
    const { prompt } = await run(answer);
    const input = JSON.parse((prompt as string).slice('/steps '.length));
    expect(input.services.map((s: { name: string }) => s.name)).toContain(
      'stock',
    );
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('throws one away, and a new one leaves the kept one until then', async () => {
    const { d } = await run(answer);
    await d.keep('c1', (await d.view('c1'))!.made!.at);
    await run({ ...answer, steps: answer.steps.toReversed() });
    const v = (await d.view('c1'))!;
    expect(v.kept!.steps[0]!.name).toBe('Order');
    expect(v.made!.steps[0]!.name).toBe('Deliver');
    await d.drop('c1');
    expect(await d.view('c1')).toMatchObject({ kept: v.kept, made: null });
  });

  it.each([
    ['no JSON', 'I would rather not.', /could not be read/],
    ['no steps', { steps: [], names: {} }, /found no steps/],
    [
      'a secret',
      {
        ...answer,
        names: { [SHOP]: 'AKIAIOSFODNN7EXAMPLE' },
      },
      /./,
    ],
  ])(
    'keeps nothing of an answer with %s, and says why',
    async (_n, said, why) => {
      const { d, job } = await run(said);
      expect(job.status).toBe('failed');
      expect(job.result).toBeNull();
      const v = (await d.view('c1'))!;
      expect(v.made).toBeNull();
      expect(v.problem).toMatch(why);
    },
  );

  it('runs one at a time, can be stopped, and not on older skills or with nothing that runs', async () => {
    const d = createLiveDesign(deps);
    await d.start('c1', '');
    expect(jobs[0]!.input).toBeUndefined();
    expect((await d.view('c1'))!.work).toBe('waiting');
    await expect(d.start('c1', '')).rejects.toThrow(/already/);
    d.stop('c1');
    expect(await d.view('c1')).toMatchObject({ work: null, problem: null });
    brain = { ...brain, templatesVersion: 35 };
    expect((await d.view('c1'))!.ready).toBe(false);
    await expect(d.start('c1', '')).rejects.toThrow(/Update the skills/);
    brain = { ...brain, templatesVersion: 36, path: makeRepo('empty') };
    await expect(d.start('c1', '')).rejects.toThrow(/nothing that runs/);
  });

  it('forgets an error once a later run worked', async () => {
    const { d } = await run('No.');
    expect((await d.view('c1'))!.problem).not.toBeNull();
    await run(answer);
    expect(await d.view('c1')).toMatchObject({
      problem: null,
      made: { steps: [{ name: 'Order' }, { name: 'Deliver' }] },
    });
  });

  it('merges to the newest', () => {
    const of = (at: string) =>
      JSON.stringify({ version: 1, at, ...answer, knew: [] });
    expect(mergeRecipes(of('2'), of('1'))).toBe(of('2'));
    expect(mergeRecipes(of('1'), of('2'))).toBe(of('2'));
    expect(mergeRecipes(of('1'), null)).toBe(of('1'));
    expect(mergeRecipes(null, of('1'))).toBe(of('1'));
    expect(mergeRecipes(null, null)).toBeNull();
    expect(mergeRecipes(of('1'), '<<<<')).toBe(of('1'));
  });
});
