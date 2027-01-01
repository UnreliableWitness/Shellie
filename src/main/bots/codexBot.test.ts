import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rulePaths } from '../agents/claudeOutput';
import { noteCopy } from '../agents/closedPlaces';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentProbe } from '../../shared/agents';
import { TOOLS_TOKEN } from '../agents/closedCodex';
import { judge } from '../agents/folderRules';
import type { runWithInput } from '../agents/run';
import {
  codexAnswer as answer,
  codexBegin as begin,
  CODEX_SESSION as SESSION,
  codexRequest,
} from '../test-helpers/codex';
import { testPlatform } from '../test-helpers/shell';
import { agentCall } from './agentCall';
import { BotUsedUp } from './opencodeBot';
import { codexBotCall, codexBotRules, testCodexBot } from './codexBot';
import { BotCallFailed } from './opencodeBot';

const MODEL = 'gpt-6.3-astra';
type Options = Parameters<typeof runWithInput>[1];
/** The run as the stand-in Codex sees it. */
type Seen = {
  args: string[];
  o: Options;
  tool: (name: string, args: object) => Promise<string>;
  say: (...lines: object[]) => string;
};

let root: string;
let home: string;
let work: string;
let out: string;
let found: AgentProbe;
let started: number;
beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-codexbot-')),
  );
  [home, work, out] = ['home', 'work', 'out'].map((d) =>
    path.join(root, d),
  ) as [string, string, string];
  for (const d of [home, work, out]) fs.mkdirSync(d);
  found = { found: true, version: '0.180.0', path: '/bin/codex' };
  started = 0;
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

const request = (id: string, model = MODEL) => codexRequest(home, id, model);

const deps = (codex: (s: Seen) => Promise<string>) => ({
  platform: {
    ...testPlatform(),
    codexCommand: (_base?: string, args: string[] = []) => ({
      command: 'codex',
      args,
    }),
  },
  run: (async (cmd, o) => {
    started += 1;
    const url = /url='([^']+)'/.exec(cmd.args.join(' '))![1]!;
    return codex({
      args: cmd.args,
      o,
      tool: async (name, args) => {
        const r = await fetch(url, {
          method: 'POST',
          headers: { authorization: `Bearer ${cmd.env![TOOLS_TOKEN]}` },
          body: JSON.stringify({
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
          }),
        });
        return JSON.stringify(await r.json());
      },
      say: (...lines) => {
        const text = lines.map((l) => JSON.stringify(l));
        for (const l of text) o.onLine?.(l);
        return text.join('\n');
      },
    });
  }) as typeof runWithInput,
  codex: { home, find: async () => found },
});
const options = () => ({
  model: MODEL,
  work,
  out,
  prompt: 'Triage it.',
  timeoutMs: 20_000,
  signal: new AbortController().signal,
});
const good = async (s: Seen) => {
  const begun = s.say(begin);
  request('r1');
  return `${begun}\n${s.say(...answer('Done.'))}`;
};

