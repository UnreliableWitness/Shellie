import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentProbe } from '../../shared/agents';
import { BRAIN_JOB_KINDS } from '../../shared/brain';
import { CLAUDE_PROTECTED } from '../../shared/claudeProtected';
import { TOOLS_TOKEN } from '../agents/closedCodex';
import { fileTools } from '../agents/fileTools';
import { judge, type FolderRules } from '../agents/folderRules';
import type { runWithInput } from '../agents/run';
import {
  codexAnswer,
  codexBegin,
  codexRequest,
  CODEX_SESSION,
} from '../test-helpers/codex';
import { testPlatform } from '../test-helpers/shell';
import {
  askCodexRules,
  brainCodexCall,
  brainCodexPrompt,
  brainCodexRules,
  relateCodexRules,
} from './codexBrain';
import { brainJobReason } from './jobReason';
import type { RelateInput } from './project/relateAgent';
import { SECRET_PATHS } from './project/secretPaths';
import { PAGE_NAMES } from './skillText';
import {
  brainOpencodePermission,
  JOB_ONLY_READS,
  SKILLS,
  templateFiles,
} from './templates';

/** A path that a pattern fits. */
const example = (pattern: string) =>
  pattern.replace('/**', '/deep/x.md').replaceAll('*', 'x');

