import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sightingFile, useFile, type Sighting } from '../../shared/ways';
import { GitClient } from '../services/GitClient';
import { commitJobOutput } from './jobOutput';
import { OUTSIDE_EDIT_MESSAGE } from './brainCommits';
import {
  isShellieTarget,
  putBackSuggestions,
  refuseShellieEdits,
  shellieEditOf,
  shellieKindOf,
} from './projectGuard';
import { scaffoldBrain } from './scaffold';
import { PROJECT_MODULE_PATH } from './templates';
import { keepUse } from './ways/store';

const git = new GitClient();
let dir: string;

const write = async (rel: string, text: string) => {
  const abs = path.join(dir, ...rel.split('/'));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, text);
};
const read = (rel: string) =>
  fs.readFile(path.join(dir, ...rel.split('/')), 'utf8');
const exists = (rel: string) =>
  fs.access(path.join(dir, ...rel.split('/'))).then(
    () => true,
    () => false,
  );
const commitAll = async (message: string) => {
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', message]);
};
const status = async () =>
  (await git.run(dir, ['status', '--porcelain'])).trim();
const stashes = async () =>
  (await git.run(dir, ['stash', 'list'])).split('\n').filter(Boolean);

const repoPage = (name: string, type = 'shellieRepository') =>
  `---\ntitle: ${name}\nsummary: The ${name} repository.\ntype: ${type}\naddress: https://github.com/acme/${name}.git\nrole: work\n---\nWhat ${name} is for.\n`;
const projectPage = `---\ntitle: Acme\nsummary: The Acme project.\ntype: shellieProject\nname: Acme\n---\nThe project.\n`;
const ordinary = (title: string, body = 'Text.\n') =>
  `---\ntitle: ${title}\nsummary: About ${title}.\n---\n${body}`;

beforeEach(async () => {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-guard-')),
  );
  dir = path.join(root, 'brain');
  await scaffoldBrain(git, dir, 'Acme');
  await write('wiki/shellie-project.md', projectPage);
  await write('wiki/shellie-repo-api.md', repoPage('api'));
  await write('wiki/subject-billing.md', ordinary('Billing'));
  await commitAll('Brain: pages');
});

afterEach(async () => {
  await fs.rm(path.dirname(dir), { recursive: true, force: true });
});

describe('shellieKindOf', () => {
  it("reads Shellie's kinds from the type: in the front matter only", () => {
    expect(shellieKindOf(projectPage)).toBe('shellieProject');
    expect(shellieKindOf(repoPage('api'))).toBe('shellieRepository');
    expect(shellieKindOf(repoPage('api', 'repository'))).toBeNull();
    expect(shellieKindOf(ordinary('Billing'))).toBeNull();
    expect(shellieKindOf('no front matter')).toBeNull();
    expect(shellieKindOf(null)).toBeNull();
  });
});

describe('what runs', () => {
  const service = `---\ntitle: shop\nsummary: Runs in dev.\ntype: shellieService\ncode: not-known\n---\nshop runs.\n`;

  it('is refused to a job, by the type of the page', async () => {
    await write('wiki/shellie-service-shop.md', service);
    await commitAll('Brain: Azure read');
    await write(
      'wiki/shellie-service-shop.md',
      service.replace('not-known', 'not-ours'),
    );
    await expect(refuseShellieEdits(git, dir)).rejects.toThrow(
      'The job changed the page of a service, which only Shellie writes; nothing it wrote was kept.',
    );
    expect(await read('wiki/shellie-service-shop.md')).toBe(service);
  });

  it('is no target of a dream or a bot, by its path or its type', () => {
    expect(isShellieTarget('wiki/shellie-service-shop.md')).toBe(true);
    expect(isShellieTarget('wiki/shellie-system-orders-db.md')).toBe(true);
    expect(isShellieTarget('wiki/other.md', service)).toBe(true);
    // A brain's own page about a service.
    expect(isShellieTarget('wiki/service-shop.md', ordinary('Shop'))).toBe(
      false,
    );
  });
});