describe('what a bot may do on Codex', () => {
  it('is what it may on Claude Code: read its folder, write in out', () => {
    expect(codexBotRules('/w', '/o', false)).toMatchObject({
      base: '/w',
      read: ['/w'],
      write: ['/o'],
    });
  });
  it('and for a fix its worktree', () => {
    expect(codexBotRules('/w', '/o', true)).toMatchObject({
      base: '/w',
      read: ['/w'],
      write: ['/o', '/w'],
    });
  });

  /** Written out here too, so that a name that falls out of the list is seen. */
  const CLOSED = [
    // What Claude Code protects.
    '.git',
    '.config/git',
    '.vscode',
    '.idea',
    '.husky',
    '.cargo',
    '.devcontainer',
    '.yarn',
    '.mvn',
    '.claude',
    '.gitconfig',
    '.gitmodules',
    '.bashrc',
    '.bash_profile',
    '.bash_login',
    '.bash_aliases',
    '.bash_logout',
    '.zshrc',
    '.zprofile',
    '.zshenv',
    '.zlogin',
    '.zlogout',
    '.profile',
    '.envrc',
    '.npmrc',
    '.yarnrc',
    '.yarnrc.yml',
    '.pnp.cjs',
    '.pnp.loader.mjs',
    '.pnpmfile.cjs',
    'bunfig.toml',
    '.bunfig.toml',
    '.bazelrc',
    '.bazelversion',
    '.bazeliskrc',
    '.pre-commit-config.yaml',
    'lefthook.yml',
    'lefthook.yaml',
    '.lefthook.yml',
    '.lefthook.yaml',
    'gradle-wrapper.properties',
    'maven-wrapper.properties',
    '.devcontainer.json',
    '.ripgreprc',
    'pyrightconfig.json',
    '.mcp.json',
    '.claude.json',
    // What Shellie adds.
    '.codex',
    '.opencode',
    '.agents',
  ];
  const write = (asked: string, edit = true) =>
    judge(codexBotRules(work, out, edit), 'write', asked);

  it.each(CLOSED)('never changes %s, wherever it is', async (name) => {
    const no = {
      ok: false,
      why: `This file may not be changed: ${name} is protected.`,
    };
    for (const asked of [
      name,
      `${name}/x`,
      `a/b/${name}`,
      `a/${name}/b/x`,
      `a/${name.toUpperCase()}`,
      path.join(out, name),
    ])
      expect(await write(asked), asked).toEqual(no);
    // Nor in the only folder of a bot that changes no code.
    expect(await write(path.join(out, name), false)).toEqual(no);
    // Reading is another matter, but for git's own.
    const rules = codexBotRules(work, out, true);
    expect((await judge(rules, 'read', name)).ok).toBe(name !== '.git');
  });
  it.each([
    'npmrc.md',
    '.npmrc.md',
    'my.npmrc',
    'src/vscode/x.ts',
    'src/git/x.ts',
    '.config/x.json',
    '.config/a/git',
    '.config/github/x',
    'x.config/git',
    'git/.config',
    '.github/workflows/x.yml',
    '.gitignore',
    '.gitattributes',
    '.yarnrc.yaml',
    '.pnp.data.json',
    'gradle/other.properties',
    'gradle/wrapper/x.properties',
    'lefthook.md',
    'cargo/config.toml',
    'package.json',
  ])('may change %s', async (name) => {
    expect((await write(name)).ok).toBe(true);
  });
  it('knows a pair of names through a link to either', async () => {
    fs.mkdirSync(path.join(work, '.config', 'git'), { recursive: true });
    const link = (to: string, name: string) =>
      fs.symlinkSync(path.join(work, to), path.join(work, name), 'junction');
    link('.config', 'settings');
    link('.config/git', 'plain');
    for (const asked of ['settings/git/config', 'plain/config'])
      expect((await write(asked)).ok, asked).toBe(false);
    expect((await write('settings/x.json')).ok).toBe(true);
  });

  it.each([false, true])(
    'holds for the run’s tools (edit %s)',
    async (edit) => {
      let said: string[] = [];
      await codexBotCall(
        deps(async (s) => {
          said = [
            await s.tool('write_file', {
              path: path.join(out, 'report.json'),
              content: '{}',
            }),
            await s.tool('write_file', { path: 'a.txt', content: 'x' }),
            await s.tool('write_file', { path: '.git', content: 'x' }),
            await s.tool('write_file', { path: '.npmrc', content: 'x' }),
            await s.tool('read_file', { path: path.join(root, 'x.txt') }),
          ];
          return good(s);
        }),
        { ...options(), edit },
      );
      expect(fs.existsSync(path.join(out, 'report.json'))).toBe(true);
      expect(fs.existsSync(path.join(work, 'a.txt'))).toBe(edit);
      expect(fs.existsSync(path.join(work, '.git'))).toBe(false);
      expect(fs.existsSync(path.join(work, '.npmrc'))).toBe(false);
      if (edit) expect(said[3]).toContain('.npmrc is protected');
      expect(said[4]).toContain('outside the folders');
    },
  );
});

