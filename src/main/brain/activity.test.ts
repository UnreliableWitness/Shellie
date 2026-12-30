import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activityText } from '../../shared/brainShare';
import { GitClient } from '../services/GitClient';
import { brainActivity, forgetBrainActivity } from './activity';
import {
  AZURE_MESSAGE,
  SERVICES_ANSWERED_MESSAGE,
  DECISION_KEPT_MESSAGE,
  INDEX_MESSAGE,
  JOIN_MESSAGE,
  LINK_ANSWERED_MESSAGE,
  LINK_REMOVED_MESSAGE,
  LINKS_ASKED_MESSAGE,
  LINKS_ENDED_MESSAGE,
  LINKS_TAKEN_BACK_MESSAGE,
  LINKS_NOTED_MESSAGE,
  MERGE_MESSAGE,
  SHARE_MESSAGE,
  WAY_ADDED_MESSAGE,
  WAY_CHANGED_MESSAGE,
  WAY_SET_MESSAGE,
  WAYS_LEARNED_MESSAGE,
  WAYS_USED_MESSAGE,
} from './brainCommits';
import { scaffoldBrain } from './scaffold';
import { OUTSIDE_EDIT_MESSAGE } from './scrub';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

describe('brainActivity', () => {
  const git = new GitClient();
  let root: string;
  let dir: string;

  beforeEach(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-activity-')),
    );
    dir = path.join(root, 'brain');
    await scaffoldBrain(git, dir, 'Acme');
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  let tick = 0;
  /** Writes the files and commits them as a person; each commit a minute after the last, so the order is fixed. */
  const commit = async (
    message: string,
    files: Record<string, string>,
    by: { name: string; email: string } = {
      name: 'Dries',
      email: 'me@install.shellie',
    },
  ) => {
    for (const [rel, text] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
      await fs.writeFile(path.join(dir, rel), text);
    }
    await git.run(dir, ['add', '-A']);
    const date = new Date(Date.UTC(2026, 10, 27, 9, tick++)).toISOString();
    await git.run(
      dir,
      [
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        message,
        `--author=${by.name} <${by.email}>`,
      ],
      { env: { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } },
    );
  };
  const anna = { name: 'Anna', email: 'her@install.shellie' };
  const lines = async (installId: string | null = 'me') =>
    (await brainActivity(git, dir, { installId })).map(
      (e) =>
        `${e.me ? 'You' : e.who} ${activityText(e)}${e.pages.length ? ` [${e.pages.map((p) => `${p.added ? '+' : ''}${p.path}`).join(' ')}]` : ''}`,
    );

  it('shows a link batch as a change to its pages, never as a hand edit; the pass’s record alone is housekeeping', async () => {
    await commit(LINKS_ASKED_MESSAGE, { 'brain/page-links.json': '{}' });
    await commit(LINKS_NOTED_MESSAGE, {
      'wiki/orders.md':
        '---\nlivesInRepository: [wiki/shellie-repo-api.md]\n---\n# Orders\n',
      'brain/page-links.json': '{"answered":[]}',
    });
    const got = await lines();
    expect(got).toHaveLength(2);
    expect(got[0]).toBe(
      `You ${activityText({ kind: 'changed', subject: null } as never)} [+wiki/orders.md]`,
    );
  });

  it('words what happened to the ways of working', async () => {
    const page = 'wiki/way-ask.md';
    await commit(WAY_ADDED_MESSAGE, { [page]: 'a\n' });
    await commit(WAYS_LEARNED_MESSAGE, { 'sources/ways/x.json': '{}\n' });
    await commit(WAY_SET_MESSAGE, { [page]: 'b\n' });
    await commit(WAY_CHANGED_MESSAGE, { [page]: 'c\n' });
    await commit(WAYS_USED_MESSAGE, { 'sources/way-uses/x.json': '{}\n' });
    expect((await lines()).slice(0, 5)).toEqual([
      'You recorded how work went',
      `You changed a way [${page}]`,
      `You pinned or removed a way [${page}]`,
      'You learned ways of working',
      `You added a way of working [+${page}]`,
    ]);
  });

  it('tells of a decision a person put in the brain', async () => {
    const page = 'wiki/decision-2026-12-28-orders.md';
    await commit(DECISION_KEPT_MESSAGE, { [page]: 'a\n' });
    expect((await lines())[0]).toBe(`You kept a decision [+${page}]`);
  });

  it('shows Undo, Remove and an answer on a page as a change to it', async () => {
    let i = 0;
    for (const m of [
      LINKS_TAKEN_BACK_MESSAGE,
      LINK_REMOVED_MESSAGE,
      LINK_ANSWERED_MESSAGE,
    ])
      await commit(m, { 'wiki/orders.md': `# Orders ${i++}\n` });
    await commit(LINKS_ENDED_MESSAGE, { 'brain/page-links.json': '{}' });
    const changed = `You ${activityText({ kind: 'changed', subject: null } as never)}`;
    expect((await lines()).slice(0, 4)).toEqual([
      `${changed} [wiki/orders.md]`,
      `${changed} [wiki/orders.md]`,
      `${changed} [+wiki/orders.md]`,
      'Shellie started the brain',
    ]);
  });

  it('tells who added, captured and wrote what, newest first, without the housekeeping', async () => {
    await commit(SHARE_MESSAGE, { 'brain/origin.json': '{}' });
    await commit(JOIN_MESSAGE, { 'brain/members.json': '[]' }, anna);
    await commit(
      'Brain: add source plan.md',
      { 'sources/plan.md': 'plan' },
      anna,
    );
    await commit(
      'Brain: capture sources/plan.md',
      { 'wiki/plan.md': '# Plan', 'wiki/index.md': '# Index', 'log.md': 'x' },
      anna,
    );
    await commit(INDEX_MESSAGE, { 'wiki/index.md': '# Index 2' }, anna);
    await commit(MERGE_MESSAGE, { 'brain/state.json': '{"a":1}' });
    await commit('Brain: lint', { 'brain/state.json': '{"a":2}' });
    await commit(OUTSIDE_EDIT_MESSAGE, { 'wiki/plan.md': '# Plan, edited' });
    await commit('Brain: write reads/onboarding.md', {
      'reads/onboarding.md': '# Onboarding',
    });
    await commit('Brain: remove source plan.md', {}, anna);

    expect(await lines()).toEqual([
      'Anna removed plan.md',
      'You wrote the long read onboarding.md [+reads/onboarding.md]',
      'You edited pages by hand [wiki/plan.md]',
      'Anna turned plan.md into pages [+wiki/plan.md]',
      'Anna added plan.md',
      'Anna joined the brain',
      'You shared the brain',
      // The scaffold's own commit; a shared brain's history starts at the share, so it is only seen in a local one.
      'Shellie started the brain',
    ]);
  });

  it('shows who changed a bot, and not who takes bot work', async () => {
    await commit('Brain: bot triage', { 'bots/triage.md': 'job' }, anna);
    await commit('Brain: bot runners', { 'brain/bots.json': '{}' }, anna);
    expect((await lines())[0]).toBe('Anna changed the triage bot');
    await commit('Brain: bot triage removed', { 'bots/triage.md': '' }, anna);
    expect((await lines())[0]).toBe('Anna removed the triage bot');
  });

  it('shows who accepted and who declined what the Brain keeper proposed, and not its record', async () => {
    await commit(
      'Brain: bot keeper, wiki/late-orders.md from #7',
      { 'wiki/late-orders.md': '# Late orders', 'brain/keeper.json': '{}' },
      anna,
    );
    expect((await lines())[0]).toBe(
      'Anna accepted the Brain keeper’s change to late orders, from #7 [+wiki/late-orders.md]',
    );
    await commit('Brain: bot keeper record', { 'brain/keeper.json': '{ }' });
    await commit(
      'Brain: keeper declined, wiki/late-orders.md from #8',
      { 'brain/keeper.json': '{  }' },
      anna,
    );
    expect((await lines()).slice(0, 2)).toEqual([
      'Anna declined the Brain keeper’s change to late orders, from #8',
      'Anna accepted the Brain keeper’s change to late orders, from #7 [+wiki/late-orders.md]',
    ]);
  });

  it('a tidy and its take back are told; the tidy record is housekeeping', async () => {
    await commit('Brain: tidy', { 'wiki/a.md': '---\ntitle: A\n---\n# A' });
    await commit('Brain: tidy record', { 'brain/tidy.json': '{}' });
    await commit('Brain: tidy taken back', { 'wiki/a.md': '# A' }, anna);
    // A tidy that changed no page has nothing to tell, and nothing to take back.
    await commit('Brain: tidy', { 'log.md': '# Log\n- tidy' });
    const [back, tidy, ...rest] = await brainActivity(git, dir, {
      installId: 'me',
    });
    expect([back.kind, tidy.kind]).toEqual(['tookback', 'fixed']);
    expect(rest.every((e) => e.kind !== 'changed')).toBe(true);
    expect((await lines()).slice(0, 2)).toEqual([
      'Anna took a tidy back [wiki/a.md]',
      'You fixed small things in the wiki [+wiki/a.md]',
    ]);
  });

  it('tells the ontology in words: proposed, accepted, tagged, dismissed, asked again, taken back; its record is housekeeping', async () => {
    // In the app History showed none of them, though two batches had changed 21 pages.
    await commit('Brain: ontology proposal', {
      'brain/ontology-proposal.json': '{}',
    });
    await commit('Brain: ontology accepted', {
      'ontology/acme.yaml': 'module: acme',
    });
    await commit('Brain: ontology record', { 'brain/ontology.json': '{}' });
    await commit('Brain: ontology apply (15 pages)', {
      'wiki/a.md': '---\ntitle: A\ntype: meeting\n---\n# A',
    });
    await commit('Brain: ontology apply (1 page)', {
      'wiki/b.md': '---\ntitle: B\n---\n# B',
    });
    await commit('Brain: ontology taken back', { 'wiki/a.md': '# A' }, anna);
    await commit('Brain: ontology asked again', {
      'brain/ontology-proposal.json': '{"a":1}',
    });
    await commit('Brain: ontology dismissed', {
      'brain/ontology-proposal.json': '{"b":1}',
    });
    expect((await lines()).slice(0, 7)).toEqual([
      'You dismissed the ontology proposal',
      'You asked for another ontology proposal',
      'Anna took the ontology back [wiki/a.md]',
      'You tagged 1 page against the ontology [+wiki/b.md]',
      'You tagged 15 pages against the ontology [+wiki/a.md]',
      'You accepted the ontology',
      'You proposed an ontology for the brain',
    ]);
  });

  it('counts every commit of a local brain as this person', async () => {
    await commit('Brain: add source a.md', { 'sources/a.md': 'a' }, anna);
    expect((await lines(null))[0]).toBe('You added a.md');
  });

  it('names at most six pages and counts the rest', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 9; i++) files[`wiki/p${i}.md`] = `# ${i}`;
    await commit('Brain: capture sources/big.md', files, anna);
    const [e] = await brainActivity(git, dir, { installId: 'me' });
    expect(e.pages).toHaveLength(6);
    expect(e.morePages).toBe(3);
  });

  describe('an Azure read', () => {
    const overview = (at: string) =>
      `# Azure: Prod\n\nRead on ${at}\n\n## Resources\n\nNo resources.\n`;

    it('says that a person said which repositories services come from', async () => {
      await commit(SERVICES_ANSWERED_MESSAGE, {
        'wiki/shellie-service-shop.md': '# shop',
      });
      const [entry] = await brainActivity(git, dir, { installId: 'me' });
      expect(activityText(entry)).toContain(
        'said which repositories services come from',
      );
    });

    it('is its own kind, with what changed in plain words from its commit body', async () => {
      await commit(`${AZURE_MESSAGE}\n\nProd: 1 new resource`, {
        'sources/azure/prod/overview.md': overview('2026-12-10 09:00 UTC'),
        'sources/azure/prod/containerapps-ca-a.md': 'a',
      });
      await commit(
        `${AZURE_MESSAGE}\n\nProd: 1 new resource\nProd: sign-in turned off on ca-a`,
        {
          'sources/azure/prod/overview.md': overview('2026-12-11 09:00 UTC'),
          'sources/azure/prod/containerapps-ca-a.md': 'a, off',
          'sources/azure/prod/containerapps-ca-b.md': 'b',
          'wiki/azure.md': '# Azure',
        },
      );
      await commit(AZURE_MESSAGE, {
        'sources/azure/prod/overview.md': overview('2026-12-12 09:00 UTC'),
      });
      const run = vi.spyOn(git, 'run');
      const entries = await brainActivity(git, dir, { installId: 'me' });
      expect(
        entries
          .slice(0, 3)
          .map((e) => [e.kind, activityText(e), e.lines, e.pages]),
      ).toEqual([
        ['azure', 'checked Azure, nothing changed', [], []],
        [
          'azure',
          'read Azure',
          ['Prod: 1 new resource', 'Prod: sign-in turned off on ca-a'],
          // The --name-status lines after the body are still read as files.
          [{ path: 'wiki/azure.md', added: true }],
        ],
        ['azure', 'read Azure', ['Prod: 1 new resource'], []],
      ]);
      // Only the log: no commit is shown again.
      expect(run.mock.calls.some(([, args]) => args.includes('show'))).toBe(
        false,
      );
      run.mockRestore();
    });

    it('says only "read Azure" for a read with no body that changed a resource (made before reads wrote one)', async () => {
      await commit(AZURE_MESSAGE, {
        'sources/azure/prod/overview.md': overview('2026-12-10 09:00 UTC'),
        'sources/azure/prod/containerapps-ca-a.md': 'a',
      });
      const [e] = await brainActivity(git, dir, { installId: 'me' });
      expect(e.kind).toBe('azure');
      expect(e.lines).toBeUndefined();
      expect(activityText(e)).toBe('read Azure');
    });
  });

  it('reads the log again only when HEAD moved or the person reading changed', async () => {
    await commit('Brain: add source a.md', { 'sources/a.md': 'a' }, anna);
    const run = vi.spyOn(git, 'run');
    const logs = () =>
      run.mock.calls.filter(([, args]) => args.includes('log')).length;
    const first = await brainActivity(git, dir, { installId: 'her' });
    const again = await brainActivity(git, dir, { installId: 'her' });
    expect(logs()).toBe(1);
    expect(again).toEqual(first);
    // What a caller does to its list does not reach the kept one.
    again.pop();
    expect(await brainActivity(git, dir, { installId: 'her' })).toEqual(first);
    expect(logs()).toBe(1);

    expect((await lines('me'))[0]).toBe('Anna added a.md');
    expect((await lines(null))[0]).toBe('You added a.md');
    expect(logs()).toBe(3);

    await commit('Brain: add source b.md', { 'sources/b.md': 'b' }, anna);
    expect((await lines(null))[0]).toBe('You added b.md');
    expect(logs()).toBe(4);

    forgetBrainActivity(dir);
    await lines(null);
    expect(logs()).toBe(5);
    run.mockRestore();
  });

  describe('after a new commit', () => {
    const logCalls = (run: { mock: { calls: unknown[][] } }) =>
      run.mock.calls
        .map(([, args]) => args as string[])
        .filter((args) => args.includes('log'));
    const fresh = async () => {
      forgetBrainActivity(dir);
      return brainActivity(git, dir, { installId: 'me' });
    };

    it('reads only the new commits, and gives what a full read gives', async () => {
      for (let i = 0; i < 4; i++)
        await commit(`Brain: add source s${i}.md`, {
          [`sources/s${i}.md`]: 'x',
        });
      await brainActivity(git, dir, { installId: 'me' });
      const old = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
      await commit(WAY_ADDED_MESSAGE, { 'wiki/way-ask.md': 'a\n' }, anna);
      const head = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
      const run = vi.spyOn(git, 'run');
      const got = await brainActivity(git, dir, { installId: 'me' });
      const logs = logCalls(run);
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain(`${old}...${head}`);
      run.mockRestore();
      expect(got[0].kind).toBe('wayAdded');
      expect(got).toEqual(await fresh());
    });

    it('cuts the list to its limit', async () => {
      for (let i = 0; i < 3; i++)
        await commit(`Brain: add source s${i}.md`, {
          [`sources/s${i}.md`]: 'x',
        });
      await brainActivity(git, dir, { installId: 'me', limit: 2 });
      await commit('Brain: add source t.md', { 'sources/t.md': 'x' });
      const got = await brainActivity(git, dir, { installId: 'me', limit: 2 });
      expect(got.map((e) => e.subject)).toEqual(['t.md', 's2.md']);
    });

    it('reads the whole log again when the history was rewritten', async () => {
      await commit('Brain: add source a.md', { 'sources/a.md': 'a' });
      await commit('Brain: add source b.md', { 'sources/b.md': 'b' });
      await brainActivity(git, dir, { installId: 'me' });
      await git.run(dir, ['reset', '-q', '--hard', 'HEAD~1']);
      await commit('Brain: add source c.md', { 'sources/c.md': 'c' });
      const run = vi.spyOn(git, 'run');
      const got = await brainActivity(git, dir, { installId: 'me' });
      const logs = logCalls(run);
      // What is new, which tells that a commit went, and then all of it.
      expect(logs).toHaveLength(2);
      expect(logs[1]).toContain('600');
      run.mockRestore();
      expect(got.map((e) => e.subject).slice(0, 2)).toEqual(['c.md', 'a.md']);
      expect(got).toEqual(await fresh());
    });

    it('reads the whole log again when a merge brought in older commits, so the dates stay in order', async () => {
      await commit('Brain: add source base.md', { 'sources/base.md': 'b' });
      await git.run(dir, ['checkout', '-q', '-b', 'other']);
      await commit('Brain: add source remote1.md', {
        'sources/remote1.md': 'r',
      });
      await git.run(dir, ['checkout', '-q', '-']);
      await commit('Brain: add source local1.md', { 'sources/local1.md': 'l' });
      await brainActivity(git, dir, { installId: 'me' });
      const date = new Date(Date.UTC(2026, 10, 27, 12)).toISOString();
      await git.run(dir, ['merge', '-q', '--no-ff', '--no-edit', 'other'], {
        env: { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      });
      const got = await brainActivity(git, dir, { installId: 'me' });
      expect(got.slice(0, 3).map((e) => e.subject)).toEqual([
        'local1.md',
        'remote1.md',
        'base.md',
      ]);
      expect(got).toEqual(await fresh());
    });

    it('leaves the list as it was for a housekeeping commit', async () => {
      await commit('Brain: add source a.md', { 'sources/a.md': 'a' });
      const before = await brainActivity(git, dir, { installId: 'me' });
      await commit(INDEX_MESSAGE, { 'wiki/index.md': '# Index\n' });
      expect(await brainActivity(git, dir, { installId: 'me' })).toEqual(
        before,
      );
    });
  });
});
