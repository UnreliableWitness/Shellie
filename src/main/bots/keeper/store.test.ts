import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  emptyKeeper,
  mergeKeeper,
  type KeeperProposal,
} from '../../../shared/botKeeper';
import { GitClient } from '../../services/GitClient';
import {
  cleanupTempRepos,
  commitFile,
  git as rawGit,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { withBrainGit } from '../../brain/gitMutex';
import { answerProposal, KeeperUnreadable, noteRun, readKeeper } from './store';

const d = { git: new GitClient(), person: { installId: 'i1', name: 'Anna' } };
const PAGE = '# Orders\n\n## Reordering\n\nReordering copies every line.\n';
const proposal = (over: Partial<KeeperProposal> = {}): KeeperProposal => ({
  id: 'p1',
  itemId: 7,
  itemTitle: 'Reorder',
  prs: [8],
  page: 'wiki/orders.md',
  section: 'Reordering',
  before: 'copies every line',
  after: 'copies only orderable lines',
  why: 'Decided in the item.',
  evidence: [{ kind: 'pr', id: 8 }],
  by: 'Dries',
  at: '2026-12-06T10:00:00.000Z',
  state: 'open',
  answered: null,
  ...over,
});
let brain: string;
const subject = () => rawGit(brain, 'log', '-1', '--format=%s').trim();
const changed = () =>
  rawGit(brain, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n');
const page = () => fs.readFileSync(path.join(brain, 'wiki/orders.md'), 'utf8');
const AT = '2026-12-06T11:00:00.000Z';

beforeEach(() => {
  brain = makeRepo('brain');
  fs.mkdirSync(path.join(brain, 'wiki'));
  fs.mkdirSync(path.join(brain, 'brain'));
  commitFile(brain, 'wiki/orders.md', PAGE);
});
afterEach(() => cleanupTempRepos());

describe('what a keeper run leaves in the brain', () => {
  it('notes the pull requests it read and stores its proposal, in a commit History does not show', async () => {
    expect(await readKeeper(brain)).toEqual(emptyKeeper());
    expect(
      await noteRun(d, brain, {
        itemId: 7,
        prs: [8],
        at: AT,
        proposal: proposal(),
      }),
    ).toBe('stored');
    const file = await readKeeper(brain);
    expect(file.prs).toEqual({ '8': { item: 7, at: AT } });
    expect(file.proposals.map((p) => p.id)).toEqual(['p1']);
    expect(subject()).toBe('Brain: bot keeper record');
    expect(changed()).toEqual(['brain/keeper.json']);
  });

  it('keeps a GitHub project’s pull requests under their repository, sorted after the numbers', async () => {
    await noteRun(d, brain, {
      itemId: 3,
      prs: [8, 8],
      prKeys: ['web#8', 'api#8'],
      at: AT,
      proposal: null,
    });
    await noteRun(d, brain, { itemId: 7, prs: [9], at: AT, proposal: null });
    const file = await readKeeper(brain);
    expect(file.prs).toEqual({
      'web#8': { item: 3, at: AT },
      'api#8': { item: 3, at: AT },
      '9': { item: 7, at: AT },
    });
    // A merge writes them in one order on every computer.
    expect(Object.keys(mergeKeeper(file, emptyKeeper()).prs)).toEqual([
      '9',
      'api#8',
      'web#8',
    ]);
  });

  it('a run without a proposal still notes its pull requests; a first reading is kept', async () => {
    await noteRun(d, brain, { itemId: 7, prs: [8], at: AT, proposal: null });
    expect(
      await noteRun(d, brain, {
        itemId: 9,
        prs: [8, 10],
        at: '2026-12-06T12:00:00.000Z',
        proposal: null,
      }),
    ).toBe('noted');
    expect((await readKeeper(brain)).prs).toEqual({
      '8': { item: 7, at: AT },
      '10': { item: 9, at: '2026-12-06T12:00:00.000Z' },
    });
  });

  it('does not store the same proposal twice', async () => {
    await noteRun(d, brain, {
      itemId: 7,
      prs: [8],
      at: AT,
      proposal: proposal(),
    });
    expect(
      await noteRun(d, brain, {
        itemId: 9,
        prs: [8],
        at: AT,
        proposal: proposal({ id: 'p2', itemId: 9 }),
      }),
    ).toBe('duplicate');
    expect((await readKeeper(brain)).proposals.map((p) => p.id)).toEqual([
      'p1',
    ]);
  });
});

describe('the keeper file and what else happens in the brain', () => {
  it('a file this Shellie cannot read is never written over', async () => {
    commitFile(
      brain,
      'brain/keeper.json',
      '{"format":2,"prs":{},"proposals":[{"new":true}]}',
    );
    await expect(readKeeper(brain)).rejects.toBeInstanceOf(KeeperUnreadable);
    await expect(
      noteRun(d, brain, { itemId: 7, prs: [8], at: AT, proposal: proposal() }),
    ).rejects.toBeInstanceOf(KeeperUnreadable);
    expect(
      fs.readFileSync(path.join(brain, 'brain/keeper.json'), 'utf8'),
    ).toContain('"new":true');
  });

  it('an answer a sync brought while the note waited is kept', async () => {
    await noteRun(d, brain, {
      itemId: 7,
      prs: [8],
      at: AT,
      proposal: proposal(),
    });
    // A sync is in the brain's queue ahead of the note, and brings a colleague's answer.
    const sync = withBrainGit(brain, async () => {
      await new Promise((r) => setTimeout(r, 50));
      const file = JSON.parse(
        fs.readFileSync(path.join(brain, 'brain/keeper.json'), 'utf8'),
      );
      file.proposals[0].state = 'declined';
      file.proposals[0].answered = { by: 'Bram', at: AT };
      commitFile(brain, 'brain/keeper.json', JSON.stringify(file));
    });
    const note = noteRun(d, brain, {
      itemId: 9,
      prs: [10],
      at: AT,
      proposal: null,
    });
    await Promise.all([sync, note]);
    const file = await readKeeper(brain);
    expect(file.proposals[0].state).toBe('declined');
    expect(Object.keys(file.prs)).toEqual(['8', '10']);
  });

  it('a commit that fails leaves the folder as it was', async () => {
    await noteRun(d, brain, {
      itemId: 7,
      prs: [8],
      at: AT,
      proposal: proposal(),
    });
    const before = fs.readFileSync(
      path.join(brain, 'brain/keeper.json'),
      'utf8',
    );
    const failing = {
      ...d,
      git: {
        run: (cwd: string, args: string[]) =>
          args.includes('commit')
            ? Promise.reject(new Error('no commit today'))
            : d.git.run(cwd, args),
      } as typeof d.git,
    };
    await expect(
      answerProposal(failing, brain, { id: 'p1', accept: true, at: AT }),
    ).rejects.toThrow('no commit today');
    expect(page()).toBe(PAGE);
    expect(fs.readFileSync(path.join(brain, 'brain/keeper.json'), 'utf8')).toBe(
      before,
    );
    expect(rawGit(brain, 'status', '--porcelain').trim()).toBe('');
  });
});

describe('answering a proposal', () => {
  beforeEach(async () => {
    await noteRun(d, brain, {
      itemId: 7,
      prs: [8],
      at: AT,
      proposal: proposal(),
    });
  });

  it('accepting changes the page and notes who, in one commit', async () => {
    expect(
      await answerProposal(d, brain, { id: 'p1', accept: true, at: AT }),
    ).toBe('ok');
    expect(page()).toBe(
      PAGE.replace('copies every line', 'copies only orderable lines'),
    );
    expect((await readKeeper(brain)).proposals[0]).toMatchObject({
      state: 'accepted',
      answered: { by: 'Anna', at: AT },
    });
    expect(subject()).toBe('Brain: bot keeper, wiki/orders.md from #7');
    expect(changed().sort()).toEqual(['brain/keeper.json', 'wiki/orders.md']);
    // The first answer stands.
    expect(
      await answerProposal(d, brain, { id: 'p1', accept: false, at: AT }),
    ).toBe('answered');
  });

  it('accepts the text the colleague edited first', async () => {
    await answerProposal(d, brain, {
      id: 'p1',
      accept: true,
      at: AT,
      after: 'copies what can still be ordered',
    });
    expect(page()).toContain('Reordering copies what can still be ordered.');
    expect((await readKeeper(brain)).proposals[0].after).toBe(
      'copies what can still be ordered',
    );
  });

  it('does not apply a change the page has moved away from, and leaves it open', async () => {
    commitFile(
      brain,
      'wiki/orders.md',
      PAGE.replace('every line', 'most lines'),
    );
    expect(
      await answerProposal(d, brain, { id: 'p1', accept: true, at: AT }),
    ).toBe('stale');
    expect(page()).toContain('most lines');
    expect((await readKeeper(brain)).proposals[0].state).toBe('open');
  });

  it("never applies a change to one of Shellie's pages, by its type or by an edit that gives it the type", async () => {
    commitFile(
      brain,
      'wiki/orders.md',
      PAGE.replace('# Orders', '---\ntype: shellieRepository\n---\n# Orders'),
    );
    const before = page();
    await expect(
      answerProposal(d, brain, { id: 'p1', accept: true, at: AT }),
    ).rejects.toThrow("This page is Shellie's own.");
    expect(page()).toBe(before);
    expect((await readKeeper(brain)).proposals[0].state).toBe('open');
    // It can still be declined.
    expect(
      await answerProposal(d, brain, { id: 'p1', accept: false, at: AT }),
    ).toBe('ok');
  });

  it('never applies a change to a way of working, or one that adds one', async () => {
    const way = '---\ntype: shellieWay\n---\nReordering copies every line.\n';
    commitFile(brain, 'wiki/way-ask.md', way);
    for (const p of [
      proposal({ id: 'p2', page: 'wiki/way-ask.md' }),
      proposal({ id: 'p3', page: 'wiki/way-new.md', before: '', after: way }),
    ]) {
      await noteRun(d, brain, { itemId: 8, prs: [9], at: AT, proposal: p });
      await expect(
        answerProposal(d, brain, { id: p.id, accept: true, at: AT }),
      ).rejects.toThrow(
        'Ways of working are changed on the Ways of working tab.',
      );
    }
    expect(fs.readFileSync(path.join(brain, 'wiki/way-ask.md'), 'utf8')).toBe(
      way,
    );
    expect(fs.existsSync(path.join(brain, 'wiki/way-new.md'))).toBe(false);
  });

  it('never applies a change to a page with the name of a file that tells an agent what to do', async () => {
    await noteRun(d, brain, {
      itemId: 8,
      prs: [9],
      at: AT,
      proposal: proposal({
        id: 'p2',
        page: 'wiki/claude.md',
        before: '',
        after: 'New\n',
      }),
    });
    await expect(
      answerProposal(d, brain, { id: 'p2', accept: true, at: AT }),
    ).rejects.toThrow('A page cannot be named claude, agents or context');
    expect(fs.existsSync(path.join(brain, 'wiki/claude.md'))).toBe(false);
  });

  it("never applies a change at Shellie's page paths", async () => {
    commitFile(brain, 'wiki/shellie-project.md', PAGE);
    await noteRun(d, brain, {
      itemId: 8,
      prs: [9],
      at: AT,
      proposal: proposal({ id: 'p2', page: 'wiki/shellie-project.md' }),
    });
    await expect(
      answerProposal(d, brain, { id: 'p2', accept: true, at: AT }),
    ).rejects.toThrow('changed in the Project view');
    expect(
      fs.readFileSync(path.join(brain, 'wiki/shellie-project.md'), 'utf8'),
    ).toBe(PAGE);
  });

  it('declining keeps the page and the reason', async () => {
    expect(
      await answerProposal(d, brain, {
        id: 'p1',
        accept: false,
        at: AT,
        reason: ' Not decided yet. ',
      }),
    ).toBe('ok');
    expect(page()).toBe(PAGE);
    expect((await readKeeper(brain)).proposals[0]).toMatchObject({
      state: 'declined',
      answered: { by: 'Anna', reason: 'Not decided yet.' },
    });
    expect(subject()).toBe('Brain: keeper declined, wiki/orders.md from #7');
    expect(changed()).toEqual(['brain/keeper.json']);
    expect(
      await answerProposal(d, brain, { id: 'nope', accept: true, at: AT }),
    ).toBe('answered');
  });

  it('does not follow a link in the brain, or a page under another case of its name', async () => {
    const outside = path.join(path.dirname(brain), 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'orders.md'), PAGE);
    fs.symlinkSync(outside, path.join(brain, 'wiki', 'linked'));
    const file = await readKeeper(brain);
    file.proposals[0].page = 'wiki/linked/orders.md';
    commitFile(brain, 'brain/keeper.json', JSON.stringify(file));
    expect(
      await answerProposal(d, brain, { id: 'p1', accept: true, at: AT }),
    ).toBe('stale');
    expect(fs.readFileSync(path.join(outside, 'orders.md'), 'utf8')).toBe(PAGE);
    file.proposals[0].page = 'wiki/Orders.md';
    commitFile(brain, 'brain/keeper.json', JSON.stringify(file));
    expect(
      await answerProposal(d, brain, { id: 'p1', accept: true, at: AT }),
    ).toBe('stale');
    expect(page()).toBe(PAGE);
  });

  it('a change longer than a keeper may make is not applied, wherever the file came from', async () => {
    expect(
      await answerProposal(d, brain, {
        id: 'p1',
        accept: true,
        at: AT,
        after: 'x'.repeat(4001),
      }),
    ).toBe('stale');
    expect(page()).toBe(PAGE);
  });

  it('a new page in a new folder is written', async () => {
    const file = await readKeeper(brain);
    Object.assign(file.proposals[0], {
      page: 'wiki/how/reorder.md',
      before: '',
      after: '# Reorder',
    });
    commitFile(brain, 'brain/keeper.json', JSON.stringify(file));
    expect(
      await answerProposal(d, brain, { id: 'p1', accept: true, at: AT }),
    ).toBe('ok');
    expect(
      fs.readFileSync(path.join(brain, 'wiki/how/reorder.md'), 'utf8'),
    ).toBe('# Reorder\n');
  });

  it('never writes outside the wiki, whatever the file says', async () => {
    const file = await readKeeper(brain);
    file.proposals[0].page = 'bots/triage.md';
    file.proposals[0].before = '';
    commitFile(brain, 'brain/keeper.json', JSON.stringify(file));
    expect(
      await answerProposal(d, brain, { id: 'p1', accept: true, at: AT }),
    ).toBe('stale');
    expect(fs.existsSync(path.join(brain, 'bots/triage.md'))).toBe(false);
  });
});
