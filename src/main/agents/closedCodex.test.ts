import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OUT_OF_USAGE } from '../brain/jobReason';
import { BotCallFailed, BotWentQuiet } from '../bots/opencodeBot';
import { CodexSessionReader } from '../budget/codexSessions';
import {
  closedCodex,
  closedCodexArgs,
  namedSkills,
  TOOLS_TOKEN,
} from './closedCodex';
import { setupReason } from '../bots/run/driver';
import type { Tool } from './fileTools';
import { judge, type FolderRules } from './folderRules';
import { ExitError, type runWithInput } from './run';

const url = 'http://127.0.0.1:5/mcp';
const SESSION = '01a2cb16-3ac8-7312-8596-c5f83793d95c';
/** The values that follow each `flag`. */
const pairs = (args: string[], flag: string) =>
  args.flatMap((a, i) => (args[i - 1] === flag ? [a] : []));

describe('the skills that a prompt names', () => {
  it('are switched off, each once, as Codex reads their names', () => {
    expect(
      namedSkills(
        'Use $a-b, $a-b and ($my_plug:do), pay $5. $ x, $é, $$c, x$d',
      ),
    ).toEqual({
      prompt: 'Use $a-b, $a-b and ($my_plug:do), pay $5. $ x, $é, $$c, x$d',
      names: ['a-b', 'my_plug:do', '5', 'c', 'd'],
    });
    expect(namedSkills('None.')).toEqual({ prompt: 'None.', names: [] });
  });

  it('get a space when they are a link: Codex goes by its path, whatever the name', () => {
    expect(
      namedSkills('[$a](/x/SKILL.md) [$b] \n(skill://c) [$d] and [e](f)'),
    ).toEqual({
      prompt: '[$ a](/x/SKILL.md) [$ b] \n(skill://c) [$d] and [e](f)',
      names: ['d'],
    });
  });

  it('get a space when there are too many for a command line on Windows', () => {
    const many = Array.from({ length: 400 }, (_, i) => `$skill-${i}`);
    const { prompt, names } = namedSkills(many.join(' '));
    expect(names.length).toBeGreaterThan(50);
    expect(prompt).toBe(
      many
        .map((m, i) => (i < names.length ? m : m.replace('$', '$ ')))
        .join(' '),
    );
    const a = closedCodexArgs({ model: 'gpt-6.3-astra', url, skills: names });
    expect(a.join(' ').length).toBeLessThan(6000);
    // The start of a name that stays is not that name.
    expect(namedSkills(`$${'x'.repeat(9000)} $y`)).toEqual({
      prompt: `$ ${'x'.repeat(9000)} $y`,
      names: ['y'],
    });
  });
});