describe('refuseShellieEdits', () => {
  it('keeps a run that changed only ordinary pages', async () => {
    await write('wiki/subject-billing.md', ordinary('Billing', 'New text.\n'));
    await write('wiki/subject-new.md', ordinary('New'));
    await expect(refuseShellieEdits(git, dir)).resolves.toBeUndefined();
    expect(await read('wiki/subject-new.md')).toContain('New');
    expect(await stashes()).toEqual([]);
  });

  it('refuses a run that changed a repository page, and puts back everything it wrote', async () => {
    await write(
      'wiki/shellie-repo-api.md',
      repoPage('api').replace('work', 'sample'),
    );
    await write('wiki/subject-billing.md', ordinary('Billing', 'Changed.\n'));
    await write('log.md', '# Log\n\n- a line\n');
    await expect(refuseShellieEdits(git, dir)).rejects.toThrow(
      'The job changed a repository page, which only a person changes, in the Project view; nothing it wrote was kept.',
    );
    expect(await read('wiki/shellie-repo-api.md')).toBe(repoPage('api'));
    expect(await read('wiki/subject-billing.md')).toBe(ordinary('Billing'));
    expect(await status()).toBe('');
    // Set aside, not thrown away.
    expect(await stashes()).toHaveLength(1);
  });

  it('refuses a run that changed a way of working or where one was seen, and puts back everything it wrote', async () => {
    for (const rel of [
      'wiki/way-ask.md',
      'sources/ways/item-1-aaaaaaaa.json',
      'sources/way-uses/item-1-aaaaaaaa.json',
    ]) {
      await write(rel, '---\ntype: shellieWay\n---\nx\n');
      await write('wiki/subject-billing.md', ordinary('Billing', 'Changed.\n'));
      await expect(refuseShellieEdits(git, dir)).rejects.toThrow(
        'The job changed a way of working, which only a person or Shellie changes.',
      );
      expect(await exists(rel)).toBe(false);
      expect(await read('wiki/subject-billing.md')).toBe(ordinary('Billing'));
      expect(await status()).toBe('');
    }
    expect(await stashes()).toHaveLength(3);
  });

  it("keeps Shellie's own commit of how a way was used", async () => {
    await keepUse(git, dir, {
      format: 1,
      work: 'item-1',
      title: 'Bug 1',
      at: '2026-12-24T09:00:00.000Z',
      install: 'aaaaaaaa-1111',
      by: 'person',
      ways: [{ page: 'wiki/way-ask.md', steps: [1], of: 2 }],
      end: null,
      endAt: null,
    });
    await expect(refuseShellieEdits(git, dir)).resolves.toBeUndefined();
    expect(await exists(useFile('item-1', 'aaaaaaaa-1111'))).toBe(true);
    expect(await status()).toBe('');
    expect(await stashes()).toEqual([]);
  });

  it("keeps a run that changed a brain's own page with a way's name, or made one", async () => {
    await write('wiki/way-of-working.md', ordinary('Way of working'));
    await commitAll('own page');
    await write('wiki/way-of-working.md', ordinary('Way of working', 'New.\n'));
    await write('wiki/way-out.md', ordinary('Way out'));
    await expect(refuseShellieEdits(git, dir)).resolves.toBeUndefined();
    expect(await read('wiki/way-of-working.md')).toContain('New.');
    expect(await stashes()).toEqual([]);
  });

  it('refuses a run that removed the project page', async () => {
    await fs.rm(path.join(dir, 'wiki', 'shellie-project.md'));
    await expect(refuseShellieEdits(git, dir)).rejects.toThrow(
      'The job changed the project page,',
    );
    expect(await read('wiki/shellie-project.md')).toBe(projectPage);
  });

  it('refuses a run that renamed a repository page (both paths judged)', async () => {
    await fs.rename(
      path.join(dir, 'wiki', 'shellie-repo-api.md'),
      path.join(dir, 'wiki', 'subject-api.md'),
    );
    await expect(refuseShellieEdits(git, dir)).rejects.toThrow(
      'a repository page',
    );
    expect(await exists('wiki/subject-api.md')).toBe(false);
    expect(await read('wiki/shellie-repo-api.md')).toBe(repoPage('api'));
  });

  it('refuses a run that created a repository page, under any file name', async () => {
    await write('wiki/component-web.md', repoPage('web'));
    await expect(refuseShellieEdits(git, dir)).rejects.toThrow(
      'The job changed a repository page,',
    );
    expect(await exists('wiki/component-web.md')).toBe(false);
  });

  it("refuses a run that gave an ordinary page one of Shellie's types", async () => {
    await write(
      'wiki/subject-billing.md',
      ordinary('Billing').replace(
        'summary: About Billing.\n',
        'summary: About Billing.\ntype: shellieProject\n',
      ),
    );
    await expect(refuseShellieEdits(git, dir)).rejects.toThrow(
      'The job changed the project page,',
    );
  });

  it("refuses a run that changed Shellie's module", async () => {
    const was = await read(PROJECT_MODULE_PATH);
    await write(PROJECT_MODULE_PATH, `${was}# more\n`);
    await expect(refuseShellieEdits(git, dir)).rejects.toThrow(
      "The job changed Shellie's project module, which only Shellie changes; nothing it wrote was kept.",
    );
    expect(await read(PROJECT_MODULE_PATH)).toBe(was);
  });

  it("keeps a change to a brain's own page named repo-something without Shellie's type", async () => {
    await write('wiki/repo-legacy.md', ordinary('Legacy'));
    await commitAll('Brain: legacy');
    await write('wiki/repo-legacy.md', ordinary('Legacy', 'Updated.\n'));
    expect(await shellieEditOf(git, dir)).toBeNull();
    await expect(refuseShellieEdits(git, dir)).resolves.toBeUndefined();
  });

  it("leaves a brain's own module at that path alone (from before v20) when a person edits it", async () => {
    await write(PROJECT_MODULE_PATH, 'module: shellie-project\nversion: 1\n');
    await commitAll('own module');
    await write(PROJECT_MODULE_PATH, 'module: shellie-project\nversion: 2\n');
    expect(await shellieEditOf(git, dir)).toBeNull();
  });
});