describe('a Codex bot call', () => {
  it('leaves closed what a repository and the brain in its folder close', async () => {
    noteCopy(path.join(work, 'brain'), path.join(work, 'brain'));
    for (const dir of ['brain', 'repos/api']) {
      fs.mkdirSync(path.join(work, dir, '.claude'), { recursive: true });
      fs.writeFileSync(
        path.join(work, dir, '.claude', 'settings.json'),
        JSON.stringify({ permissions: { deny: ['Read(./hr/**)'] } }),
      );
      for (const f of ['hr/a.md', 'b.md']) {
        fs.mkdirSync(path.dirname(path.join(work, dir, f)), {
          recursive: true,
        });
        fs.writeFileSync(path.join(work, dir, f), 'TEXT');
      }
    }
    const open: string[] = [];
    await codexBotCall(
      deps(async (s) => {
        for (const f of ['brain/hr/a.md', 'brain/b.md'])
          for (const p of [f, f.replace('brain', 'repos/api')])
            if ((await s.tool('read_file', { path: p })).includes('TEXT'))
              open.push(p);
        return good(s);
      }),
      options(),
    );
    expect(open).toEqual(['brain/b.md', 'repos/api/b.md']);
  });

  it('says in its log which copy is closed to it', async () => {
    const api = path.join(work, 'repos', 'api');
    fs.mkdirSync(path.join(api, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(api, '.claude', 'settings.json'),
      JSON.stringify({ permissions: { deny: [`Read(${rulePaths(api)[0]})`] } }),
    );
    fs.mkdirSync(path.join(work, 'repos', 'web'));
    const lines: string[] = [];
    await codexBotCall(deps(good), {
      ...options(),
      onLine: (l) => lines.push(l),
    });
    expect(lines[0]).toBe(
      'Closed to this run by settings on this computer: repos/api',
    );
  });

  it('goes by no rule for a whole tool', async () => {
    fs.mkdirSync(path.join(work, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(work, '.claude', 'settings.json'),
      JSON.stringify({ permissions: { deny: ['Edit', 'Read(**)'] } }),
    );
    fs.writeFileSync(path.join(work, 'a.md'), 'TEXT');
    let said = '';
    await codexBotCall(
      deps(async (s) => {
        said = await s.tool('read_file', { path: 'a.md' });
        return good(s);
      }),
      options(),
    );
    expect(said).toContain('TEXT');
  });

  it('runs in the work folder, and tells its session as soon as it is known', async () => {
    const onSession = vi.fn();
    let options_: Options | null = null;
    const r = await codexBotCall(
      deps(async (s) => {
        options_ = s.o;
        s.say(begin);
        expect(onSession).toHaveBeenCalledWith(SESSION);
        return good(s);
      }),
      { ...options(), onSession },
    );
    expect(r).toEqual({ sessionId: SESSION, others: [] });
    expect(options_).toMatchObject({
      cwd: work,
      input: expect.stringMatching(/\n\nTriage it\.$/),
    });
    expect(onSession).toHaveBeenCalledTimes(1);
  });

  it('names a model that took part beside the chosen one', async () => {
    const r = await codexBotCall(
      deps(async (s) => {
        request('r0', 'gpt-5.6-luna');
        request('r2', 'gpt-5.6-luna');
        // The same model, in its cheaper lane.
        request('r3', `${MODEL}-flex`);
        return good(s);
      }),
      options(),
    );
    expect(r.others).toEqual(['gpt-5.6-luna']);
  });

  it('starts nothing without a Codex that keeps to the limits', async () => {
    const onUsed = vi.fn();
    const call = () =>
      codexBotCall({ ...deps(good), onUsed }, options()).catch(
        (e: BotCallFailed) => e.reason,
      );
    found = { found: true, version: '0.179.2', path: '/bin/codex' };
    expect(await call()).toBe(
      'This needs Codex 0.180.0 or later, and this computer has 0.179.2.',
    );
    found = { found: false, version: null, path: null };
    expect(await call()).toBe('Codex is not on this computer.');
    expect(started).toBe(0);
    expect(onUsed).not.toHaveBeenCalled();
  });

  it('starts nothing when it was stopped while Codex was looked for', async () => {
    const stop = new AbortController();
    const d = deps(good);
    const going = codexBotCall(
      {
        ...d,
        codex: {
          home,
          find: async () => {
            stop.abort();
            return found;
          },
        },
      },
      { ...options(), signal: stop.signal },
    );
    await expect(going).rejects.toMatchObject({ reason: 'stopped' });
    expect(started).toBe(0);
  });

  it('fails when nothing says which model answered: its cost would be on no bill', async () => {
    await expect(
      codexBotCall(
        deps(async (s) => s.say(begin, ...answer('Done.'))),
        options(),
      ),
    ).rejects.toMatchObject({
      reason: 'Codex did not say which model answered',
    });
  });
});

describe('what a Codex run used', () => {
  const run = (codex: (s: Seen) => Promise<string>, signal?: AbortSignal) => {
    const onUsed = vi.fn();
    const onUsing = vi.fn();
    const going = agentCall(
      { ...deps(codex), sessionModels: () => [], onUsed, onUsing },
      {
        ...options(),
        project: 'c1',
        model: `codex:${MODEL}`,
        ...(signal ? { signal } : {}),
      },
    );
    return { going, onUsed, onUsing };
  };
  // 60 new, 40 cached and 10 out.
  const once = (onUsed: ReturnType<typeof vi.fn>) => {
    expect(onUsed).toHaveBeenCalledTimes(1);
    const used = onUsed.mock.calls[0]![0] as { tokens: number; eur: number };
    expect(used.tokens).toBe(110);
    expect(used.eur).toBeGreaterThan(0);
  };

  it('is told once when it ends well', async () => {
    const { going, onUsed, onUsing } = run(good);
    await going;
    once(onUsed);
    expect(onUsing).toHaveBeenLastCalledWith(onUsed.mock.calls[0]![0]);
  });
  it('and when it fails', async () => {
    const { going, onUsed } = run(async (s) => {
      s.say(begin);
      request('r1');
      return s.say({ type: 'turn.failed', error: { message: 'no luck' } });
    });
    await expect(going).rejects.toMatchObject({
      reason: 'Codex stopped: no luck',
    });
    once(onUsed);
  });
  it.each([
    ['Your workspace is out of credits.', true],
    ['You hit your spend cap set by the owner of your workspace.', true],
    ['Quota exceeded. Check your plan and billing details.', true],
    ["You've hit your usage limit.", true],
    ['no luck', false],
  ])('tells this computer that Codex is used up: %s', async (message, is) => {
    const usedUp = vi.fn(async () => undefined);
    const d = deps(async (s) => {
      s.say(begin);
      request('r1');
      return s.say({ type: 'turn.failed', error: { message } });
    });
    const e = await agentCall(
      {
        ...d,
        codex: { ...d.codex, usedUp },
        sessionModels: () => [],
      },
      { ...options(), project: 'c1', model: `codex:${MODEL}` },
    ).catch((x: unknown) => x);
    expect(e).toMatchObject({ reason: `Codex stopped: ${message}` });
    expect(e instanceof BotUsedUp).toBe(is);
    expect(usedUp).toHaveBeenCalledTimes(is ? 1 : 0);
  });
  it('and when it is stopped', async () => {
    const stop = new AbortController();
    const { going, onUsed } = run(async (s) => {
      s.say(begin);
      request('r1');
      return new Promise((_, reject) => {
        s.o.signal!.addEventListener('abort', () => reject(new Error('gone')));
        stop.abort();
      });
    }, stop.signal);
    await expect(going).rejects.toMatchObject({ reason: 'stopped' });
    once(onUsed);
  });
  it('has no euros when a model has no price', async () => {
    const { going, onUsed } = run(async (s) => {
      request('r0', 'gpt-nobody-knows');
      return good(s);
    });
    await going;
    expect(onUsed).toHaveBeenCalledWith({
      tokens: 220,
      newTokens: 140,
      eur: null,
    });
  });
});

it('a name that is no Codex model starts nothing', async () => {
  await expect(
    agentCall(
      { ...deps(good), sessionModels: () => [] },
      { ...options(), project: 'c1', model: 'codex:gpt 6' },
    ),
  ).rejects.toMatchObject({ reason: 'Not a Codex model' });
  expect(started).toBe(0);
});

describe('trying a model', () => {
  it('is good when the answer holds the word of the file', async () => {
    const r = await testCodexBot(
      deps(async (s) => {
        const read = await s.tool('read_file', { path: 'word.txt' });
        const word = /[\da-f]{12}/.exec(read)![0];
        // The word itself is not in what it was asked.
        expect(s.o.input).not.toContain(word);
        s.say(begin);
        request('r1');
        return s.say(...answer(`It is ${word}.`));
      }),
      MODEL,
      path.join(root, 'test'),
    );
    expect(r).toBeNull();
  });
  it('gives two tests at once a file each, and leaves nothing behind', async () => {
    const test = path.join(root, 'test');
    let there = 0;
    let bothThere: () => void;
    const both = new Promise<void>((ok) => (bothThere = ok));
    const words: string[] = [];
    const d = deps(async (s) => {
      if (++there === 2) bothThere();
      await both;
      const read = await s.tool('read_file', { path: 'word.txt' });
      words.push(/[\da-f]{12}/.exec(read)![0]);
      s.say(begin);
      request(`r${words.length}`);
      return s.say(...answer(`It is ${words.at(-1)}.`));
    });
    const asked = [1, 2].map(() => testCodexBot(d, MODEL, test));
    expect(await Promise.all(asked)).toEqual([null, null]);
    expect(new Set(words).size).toBe(2);
    expect(fs.readdirSync(test)).toEqual([]);
  });
  it('is not good without it, with another model, or without Codex', async () => {
    const test = (codex: (s: Seen) => Promise<string>) =>
      testCodexBot(deps(codex), MODEL, path.join(root, 'test'));
    expect(await test(good)).toEqual({
      message: 'Codex answered, but did not read a file with Shellie’s tools',
    });
    expect(
      await test(async (s) => {
        request('r0', 'gpt-5.6-luna');
        return good(s);
      }),
    ).toEqual({ message: 'Another model answered as well: gpt-5.6-luna' });
    found = { found: false, version: null, path: null };
    expect(await test(good)).toEqual({
      message: 'Codex is not on this computer.',
    });
  });
});
