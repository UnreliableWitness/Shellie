import { execFileSync, spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { killGroup } from '.';

const running = (marker: string): string[] =>
  execFileSync('ps', ['-ax', '-o', 'command'], { encoding: 'utf8' })
    .split('\n')
    .filter((l) => l.trim() === marker);

describe('killGroup', () => {
  it.skipIf(process.platform === 'win32')(
    'kills a detached process and the children it started',
    async () => {
      const child = spawn('sh', ['-c', 'sleep 976 & wait'], {
        detached: true,
        stdio: 'ignore',
      });
      await new Promise((r) => setTimeout(r, 300));
      expect(running('sleep 976')).toHaveLength(1);
      await new Promise<void>((done) =>
        killGroup(child.pid, () => child.kill(), done),
      );
      await new Promise((r) => setTimeout(r, 300));
      expect(running('sleep 976')).toEqual([]);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'is fine with a group that is gone',
    async () => {
      // the group of a child that has ended: a pid made up could be a live process on Linux
      const child = spawn('true', [], { detached: true, stdio: 'ignore' });
      await new Promise((r) => child.on('exit', r));
      let killed = false;
      await new Promise<void>((done) =>
        killGroup(child.pid, () => (killed = true), done),
      );
      expect(killed).toBe(false);
    },
  );
});
