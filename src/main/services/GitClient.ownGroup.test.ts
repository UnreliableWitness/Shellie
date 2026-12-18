import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { GitClient, GitError, GitTimeoutError } from './GitClient';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const client = new GitClient();
const running = (marker: string): string[] =>
  execFileSync('ps', ['-ax', '-o', 'command'], { encoding: 'utf8' })
    .split('\n')
    .filter((l) => l.trim() === marker);

describe('GitClient.run with ownGroup', () => {
  it('gives the output and the exit code as without it', async () => {
    const dir = os.tmpdir();
    expect(
      await client.run(dir, ['--version'], {
        timeoutMs: 10_000,
        ownGroup: true,
      }),
    ).toMatch(/^git version/);
    const err = await client
      .run(dir, ['rev-parse', '--verify', '--quiet', 'nope'], {
        timeoutMs: 10_000,
        ownGroup: true,
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitError);
    expect((err as GitError).code).toBe(128);
  });

  it.skipIf(process.platform === 'win32')(
    'a time-out leaves no child of git running',
    async () => {
      const marker = 'sleep 978';
      const started = Date.now();
      await expect(
        client.run(os.tmpdir(), ['-c', `alias.hang=!${marker}; :`, 'hang'], {
          timeoutMs: 500,
          ownGroup: true,
        }),
      ).rejects.toBeInstanceOf(GitTimeoutError);
      expect(Date.now() - started).toBeLessThan(5_000);
      await new Promise((r) => setTimeout(r, 300));
      expect(running(marker)).toEqual([]);
    },
  );
});
