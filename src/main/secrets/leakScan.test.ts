import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { GIT_MISSING } from '../services/gitBinary';
import { LeakMatcher } from './LeakMatcher';
import {
  branchLeaks,
  diffStreamHits,
  parseAddedLines,
  unquote,
} from './leakScan';

const gitBinary = vi.hoisted(() => ({ command: 'git' }));
vi.mock('../services/gitBinary', async (actual) => ({
  ...(await actual<typeof import('../services/gitBinary')>()),
  gitCommand: () => gitBinary.command,
}));

describe('unquote', () => {
  it('reads a C-quoted name', () => {
    expect(unquote('"b/a\\"b\\\\c\\tq\\303\\251.md"')).toBe('b/a"b\\c\tqé.md');
    expect(unquote('b/plain.md')).toBe('b/plain.md');
  });
});

describe('parseAddedLines', () => {
  it('reports of a combined diff only the lines added against every parent', () => {
    const diff = [
      'diff --cc f.md',
      'index 1111111,2222222..3333333',
      '--- a/f.md',
      '+++ b/f.md',
      '@@@ -1,3 -1,3 +1,4 @@@',
      '  context',
      '++new',
      '+ fromOne',
      ' +fromTwo',
      '- gone',
      ' -gone too',
      'diff --cc g.md',
      'index 1111111,2222222,3333333..4444444',
      '--- a/g.md',
      '+++ b/g.md',
      '@@@@ -1,2 -1,2 -1,2 +1,5 @@@@',
      '+++three',
      '++ two',
      '+ +split',
      ' +++ ',
      '+++++',
      '',
    ].join('\n');
    expect(parseAddedLines(diff)).toEqual(
      new Map([
        ['f.md', 'new\n'],
        ['g.md', 'three\n++\n'],
      ]),
    );
  });

  it('collects added lines per new path, never removed lines or headers', () => {
    const diff = [
      'diff --git a/src/app.ts b/src/app.ts',
      'index 1111111..2222222 100644',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -1,0 +2,2 @@',
      '+const key = "added-one";',
      '++++ an added line that starts with pluses',
      '@@ -9 +10,0 @@',
      '-const old = "removed";',
      'diff --git a/old name.txt b/new name.txt',
      'similarity index 90%',
      'rename from old name.txt',
      'rename to new name.txt',
      '--- a/old name.txt',
      '+++ b/new name.txt',
      '@@ -1 +1 @@',
      '-before',
      '+after',
      '\\ No newline at end of file',
      'diff --git a/gone.txt b/gone.txt',
      'deleted file mode 100644',
      '--- a/gone.txt',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-bye',
      'diff --git "a/tab\\there.txt" "b/tab\\there.txt"',
      '--- "a/tab\\there.txt"',
      '+++ "b/tab\\there.txt"',
      '@@ -0,0 +1 @@',
      '+quoted',
      '',
    ].join('\n');
    expect(parseAddedLines(diff)).toEqual(
      new Map([
        [
          'src/app.ts',
          'const key = "added-one";\n+++ an added line that starts with pluses\n',
        ],
        ['new name.txt', 'after\n'],
        ['tab\there.txt', 'quoted\n'],
      ]),
    );
  });
});

describe('branchLeaks', () => {
  it.skipIf(process.platform === 'win32')(
    'gives up on a git that never answers, so Finish fails closed instead of hanging',
    async () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-hung-git-'));
      const git = path.join(dir, 'git');
      writeFileSync(git, '#!/bin/sh\nexec sleep 30\n');
      chmodSync(git, 0o755);
      const matcher = LeakMatcher.from([
        { name: 'DB', value: 'prod-db-value-5678', env: 'production' },
      ]);
      const started = Date.now();
      await expect(
        branchLeaks(dir, 'base', matcher, { timeoutMs: 200, git }),
      ).rejects.toThrow(/timed out/);
      expect(Date.now() - started).toBeLessThan(5_000);
    },
  );
});

describe('diffStreamHits', () => {
  it.skipIf(process.platform === 'win32')(
    'runs the git GitClient finds, also one that is not on PATH',
    async () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-off-path-git-'));
      const git = path.join(dir, 'git-off-path');
      const diff = [
        'diff --git a/x.txt b/x.txt',
        '--- /dev/null',
        '+++ b/x.txt',
        '@@ -0,0 +1 @@',
        '+secret-here',
      ].join('\\n');
      writeFileSync(git, `#!/bin/sh\nprintf '${diff}\\n'\n`);
      chmodSync(git, 0o755);
      gitBinary.command = git;
      try {
        await expect(
          diffStreamHits(dir, ['diff'], {
            match: (text) => text.includes('secret-here'),
          }),
        ).resolves.toEqual(['x.txt']);
      } finally {
        gitBinary.command = 'git';
      }
    },
  );

  it('says git is missing when it cannot start in a folder that exists', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-no-git-'));
    const git = path.join(dir, 'no-such-git');
    await expect(
      diffStreamHits(dir, ['diff'], { match: () => false, git }),
    ).rejects.toThrow(GIT_MISSING);
    const err = await diffStreamHits(path.join(dir, 'gone'), ['diff'], {
      match: () => false,
      git,
    }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toBe(GIT_MISSING);
  });
});