describe('the suggestions file, which only a relate pass’s answer becomes', () => {
  const FILE = 'brain/project-relations.json';
  it('a change by any other job is put back (kept aside), and the job itself is not refused', async () => {
    await write(
      FILE,
      '{"format":1,"at":"2026-12-01T00:00:00.000Z","repositories":[]}\n',
    );
    await commitAll('Brain: project relations suggested');
    const before = await read(FILE);
    await write(FILE, '{"planted":true}\n');
    await write('wiki/ordinary.md', ordinary('Ordinary'));
    await refuseShellieEdits(git, dir);
    expect(await read(FILE)).toBe(before);
    expect(await stashes()).toHaveLength(1);
    expect(await status()).toBe('?? wiki/ordinary.md');
  });
  it('a file planted where there was none is removed; for the ontology job too', async () => {
    await write(FILE, '{"planted":true}\n');
    expect(await putBackSuggestions(git, dir)).toBe(true);
    expect(await exists(FILE)).toBe(false);
    expect(await putBackSuggestions(git, dir)).toBe(false);
  });
});

describe('a record of ways left uncommitted before a job', () => {
  const rel = sightingFile('item-1', 'aaaaaaaa-1111');
  const sighting = (ways: string[]) =>
    `${JSON.stringify({
      format: 1,
      work: 'item-1',
      title: 'Bug 1',
      at: '2026-12-24T09:00:00.000Z',
      install: 'aaaaaaaa-1111',
      from: 'finish',
      ways,
    } satisfies Sighting)}\n`;
  /** What the runner does before a job. */
  const beforeJob = () => commitJobOutput(git, dir, OUTSIDE_EDIT_MESSAGE);
  const committed = async () =>
    (
      await git.run(dir, ['ls-tree', '-r', '--name-only', 'HEAD', 'wiki'])
    ).split('\n');

  it('does not refuse a job that only changed an ordinary page: it is set aside', async () => {
    await write(rel, sighting([]));
    await beforeJob();
    expect(await exists(rel)).toBe(false);
    expect(await stashes()).toHaveLength(1);
    await write('wiki/subject-billing.md', ordinary('Billing', 'New.\n'));
    await expect(refuseShellieEdits(git, dir)).resolves.toBeUndefined();
    expect(await read('wiki/subject-billing.md')).toContain('New.');
  });

  it('sets aside a record of how ways were used too', async () => {
    const used = useFile('item-1', 'aaaaaaaa-1111');
    await write(used, '{');
    await beforeJob();
    expect(await exists(used)).toBe(false);
    expect(await stashes()).toHaveLength(1);
  });

  it('puts a changed and a removed record back as committed', async () => {
    const text = sighting(['wiki/way-ask.md']);
    await write(rel, text);
    await commitAll('Brain: ways learned');
    await write(rel, '{');
    await beforeJob();
    expect(await read(rel)).toBe(text);
    await fs.rm(path.join(dir, ...rel.split('/')));
    await beforeJob();
    expect(await read(rel)).toBe(text);
  });

  it('puts back a record whose deletion is staged, and one staged as new and then removed, with every other stray one', async () => {
    const text = sighting(['wiki/way-ask.md']);
    const other = sightingFile('item-2', 'aaaaaaaa-1111');
    const third = sightingFile('item-3', 'aaaaaaaa-1111');
    await write(rel, text);
    await commitAll('Brain: ways learned');
    await git.run(dir, ['rm', '-q', '--', rel]);
    // Nothing else is stray: putting it back leaves nothing to set aside but the deletion.
    await beforeJob();
    expect(await read(rel)).toBe(text);
    expect(await status()).toBe('');

    await git.run(dir, ['rm', '-q', '--', rel]);
    await write(other, sighting([]));
    await git.run(dir, ['add', '--', other]);
    await fs.rm(path.join(dir, ...other.split('/')));
    await write(third, sighting(['wiki/way-new.md']));
    await write('wiki/way-new.md', ordinary('New'));
    await git.run(dir, ['add', '--', 'wiki/way-new.md']);
    await fs.rm(path.join(dir, 'wiki', 'way-new.md'));
    await beforeJob();
    expect(await read(rel)).toBe(text);
    expect(await exists(other)).toBe(false);
    expect(await exists(third)).toBe(false);
    expect(await status()).toBe('');
  });

  it('only a record staged as new and then removed leaves nothing to set aside', async () => {
    await write(rel, sighting([]));
    await git.run(dir, ['add', '--', rel]);
    await fs.rm(path.join(dir, ...rel.split('/')));
    await beforeJob();
    expect(await status()).toBe('');
    expect(await stashes()).toEqual([]);
  });

  it('sets aside the new page a half-finished write left with it, staged or not, never a page a person made or changed', async () => {
    await write('wiki/way-known.md', ordinary('Known'));
    await commitAll('Brain: ways learned');
    for (const staged of [false, true]) {
      await write(rel, sighting(['wiki/way-ask.md', 'wiki/way-known.md']));
      await write('wiki/way-ask.md', ordinary('Ask'));
      if (staged) await git.run(dir, ['add', '-A']);
      await write('wiki/way-known.md', ordinary('Known', `${staged}\n`));
      await write('wiki/way-mine.md', ordinary('Mine'));
      await beforeJob();
      expect(await exists(rel)).toBe(false);
      expect(await exists('wiki/way-ask.md')).toBe(false);
      expect(await read('wiki/way-known.md')).toContain(`${staged}`);
      expect(await committed()).toContain('wiki/way-mine.md');
      expect(await committed()).not.toContain('wiki/way-ask.md');
      expect(await status()).toBe('');
    }
  });
});