describe('closedCodexArgs', () => {
  it('switches off the skills it is given, also when a session goes on', () => {
    for (const resume of [null, SESSION]) {
      const a = closedCodexArgs({
        model: 'gpt-6.3-astra',
        url,
        resume,
        skills: ['a', 'p:b'],
      });
      expect(pairs(a, '-c')).toContain(
        "skills.config=[{name='a',enabled=false},{name='p:b',enabled=false}]",
      );
      expect(a.at(-1)).toBe('-');
    }
    expect(
      closedCodexArgs({ model: 'gpt-6.3-astra', url }).join(),
    ).not.toContain('skills.config');
  });

  const OFF = [
    'shell_tool',
    'unified_exec',
    'apps',
    'plugins',
    'hooks',
    'multi_agent',
    'multi_agent_v2',
    'image_generation',
    'browser_use',
    'computer_use',
    'goals',
    'view_image',
    'skill_mcp_dependency_install',
  ];
  const LIMITS = [
    "approval_policy='never'",
    'project_doc_max_bytes=0',
    'skills.include_instructions=false',
    'include_permissions_instructions=false',
    "default_permissions='closed'",
    "permissions.closed.filesystem={':minimal'='read',':tmpdir'='deny',':slash_tmp'='deny'}",
    `mcp_servers.shellie={url='${url}',bearer_token_env_var='SHELLIE_TOOLS_TOKEN',required=true,default_tools_approval_mode='approve'}`,
  ];
  const isClosed = (a: string[]) => {
    expect(pairs(a, '--disable')).toEqual(OFF);
    expect(pairs(a, '-c')).toEqual(expect.arrayContaining(LIMITS));
    expect(pairs(a, '--web-search')).toEqual(['disabled']);
    expect(pairs(a, '-m')).toEqual(['gpt-6.3-astra']);
    expect(a.at(-1)).toBe('-');
    // Neither survives every Windows shell.
    expect(a.join('')).not.toMatch(/["\s]/);
  };

  it('takes away all that is Codex’s own', () => {
    const a = closedCodexArgs({ model: 'gpt-6.3-astra', url });
    expect(a.slice(0, 5)).toEqual([
      'exec',
      '--json',
      '--ignore-user-config',
      '--ignore-rules',
      '--skip-git-repo-check',
    ]);
    expect(a).toContain('--no-subagents');
    isClosed(a);
  });

  it('holds a session that goes on to the same', () => {
    const a = closedCodexArgs({ model: 'gpt-6.3-astra', url, resume: SESSION });
    expect(a.slice(0, 7)).toEqual([
      'exec',
      'resume',
      SESSION,
      '--json',
      '--ignore-user-config',
      '--ignore-rules',
      '--skip-git-repo-check',
    ]);
    // `exec resume` does not know the flag.
    expect(a).not.toContain('--no-subagents');
    expect(pairs(a, '-c')).toContain('agents.enabled=false');
    isClosed(a);
  });

  it('names no server for a run without tools', () => {
    for (const resume of [null, SESSION]) {
      const o = { model: 'gpt-6.3-astra', resume };
      const settings = (a: string[]) => pairs(a, '-c');
      const without = closedCodexArgs({ ...o, url: null });
      expect(without.join(' ')).not.toMatch(/mcp_servers|shellie/i);
      // All else is as closed as with them.
      expect(without.filter((a) => a !== '-c')).toEqual(
        closedCodexArgs({ ...o, url }).filter(
          (a) => a !== '-c' && !a.startsWith('mcp_servers'),
        ),
      );
      expect(settings(without)).toHaveLength(
        settings(closedCodexArgs({ ...o, url })).length - 1,
      );
    }
  });

  it('refuses what is not a model or a session', () => {
    for (const model of ['x y', '', '-c', "a'b", 'a\n', 'a;b', 'a/b'])
      expect(() => closedCodexArgs({ model, url }), model).toThrow(
        BotCallFailed,
      );
    for (const resume of ['--last', 'nope', 'a b', '', `${SESSION}'`])
      expect(
        () => closedCodexArgs({ model: 'gpt-6', url, resume }),
        resume,
      ).toThrow(BotCallFailed);
  });
});

type Options = Parameters<typeof runWithInput>[1];
type Started = { args: string[]; o: Options; url: string; token: string };
const recorded = (name: string) =>
  fs
    .readFileSync(
      path.join(__dirname, '__fixtures__', 'codex', `${name}.jsonl`),
      'utf8',
    )
    .trim()
    .split('\n');
const started = JSON.stringify({ type: 'thread.started', thread_id: SESSION });
/** Until it is told to stop, as `runWithInput` does. */
const untilStopped = (o: Options) =>
  new Promise<string>((_, reject) => {
    const stop = () => reject(new Error('stopped'));
    if (o.signal!.aborted) stop();
    o.signal!.addEventListener('abort', stop);
  });

let root: string;
let home: string;
let work: string;
let seen: Started | null;
beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-closed-')),
  );
  home = path.join(root, 'home');
  work = path.join(root, 'work');
  fs.mkdirSync(home);
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, 'a.txt'), 'IN-WORK');
  seen = null;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

const call = (
  codex: (s: Started) => Promise<string>,
  over: Partial<Parameters<typeof closedCodex>[1]> = {},
  extraArgs?: string[],
) =>
  closedCodex(
    {
      platform: {
        codexCommand: (_base, args = []) => ({ command: 'codex', args }),
      },
      home,
      extraArgs,
      run: (cmd, o) => {
        // Both are empty for a run without tools.
        const at = /url='([^']+)'/.exec(cmd.args.join(' '))?.[1] ?? '';
        const token = cmd.env?.[TOOLS_TOKEN] ?? '';
        seen = { args: cmd.args, o, url: at, token };
        return codex(seen);
      },
    },
    {
      model: 'gpt-6.3-astra',
      rules: { base: work, read: [work], write: [] },
      cwd: work,
      prompt: 'the-prompt',
      timeoutMs: 60_000,
      signal: new AbortController().signal,
      ...over,
    },
  );
