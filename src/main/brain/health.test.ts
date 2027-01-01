import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CostRecord } from '../../shared/ledger';
import { GitClient } from '../services/GitClient';
import {
  brainCostSince,
  brainHealth,
  ownFindings,
  ledgerToday,
  outsideEdits,
} from './health';
import { applyTemplates, scaffoldBrain } from './scaffold';
import {
  LINK_ANSWERED_MESSAGE,
  LINK_REMOVED_MESSAGE,
  LINKS_NOTED_MESSAGE,
  LINKS_TAKEN_BACK_MESSAGE,
} from './brainCommits';
import { loadOntology, typeOfPage } from './ontology/modules';
import { validateOntology } from './ontology/validate';
import { readPages } from './pages';
import { addSource } from './sources';
import { updateConflicts } from './conflicts';
import { writeState } from './state';
import { updateTidy } from './tidy';
import { findingKey } from '../../shared/brain';

describe('brainHealth', () => {
  const git = new GitClient();
  let root: string;
  let dir: string;

  beforeEach(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-health-')),
    );
    dir = path.join(root, 'brain');
    await scaffoldBrain(git, dir, 'Acme');
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  const write = async (rel: string, text: string) => {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), text);
  };
  const commit = async (message: string) => {
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-m', message]);
  };
  const today = { tokens: 1200, costEur: 0.5 };

  it("gives an existing brain no new finding once Shellie's project module comes, and its own relations still work", async () => {
    // A v19 brain: no project module yet, its own `dependsOn`, and pages using `dependsOn`, `calls` and `role`.
    const managed = [
      'ontology/shellie-project.yaml',
      'ontology/shellie-running.yaml',
    ];
    for (const m of managed) await fs.rm(path.join(dir, m));
    await write(
      'ontology/acme.yaml',
      'module: acme\nversion: 1\nrelations:\n  dependsOn: { from: [component], to: [component], cardinality: many }\n',
    );
    const page = (name: string, extra: string) =>
      `---\ntitle: ${name}\nsummary: The ${name} part.\nsources: []\nlast_updated: 2026-12-20\nconfidence: medium\n${extra}---\n# ${name}\n\nThe ${name} part.\n`;
    await write(
      'wiki/component-a.md',
      page(
        'A',
        'dependsOn: [wiki/component-b.md]\ncalls: [wiki/component-b.md]\nrole: anything\n',
      ),
    );
    await write('wiki/component-b.md', page('B', ''));
    await commit('Brain: v19 brain with its own module');
    const before = (await brainHealth(dir, git, today, false)).ontology;

    await applyTemplates(git, dir, 'Acme', managed);

    expect((await brainHealth(dir, git, today, false)).ontology).toEqual(
      before,
    );
    expect(before).toEqual([]);
    const { ontology, problems } = await loadOntology(dir);
    expect(problems).toEqual([]);
    expect(ontology.relations.dependsOn.module).toBe('acme');
    const check = validateOntology(ontology, problems, await readPages(dir));
    expect(check.edges).toContainEqual({
      relation: 'dependsOn',
      from: 'wiki/component-a.md',
      to: 'wiki/component-b.md',
    });
  });

  it("does not take an older project.md or repo-*.md without type: as Shellie's kinds", async () => {
    const managed = [
      'ontology/shellie-project.yaml',
      'ontology/shellie-running.yaml',
    ];
    for (const m of managed) await fs.rm(path.join(dir, m));
    const page = (name: string, extra: string) =>
      `---\ntitle: ${name}\nsummary: About ${name}.\nsources: []\nlast_updated: 2026-12-20\nconfidence: medium\n${extra}---\n# ${name}\n\nAbout ${name}.\n`;
    await write('wiki/project.md', page('Project', 'tracker: our own\n'));
    await write('wiki/repo-notes.md', page('Repo notes', 'role: anything\n'));
    await commit("Brain: v19 brain with pages named like Shellie's");
    const before = (await brainHealth(dir, git, today, false)).ontology;

    await applyTemplates(git, dir, 'Acme', managed);

    expect((await brainHealth(dir, git, today, false)).ontology).toEqual(
      before,
    );
    const { ontology } = await loadOntology(dir);
    for (const path of ['wiki/project.md', 'wiki/repo-notes.md'])
      expect(typeOfPage(ontology, { path, type: null })).toBeNull();
    const check = validateOntology(ontology, [], await readPages(dir));
    expect(check.counts.shellieProject?.count ?? 0).toBe(0);
    expect(check.counts.shellieRepository?.count ?? 0).toBe(0);
  });

  it("gives a brain with its own project and repository kinds the same Health after Shellie's module comes", async () => {
    const managed = [
      'ontology/shellie-project.yaml',
      'ontology/shellie-running.yaml',
    ];
    for (const m of managed) await fs.rm(path.join(dir, m));
    await write(
      'ontology/acme.yaml',
      'module: acme\nversion: 1\ntypes:\n  project: { kind: page, description: A customer project., file: project-*, fields: { status: { values: [open, closed] } } }\n  repository: { kind: page, description: A repository., file: repo-* }\nrelations:\n  partOf: { from: [repository], to: [project], cardinality: one }\n',
    );
    const page = (name: string, extra: string) =>
      `---\ntitle: ${name}\nsummary: About ${name}.\nsources: []\nlast_updated: 2026-12-20\nconfidence: medium\n${extra}---\n# ${name}\n\nAbout ${name}.\n`;
    await write('wiki/project-alpha.md', page('Alpha', 'status: open\n'));
    await write('wiki/project-beta.md', page('Beta', 'status: unknown\n'));
    await write(
      'wiki/repo-api.md',
      page('API', 'partOf: wiki/project-alpha.md\n'),
    );
    await commit('Brain: v19 brain with its own project kinds');
    const before = await brainHealth(dir, git, today, false);

    await applyTemplates(git, dir, 'Acme', managed);

    const after = await brainHealth(dir, git, today, false);
    const found = (h: typeof before) =>
      h.ontology.map(({ page, detail }) => ({ page, detail }));
    expect(found(after)).toEqual(found(before));
    // The brain's own finding (beta's status) is there both times: its kinds are still checked.
    expect(before.ontology).toHaveLength(1);
    const { ontology, problems } = await loadOntology(dir);
    expect(problems).toEqual([]);
    expect(ontology.types.project.module).toBe('acme');
    expect(ontology.types.repository.module).toBe('acme');
    expect(typeOfPage(ontology, { path: 'wiki/repo-api.md', type: null })).toBe(
      'repository',
    );
  });

  it('reports a fresh brain as clean', async () => {
    const h = await brainHealth(dir, git, today, false);
    expect(h.ontology).toEqual([]);
    expect(h).toMatchObject({
      uncaptured: 0,
      mirrorPages: 0,
      outsideEdits: [],
      queuePaused: null,
      tokensToday: 1200,
      costEurToday: 0.5,
    });
    expect(h.state).not.toBeNull();
    expect(h.stateError).toBeNull();
  });

  it('checks the project and repository pages against the connection, one finding per fault', async () => {
    const page = (extra: string) =>
      `---\ntitle: T\nsummary: S.\n${extra}sources: []\nlast_updated: 2026-12-20\nconfidence: medium\n---\n# T\n\nAbout it.\n`;
    await write(
      'wiki/shellie-project.md',
      page(
        'type: shellieProject\nname: Shop\ntracker:\n  kind: azure-devops\n  organization: contoso\n  project: Shop\n',
      ),
    );
    await write(
      'wiki/shellie-repo-web.md',
      page(
        'type: shellieRepository\naddress: https://github.com/acme/web\nrole: boss\ndefaultBranch: main\ncallsRepository: [wiki/shellie-repo-gone.md]\n',
      ),
    );
    await commit('Brain: project pages');
    const connection = {
      provider: 'azure-devops' as const,
      organizationUrl: 'https://dev.azure.com/fabrikam',
      project: 'Shop',
    };
    const h = await brainHealth(dir, git, today, false, new Date(), [], false, {
      connection,
    });
    expect(h.ontology.map(({ page, detail }) => ({ page, detail }))).toEqual([
      {
        page: 'wiki/shellie-repo-web.md',
        detail: 'Role must be work, reference or sample.',
      },
      {
        page: 'wiki/shellie-repo-web.md',
        detail:
          '"Calls" names the repository gone, which has no page in this brain.',
      },
      {
        page: 'wiki/shellie-project.md',
        detail:
          'This page says the project is contoso/Shop on Azure DevOps, but this brain belongs to fabrikam/Shop on Azure DevOps.',
      },
    ]);
    // Without a connection there is nothing to compare the tracker with.
    expect(
      (await brainHealth(dir, git, today, false)).ontology.map((f) => f.detail),
    ).toEqual([
      'Role must be work, reference or sample.',
      '"Calls" names the repository gone, which has no page in this brain.',
    ]);
  });

  it("never counts Shellie's own pages as something to tidy, and titles their findings by the page's title", async () => {
    await write(
      'wiki/shellie-repo-web.md',
      '---\ntype: shellieRepository\naddress: https://github.com/acme/web\nrole: boss\n---\n',
    );
    await write(
      'wiki/shellie-project.md',
      '---\ntitle: Shop\nsummary: S.\ntype: shellieProject\nname: Shop\n---\n# Shop\n',
    );
    await commit('Brain: project pages');
    const h = await brainHealth(dir, git, today, false);
    const onShellie = (f: { page: string }) =>
      f.page.startsWith('wiki/shellie-');
    expect(h.tidy.fixable.some(onShellie)).toBe(false);
    expect(h.tidy.setAside.some(onShellie)).toBe(false);
    expect(h.findings.some(onShellie)).toBe(false);
    const titles = new Map(h.ontology.map((f) => [f.page, f.title]));
    expect(titles.get('wiki/shellie-repo-web.md')).toBe('A repository page');
    expect(titles.get('wiki/shellie-project.md')).toBe('The project page');
  });

  it('counts uncaptured sources and mirror pages', async () => {
    const a = await addSource(git, dir, { text: 'a', title: 'A' }, 'note');
    await addSource(git, dir, { text: 'b', title: 'B' }, 'note');
    await write(
      'sources/wiki/Page.md',
      '---\ntitle: Page\nsource_url: https://x\ningested_at: 2026-11-03T09:00:00.000Z\ncontent_type: wiki-page\nsha256: x\n---\n\nPage\n',
    );
    await commit('Brain: refresh wiki mirror (+1 ~0 -0)');
    if (!a.ok) throw new Error('add failed');
    await writeState(dir, (s) => ({
      ...s,
      captured: { [a.path]: { at: 't', sessionId: null } },
    }));
    const h = await brainHealth(dir, git, today, true);
    expect(h.uncaptured).toBe(1);
    expect(h.mirrorPages).toBe(1);
    expect(h.queuePaused).toBe('cap');
  });

  it('never counts or lists a file under sources/azure/ as not captured', async () => {
    // A file there that looks like a source (written by hand): still Shellie's read of Azure, never captured.
    await write(
      'sources/azure/prod/notes.md',
      '---\ntitle: Notes\nsource_url: notes\ningested_at: 2026-11-03T09:00:00.000Z\ncontent_type: note\nsha256: x\n---\n\nNotes\n',
    );
    await write('sources/azure/prod/overview.md', '# Azure: prod\n');
    await commit('Brain: Azure read');
    const h = await brainHealth(dir, git, today, false);
    expect(h.uncaptured).toBe(0);
    expect(h.findings.some((f) => f.kind === 'uncaptured')).toBe(false);
  });

  it('a small finding on a way of working is set aside: no tidy may change the page', async () => {
    await write(
      'wiki/way-ask.md',
      '---\ntitle: Ask\ntype: shellieWay\n---\nAsk.\n',
    );
    await write('wiki/way-of-working.md', '---\ntitle: Ours\n---\nOurs.\n');
    await commit('Brain: ways learned');
    const { tidy } = await brainHealth(dir, git, today, false);
    expect(tidy.fixable.map((f) => f.page)).not.toContain('wiki/way-ask.md');
    // A brain's own page with such a name is tidied as any other.
    expect(tidy.fixable.map((f) => f.page)).toContain('wiki/way-of-working.md');
    expect(tidy.setAside.map((f) => f.page)).toEqual(['wiki/way-ask.md']);
  });

  it.each(['sources/ways/', 'sources/way-uses/'])(
    'never counts or lists a file under %s as not captured',
    async (own) => {
      await write(`${own}item-1-aaaaaaaa.json`, '{"format":1}\n');
      await write(
        `${own}notes.md`,
        '---\ntitle: Notes\nsource_url: notes\ningested_at: 2026-11-03T09:00:00.000Z\ncontent_type: note\nsha256: x\n---\n\nNotes\n',
      );
      await commit('Brain: ways learned');
      const h = await brainHealth(dir, git, today, false);
      expect(h.uncaptured).toBe(0);
      expect(h.findings.some((f) => f.kind === 'uncaptured')).toBe(false);
    },
  );

  it('a raised conflict shows in Health findings, once, until settled', async () => {
    const at = '2026-11-10T08:00:00.000Z';
    const conflict = {
      id: 'r1',
      question: 'q',
      claims: {
        a: { page: 'wiki/a.md', quote: 'x' },
        b: { page: 'wiki/b.md', quote: 'y' },
      },
    };
    const finding = {
      kind: 'contradiction' as const,
      page: 'wiki/a.md',
      detail: 'raised',
      at,
      conflict,
    };
    await updateConflicts(dir, () => ({
      version: 1,
      conflicts: { r1: { raised: { finding, by: 'dream', at } } },
    }));
    const only = (h: Awaited<ReturnType<typeof brainHealth>>) =>
      h.findings.filter((f) => f.kind === 'contradiction');
    expect(only(await brainHealth(dir, git, today, false))).toHaveLength(1);
    // Lint wrote the same id: shown once.
    await writeState(dir, (s) => ({ ...s, findings: [finding] }));
    expect(only(await brainHealth(dir, git, today, false))).toHaveLength(1);
  });

  it('leaves out conflicts that are parked or settled, and counts a pending answer as in flight', async () => {
    const at = '2026-11-10T08:00:00.000Z';
    const c = (id: string) => ({
      id,
      question: 'q',
      claims: {
        a: { page: 'wiki/a.md', quote: 'x' },
        b: { page: 'wiki/b.md', quote: 'y' },
      },
    });
    await writeState(dir, (s) => ({
      ...s,
      findings: [
        {
          kind: 'contradiction',
          page: 'wiki/a.md',
          detail: 'open',
          at,
          conflict: c('open'),
        },
        {
          kind: 'contradiction',
          page: 'wiki/a.md',
          detail: 'parked',
          at,
          conflict: c('parked'),
        },
        {
          kind: 'scope-change',
          page: 'wiki/s.md',
          detail: 'settled',
          at,
          conflict: c('settled'),
        },
      ],
    }));
    const r = await addSource(
      git,
      dir,
      { text: 'Yes', title: 'Answer' },
      'note',
    );
    if (!r.ok) throw new Error(r.message);
    const decision = {
      id: 'settled',
      kind: 'scope-change' as const,
      page: 'wiki/s.md',
      question: 'q',
      detail: 'settled',
      claims: null,
      choice: 'accept' as const,
      text: null,
      why: null,
      answer: r.path,
    };
    await updateConflicts(dir, () => ({
      version: 1,
      conflicts: {
        parked: { parked: { question: 'q', at } },
        settled: {
          settled: { at, status: 'pending', decision, page: null, error: null },
        },
      },
    }));
    const h = await brainHealth(dir, git, today, false);
    expect(
      h.findings
        .filter((f) => f.kind === 'contradiction' || f.kind === 'scope-change')
        .map((f) => f.detail),
    ).toEqual(['open']);
    expect(h.uncaptured).toBe(0);
    expect(h.findings.some((f) => f.kind === 'uncaptured')).toBe(false);
  });

  it('says the queue waits for Update skills when it is held', async () => {
    expect((await brainHealth(dir, git, today, false)).queueHeld).toBeNull();
    const h = await brainHealth(dir, git, today, false, undefined, [], true);
    expect(h.queueHeld).toBe('Update skills to run on OpenCode');
  });

  it('lists wiki files edited outside a Brain: commit since the last sync, and uncommitted ones', async () => {
    await write('wiki/old.md', 'old\n');
    await commit('hand edit before');
    await write('wiki/kept.md', 'kept\n');
    await commit('Brain: sync');
    await write('wiki/a.md', 'a\n');
    await write('wiki/sub/b.md', 'b\n');
    await commit('Fix a typo');
    // A capture after an outside edit does not hide it.
    await write('wiki/captured.md', 'by the agent\n');
    await commit('Brain: capture sources/x.md');
    await write('wiki/c.md', 'c\n');
    await write('wiki/kept.md', 'kept, edited\n');
    await write('notes.md', 'outside wiki\n');
    const h = await brainHealth(dir, git, today, false);
    expect(h.outsideEdits.sort()).toEqual([
      'wiki/a.md',
      'wiki/c.md',
      'wiki/kept.md',
      'wiki/sub/b.md',
    ]);
  });

  it('stops at a /sync that changed no page', async () => {
    await write('wiki/a.md', 'a\n');
    await commit('Edited outside a capture');
    // The sync found nothing to change in wiki/: only its record moved.
    await write('log.md', 'synced\n');
    await commit('Brain: sync');
    const h = await brainHealth(dir, git, today, false);
    expect(h.outsideEdits).toEqual([]);
  });

  it('lists an edit after the last sync and not one before it', async () => {
    await write('wiki/before.md', 'before\n');
    await commit('Edited outside a capture');
    await write('log.md', 'synced\n');
    await commit('Brain: sync');
    await write('wiki/after.md', 'after\n');
    await commit('Fix a typo');
    expect(await outsideEdits(dir, git)).toEqual(['wiki/after.md']);
  });

  it('never lists the pages of a link batch or a person’s link answer as outside edits', async () => {
    await write('wiki/a.md', 'a\n');
    await commit('First edit');
    await write('wiki/linked.md', '---\nlivesInRepository: [wiki/r.md]\n---\n');
    await commit(LINKS_NOTED_MESSAGE);
    await write('wiki/removed.md', '---\nlivesInRepository: []\n---\n');
    await commit(LINK_REMOVED_MESSAGE);
    await write(
      'wiki/answered.md',
      '---\nlivesInRepository: [wiki/r.md]\n---\n',
    );
    await commit(LINK_ANSWERED_MESSAGE);
    await write('wiki/back.md', 'back\n');
    await commit(LINKS_TAKEN_BACK_MESSAGE);
    expect(await outsideEdits(dir, git)).toEqual(['wiki/a.md']);
  });

  it('lists every outside wiki edit when there was no sync', async () => {
    await write('wiki/a.md', 'a\n');
    await commit('First edit');
    await write('wiki/captured.md', 'by the agent\n');
    await commit('Brain: capture sources/x.md');
    await write('wiki/b.md', 'b\n');
    await commit('Second edit');
    expect(await outsideEdits(dir, git)).toEqual(['wiki/a.md', 'wiki/b.md']);
  });

  it('does not stop at a commit that names a sync only in its body', async () => {
    await write('wiki/a.md', 'a\n');
    await commit('First edit');
    await write('wiki/b.md', 'b\n');
    await commit('Second edit\n\nBrain: sync was not run yet');
    expect(await outsideEdits(dir, git)).toEqual(['wiki/a.md', 'wiki/b.md']);
  });

  it('never lists the files of every commit without a wiki/ pathspec', async () => {
    await write('wiki/a.md', 'a\n');
    await commit('Edited outside a capture');
    await write('log.md', 'synced\n');
    await commit('Brain: sync');
    const calls: string[][] = [];
    const spy = Object.create(git) as GitClient;
    spy.run = (cwd, args, opts) => {
      calls.push(args);
      return git.run(cwd, args, opts);
    };
    await outsideEdits(dir, spy);
    const logs = calls.filter((a) => a.includes('--name-only'));
    expect(logs.length).toBeGreaterThan(0);
    for (const a of logs) expect(a.slice(-2)).toEqual(['--', 'wiki/']);
  });

  it("merges Shellie's own findings with the lint's, dropping the kinds Shellie computes", async () => {
    const a = await addSource(git, dir, { text: 'a', title: 'A' }, 'note');
    if (!a.ok) throw new Error('add failed');
    await write(
      'wiki/account.md',
      `---\ntitle: Acme\nsummary: Who.\nsources: [${a.path}]\nlast_updated: 2020-01-01\n---\n[gone](missing.md)\n`,
    );
    await write('wiki/thin.md', '# Thin\n');
    const at = '2026-11-02T10:00:00.000Z';
    await writeState(dir, (s) => ({
      ...s,
      findings: [
        { kind: 'orphan', page: 'wiki/x.md', detail: 'old lint', at },
        { kind: 'broken-link', page: 'wiki/x.md', detail: 'old lint', at },
        { kind: 'contradiction', page: 'wiki/account.md', detail: 'dates', at },
        { kind: 'scope-change', page: 'wiki/scope-a.md', detail: 'rate', at },
      ],
    }));
    const now = new Date('2026-11-04T12:00:00Z');
    const h = await brainHealth(dir, git, today, false, now);
    expect(h.pages).toBe(2);
    // What a tidy takes care of is apart: findings holds only what a person acts on.
    expect(h.findings.map((f) => [f.kind, f.page])).toEqual([
      ['uncaptured', a.path],
      ['contradiction', 'wiki/account.md'],
      ['scope-change', 'wiki/scope-a.md'],
    ]);
    expect(h.tidy.fixable.map((f) => [f.kind, f.page])).toEqual([
      ['broken-link', 'wiki/account.md'],
      ['stale', 'wiki/account.md'],
      ['frontmatter', 'wiki/thin.md'],
    ]);
    expect(h.tidy.setAside).toEqual([]);
    expect(h.tidy.last).toBeNull();
    expect(h.findings[0].at).toBe(now.toISOString());
    expect(h.findings[1].at).toBe(at);

    // Two tidies left the thin page as it is: set aside, no longer waiting for one.
    await updateTidy(dir, (t) => ({
      ...t,
      findings: { [findingKey(h.tidy.fixable[2])]: { attempts: 2 } },
    }));
    const later = await brainHealth(dir, git, today, false, now);
    expect(later.tidy.setAside.map((f) => f.page)).toEqual(['wiki/thin.md']);
    expect(later.tidy.fixable.map((f) => f.kind)).toEqual([
      'broken-link',
      'stale',
    ]);
    expect(h.uncaptured).toBe(1);
  });

  it('counts pictures over all sources, with one finding per source with gaps', async () => {
    const fresh = await brainHealth(dir, git, today, false);
    expect(fresh.pictures).toEqual({
      total: 0,
      described: 0,
      skipped: 0,
      missing: 0,
      dropped: 0,
      accepted: 0,
      tiny: 0,
    });
    const a = await addSource(git, dir, { text: 'a', title: 'A' }, 'note');
    if (!a.ok) throw new Error('add failed');
    const assets = a.path.replace(/\.md$/, '-assets');
    await write(`${assets}/slide-1.png`, 'png');
    await write(`${assets}/slide-2.png`, 'png');
    await write(
      'wiki/account.md',
      `---\ntitle: Acme\nsummary: Who.\nsources: [${a.path}]\n---\n![s1](../${assets}/slide-1.png)\n`,
    );
    await write(
      'brain/pictures-dropped.json',
      JSON.stringify({
        [a.path]: {
          dropped: [{ where: 'slide 3', reason: 'r', fix: 'f', accepted: 't' }],
          tiny: 4,
        },
      }),
    );
    const now = new Date('2026-11-07T12:00:00Z');
    const h = await brainHealth(dir, git, today, false, now);
    expect(h.pictures).toEqual({
      total: 3,
      described: 1,
      skipped: 0,
      missing: 1,
      dropped: 0,
      accepted: 1,
      tiny: 4,
    });
    expect(h.findings.filter((f) => f.kind === 'picture')).toEqual([
      {
        kind: 'picture',
        page: a.path,
        detail: '1 picture not interpreted',
        at: now.toISOString(),
      },
    ]);
  });

  it('offers the last tidy of the day for taking back', async () => {
    await write('wiki/bare.md', '# Bare\n');
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', 'Brain: tidy']);
    const head = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    const h = await brainHealth(dir, git, today, false);
    expect(h.tidy.last?.commit).toBe(head);
  });

  it("ownFindings gives Shellie's own findings without the rest of Health", async () => {
    await write('wiki/bare.md', '# Bare\n');
    const found = await ownFindings(dir);
    expect(found.map((f) => [f.kind, f.page, f.detail])).toEqual([
      ['frontmatter', 'wiki/bare.md', 'no frontmatter'],
    ]);
  });

  it('puts ontology findings in their own list, never in findings or the tidy split', async () => {
    await write('ontology/bad.yaml', 'module: [unclosed\n');
    const h = await brainHealth(dir, git, today, false);
    expect(h.ontology.map((f) => [f.kind, f.page])).toEqual([
      ['ontology', 'ontology/bad.yaml'],
    ]);
    expect(h.findings.some((f) => f.kind === 'ontology')).toBe(false);
    expect(
      [...h.tidy.fixable, ...h.tidy.setAside].some(
        (f) => f.kind === 'ontology',
      ),
    ).toBe(false);
  });

  it('counts an ontology that cannot be read as no ontology', async () => {
    await fs.rm(path.join(dir, 'ontology'), { recursive: true, force: true });
    await fs.writeFile(path.join(dir, 'ontology'), 'not a folder');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = await brainHealth(dir, git, today, false);
    expect(h.ontology).toEqual([]);
    expect(h.pages).toBeGreaterThanOrEqual(0);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('reports a broken state file without failing', async () => {
    await write('brain/state.json', '{not json');
    const h = await brainHealth(dir, git, today, false);
    expect(h.state).toBeNull();
    expect(h.stateError).toMatch(/state\.json/);
  });
});