describe('what the guard costs in git processes', () => {
  /** The real git, every command recorded by its subcommand. */
  const counting = () => {
    const commands: string[] = [];
    const counted = {
      run: (
        cwd: string,
        args: string[],
        o?: Parameters<GitClient['run']>[2],
      ) => {
        commands.push(
          args.find((a) => !a.startsWith('-') && !a.includes('=')) ?? '',
        );
        return git.run(cwd, args, o);
      },
    };
    return { commands, git: counted };
  };

  it('reads the changed pages’ last commit in one git, whatever their number: one status and one batch', async () => {
    for (let i = 0; i < 6; i++)
      await write(`wiki/subject-${i}.md`, ordinary(`Subject ${i}`));
    await write('wiki/subject-billing.md', ordinary('Billing', 'New text.\n'));
    const c = counting();
    await expect(refuseShellieEdits(c.git, dir)).resolves.toBeUndefined();
    // Before: a status for the suggestions, a status for the wiki and one `git show` per changed page (nine here).
    expect(c.commands).toEqual(['status', 'cat-file']);
  });

  it('still finds a page that was one of Shellie’s kinds before the run', async () => {
    await write('wiki/shellie-repo-api.md', ordinary('Not a repository page'));
    await write('wiki/subject-new.md', ordinary('New'));
    const c = counting();
    await expect(refuseShellieEdits(c.git, dir)).rejects.toThrow(
      'The job changed a repository page,',
    );
    expect(c.commands.slice(0, 2)).toEqual(['status', 'cat-file']);
  });
});
