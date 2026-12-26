import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Command, Platform } from '../platform/Platform';
import {
  probeAgentSignIn,
  probeAz,
  probeGit,
  probeGitIdentity,
  nodeVersion,
  probeNode,
} from './probes';
import type { ProbeDeps } from './probes';

type Reply = { code: number; stdout: string; stderr?: string } | 'throw';
const ok = (stdout: string): Reply => ({ code: 0, stdout });

const platform = (tools?: Command): Platform =>
  ({
    gitToolsProbe: tools ? () => tools : undefined,
    toolCommand: (name: string, args: string[]) => ({
      command: 'tool',
      args: [name, ...args],
    }),
  }) as unknown as Platform;

function deps(
  replies: Record<string, Reply>,
  o: Partial<ProbeDeps> & { files?: Record<string, string> } = {},
) {
  const calls: string[] = [];
  const d: ProbeDeps = {
    platform: platform(),
    findGit: () => '/usr/bin/git',
    home: '/home/me',
    readFile: async (p) => o.files?.[p] ?? null,
    run: async (cmd) => {
      const key = [cmd.command, ...cmd.args].join(' ');
      calls.push(key);
      const r = replies[key];
      if (r === 'throw') throw new Error('spawn');
      return r ?? { code: 127, stdout: '' };
    },
    ...o,
  };
  return { d, calls };
}

describe('probeGit', () => {
  it('is ok with the version', async () => {
    const { d } = deps({
      '/usr/bin/git --version': ok('git version 2.45.1\n'),
    });
    expect(await probeGit(d)).toEqual({
      id: 'git',
      state: 'ok',
      detail: '2.45.1',
    });
  });
  it('is missing when no git is found', async () => {
    const { d, calls } = deps({}, { findGit: () => null });
    expect((await probeGit(d)).state).toBe('missing');
    expect(calls).toEqual([]);
  });
  it('is missing on a Mac without command line tools, without running git', async () => {
    const tools = { command: 'xcode-select', args: ['-p'] };
    const { d, calls } = deps(
      { 'xcode-select -p': { code: 2, stdout: '' } },
      { platform: platform(tools) },
    );
    expect((await probeGit(d)).state).toBe('missing');
    expect(calls).toEqual(['xcode-select -p']);
  });
  it('runs git once the command line tools are there', async () => {
    const tools = { command: 'xcode-select', args: ['-p'] };
    const { d } = deps(
      {
        'xcode-select -p': ok('/Library\n'),
        '/usr/bin/git --version': ok('git version 2.39.0'),
      },
      { platform: platform(tools) },
    );
    expect((await probeGit(d)).state).toBe('ok');
  });
  it('takes another git on a Mac without command line tools', async () => {
    const tools = { command: 'xcode-select', args: ['-p'] };
    for (const git of ['/opt/homebrew/bin/git', '/opt/local/bin/git']) {
      const { d, calls } = deps(
        {
          'xcode-select -p': { code: 2, stdout: '' },
          [`${git} --version`]: ok('git version 2.47.1'),
        },
        { platform: platform(tools), findGit: () => git },
      );
      expect(await probeGit(d)).toMatchObject({
        state: 'ok',
        detail: '2.47.1',
      });
      expect(calls).toEqual([`${git} --version`]);
    }
  });
  it('never runs the git of Apple when its tools could not be asked about', async () => {
    const { d, calls } = deps(
      { 'xcode-select -p': 'throw' },
      { platform: platform({ command: 'xcode-select', args: ['-p'] }) },
    );
    expect((await probeGit(d)).state).toBe('unknown');
    expect(calls).toEqual(['xcode-select -p']);
  });
  it('is unknown when git hangs, throws or prints nothing readable', async () => {
    for (const r of [
      { code: -1, stdout: '' },
      'throw',
      ok('hello'),
    ] as Reply[]) {
      const { d } = deps({ '/usr/bin/git --version': r });
      expect((await probeGit(d)).state).toBe('unknown');
    }
  });
});

