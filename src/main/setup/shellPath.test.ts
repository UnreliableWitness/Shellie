import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { darwinPlatform } from '../platform/darwin';
import { windowsPlatform } from '../platform/windows';
import { addShellPath, readShell } from './shellPath';

const mac = darwinPlatform({ SHELL: '/bin/zsh' }, { home: '/Users/me' });
const printed = (p: string) => async () => `banner\n---PATH---\n${p}\n`;

describe('addShellPath', () => {
  it('adds ~/.local/bin at once, before the shell has answered', () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin:/bin' };
    void addShellPath(mac, env, () => new Promise(() => undefined));
    expect(env.PATH).toBe('/usr/bin:/bin:/Users/me/.local/bin');
  });
  it('adds what only the interactive shell has at the end, so nothing found today changes', async () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin:/bin' };
    await addShellPath(
      mac,
      env,
      printed('/Users/me/.nvm/bin:/bin:/usr/bin:/Users/me/.local/bin'),
    );
    expect(env.PATH).toBe(
      '/usr/bin:/bin:/Users/me/.local/bin:/Users/me/.nvm/bin',
    );
  });
  it('takes only absolute folders', async () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
    await addShellPath(mac, env, printed('.::~/.dotnet/tools:bin:/opt/x'));
    expect(env.PATH).toBe('/usr/bin:/Users/me/.local/bin:/opt/x');
  });
  it('keeps ~/.local/bin when the shell fails or prints no PATH', async () => {
    for (const read of [
      async () => null,
      async () => 'no marker',
      async () => {
        throw new Error('spawn');
      },
    ]) {
      const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
      await addShellPath(mac, env, read);
      expect(env.PATH).toBe('/usr/bin:/Users/me/.local/bin');
    }
  });
  it('leaves Windows alone', async () => {
    const env: NodeJS.ProcessEnv = { Path: 'C:\\Own' };
    const win = windowsPlatform({}, { which: () => null });
    await addShellPath(win, env, printed('/x'));
    expect(env).toEqual({ Path: 'C:\\Own' });
  });
});

describe.runIf(process.platform === 'darwin')('with a real zsh', () => {
  const withHome = async (
    zshrc: string,
    test: (home: string, env: NodeJS.ProcessEnv) => Promise<void>,
  ) => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'shellie-path-'));
    try {
      writeFileSync(path.join(home, '.zshrc'), zshrc);
      await test(home, { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  };

  it('a tab finds an agent in a folder that only .zshrc puts on PATH', () =>
    withHome('export PATH="$HOME/tools:$PATH"\n', async (home, env) => {
      const bin = path.join(home, 'tools', 'claude');
      mkdirSync(path.dirname(bin));
      writeFileSync(bin, '#!/bin/sh\necho found\n');
      chmodSync(bin, 0o755);
      const p = darwinPlatform({ SHELL: '/bin/zsh' }, { home });
      const start = () => {
        const c = p.claudeCommand(null);
        return spawnSync(c.command, c.args, { env, encoding: 'utf8' });
      };
      expect(start().status).toBe(127);
      await addShellPath(p, env);
      expect(start().stdout).toBe('found\n');
    }));

  it('gives up on a shell that hangs', () =>
    withHome('sleep 30\n', async (_home, env) => {
      const started = Date.now();
      expect(await readShell(mac.shellPath!.probe, env, 300)).toBeNull();
      expect(Date.now() - started).toBeLessThan(5000);
    }));
});
