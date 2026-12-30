import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GitClient } from '../services/GitClient';
import {
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../test-helpers/gitRepo';
import { unattendedConfig } from './dreamGit';
import { CODE_TASK_MAX, mergeOf, readCode, renderCode } from './taskCode';

const gc = new GitClient();
afterEach(cleanupTempRepos);

const o = (repo: string, extra: object = {}) => ({
  targetRef: 'refs/heads/main',
  branch: 'task/1',
  baseSha: null,
  prId: null,
  config: unattendedConfig(path.join(path.dirname(repo), 'nohooks')),
  ...extra,
});
/** The merged code of the task, or null when it is not merged into `targetRef`. */
async function mergedCode(
  git: Parameters<typeof mergeOf>[0],
  repoPath: string,
  o: Parameters<typeof mergeOf>[2],
) {
  const merge = await mergeOf(git, repoPath, o);
  return merge && readCode(git, repoPath, o.config, merge);
}
const head = (repo: string, ref = 'HEAD') => git(repo, 'rev-parse', ref).trim();

/** A branch task/1 with two commits off main. Returns the base sha. */
function taskBranch(repo: string): string {
  const base = head(repo);
  git(repo, 'checkout', '-q', '-b', 'task/1');
  commitFile(repo, 'a.txt', 'one\n', 'add a');
  commitFile(repo, 'b.txt', 'two\n', 'add b');
  git(repo, 'checkout', '-q', 'main');
  return base;
}

describe('mergedCode', () => {
  it('finds a merge-commit merge', async () => {
    const repo = makeRepo();
    const base = taskBranch(repo);
    commitFile(repo, 'c.txt', 'other\n', 'main moves');
    git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge task', 'task/1');
    const code = await mergedCode(gc, repo, o(repo, { baseSha: base }));
    expect(code?.mergeSha).toBe(head(repo));
    expect(code?.commits.map((c) => c.subject)).toEqual(['add b', 'add a']);
    expect(code?.commits[0]?.sha).toBe(head(repo, 'task/1'));
    expect(code?.diff).toContain('+two');
    expect(code?.diff).not.toContain('+other');
    expect(code?.stat).toContain('a.txt');
  });

  it('finds a fast-forward (rebased) merge', async () => {
    const repo = makeRepo();
    const base = taskBranch(repo);
    git(repo, 'merge', '-q', '--ff-only', 'task/1');
    const code = await mergedCode(gc, repo, o(repo, { baseSha: base }));
    expect(code?.mergeSha).toBe(head(repo, 'task/1'));
    expect(code?.commits).toHaveLength(2);
  });

  it('finds a squash by its Merged PR subject', async () => {
    const repo = makeRepo();
    taskBranch(repo);
    git(repo, 'branch', '-D', 'task/1');
    commitFile(repo, 'a.txt', 'one\n', 'Merged PR 41: something else');
    commitFile(repo, 'sq.txt', 'squashed\n', 'Merged PR 42: add things');
    commitFile(repo, 'later.txt', 'x\n', 'later');
    const code = await mergedCode(gc, repo, o(repo, { prId: 42 }));
    expect(code?.mergeSha).toBe(head(repo, 'HEAD~1'));
    expect(code?.diff).toContain('+squashed');
    expect(code?.diff).not.toContain('+x');
  });

  it('finds a rebase and fast-forward by patch id (new commits, no merge commit)', async () => {
    const repo = makeRepo();
    const base = taskBranch(repo);
    commitFile(repo, 'c.txt', 'other\n', 'main moves');
    // What Azure DevOps' rebase and fast-forward does: the task's commits replayed on the target, new shas.
    git(repo, 'cherry-pick', `${base}..task/1`);
    const copy = head(repo);
    commitFile(repo, 'later.txt', 'x\n', 'later');
    for (const extra of [{}, { baseSha: base }, { prId: 42 }]) {
      const code = await mergedCode(gc, repo, o(repo, extra));
      expect(code?.mergeSha).toBe(copy);
      expect(code?.commits.map((c) => c.subject)).toEqual(['add b', 'add a']);
      expect(code?.commits[0]?.sha).toBe(copy);
      expect(code?.diff).toContain('+two');
      expect(code?.diff).toContain('+one');
      expect(code?.diff).not.toContain('+other');
      expect(code?.diff).not.toContain('+x');
    }
  });

  it('is null when only some of the task’s commits reached the target', async () => {
    const repo = makeRepo();
    taskBranch(repo);
    git(repo, 'cherry-pick', 'task/1~1');
    expect(await mergedCode(gc, repo, o(repo))).toBeNull();
  });

  it('keeps the commits and stat when the diff is too large to read', async () => {
    const repo = makeRepo();
    taskBranch(repo);
    git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge task', 'task/1');
    const capped = {
      run: (cwd: string, args: string[], opts?: { timeoutMs?: number }) =>
        args.includes('diff') &&
        !args.includes('--stat') &&
        !args.includes('--numstat')
          ? Promise.reject(new Error('stdout maxBuffer length exceeded'))
          : gc.run(cwd, args, opts),
    };
    const code = await mergedCode(capped, repo, o(repo));
    expect(code?.mergeSha).toBe(head(repo));
    expect(code?.commits.map((c) => c.subject)).toEqual(['add b', 'add a']);
    expect(code?.stat).toContain('b.txt');
    expect(code?.diff).toBe('');
    expect(code?.diffLeftOut).toBe(true);
    const r = renderCode('Task one', code!, 500_000);
    expect(r.text).toContain('add b');
    expect(r.text).toContain('b.txt');
    expect(r.text).toContain('(diff left out: too large to read)');
    expect(r.used).toBe(0);
  });

  it('is null for an unmerged branch', async () => {
    const repo = makeRepo();
    taskBranch(repo);
    expect(await mergedCode(gc, repo, o(repo))).toBeNull();
    expect(await mergedCode(gc, repo, o(repo, { prId: 7 }))).toBeNull();
  });

  it('is null for a deleted branch without a PR id', async () => {
    const repo = makeRepo();
    taskBranch(repo);
    git(repo, 'branch', '-D', 'task/1');
    expect(await mergedCode(gc, repo, o(repo))).toBeNull();
  });

  it('leaves lock files out of the diff but in the stat', async () => {
    const repo = makeRepo();
    git(repo, 'checkout', '-q', '-b', 'task/1');
    mkdirSync(path.join(repo, 'web'));
    writeFileSync(path.join(repo, 'web', 'package-lock.json'), '{"lock":1}\n');
    writeFileSync(path.join(repo, 'blob.bin'), Buffer.from([0, 1, 2, 3]));
    git(repo, 'add', '.');
    commitFile(repo, 'src.ts', 'export {};\n', 'work');
    git(repo, 'checkout', '-q', 'main');
    git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge', 'task/1');
    const code = await mergedCode(gc, repo, o(repo));
    expect(code?.commits).toHaveLength(1);
    expect(code?.stat).toContain('package-lock.json');
    expect(code?.stat).toContain('blob.bin');
    expect(code?.diff).not.toContain('package-lock.json');
    expect(code?.diff).not.toContain('blob.bin');
    expect(code?.diff).toContain('+export {};');
  });
});

describe('mergeOf', () => {
  /** The real git, with every call's arguments kept. */
  const recording = () => {
    const calls: string[][] = [];
    return {
      calls,
      run: (cwd: string, args: string[], opts?: { timeoutMs?: number }) => {
        calls.push(args);
        return gc.run(cwd, args, opts);
      },
    };
  };
  /** Reads a commit list or a diff: what only `readCode` may do. */
  const readsCode = (calls: string[][]) =>
    calls.some(
      (a) => a.includes('diff') || a.includes('--format=%H%x00%cI%x00%s'),
    );
  /** Lists the target's whole first-parent line: a rev-list with no range. */
  const wholeLine = (calls: string[][]) =>
    calls.some(
      (a) =>
        a.includes('rev-list') &&
        a.includes('--first-parent') &&
        !a.some((x) => x.includes('..')),
    );

  it('gives the merge of a merge commit, a fast-forward, a Merged PR subject and a rebase, reading no code', async () => {
    const cases: [string, (repo: string) => { want: string; extra: object }][] =
      [
        [
          'merge commit',
          (repo) => {
            const base = taskBranch(repo);
            commitFile(repo, 'c.txt', 'other\n', 'main moves');
            git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge task', 'task/1');
            commitFile(repo, 'later.txt', 'x\n', 'later');
            return { want: head(repo, 'HEAD~1'), extra: { baseSha: base } };
          },
        ],
        [
          'fast-forward, main moved on',
          (repo) => {
            taskBranch(repo);
            git(repo, 'merge', '-q', '--ff-only', 'task/1');
            commitFile(repo, 'later.txt', 'x\n', 'later');
            return { want: head(repo, 'task/1'), extra: {} };
          },
        ],
        [
          'fast-forward at the tip',
          (repo) => {
            taskBranch(repo);
            git(repo, 'merge', '-q', '--ff-only', 'task/1');
            return { want: head(repo, 'task/1'), extra: {} };
          },
        ],
        [
          'Merged PR subject',
          (repo) => {
            taskBranch(repo);
            git(repo, 'branch', '-D', 'task/1');
            commitFile(repo, 'sq.txt', 'squashed\n', 'Merged PR 42: add');
            commitFile(repo, 'later.txt', 'x\n', 'later');
            return { want: head(repo, 'HEAD~1'), extra: { prId: 42 } };
          },
        ],
        [
          'rebase',
          (repo) => {
            const base = taskBranch(repo);
            commitFile(repo, 'c.txt', 'other\n', 'main moves');
            git(repo, 'cherry-pick', `${base}..task/1`);
            const copy = head(repo);
            commitFile(repo, 'later.txt', 'x\n', 'later');
            return { want: copy, extra: {} };
          },
        ],
      ];
    for (const [name, make] of cases) {
      const repo = makeRepo();
      const { want, extra } = make(repo);
      const g = recording();
      const merge = await mergeOf(g, repo, o(repo, extra));
      expect(merge?.mergeSha, name).toBe(want);
      expect(readsCode(g.calls), name).toBe(false);
      expect(wholeLine(g.calls), name).toBe(false);
      // The combined read gives the same merge and the code of that range.
      const code = await mergedCode(gc, repo, o(repo, extra));
      expect(code?.mergeSha, name).toBe(want);
      expect(code, name).toEqual(
        await readCode(gc, repo, o(repo).config, merge!),
      );
    }
  });

  it('is null for an unmerged branch', async () => {
    const repo = makeRepo();
    taskBranch(repo);
    expect(await mergeOf(gc, repo, o(repo))).toBeNull();
  });
});

const code = (diff: string) => ({
  mergeSha: 'a'.repeat(40),
  commits: [{ sha: 'b'.repeat(40), subject: 'add b', date: '2026-12-01' }],
  stat: ' a.txt | 1 +',
  diff,
});

describe('renderCode', () => {
  it('cuts a long diff and says so', () => {
    const diff = Array.from({ length: 10_000 }, (_, i) => `+line ${i}`).join(
      '\n',
    );
    const r = renderCode('Task one', code(diff), 500_000);
    expect(r.text).toContain('(diff cut here)');
    expect(r.text).toContain('b'.repeat(40));
    expect(r.used).toBeLessThanOrEqual(CODE_TASK_MAX);
    expect(r.text).not.toContain('+line 9999');
    const small = renderCode('Task one', code('+x\n'), 500_000);
    expect(small.text).not.toContain('(diff cut here)');
  });

  it('renders only the stat when no room is left', () => {
    const r = renderCode('Task one', code('+secret\n'), 1_999);
    expect(r.text).toContain('(diff left out: too much code tonight)');
    expect(r.text).toContain('a.txt | 1 +');
    expect(r.text).not.toContain('+secret');
    expect(r.used).toBe(0);
  });
});