describe('ledgerToday', () => {
  const rec = (over: Partial<CostRecord>): CostRecord =>
    ({
      id: 'r',
      at: '2026-11-03T10:00:00',
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 100,
      cacheWrite5mTokens: 1,
      cacheWrite1hTokens: 2,
      costEur: 0.25,
      attribution: {
        level: 'brain',
        brainId: 'b1',
        organization: 'o',
        project: 'p',
      },
      ...over,
    }) as CostRecord;

  it("sums the brain's euros since a moment, and gives null when the ledger has none", () => {
    const since = new Date('2026-11-03T09:59:00').getTime();
    const b2 = {
      level: 'brain',
      brainId: 'b2',
      organization: 'o',
      project: 'p',
    } as const;
    expect(
      brainCostSince(
        [
          rec({}),
          rec({ id: 'r2', at: '2026-11-03T10:05:00', costEur: 0.5 }),
          rec({ id: 'r3', at: '2026-11-03T09:00:00' }),
          rec({ id: 'r4', attribution: b2 }),
        ],
        'b1',
        since,
      ),
    ).toBe(0.75);
    expect(brainCostSince([rec({ costEur: null })], 'b1', since)).toBeNull();
    expect(brainCostSince([], 'b1', since)).toBeNull();
  });

  it("sums the brain's tokens, without what was read from the cache, and euros of today's local date", () => {
    const now = new Date('2026-11-03T15:00:00');
    const total = ledgerToday(
      [
        rec({}),
        rec({ id: 'r2', costEur: null }),
        rec({ id: 'r3', at: '2026-11-02T23:00:00' }),
        rec({
          id: 'r4',
          attribution: {
            level: 'brain',
            brainId: 'b2',
            organization: 'o',
            project: 'p',
          },
        }),
        rec({ id: 'r5', attribution: { level: 'none' } }),
      ],
      'b1',
      now,
    );
    expect(total).toEqual({ tokens: 36, costEur: 0.25, unpriced: true });
  });
});