describe('what a job may touch in a brain', () => {
  let dir: string;
  const ok = async (use: 'read' | 'write', p: string) =>
    (await judge(brainCodexRules(dir), use, path.join(dir, p))).ok;
  beforeEach(() => {
    dir = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-rules-')),
    );
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const settings = JSON.parse(
    templateFiles('x').find((f) => f.path === '.claude/settings.json')!.content,
  ) as { permissions: { deny: string[] } };
  const opencode = Object.entries(brainOpencodePermission().edit)
    .filter(([, v]) => v === 'deny')
    .map(([k]) => k);
  const claude = (tool: string) =>
    settings.permissions.deny
      .filter((d) => d.startsWith(`${tool}(`))
      .map((d) => d.slice(tool.length + 1, -1));

  it('is closed on the three agents alike', async () => {
    const closed = [...new Set([...opencode, ...claude('Edit')])].sort();
    expect(closed.length).toBeGreaterThan(10);
    expect([...opencode].sort()).toEqual(closed);
    for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
      expect(claude(tool).sort(), tool).toEqual(closed);
    expect(
      brainCodexRules(dir)
        .closed!.flatMap((c) => c.write ?? [])
        .sort(),
    ).toEqual([...closed, ...JOB_ONLY_READS].sort());
    for (const p of closed)
      expect(await ok('write', example(p)), p).toBe(false);
  });

  it('leaves alone what an agent takes as instructions, at any depth and in any letter case', async () => {
    const own = ['CLAUDE.md', 'wiki/AGENTS.md'];
    fs.mkdirSync(path.join(dir, 'wiki'));
    for (const p of own) fs.writeFileSync(path.join(dir, p), 'mine');
    const may = async (use: 'read' | 'write' | 'remove', p: string) =>
      (await judge(brainCodexRules(dir), use, path.join(dir, p))).ok;
    for (const p of [
      ...own,
      'claude.md',
      'wiki/deep/Claude.md',
      'CLAUDE.local.md',
      'reads/agents.MD',
      'AGENTS.override.md',
      'wiki/context.md',
    ]) {
      expect(await may('read', p), p).toBe(true);
      expect(await may('write', p), p).toBe(false);
      expect(await may('remove', p), p).toBe(false);
    }
    for (const p of ['wiki/claude-code.md', 'wiki/our-agents.md'])
      expect(await may('write', p), p).toBe(true);
  });

  it('reads nothing of git’s own folders, and neither does a question', async () => {
    fs.mkdirSync(path.join(dir, 'wiki/repo/.git'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'wiki/repo/.git/config'), 'x');
    fs.symlinkSync(
      path.join(dir, 'wiki/repo/.git'),
      path.join(dir, 'wiki/linked'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    for (const rules of [brainCodexRules(dir), askCodexRules(dir)]) {
      const may = async (p: string) =>
        (await judge(rules, 'read', path.join(dir, p))).ok;
      for (const p of [
        '.git',
        '.git/config',
        '.GIT/config',
        'wiki/repo/.git',
        'wiki/repo/.git/config',
        'wiki/linked/config',
      ])
        expect(await may(p), p).toBe(false);
      for (const p of ['.gitignore', 'wiki/git.md', 'wiki/repo/a.md', '.'])
        expect(await may(p), p).toBe(true);
    }
  });

  it('leaves the schema and the files of git as they are', async () => {
    const may = async (use: 'read' | 'write' | 'remove', p: string) =>
      (await judge(brainCodexRules(dir), use, path.join(dir, p))).ok;
    for (const p of [
      'SCHEMA.md',
      'schema.md',
      '.gitattributes',
      'wiki/.gitattributes',
      '.gitignore',
      'reads/a/.GitIgnore',
    ]) {
      expect(await may('read', p), p).toBe(true);
      expect(await may('write', p), p).toBe(false);
      expect(await may('remove', p), p).toBe(false);
    }
    // A page may be about a schema.
    expect(await may('write', 'wiki/schema.md')).toBe(true);
  });

  /**
   * Claude Code's page on permission modes, "Protected paths", says that writes to these are "Prompted" in `acceptEdits`,
   * and that allow rules in settings do not approve them. Nobody is there to answer in a job, so there it is a no.
   */
  it('leaves alone what starts a program or says what an agent may do', async () => {
    for (const n of [
      ...CLAUDE_PROTECTED,
      '.git/HEAD',
      'opencode.json',
      '.opencode/plugin/x.js',
      '.codex/config.toml',
    ])
      expect(await ok('write', n), n).toBe(false);
  });

  it('has the pages, the lists of a job and the whole brain to read', async () => {
    for (const p of [
      'wiki/a.md',
      'index.md',
      'log.md',
      'reads/letters/x.md',
      'brain/state.json',
      'brain/book.json',
    ])
      expect(await ok('write', p), p).toBe(true);
    expect(await ok('read', 'sources/a.md')).toBe(true);
    expect(await ok('read', '../x.md')).toBe(false);
  });

  it('removes a page, and nothing that is closed', async () => {
    const remove = fileTools(brainCodexRules(dir)).find(
      (t) => t.name === 'remove_file',
    )!;
    for (const p of ['wiki/a.md', 'sources/a.md', '.claude/settings.json']) {
      fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
      fs.writeFileSync(path.join(dir, p), 'x');
      const said = await remove.call({ path: p }, new AbortController().signal);
      expect(fs.existsSync(path.join(dir, p)), p).toBe(p !== 'wiki/a.md');
      expect('isError' in said && said.isError === true, p).toBe(
        p !== 'wiki/a.md',
      );
    }
  });
});

describe('what a question and a relate job may touch', () => {
  let root: string;
  beforeEach(() => {
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-rules-')),
    );
    for (const d of ['brain', 'repo', 'other'])
      fs.mkdirSync(path.join(root, d));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
  const may = async (rules: FolderRules, use: 'read' | 'write', p: string) =>
    (await judge(rules, use, path.join(root, p))).ok;
  const names = (rules: FolderRules) => fileTools(rules).map((t) => t.name);

  it('a question reads the brain and has no tool that writes', async () => {
    const rules = askCodexRules(path.join(root, 'brain'));
    expect(names(rules)).toEqual(['read_file', 'list_files', 'search_files']);
    expect(await may(rules, 'read', 'brain/wiki/a.md')).toBe(true);
    expect(await may(rules, 'write', 'brain/wiki/a.md')).toBe(false);
    expect(await may(rules, 'read', 'repo/a.md')).toBe(false);
  });

  it('relate reads the brain and the repositories here, without what may hold a secret', async () => {
    const rules = relateCodexRules(path.join(root, 'brain'), [
      { repository: 'r', folder: path.join(root, 'repo'), role: 'work' },
      { repository: 'gone', folder: null, role: null },
    ]);
    expect(names(rules)).toEqual(['read_file', 'list_files', 'search_files']);
    for (const p of ['brain/wiki/a.md', 'repo/README.md', 'repo/src/x.ts'])
      expect(await may(rules, 'read', p), p).toBe(true);
    expect(await may(rules, 'read', 'other/a.md')).toBe(false);
    expect(await may(rules, 'write', 'repo/README.md')).toBe(false);
    for (const at of ['brain', 'repo'])
      for (const p of SECRET_PATHS.map((g) =>
        g.replace('/**', '/x').replace('**/', 'deep/').replaceAll('*', 'x'),
      ))
        expect(await may(rules, 'read', `${at}/${p}`), `${at}/${p}`).toBe(
          false,
        );
  });
});

describe('what Codex is asked', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-prompt-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const skill = (kind: string, text: string) => {
    const at = path.join(dir, '.claude', 'skills', kind);
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, 'SKILL.md'), text);
  };

  it('is the text of the brain’s own skill, the argument, and then which tool does what', async () => {
    skill('capture', '---\nname: capture\n---\nOur own way.\n');
    const said = await brainCodexPrompt(
      dir,
      'capture',
      '/capture sources/a b.md',
    );
    expect(said).toMatch(
      /^Our own way\.\n\nThe argument is: sources\/a b\.md\n\n/,
    );
    expect(said).not.toContain('name: capture');
    for (const tool of [
      'read_file',
      'list_files',
      'search_files',
      'write_file',
      'edit_file',
      'remove_file',
      'git_read',
    ])
      expect(said).toContain(`mcp__shellie__${tool}`);
  });

  it('puts the argument where the skill asks for it, and names none when there is none', async () => {
    skill('lint', 'Look at $ARGUMENTS now.');
    const said = await brainCodexPrompt(dir, 'lint', '/lint a $& b');
    expect(said).toMatch(/^Look at a \$& b now\.\n\n/);
    expect(said).not.toContain('The argument is');
    skill('lint', 'Look.');
    expect(await brainCodexPrompt(dir, 'lint', '/lint')).not.toContain(
      'The argument is',
    );
  });

  it('is the app’s own skill when the brain has none', async () => {
    const own = SKILLS.find((s) => s.kind === 'sync')!.content;
    const said = await brainCodexPrompt(dir, 'sync', '/sync');
    expect(said).toContain(own.replace(/^---\n[^]*?\n---\n/, '').trim());
    expect(said).not.toMatch(/^---/);
  });

  it('is never a skill that is not Shellie’s', async () => {
    skill('mine', 'Do it.');
    for (const kind of ['mine', '../capture'])
      await expect(brainCodexPrompt(dir, kind as 'ask', 'x')).rejects.toThrow(
        'not a skill',
      );
  });

  it('names only the tools that the run has', async () => {
    for (const kind of [...BRAIN_JOB_KINDS, 'ask'] as const) {
      skill(kind, 'Do it.');
      const said = await brainCodexPrompt(dir, kind, '');
      const has = (tool: string) => said.includes(`mcp__shellie__${tool}`);
      const isBare = ['link', 'ways', 'steps'].includes(kind);
      const isReading = isBare || ['ask', 'relate'].includes(kind);
      expect(has('read_file'), kind).toBe(!isBare);
      for (const tool of ['write_file', 'edit_file', 'remove_file', 'git_read'])
        expect(has(tool), `${kind} ${tool}`).toBe(!isReading);
      expect(said.includes(PAGE_NAMES), kind).toBe(!isReading);
      // Printed as text, a picture is data that the model does not see.
      expect(said.includes('image('), kind).toBe(!isBare);
    }
  });
});

describe('a call on Codex', () => {
  const MODEL = 'gpt-6.3-astra';
  let root: string;
  let home: string;
  let dir: string;
  let found: AgentProbe;
  let started: number;
  beforeEach(() => {
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-codexcall-')),
    );
    [home, dir] = ['home', 'brain'].map((d) => path.join(root, d)) as [
      string,
      string,
    ];
    for (const d of [home, path.join(dir, 'wiki')])
      fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(dir, 'wiki', 'a.md'), 'PAGE');
    found = { found: true, version: '0.180.0', path: '/bin/codex' };
    started = 0;
  });
  afterEach(() =>
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 }),
  );

  type Seen = {
    args: string[];
    o: Parameters<typeof runWithInput>[1];
    post: (method: string, params: object) => Promise<string>;
    say: (...lines: object[]) => void;
  };
  const deps = (codex: (s: Seen) => Promise<void>) => ({
    platform: {
      ...testPlatform(),
      codexCommand: (_base?: string, args: string[] = []) => ({
        command: 'codex',
        args,
      }),
    },
    run: (async (cmd, o) => {
      started += 1;
      const url = /url='([^']+)'/.exec(cmd.args.join(' '))?.[1];
      await codex({
        args: cmd.args,
        o,
        post: async (method, params) => {
          const r = await fetch(url!, {
            method: 'POST',
            headers: { authorization: `Bearer ${o.env![TOOLS_TOKEN]}` },
            body: JSON.stringify({ id: 1, method, params }),
          });
          return JSON.stringify(await r.json());
        },
        say: (...lines) => {
          for (const l of lines) o.onLine?.(JSON.stringify(l));
        },
      });
      return '';
    }) as typeof runWithInput,
    codex: { home, find: async () => found },
  });
  const options = () => ({
    dir,
    kind: 'capture' as const,
    model: MODEL,
    input: '/capture sources/a.md',
    timeoutMs: 20_000,
    signal: new AbortController().signal,
  });
  const good = async (s: Seen) => {
    s.say(codexBegin);
    codexRequest(home, 'r1', MODEL);
    s.say(...codexAnswer('Done.'));
  };
  const reasonOf = async (run: Promise<unknown>) =>
    brainJobReason(await run.then(() => null).catch((e: unknown) => e));

  it('gives the answer, the session and the model, and runs in the brain', async () => {
    let seen: Seen | null = null;
    const sessions: string[] = [];
    const lines: string[] = [];
    const r = await brainCodexCall(
      deps(async (s) => {
        seen = s;
        await good(s);
      }),
      {
        ...options(),
        onSession: (id) => sessions.push(id),
        onLine: (l) => lines.push(l),
      },
    );
    expect(r).toEqual({
      result: 'Done.',
      sessionId: CODEX_SESSION,
      ranOn: MODEL,
    });
    expect(sessions).toEqual([CODEX_SESSION]);
    expect(lines).toHaveLength(3);
    expect(seen!.o.cwd).toBe(dir);
    expect(seen!.args).toContain(MODEL);
    expect(seen!.o.input).toContain('The argument is: sources/a.md');
  });

  it('has the files and the history for a job, and only reading for a question', async () => {
    const offered: string[] = [];
    let page = '';
    let refused = '';
    const codex = async (s: Seen) => {
      offered.push(
        [...(await s.post('tools/list', {})).matchAll(/"name":"(\w+)"/g)]
          .map((m) => m[1])
          .join(' '),
      );
      page = await s.post('tools/call', {
        name: 'read_file',
        arguments: { path: 'wiki/a.md' },
      });
      refused = await s.post('tools/call', {
        name: 'write_file',
        arguments: { path: 'sources/b.md', content: 'x' },
      });
      await good(s);
    };
    await brainCodexCall(deps(codex), options());
    expect(page).toContain('PAGE');
    expect(refused).toContain('"isError":true');
    await brainCodexCall(deps(codex), {
      ...options(),
      kind: 'ask',
      input: '/ask Why?',
    });
    expect(offered).toEqual([
      'read_file list_files search_files write_file edit_file remove_file git_read',
      'read_file list_files search_files',
    ]);
    expect(fs.existsSync(path.join(dir, 'sources'))).toBe(false);
  });

  it('has no tools for link, ways and steps', async () => {
    let args: string[] = [];
    await brainCodexCall(
      deps(async (s) => {
        args = s.args;
        await good(s);
      }),
      { ...options(), kind: 'link', input: '/link {}' },
    );
    expect(args.join(' ')).not.toContain('mcp_servers');
  });

  it('reads the repositories too for relate', async () => {
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), 'REPO');
    const read = async (repositories?: RelateInput) => {
      let said = '';
      await brainCodexCall(
        deps(async (s) => {
          said = await s.post('tools/call', {
            name: 'read_file',
            arguments: { path: path.join(repo, 'README.md') },
          });
          await good(s);
        }),
        { ...options(), kind: 'relate', repositories, input: '/relate []' },
      );
      return said;
    };
    expect(
      await read([{ repository: 'r', folder: repo, role: null }]),
    ).toContain('REPO');
    expect(await read()).toContain('"isError":true');
  });

  it('goes on with a session', async () => {
    let args: string[] = [];
    await brainCodexCall(
      deps(async (s) => {
        args = s.args;
        await good(s);
      }),
      { ...options(), resume: CODEX_SESSION },
    );
    expect(args.slice(0, 3)).toEqual(['exec', 'resume', CODEX_SESSION]);
  });

  it('may be quiet for as long as it may take, and is then out of time', async () => {
    const at = Date.now();
    const reason = await reasonOf(
      brainCodexCall(
        deps(
          (s) =>
            new Promise((_, reject) => {
              s.say(codexBegin);
              s.o.signal!.addEventListener('abort', () =>
                reject(new Error('stopped')),
              );
            }),
        ),
        { ...options(), timeoutMs: 300 },
      ),
    );
    expect(reason).toBe('timed-out');
    expect(Date.now() - at).toBeGreaterThanOrEqual(290);
  });

  it('says why Codex cannot do it here, and does not start', async () => {
    found = { found: false, version: null, path: null };
    expect(await reasonOf(brainCodexCall(deps(good), options()))).toBe(
      'not-installed',
    );
    found = { found: true, version: '0.170.0', path: '/bin/codex' };
    await expect(brainCodexCall(deps(good), options())).rejects.toThrow(
      'This needs Codex 0.180.0 or later, and this computer has 0.170.0.',
    );
    expect(started).toBe(0);
  });

  it('fails without an answer', async () => {
    await expect(
      brainCodexCall(
        deps(async (s) => {
          s.say(codexBegin);
          codexRequest(home, 'r1', MODEL);
          s.say({ type: 'turn.completed' });
        }),
        options(),
      ),
    ).rejects.toThrow('Codex gave no result');
  });

  it('fails when nobody can say which model answered', async () => {
    await expect(
      brainCodexCall(
        deps(async (s) => s.say(codexBegin, ...codexAnswer('Done.'))),
        options(),
      ),
    ).rejects.toThrow('did not say which model answered');
  });

  it('names the model that answered when it is another, and the cheaper lane as the same', async () => {
    const ranOn = async (...models: string[]) => {
      fs.rmSync(path.join(home, 'sessions'), { recursive: true, force: true });
      const r = await brainCodexCall(
        deps(async (s) => {
          s.say(codexBegin);
          models.forEach((m, i) => codexRequest(home, `r${i}`, m));
          s.say(...codexAnswer('Done.'));
        }),
        options(),
      );
      return r.ranOn;
    };
    expect(await ranOn(`${MODEL}-flex`)).toBe(MODEL);
    expect(await ranOn('gpt-5.4', MODEL, 'gpt-5.4', 'gpt-5.6-luna')).toBe(
      'gpt-5.4, gpt-5.6-luna',
    );
  });
});