describe('probeGitIdentity', () => {
  // Without --global, from the home folder, so an `include` in the global config is honoured.
  const n = '/g -C /home/me config --includes --get user.name';
  const e = '/g -C /home/me config --includes --get user.email';
  const conditional = '/g config --global --get-regexp ^includeif\\.';
  it('is ok with name and email', async () => {
    const { d } = deps({ [n]: ok('Ann\n'), [e]: ok('a@b.c\n') });
    expect(await probeGitIdentity(d, '/g')).toEqual({
      id: 'git-identity',
      state: 'ok',
      detail: 'Ann <a@b.c>',
    });
  });
  it('is missing when only one or none is set', async () => {
    for (const r of [
      { [n]: ok('Ann'), [e]: { code: 1, stdout: '' } },
      { [n]: { code: 1, stdout: '' }, [e]: ok('a@b.c') },
      { [n]: { code: 1, stdout: '' }, [e]: { code: 1, stdout: '' } },
    ]) {
      const { d } = deps({ ...r, [conditional]: { code: 1, stdout: '' } });
      const res = await probeGitIdentity(d, '/g');
      expect(res.state).toBe('missing');
      expect(res.detail).toBeNull();
    }
  });
  it('is missing when not set and no conditional include could set it', async () => {
    const { d, calls } = deps({
      [n]: { code: 1, stdout: '' },
      [e]: { code: 1, stdout: '' },
      [conditional]: { code: 1, stdout: '' },
    });
    expect((await probeGitIdentity(d, '/g')).state).toBe('missing');
    expect(calls).toContain(conditional);
  });
  it('is unknown when not set but an includeIf could set it inside a repository', async () => {
    const { d } = deps({
      [n]: { code: 1, stdout: '' },
      [e]: ok('a@b.c'),
      [conditional]: ok('includeif.gitdir:~/work/.path ~/.gitconfig-work\n'),
    });
    const res = await probeGitIdentity(d, '/g');
    expect(res.state).toBe('unknown');
    expect(res.detail).toBeNull();
  });
  it('is unknown when not set and the includeIf question fails', async () => {
    const { d } = deps({
      [n]: { code: 1, stdout: '' },
      [e]: { code: 1, stdout: '' },
      [conditional]: 'throw',
    });
    expect((await probeGitIdentity(d, '/g')).state).toBe('unknown');
  });
  it('does not ask about includeIf when the identity is set', async () => {
    const { d, calls } = deps({ [n]: ok('Ann'), [e]: ok('a@b.c') });
    await probeGitIdentity(d, '/g');
    expect(calls).not.toContain(conditional);
  });
  it('is unknown when git cannot be asked', async () => {
    const { d } = deps({ [n]: 'throw', [e]: ok('a@b.c') });
    expect((await probeGitIdentity(d, '/g')).state).toBe('unknown');
  });
});

describe('probeNode', () => {
  it('names node and npm', async () => {
    const { d } = deps({
      'tool node --version': ok('v22.1.0\n'),
      'tool npm --version': ok('10.2.4\n'),
    });
    expect(await probeNode(d)).toEqual({
      id: 'node',
      state: 'ok',
      detail: 'Node 22.1.0, npm 10.2.4',
    });
  });
  it('is ok with node only when npm is not there', async () => {
    const { d } = deps({ 'tool node --version': ok('v22.1.0') });
    expect(await probeNode(d)).toMatchObject({
      state: 'ok',
      detail: 'Node 22.1.0',
    });
  });
  it('is missing when node is not found', async () => {
    const { d } = deps({});
    expect((await probeNode(d)).state).toBe('missing');
  });
  it('is unknown on a timeout or a throw', async () => {
    for (const r of [{ code: -1, stdout: '' }, 'throw'] as Reply[]) {
      const { d } = deps({ 'tool node --version': r });
      expect((await probeNode(d)).state).toBe('unknown');
    }
  });
});

describe('nodeVersion', () => {
  it("reads Node's version from the check's detail; null without one", () => {
    expect(nodeVersion('Node 22.1.0, npm 10')).toBe('22.1.0');
    expect(nodeVersion('Node v20.0.0')).toBe('20.0.0');
    expect(nodeVersion('Node 23.0.0-nightly2024, npm 10.2.4')).toBe(
      '23.0.0-nightly2024',
    );
    for (const detail of [null, '', 'npm 10.2.4', 'Node', '22.1.0'])
      expect(nodeVersion(detail), String(detail)).toBeNull();
  });
});