const why = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error('it did not fail');
    },
    (e: BotCallFailed) => {
      expect(e).toBeInstanceOf(BotCallFailed);
      return e;
    },
  );
const ask = (s: Started, params: object) =>
  fetch(s.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${s.token}` },
    body: JSON.stringify({ id: 1, method: 'tools/call', params }),
  }).then((r) => r.json());
const isShut = () => expect(fetch(seen!.url)).rejects.toThrow('fetch failed');
const say = (s: Started, lines: string[]) => {
  for (const line of lines) s.o.onLine?.(line);
  return lines.join('\n');
};

/** What Codex itself writes of a request in its session file. */
const file = () =>
  path.join(home, 'sessions', '2026', '12', '31', `rollout-1-${SESSION}.jsonl`);
const used = (id: string) => {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const row = (type: string, payload: object) =>
    `${JSON.stringify({ timestamp: '2026-12-31T08:00:00.000Z', type, payload })}\n`;
  if (!fs.existsSync(file()))
    fs.writeFileSync(file(), row('session_meta', { id: SESSION, cwd: work }));
  fs.appendFileSync(
    file(),
    row('token_usage_record', {
      response_id: id,
      model: 'gpt-6.3-astra',
      usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 10 },
    }),
  );
};
const ONE = {
  model: 'gpt-6.3-astra',
  size: 100,
  t: {
    inputTokens: 60,
    cacheReadTokens: 40,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    outputTokens: 10,
  },
};

describe('closedCodex', () => {
  it('gives the answer, with Shellie’s tools there while it runs', async () => {
    let read: unknown;
    const r = await call(async (s) => {
      read = await ask(s, { name: 'read_file', arguments: { path: 'a.txt' } });
      used('r1');
      return say(s, [started, ...recorded('good').slice(1)]);
    });
    expect(JSON.stringify(read)).toContain('IN-WORK');
    expect(r).toEqual({ sessionId: SESSION, text: 'DONE', requests: [ONE] });
    expect(seen!.o.cwd).toBe(work);
    expect(seen!.o.agent!.tool).toBe('codex');
    // Codex prints it under a name of its own, so whoever counts the hours has to be told.
    expect(seen!.o.agent!.session!()).toBe(SESSION);
    await isShut();
  });

  it.each([null, SESSION])(
    'begins the prompt with how files are reached, session: %s',
    async (resume) => {
      const told = async (write: string[]) => {
        await call(
          async (s) => say(s, [started, ...recorded('good').slice(1)]),
          {
            resume,
            rules: { base: work, read: [work], write },
          },
        );
        return seen!.o.input;
      };
      const rest =
        'What Codex says about its own sandbox does not apply to them: each tool says so itself when a path is not open to it.\n\nthe-prompt';
      const readers =
        'mcp__shellie__read_file, mcp__shellie__list_files, mcp__shellie__search_files';
      expect(await told([])).toBe(
        `Files here are reached only with these tools: ${readers}. ${rest}`,
      );
      expect(await told([root])).toBe(
        `Files here are reached only with these tools: ${readers}, mcp__shellie__write_file, mcp__shellie__edit_file. ${rest}`,
      );
    },
  );

  it('gives a run the extra tools too, and names them', async () => {
    const git: Tool = {
      name: 'git_read',
      description: 'Reads git.',
      inputSchema: { type: 'object' },
      call: async () => ({ text: 'GIT' }),
    };
    let said: unknown;
    await call(
      async (s) => {
        said = await ask(s, { name: 'git_read', arguments: {} });
        return say(s, recorded('good'));
      },
      {
        rules: { base: work, read: [work], write: [] },
        extraTools: () => [git],
      },
    );
    expect(JSON.stringify(said)).toContain('GIT');
    expect(seen!.o.input).toContain(
      'mcp__shellie__search_files, mcp__shellie__git_read. What',
    );
  });

  it.each([null, SESSION])(
    'gives a run without rules no tools and says nothing of them, session: %s',
    async (resume) => {
      await call(
        async (s) =>
          say(s, [
            started,
            ...recorded('good')
              .slice(1)
              .filter((line) => !line.includes('mcp_tool_call')),
          ]),
        {
          rules: null,
          resume,
        },
      );
      expect(seen!.o.input).toBe('the-prompt');
      expect(seen!.args.join(' ')).not.toContain('mcp_servers');
      expect(seen!.token).toBe('');
    },
  );

  const config = (rules: string) =>
    fs.writeFileSync(
      path.join(home, 'config.toml'),
      `default_permissions = 'm'\n[permissions.m.filesystem]\n${rules}\n`,
    );
  const claude = (dir: string, rule: string) => {
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.claude', 'settings.json'),
      JSON.stringify({ permissions: { deny: [rule] } }),
    );
  };

  it('keeps to what the person and the folders close, in the extra tools too', async () => {
    config(`'${path.join(work, 'codex.txt')}' = 'deny'`);
    claude(work, 'Read(claude.txt)');
    const repo = path.join(work, 'repos', 'api');
    claude(repo, 'Read(./own.txt)');
    const files = ['a.txt', 'codex.txt', 'claude.txt', 'repos/api/own.txt'];
    for (const f of files) fs.writeFileSync(path.join(work, f), `TEXT ${f}`);
    let given: FolderRules | null = null;
    const said: string[] = [];
    await call(
      async (s) => {
        for (const f of files)
          said.push(
            JSON.stringify(
              await ask(s, { name: 'read_file', arguments: { path: f } }),
            ),
          );
        return say(s, recorded('good'));
      },
      {
        rules: { base: work, read: [work], write: [] },
        copies: [repo],
        extraTools: (rules) => {
          given = rules;
          return [];
        },
      },
    );
    expect(said.map((x) => x.includes('TEXT'))).toEqual([
      true,
      false,
      false,
      false,
    ]);
    for (const f of files.slice(1))
      expect((await judge(given!, 'read', f)).ok, f).toBe(false);
  });

  it('does not start when the rules of the person cannot be read', async () => {
    fs.writeFileSync(path.join(home, 'config.toml'), 'x = "');
    const e = await why(call(async () => ''));
    expect(e.reason).toContain(path.join(home, 'config.toml'));
    expect(seen).toBeNull();
  });

  it('does not start in a folder that they close', async () => {
    config(`'${work}' = 'deny'`);
    const closes =
      'Settings for Codex or Claude Code on this computer close the folder this works in';
    expect((await why(call(async () => ''))).reason).toBe(closes);
    fs.rmSync(path.join(home, 'config.toml'));
    claude(work, 'Edit');
    const rules = { base: work, read: [work], write: [work] };
    expect((await why(call(async () => '', { rules }))).reason).toBe(closes);
    expect(seen).toBeNull();
  });

  it('starts nothing when a rule is not written well, and says so', async () => {
    const closed = [{ folder: work, read: ['/keys'] }];
    const rules = { base: work, read: [work], write: [], closed };
    const e = await why(call(async () => '', { rules }));
    expect(e.reason).toBe('Shellie could not start its tools for Codex');
    expect(e.detail).toContain('/keys');
    expect(seen).toBeNull();
  });

  it('has no extra tools without rules, by its types', () => {
    type O = Parameters<typeof closedCodex>[1];
    const base = {} as Omit<O, 'rules' | 'extraTools'>;
    // @ts-expect-error A run without rules has no tools at all.
    const both: O = { ...base, rules: null, extraTools: () => [] };
    expect(both.rules).toBeNull();
  });

  it('tells its session once, as soon as Codex names it', async () => {
    const onSession = vi.fn();
    await call(
      async (s) => {
        say(s, [started]);
        expect(onSession).toHaveBeenCalledWith(SESSION);
        return say(s, [started, ...recorded('good').slice(1)]);
      },
      { onSession },
    );
    expect(onSession).toHaveBeenCalledTimes(1);
  });

  it('keeps the token and the prompt off the command line, and writes nothing in Codex’s folder', async () => {
    await call(async (s) => say(s, recorded('good')));
    expect(seen!.token).toMatch(/^\w{64}$/);
    expect(seen!.args.join(' ')).not.toContain(seen!.token);
    expect(seen!.args.join(' ')).not.toContain('the-prompt');
    expect(fs.readdirSync(home)).toEqual([]);
  });

  it('puts what a test adds before the prompt’s place', async () => {
    await call(async (s) => say(s, recorded('good')), {}, ['-c', 'x=1']);
    expect(seen!.args.slice(-3)).toEqual(['-c', 'x=1', '-']);
  });

  it('starts nothing for what is not a model', async () => {
    const e = await why(call(async () => '', { model: 'x y' }));
    expect(e.reason).toBe('Not a Codex model');
    expect(seen).toBeNull();
  });

  it('ends a run that uses a tool of Codex’s own at once, whatever it says after', async () => {
    const e = await why(
      call((s) => {
        const ended = untilStopped(s.o);
        say(s, recorded('command').slice(0, 4));
        expect(s.o.signal!.aborted).toBe(true);
        say(s, recorded('limit'));
        return ended;
      }),
    );
    expect(e.reason).toBe(
      'Codex used a tool of its own, so Shellie stopped it',
    );
    await isShut();
  });

  it('says so too when that run ended by itself', async () => {
    for (const end of [
      async () => '',
      async () => {
        throw new ExitError('exited with code 1', 1, '');
      },
    ]) {
      const e = await why(
        call((s) => {
          say(s, recorded('file-change'));
          return end();
        }),
      );
      expect(e.reason).toContain('a tool of its own');
    }
  });

  it('stops when told to, and still tells what was used', async () => {
    const stop = new AbortController();
    const onUsing = vi.fn();
    const e = await why(
      call(
        (s) => {
          const ended = untilStopped(s.o);
          say(s, [started]);
          used('r1');
          stop.abort();
          return ended;
        },
        { signal: stop.signal, onUsing },
      ),
    );
    expect(e.reason).toBe('stopped');
    expect(onUsing).toHaveBeenLastCalledWith([ONE]);
    await isShut();
  });

  it('ends a run that went quiet', async () => {
    const e = await why(call((s) => untilStopped(s.o), { quietMs: 20 }));
    expect(e).toBeInstanceOf(BotWentQuiet);
    expect(e.reason).toContain('Codex went quiet');
    await isShut();
  });

  it('ends a run that only waits for the network, and blames nobody’s item', async () => {
    const lines = recorded('network-gone');
    const e = await why(
      call(
        async (s) => {
          const ended = untilStopped(s.o);
          say(s, lines.slice(0, 2));
          // Said again and again, as Codex does: it is no sign of life.
          const again = setInterval(() => say(s, lines.slice(2, 3)), 10);
          return ended.finally(() => clearInterval(again));
        },
        { quietMs: 100 },
      ),
    );
    expect(e.reason).toBe('Codex could not reach OpenAI');
    // The auditor takes a quiet run for the item's fault.
    expect(e).not.toBeInstanceOf(BotWentQuiet);
    expect(setupReason(e)).toBe(e.reason);
    await isShut();
  });

  it('says so too when the time was up while it waited', async () => {
    const e = await why(
      call(async (s) => {
        say(s, recorded('network-gone'));
        throw new Error('timed out after 60 s');
      }),
    );
    expect(setupReason(e)).toBe('Codex could not reach OpenAI');
  });

  it('lets a run live that got its connection back', async () => {
    const lines = recorded('network-back');
    const r = await call(
      async (s) => {
        say(s, lines.slice(0, 3));
        for (let i = 0; i < 6; i++) {
          await sleep(50);
          say(s, [JSON.stringify({ type: 'item.updated' })]);
        }
        return say(s, lines.slice(3));
      },
      { quietMs: 200 },
    );
    expect(r.text).toBe('DONE');
  });

  it('fails when another session answers than the one to go on with', async () => {
    const e = await why(
      call(
        (s) => {
          const ended = untilStopped(s.o);
          say(s, recorded('good').slice(0, 1));
          expect(s.o.signal!.aborted).toBe(true);
          return ended;
        },
        { resume: SESSION },
      ),
    );
    expect(e.reason).toBe('Codex did not go on with its session');
  });

  it('is not harmed by a listener that throws', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onUsing = () => {
      throw new Error('no');
    };
    const r = await call(async (s) => say(s, recorded('good')), { onUsing });
    expect(r.text).toBe('DONE');
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('has a plain reason when Shellie’s tools cannot be served', async () => {
    vi.spyOn(net.Server.prototype, 'listen').mockImplementation(function (
      this: net.Server,
    ) {
      process.nextTick(() => this.emit('error', new Error('EADDRNOTAVAIL')));
      return this;
    });
    const e = await why(call(async () => ''));
    expect(e.reason).toBe('Shellie could not start its tools for Codex');
    expect(e.detail).toBe('EADDRNOTAVAIL');
    expect(seen).toBeNull();
  });

  it('says that it ran out of time, or could not be started', async () => {
    const fails = async (error: Error) => {
      const e = await why(
        call(async () => {
          throw error;
        }),
      );
      await isShut();
      return e.reason;
    };
    expect(await fails(new Error('timed out after 60 s'))).toBe(
      'timed out after 1 min',
    );
    expect(await fails(new ExitError('no', 127, ''))).toBe(
      'Codex was not found',
    );
    expect(await fails(new Error('nonsense'))).toBe('Codex stopped');
  });

  it('gives the reason Codex printed rather than its exit code', async () => {
    const reason = async (name: string) =>
      (
        await why(
          call(async (s) => {
            say(s, recorded(name));
            throw new ExitError('exited with code 1', 1, '');
          }),
        )
      ).reason;
    expect(await reason('signed-out')).toBe(
      'Codex is not signed in on this computer',
    );
    expect(await reason('limit')).toMatch(OUT_OF_USAGE);
  });

  it('fails when Codex ended without finishing its turn', async () => {
    const e = await why(call(async (s) => say(s, [started])));
    expect(e.reason).toBe('Codex stopped');
  });

  it('tells what was used as it goes', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const onUsing = vi.fn();
    await call(
      async (s) => {
        say(s, [started]);
        used('r1');
        await vi.advanceTimersByTimeAsync(5000);
        await vi.waitFor(() => expect(onUsing).toHaveBeenCalledTimes(1));
        // Nothing new, nothing said.
        await vi.advanceTimersByTimeAsync(5000);
        await sleep(50);
        expect(onUsing).toHaveBeenCalledTimes(1);
        used('r2');
        return say(s, recorded('good').slice(1));
      },
      { onUsing },
    );
    expect(onUsing.mock.calls).toEqual([[[ONE]], [[ONE, ONE]]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('goes on when what it used cannot be read for once', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const lost = vi.fn();
    process.on('unhandledRejection', lost);
    try {
      const read = vi
        .spyOn(CodexSessionReader.prototype, 'read')
        .mockRejectedValueOnce(new Error('EIO'));
      const r = await call(async (s) => {
        say(s, [started]);
        used('r1');
        await vi.advanceTimersByTimeAsync(5000);
        await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
        await sleep(20);
        return say(s, recorded('good').slice(1));
      });
      expect(r.requests).toEqual([ONE]);
      expect(lost).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', lost);
    }
  });

  it('leaves out what a session used before it went on', async () => {
    used('r1');
    const r = await call(
      async (s) => {
        used('r2');
        return say(s, [started, ...recorded('good').slice(1)]);
      },
      { resume: SESSION },
    );
    expect(seen!.args.slice(0, 3)).toEqual(['exec', 'resume', SESSION]);
    expect(r.requests).toEqual([ONE]);
  });

  it('hears a line whole, and hands on no more of it than of any agent', async () => {
    const lines: string[] = [];
    const long = JSON.stringify({
      type: 'item.completed',
      item: { type: 'agent_message', text: 'x'.repeat(100_000) },
    });
    const r = await call(
      async (s) => {
        expect(s.o.lineMax).toBeGreaterThan(8 * 1024 * 1024);
        return say(s, [
          started,
          long,
          JSON.stringify({ type: 'turn.completed' }),
        ]);
      },
      { onLine: (l) => lines.push(l) },
    );
    expect(r.text).toHaveLength(100_000);
    expect(lines[1]).toHaveLength(65_536);
  });
});
