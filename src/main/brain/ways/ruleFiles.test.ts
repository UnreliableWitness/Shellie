import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitClient } from '../../services/GitClient';
import { cleanupTempRepos, git, makeRepo } from '../../test-helpers/gitRepo';
import { ruledBy, rulesAt, rulesIn, rulesOfAll } from './ruleFiles';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rules-'));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const put = async (repo: string, file: string, text: string) => {
  const at = path.join(dir, repo, ...file.split('/'));
  await fs.mkdir(path.dirname(at), { recursive: true });
  await fs.writeFile(at, text);
  return at;
};
const of = (repo: string) => path.join(dir, repo);
const from = (page: string) =>
  `Mock it.\n\nFrom the project's brain: ${page}\n`;

describe('rulesIn', () => {
  it('reads the rule files of a checkout, by path', async () => {
    await put('a', 'AGENTS.md', 'Agents');
    await put('a', '.apm/instructions/tests.md', 'Tests');
    await put('a', '.apm/hooks/run.md', 'no');
    await put('a', 'docs/x.md', 'no');
    expect(await rulesIn(of('a'))).toEqual([
      { file: '.apm/instructions/tests.md', text: 'Tests' },
      { file: 'AGENTS.md', text: 'Agents' },
    ]);
  });

  it('leaves out a file that is too large, and gives none for a folder that is not there', async () => {
    await put('a', 'AGENTS.md', 'x'.repeat(65 * 1024));
    await put('a', 'CLAUDE.md', 'Short');
    expect((await rulesIn(of('a'))).map((r) => r.file)).toEqual(['CLAUDE.md']);
    expect(await rulesIn(of('gone'))).toEqual([]);
  });

  // Windows makes no links without a right that CI may lack.
  it.skipIf(process.platform === 'win32')(
    'follows no link, to a file or a folder',
    async () => {
      const out = await put('other', 'secret.md', 'Elsewhere');
      await put('a', 'CLAUDE.md', 'Here');
      await fs.symlink(out, path.join(of('a'), 'AGENTS.md'));
      await fs.symlink(of('other'), path.join(of('a'), '.apm'));
      expect((await rulesIn(of('a'))).map((r) => r.file)).toEqual([
        'CLAUDE.md',
      ]);
    },
  );
});

describe('rulesAt', () => {
  afterEach(cleanupTempRepos);
  const client = new GitClient();

  it('reads the rules as a branch has them, not those of the checkout', async () => {
    const repo = makeRepo();
    const write = async (file: string, text: string) => {
      const at = path.join(repo, ...file.split('/'));
      await fs.mkdir(path.dirname(at), { recursive: true });
      await fs.writeFile(at, text);
    };
    await write('.apm/instructions/tést one.md', '# Tests\n\nMock it.\n');
    await write('.apm/hooks/x.md', 'no');
    await write('AGENTS.md', 'x'.repeat(65 * 1024));
    await write('CLAUDE.md', 'Old');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'rules');
    git(repo, 'config', 'grep.lineNumber', 'true');
    git(repo, 'config', 'color.ui', 'always');
    await write('CLAUDE.md', 'New');
    await write('.claude/rules/later.md', 'Not committed');
    expect(await rulesAt(client, repo, 'main')).toEqual([
      { file: '.apm/instructions/tést one.md', text: '# Tests\n\nMock it.' },
      { file: 'CLAUDE.md', text: 'Old' },
    ]);
  });

  it('gives none for a branch or a repository that is not there, or one without rules', async () => {
    const repo = makeRepo();
    expect(await rulesAt(client, repo, 'main')).toEqual([]);
    expect(await rulesAt(client, repo, 'gone')).toEqual([]);
    expect(await rulesAt(client, path.join(repo, 'gone'), 'main')).toEqual([]);
  });
});

describe('rulesOfAll', () => {
  afterEach(cleanupTempRepos);

  it('gives the rules of the others when one has no branch to read them from', async () => {
    const repo = makeRepo();
    await fs.writeFile(path.join(repo, 'AGENTS.md'), 'Agents');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'rules');
    const at = (id: string) => ({ id, name: `shop-${id}`, path: repo });
    expect(
      await rulesOfAll(new GitClient(), [at('r1'), at('r2')], async (r) => {
        if (r.id === 'r1') throw new Error('Its page cannot be read.');
        return 'main';
      }),
    ).toEqual([
      { repoId: 'r1', repo: 'shop-r1', rules: [] },
      {
        repoId: 'r2',
        repo: 'shop-r2',
        rules: [{ file: 'AGENTS.md', text: 'Agents' }],
      },
    ]);
  });
});

describe('ruledBy', () => {
  const page = 'wiki/way-a.md';
  const AS_OF = '2026-12-20T10:00:00.000Z';
  const way = (changed: string | null = null) => [{ page, changed }];

  it('gives the rule file that names a way, when every checkout has one', async () => {
    const a = await put('a', '.apm/instructions/tests.md', from(page));
    await put('b', 'AGENTS.md', from(page));
    expect(await ruledBy([of('a'), of('b')], way())).toEqual(
      new Map([[page, { file: a, behind: false }]]),
    );
  });

  it('gives none when one of the checkouts lacks it, or there is no checkout', async () => {
    await put('a', 'AGENTS.md', from(page));
    await put('b', 'AGENTS.md', 'Nothing of it.');
    expect(await ruledBy([of('a'), of('b')], way())).toEqual(new Map());
    expect(await ruledBy([], way())).toEqual(new Map());
  });

  it('takes no longer name for the page', async () => {
    await put('a', 'AGENTS.md', from('wiki/way-a.md.bak'));
    await put('a', 'CLAUDE.md', from('wiki/way-aa.md'));
    expect(await ruledBy([of('a')], way())).toEqual(new Map());
  });

  it('counts only the line that says where a rule comes from', async () => {
    await put('a', 'AGENTS.md', `Unlike ${page}, mock every call.`);
    expect(await ruledBy([of('a')], way())).toEqual(new Map());
  });

  it('says when the way changed after the words of its rule', async () => {
    const file = await put('a', 'AGENTS.md', from(`${page}, as of ${AS_OF}`));
    const behind = async (changed: string) =>
      (await ruledBy([of('a')], way(changed))).get(page);
    expect(await behind('2026-12-19T10:00:00.000Z')).toEqual({
      file,
      behind: false,
    });
    expect(await behind('2026-12-21T10:00:00.000Z')).toEqual({
      file,
      behind: true,
    });
  });

  it('takes a rule that does not say from when it is as behind a changed way', async () => {
    const file = await put('a', 'AGENTS.md', from(page));
    expect(
      (await ruledBy([of('a')], way('2026-12-21T10:00:00.000Z'))).get(page),
    ).toEqual({ file, behind: true });
  });

  it('names one that is behind also when another checkout has none', async () => {
    const file = await put('a', 'AGENTS.md', from(page));
    await put('b', 'AGENTS.md', 'Nothing of it.');
    expect(
      await ruledBy([of('b'), of('a')], way('2026-12-21T10:00:00.000Z')),
    ).toEqual(new Map([[page, { file, behind: true }]]));
  });
});