describe('probeAgentSignIn', () => {
  const claude = 'tool claude auth status';
  it('reads claude logged in, with the email', async () => {
    const { d } = deps({
      [claude]: ok('{\n "loggedIn": true,\n "email": "a@b.c"\n}\n'),
    });
    expect(await probeAgentSignIn(d, 'claude')).toEqual({
      state: 'ok',
      detail: 'a@b.c',
    });
  });
  it('reads claude past a login shell profile that prints braces', async () => {
    const { d } = deps({
      [claude]: ok(
        '{ welcome }\n{"theme": 1}\n{\n  "loggedIn": true,\n  "email": "a@b.c"\n}\n',
      ),
    });
    expect(await probeAgentSignIn(d, 'claude')).toEqual({
      state: 'ok',
      detail: 'a@b.c',
    });
  });
  it('reads claude logged out', async () => {
    const { d } = deps({ [claude]: ok('{"loggedIn": false}') });
    expect(await probeAgentSignIn(d, 'claude')).toEqual({
      state: 'signed-out',
      detail: null,
    });
  });
  it('is unknown for garbage, a timeout, a throw or no loggedIn', async () => {
    for (const r of [
      ok('nope'),
      ok('{"x":1}'),
      { code: -1, stdout: '' },
      'throw',
    ] as Reply[]) {
      const { d } = deps({ [claude]: r });
      expect((await probeAgentSignIn(d, 'claude')).state).toBe('unknown');
    }
  });
  const oc = 'tool opencode auth list';
  it('reads opencode credentials through colour codes', async () => {
    const { d } = deps({
      [oc]: ok('\x1b[90m└\x1b[0m  \x1b[32m1\x1b[0m credentials\n'),
    });
    expect((await probeAgentSignIn(d, 'opencode')).state).toBe('ok');
  });
  it('is unknown for 0 credentials or no such line', async () => {
    for (const out of ['0 credentials', 'hello']) {
      const { d } = deps({ [oc]: ok(out) });
      expect((await probeAgentSignIn(d, 'opencode')).state).toBe('unknown');
    }
  });
  it('reads codex’s words, on either stream', async () => {
    const codex = 'tool codex login status';
    const said = async (r: Reply) =>
      (await probeAgentSignIn(deps({ [codex]: r }).d, 'codex')).state;
    expect(await said(ok('Logged in using ChatGPT\n'))).toBe('ok');
    expect(
      await said({ code: 0, stdout: '', stderr: 'Logged in using an API key' }),
    ).toBe('ok');
    expect(await said({ code: 1, stdout: '', stderr: 'Not logged in\n' })).toBe(
      'signed-out',
    );
    expect(await said({ code: 1, stdout: 'boom' })).toBe('unknown');
    expect(await said('throw')).toBe('unknown');
  });
  const file = path.join('/home/me', '.copilot', 'config.json');
  it('reads the copilot login from its config file and never runs copilot', async () => {
    const { d, calls } = deps(
      {},
      {
        files: {
          [file]:
            '{"logged_in_users":[{"host":"https://github.com","login":"ann"}]}',
        },
      },
    );
    expect(await probeAgentSignIn(d, 'copilot')).toEqual({
      state: 'ok',
      detail: 'ann',
    });
    expect(calls).toEqual([]);
  });
  it('reads last_logged_in_user', async () => {
    const { d } = deps(
      {},
      { files: { [file]: '{"last_logged_in_user":{"login":"bob"}}' } },
    );
    expect(await probeAgentSignIn(d, 'copilot')).toEqual({
      state: 'ok',
      detail: 'bob',
    });
  });
  it('is unknown for an absent, empty or malformed copilot file', async () => {
    for (const files of [
      {},
      { [file]: '{"logged_in_users":[]}' },
      { [file]: 'not json' },
    ]) {
      const { d } = deps({}, { files });
      expect((await probeAgentSignIn(d, 'copilot')).state).toBe('unknown');
    }
  });
});

describe('probeAz', () => {
  const show = 'tool az account show -o json';
  it('is ok with the signed-in account', async () => {
    const { d } = deps({
      [show]: ok(JSON.stringify({ user: { name: 'me@example.com' } })),
    });
    expect(await probeAz(d)).toEqual({
      id: 'az',
      state: 'ok',
      detail: 'me@example.com',
    });
  });
  it('is missing when the shell cannot find az', async () => {
    const { d } = deps({
      [show]: { code: 127, stdout: '', stderr: 'zsh: command not found: az' },
    });
    expect((await probeAz(d)).state).toBe('missing');
  });
  it("is missing when PowerShell does not know the term 'az'", async () => {
    const { d } = deps({
      [show]: {
        code: 1,
        stdout: '',
        stderr: "The term 'az' is not recognized as a name of a cmdlet",
      },
    });
    expect((await probeAz(d)).state).toBe('missing');
  });
  it('is signed out when az asks for az login', async () => {
    const { d } = deps({
      [show]: {
        code: 1,
        stdout: '',
        stderr: "ERROR: Please run 'az login' to setup account.",
      },
    });
    expect(await probeAz(d)).toEqual({
      id: 'az',
      state: 'signed-out',
      detail: null,
    });
  });
  it('is unknown when az could not be run or answered something else', async () => {
    expect((await probeAz(deps({ [show]: 'throw' }).d)).state).toBe('unknown');
    expect(
      (await probeAz(deps({ [show]: { code: -1, stdout: '' } }).d)).state,
    ).toBe('unknown');
    expect(
      (
        await probeAz(
          deps({ [show]: { code: 1, stdout: '', stderr: 'boom' } }).d,
        )
      ).state,
    ).toBe('unknown');
  });
});
