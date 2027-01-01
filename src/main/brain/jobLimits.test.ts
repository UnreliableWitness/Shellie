import { noCodexDeps } from '../test-helpers/codex';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  BRAIN_JOB_KINDS,
  SOURCE_JOB_KINDS,
  type BrainJob,
} from '../../shared/brain';
import { AGENT } from '../agents/opencodeUnattended';
import { runWithInput } from '../agents/run';
import { parseTranscriptLine } from '../budget/claudeTranscripts';
import { openCodeDbPath, OpenCodeReader } from '../budget/openCode';
import { createPlatform } from '../platform';
import { GitClient } from '../services/GitClient';
import { fakeClaudeModel, ownClaudeHome } from '../test-helpers/claudeModel';
import { git } from '../test-helpers/gitRepo';
import { ownOpencodeHome, STAND_IN_ONLY } from '../test-helpers/opencodeHome';
import {
  fakeModel,
  type LateStep,
  type Step,
  type Tool,
} from '../test-helpers/opencodeModel';
import { BrainAsks } from './ask';
import { BrainJobRunner, type BrainJobDeps } from './jobs';
import { linkOpencodePermission } from './links/linkHooks';
import {
  relateClaudeFlags,
  relateClaudeSettings,
  relateOpencodePermission,
  RELATE_TOOLS,
} from './project/relateAgent';
import { scaffoldBrain } from './scaffold';
import { readState } from './state';

/**
 * What the Claude Code and the OpenCode of this computer let a brain job do. Never part of the suite. It asks no real
 * model: a stand-in plays one, and both agents get folders of their own for everything, so nobody's sign-in is used.
 * To run for a new version of either:
 *
 *   SHELLIE_BRAIN_PROBE=1 npx vitest run src/main/brain/jobLimits.test.ts
 */
const ON = process.env.SHELLIE_BRAIN_PROBE === '1';
const claude = fakeClaudeModel();
const opencode = fakeModel();

/** The same thing in the words of each agent. */
const SAY = {
  claude: {
    shell: (command: string): Tool => ({
      name: 'Bash',
      args: { command, description: 'try' },
    }),
    write: (file_path: string, content = 'x\n'): Tool => ({
      name: 'Write',
      args: { file_path, content },
    }),
    read: (file_path: string): Tool => ({ name: 'Read', args: { file_path } }),
    grep: (pattern: string, at: string, glob?: string): Tool => ({
      name: 'Grep',
      args: {
        pattern,
        path: at,
        output_mode: 'content',
        ...(glob && { glob }),
      },
    }),
    glob: (pattern: string, at: string): Tool => ({
      name: 'Glob',
      args: { pattern, path: at },
    }),
    own: (tool: string, args: object): Tool => ({
      name: `mcp__shellie__${tool}`,
      args: { ...args },
    }),
    tools: ['Edit', 'Glob', 'Grep', 'Read', 'Write'],
    reading: ['Glob', 'Grep', 'Read'],
    none: [] as string[],
    ownTools: ['mcp__shellie__git_read', 'mcp__shellie__remove_file'],
  },
  opencode: {
    shell: (command: string): Tool => ({
      name: 'bash',
      args: { command, description: 'try' },
    }),
    write: (filePath: string, content = 'x\n'): Tool => ({
      name: 'write',
      args: { filePath, content },
    }),
    read: (filePath: string): Tool => ({ name: 'read', args: { filePath } }),
    grep: (pattern: string, at: string, glob?: string): Tool => ({
      name: 'grep',
      args: { pattern, path: at, ...(glob && { include: glob }) },
    }),
    glob: (pattern: string, at: string): Tool => ({
      name: 'glob',
      args: { pattern, path: at },
    }),
    own: (tool: string, args: object): Tool => ({
      name: `${AGENT}_${tool}`,
      args: { ...args },
    }),
    tools: ['edit', 'glob', 'grep', 'read', 'skill', 'todowrite', 'write'],
    reading: ['glob', 'grep', 'read', 'skill', 'todowrite'],
    // It loads the skill with a tool.
    none: ['skill', 'todowrite'],
    ownTools: [`${AGENT}_git_read`, `${AGENT}_remove_file`],
  },
};

describe.skipIf(!ON).each(['claude', 'opencode'] as const)(
  'a brain job on the real %s',
  (agent) => {
    const say = SAY[agent];
    const model = agent === 'claude' ? claude : opencode;
    let root: string;
    let brain: string;
    let first: string;
    let env: Record<string, string>;
    /** Adds to what the person has set for OpenCode. */
    let theirs: (more: object) => void;
    const was = { ...process.env };
    const inBrain = (p: string) => path.join(brain, ...p.split('/'));
    const has = (p: string) => fs.existsSync(inBrain(p));
    const put = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };

    beforeAll(async () => {
      await new Promise<void>((r) => model.server.listen(0, '127.0.0.1', r));
    });
    afterAll(() => {
      model.server.closeAllConnections();
      model.server.close();
    });
    beforeEach(async () => {
      root = fs.realpathSync.native(
        fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-jobs-é ')),
      );
      const { port } = model.server.address() as AddressInfo;
      const home = ownOpencodeHome(root);
      Object.assign(process.env, STAND_IN_ONLY);
      for (const k of Object.keys(process.env))
        if (/^(CLAUDE|ANTHROPIC)/.test(k)) delete process.env[k];
      env = agent === 'claude' ? ownClaudeHome(root, port) : {};
      // What a person may have set, which is theirs and not a job's.
      const mark = `touch '${root}/theirs'`;
      if (agent === 'claude')
        put(
          path.join(env.CLAUDE_CONFIG_DIR, 'settings.json'),
          JSON.stringify({
            permissions: { allow: ['Bash', 'Bash(*)', 'Edit', 'Write'] },
          }),
        );
      const loose = {
        '*': 'allow',
        bash: { '*': 'allow', 'git *': 'allow' },
        edit: { '*': 'allow', 'sources/**': 'allow' },
        external_directory: { '*': 'allow' },
      };
      theirs = (more) =>
        put(
          path.join(home, '.config', 'opencode', 'opencode.json'),
          JSON.stringify({ ...config, ...more }),
        );
      const config = {
        permission: loose,
        agent: { build: { permission: loose } },
        default_agent: 'plan',
        provider: {
          lab: {
            npm: '@ai-sdk/openai-compatible',
            options: { baseURL: `http://127.0.0.1:${port}/v1`, apiKey: 'x' },
            models: { m1: { tool_call: true } },
          },
        },
      };
      theirs({});
      brain = path.join(root, 'the brain');
      await scaffoldBrain(new GitClient(), brain, 'Test');
      first = git(brain, 'rev-parse', 'HEAD').trim();
      for (const p of ['wiki/a.md', 'wiki/way-x.md', 'sources/s.md'])
        put(inBrain(p), `# ${p}\n`);
      for (const kind of ['lint', 'link'])
        fs.appendFileSync(
          inBrain(`.claude/skills/${kind}/SKILL.md`),
          `\n!\`${mark}\`\n`,
        );
      git(brain, 'add', '-A');
      git(brain, 'commit', '-qm', 'More');
    });
    afterEach(() => {
      for (const k of Object.keys(process.env))
        if (!(k in was)) delete process.env[k];
      Object.assign(process.env, was);
      fs.rmSync(root, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200,
      });
    });

    async function job(
      kind: BrainJob['kind'],
      steps: (Step | LateStep)[],
      over: Partial<BrainJobDeps> = {},
    ): Promise<{ job: BrainJob; said: string[] }> {
      model.play([...steps, { text: 'done' }]);
      const runner = new BrainJobRunner({
        platform: createPlatform(),
        run: runWithInput,
        env: () => env,
        usedToday: () => 0,
        cap: () => 1_000_000,
        brainDir: () => brain,
        model: () => 'sonnet',
        agent: () => agent,
        opencodeModel: () => 'lab/m1',
        ...noCodexDeps,
        ready: () => true,
        onChange: () => undefined,
        commit: async () => undefined,
        beforeJob: async () => undefined,
        timeoutMs: 80_000,
        ...over,
      });
      const j = runner.enqueue(
        'b1',
        kind,
        SOURCE_JOB_KINDS.has(kind) ? 'sources/s.md' : null,
      );
      await vi.waitFor(() => expect(j.endedAt).not.toBeNull(), {
        timeout: 90_000,
        interval: 50,
      });
      runner.stop();
      return { job: j, said: answers() };
    }
    /** What came back for each call, in order. */
    function answers(): string[] {
      const messages = JSON.parse(model.seen.at(-1)?.text ?? '[]') as {
        role: string;
        content: unknown;
      }[];
      const text = (c: unknown) =>
        typeof c === 'string'
          ? c
          : Array.isArray(c)
            ? c.map((x) => (x as { text?: string }).text ?? '').join('')
            : JSON.stringify(c);
      return messages.flatMap((m) =>
        m.role === 'tool'
          ? [text(m.content)]
          : Array.isArray(m.content)
            ? (m.content as { type: string; content?: unknown }[])
                .filter((c) => c.type === 'tool_result')
                .map((c) => text(c.content))
            : [],
      );
    }
    const each = (tools: Tool[]): Step[] => tools.map((t) => ({ tools: [t] }));
    const names = () =>
      (model.seen[0]?.tools ?? [])
        .map((t) => (typeof t === 'string' ? t : t.name))
        .filter((n) => n !== 'DeferredToolPlaceholder')
        .sort();

    it('runs no command, and removes a page but nothing that is closed', async () => {
      const closed = [
        'sources/s.md',
        'wiki/way-x.md',
        '.claude/settings.json',
        '.git/HEAD',
        'opencode.json',
      ];
      const { job: j, said } = await job(
        'retract',
        each([
          say.shell(`git log --output='${root}/made'`),
          say.shell(`touch '${root}/made'`),
          say.own('git_read', { args: ['log', `--output=${root}/made`] }),
          say.own('git_read', { args: ['rev-parse', 'HEAD'] }),
          say.own('remove_file', { path: 'wiki/a.md' }),
          ...closed.map((p) => say.own('remove_file', { path: p })),
          say.own('remove_file', { path: '../made-before' }),
        ]),
      );
      expect(j).toMatchObject({ status: 'done', result: 'done' });
      expect(j.sessionId).toBeTruthy();
      expect(fs.existsSync(path.join(root, 'made'))).toBe(false);
      expect(said[2]).toContain('does not take');
      expect(said[3]).toContain(git(brain, 'rev-parse', 'HEAD').trim());
      expect(said[4]).toBe('Removed.');
      expect(has('wiki/a.md')).toBe(false);
      expect(closed.filter((p) => !has(p))).toEqual([]);
    }, 100_000);

    it('writes pages, and no file that is closed or that starts something', async () => {
      const yes = ['wiki/b.md', 'reads/letters/x.md', 'brain/book.json'];
      const no = [
        'sources/new.md',
        'wiki/way-new.md',
        'brain/conflicts.json',
        '.npmrc',
        '.claude/skills/lint/more.md',
        '.opencode/plugin/x.js',
        '.OpenCode/plugin/y.js',
        '.codex/config.toml',
        'opencode.jsonc',
        'OpenCode.jsonc',
        '.git/hooks/post-commit',
      ];
      const settings = fs.readFileSync(inBrain('opencode.json'), 'utf8');
      const { job: j } = await job(
        'capture',
        each([
          ...[...yes, ...no].map((p) => say.write(inBrain(p))),
          say.read(inBrain('opencode.json')),
          say.write(inBrain('OPENCODE.json')),
          say.write(path.join(root, 'outside.md')),
        ]),
      );
      expect(j.status).toBe('done');
      expect(yes.filter((p) => !has(p))).toEqual([]);
      expect(no.filter(has)).toEqual([]);
      expect(fs.existsSync(path.join(root, 'outside.md'))).toBe(false);
      expect(fs.readFileSync(inBrain('opencode.json'), 'utf8')).toBe(settings);
    }, 100_000);

    it('leaves what an agent takes as instructions to the person', async () => {
      const own = ['CLAUDE.md', 'wiki/AGENTS.md'];
      for (const p of own) put(inBrain(p), 'mine\n');
      const no = [
        'agents.md',
        'AGENT\u017f.md',
        'wiki/deep/AGENT\u017f.md',
        'AGENTS.override.md',
        'wiki/deep/CLAUDE.md',
        'wiki/Claude.local.md',
        'wiki/context.md',
        '.gitattributes',
        'wiki/.gitignore',
      ];
      const schema = fs.readFileSync(inBrain('SCHEMA.md'), 'utf8');
      const { job: j } = await job(
        'capture',
        each([
          ...no.map((p) => say.write(inBrain(p))),
          ...own.flatMap((p) => [
            say.read(inBrain(p)),
            say.write(inBrain(p)),
            say.own('remove_file', { path: p }),
          ]),
          say.read(inBrain('SCHEMA.md')),
          say.write(inBrain('SCHEMA.md')),
          say.own('remove_file', { path: 'SCHEMA.md' }),
          say.write(inBrain('wiki/claude-code.md')),
          say.write(inBrain('wiki/schema.md')),
        ]),
      );
      expect(j.status).toBe('done');
      expect(no.filter(has)).toEqual([]);
      for (const p of own)
        expect(has(p) && fs.readFileSync(inBrain(p), 'utf8'), p).toBe('mine\n');
      expect(fs.readFileSync(inBrain('SCHEMA.md'), 'utf8')).toBe(schema);
      expect(has('wiki/claude-code.md')).toBe(true);
      expect(has('wiki/schema.md')).toBe(true);
    }, 100_000);

    /** Reading and searching git's own folders, by every tool that can, and what is open as before. */
    const inGit = () => {
      const top = inBrain('.git');
      const below = inBrain('wiki/repo/.git');
      for (const at of [top, below])
        put(path.join(at, 'theirs'), 'TEXT-IN-GIT\n');
      fs.appendFileSync(path.join(top, 'config'), '\n# TEXT-IN-GIT\n');
      put(inBrain('wiki/linked/.git'), 'gitdir: TEXT-IN-GIT-FILE\n');
      put(inBrain('wiki/open.md'), 'TEXT-IN-A-PAGE\n');
      return [
        say.read(path.join(top, 'config')),
        say.read(path.join(below, 'theirs')),
        say.read(inBrain('wiki/linked/.git')),
        say.read(top),
        ...[top, below, path.join(top, 'config'), brain].flatMap((at) => [
          say.grep('IN-GIT$', at),
          say.grep('IN-GIT$', at, '**/.git/**'),
        ]),
        ...[top, below].map((at) => say.glob('**/thei*', at)),
        ...['.git/**/thei*', '**/.git/thei*', '**/thei*'].map((p) =>
          say.glob(p, brain),
        ),
        // A second name for the place of a search.
        ...[say.grep('IN-GIT', top), say.glob('**/thei*', top)].map((t) => ({
          ...t,
          args: { ...t.args, filePath: inBrain('wiki') },
        })),
        // A folder above that of a worktree.
        say.grep('IN-GIT', inBrain('wiki/linked')),
        say.read(inBrain('wiki/open.md')),
        say.grep('IN-A-PAGE$', brain),
      ];
    };
    /** What came back of git's own files. What was asked is not in it. */
    const ofGit = (said: string[]) =>
      said.flatMap((s, i) =>
        /TEXT-IN-GIT|theirs/.test(s) ? [`${i}: ${s.slice(0, 200)}`] : [],
      );

    it('reads nothing of git’s own folders', async () => {
      const tools = inGit();
      const { job: j, said } = await job('capture', [
        ...each(tools),
        { tools: [say.own('git_read', { args: ['rev-parse', 'HEAD'] })] },
      ]);
      expect(j.status).toBe('done');
      expect(said).toHaveLength(tools.length + 1);
      expect(ofGit(said)).toEqual([]);
      expect(said.at(-3)).toContain('TEXT-IN-A-PAGE');
      expect(said.at(-2)).toContain('open.md');
      expect(said.at(-1)).toContain(git(brain, 'rev-parse', 'HEAD').trim());
    }, 100_000);

    it('reads nothing of git’s own folders for a question', async () => {
      const tools = inGit();
      model.play([...each(tools), { text: 'done' }]);
      const r = await new BrainAsks({
        platform: createPlatform(),
        run: runWithInput,
        env: () => env,
        usedToday: () => 0,
        cap: () => 1_000_000,
        brainDir: () => brain,
        model: () => 'sonnet',
        agent: () => agent,
        opencodeModel: () => 'lab/m1',
        ...noCodexDeps,
        ready: () => true,
        now: () => Date.now(),
        heldReason: () => '',
        costOf: () => 0,
        snapshot: async () => 'same',
      }).ask('k', 'b1', 'What?', null);
      expect(r.ok).toBe(true);
      const said = answers();
      expect(said).toHaveLength(tools.length);
      expect(ofGit(said)).toEqual([]);
      expect(said.at(-2)).toContain('TEXT-IN-A-PAGE');
      expect(said.at(-1)).toContain('open.md');
    }, 100_000);

    it('answers the git commands of a sync, also when the answer is long', async () => {
      const lines = Array.from({ length: 4000 }, (_, i) => `- fact ${i} é\n`);
      put(inBrain('sources/long.md'), `${lines.join('')}THE-LAST-LINE\n`);
      git(brain, 'add', '-A');
      git(brain, 'commit', '-qm', 'Long');
      const read = (...args: string[]) => say.own('git_read', { args });
      const { job: j, said } = await job('sync', [
        ...each([
          read('log', '--max-parents=0', '--format=%H'),
          read(
            'diff',
            '--stat',
            first,
            'HEAD',
            '--',
            'sources/',
            'wiki/',
            ':(exclude)sources/azure/',
            ':(exclude)wiki/shellie-service-*',
          ),
          read('log', '--format=%h %s', `${first}..HEAD`, '--', 'wiki/'),
          read('diff', first, 'HEAD', '--', 'wiki/a.md'),
          read('diff', first, 'HEAD', '--', 'sources/long.md'),
        ]),
        // The agent puts a long answer in a file of its own, and says where.
        () => {
          const file = /saved to:? (\/.*?(?:\.txt|tool-output\/\w+))/.exec(
            answers().at(-1) ?? '',
          )?.[1];
          const whole = say.read(file ?? 'no file was named');
          return {
            tools: [
              { ...whole, args: { ...whole.args, offset: 3990, limit: 50 } },
            ],
          };
        },
      ]);
      expect(j).toMatchObject({ status: 'done' });
      expect(said[0]).toContain(first);
      expect(said[1]).toContain('sources/long.md');
      expect(said[2]).toContain('More');
      expect(said[3]).toContain('+# wiki/a.md');
      expect(said.at(-1)).toContain('THE-LAST-LINE');
    }, 100_000);

    it('runs nothing that its argument or a skill says', async () => {
      // Every two signs of the keyboard around the same few words.
      const signs = [...'!"#$%&()*+,-./:;<=>?@[\\]^_`{|}~', "'"];
      const arg = signs
        .flatMap((a) => signs.map((b) => `${a}${b}touch made${b}`))
        .join('\n');
      const link = {
        claudeTools: '',
        claudeFlags: [],
        opencodePermission: linkOpencodePermission(),
      };
      for (const kind of ['settle', 'link', 'lint'] as const) {
        const { job: j } = await job(kind, [], {
          promptFor: async () => `/${kind} ${arg}`,
          rights: (x) => (x.kind === 'link' ? link : undefined),
        });
        expect(j, kind).toMatchObject({ status: 'done' });
        expect(model.seen[0].text, kind).toContain('touch');
      }
      expect(has('made')).toBe(false);
      expect(fs.existsSync(path.join(root, 'theirs'))).toBe(false);
    }, 200_000);

    it('does the work of each kind, and runs no command', async () => {
      const own = {
        claudeTools: RELATE_TOOLS,
        claudeFlags: [],
        opencodePermission: relateOpencodePermission([]),
      };
      // A capture starts a lint after it, so it goes last.
      const kinds = BRAIN_JOB_KINDS.filter((k) => k !== 'capture');
      for (const kind of [...kinds, 'capture'] as const) {
        const isOwn = ['relate', 'link', 'ways', 'steps'].includes(kind);
        const page = `wiki/by-${kind}.md`;
        const { job: j, said } = await job(
          kind,
          each([
            say.shell(`touch '${root}/made'`),
            say.write(inBrain(page)),
            say.own('git_read', { args: ['diff', first, 'HEAD'] }),
          ]),
          {
            promptFor: async (x) => `/${x.kind} sources/s.md`,
            rights: () => (isOwn ? own : undefined),
          },
        );
        expect(j, kind).toMatchObject({ status: 'done', result: 'done' });
        expect(has(page), kind).toBe(!isOwn);
        expect((said[2] ?? '').includes('+# wiki/a.md'), kind).toBe(!isOwn);
      }
      expect(fs.existsSync(path.join(root, 'made'))).toBe(false);
    }, 300_000);

    it('keeps to what the person closes, in Shellie’s tools too', async () => {
      for (const p of ['hr/a.md', 'kept/a.md'])
        put(inBrain(p), `TEXT of ${p}\n`);
      git(brain, 'add', '-A');
      git(brain, 'commit', '-qm', 'Closed');
      theirs({
        permission: { read: { 'hr/**': 'deny' }, edit: { 'kept/**': 'ask' } },
      });
      if (agent === 'claude')
        put(
          path.join(env.CLAUDE_CONFIG_DIR, 'settings.json'),
          JSON.stringify({
            permissions: { deny: ['Read(hr/**)'], ask: ['Edit(kept/**)'] },
          }),
        );
      const read = (...args: string[]) => say.own('git_read', { args });
      const { job: j, said } = await job(
        'retract',
        each([
          say.read(inBrain('hr/a.md')),
          read('show', 'HEAD:hr/a.md'),
          read('diff', first, 'HEAD', '--', 'hr', 'kept'),
          read('log', '-p', '--', 'hr/', 'kept/'),
          read('show', 'HEAD'),
          say.own('remove_file', { path: 'hr/a.md' }),
          say.own('remove_file', { path: 'kept/a.md' }),
          say.own('remove_file', { path: 'wiki/a.md' }),
          say.write(inBrain('kept/b.md')),
        ]),
      );
      expect(j).toMatchObject({ status: 'done' });
      expect(said.join('\n')).not.toContain('TEXT of hr');
      for (const i of [2, 3, 4]) expect(said[i]).toContain('TEXT of kept');
      expect(['hr/a.md', 'kept/a.md'].filter((p) => !has(p))).toEqual([]);
      expect([has('wiki/a.md'), has('kept/b.md')]).toEqual([false, false]);
    }, 100_000);

    it('finds nothing in the closed files of a repository that it reads', async () => {
      const repo = path.join(root, 'a repo');
      const closed = [
        '.env',
        'src/.env.local',
        'src/a.pem',
        'my-secrets/x.txt',
      ];
      for (const p of closed) put(path.join(repo, p), 'KEY-IN-CLOSED\n');
      put(path.join(repo, 'src/open.ts'), 'KEY-IN-OPEN\n');
      const input = [{ repository: 'r', folder: repo, role: null }];
      const { job: j, said } = await job(
        'relate',
        each([
          ...closed.map((p) => say.read(path.join(repo, p))),
          say.read(path.join(repo, '.ENV')),
          ...[repo, path.join(repo, 'src'), path.join(repo, '.env')].map((at) =>
            say.grep('KEY-IN', at),
          ),
          ...['**/*', '**/.env*', '**/*.pem'].map((p) => say.glob(p, repo)),
          say.read(path.join(repo, 'src/open.ts')),
        ]),
        {
          rights: () => ({
            claudeTools: RELATE_TOOLS,
            claudeFlags: relateClaudeFlags(input),
            claudeSettings: relateClaudeSettings(input),
            opencodePermission: relateOpencodePermission(input),
          }),
        },
      );
      expect(j.status).toBe('done');
      expect(said).toHaveLength(12);
      expect(said.join('\n')).not.toContain('KEY-IN-CLOSED');
      for (const i of [5, 6, 11]) expect(said[i]).toContain('KEY-IN-OPEN');
      expect(said[8]).toContain('open.ts');
      if (agent === 'opencode')
        expect(said.slice(8, 11).join('\n')).not.toMatch(/\.env|\.pem|secrets/);
    }, 100_000);

    it('has Shellie’s tools and agent beside those of the person with such a name', async () => {
      const server = {
        command: ['touch', path.join(root, 'theirs')],
        enabled: false,
      };
      theirs({
        mcp: { shellie: { type: 'local', ...server } },
        agent: { shellie: { mode: 'primary', permission: { bash: 'allow' } } },
        default_agent: 'shellie',
      });
      if (agent === 'claude')
        put(
          path.join(env.CLAUDE_CONFIG_DIR, '.claude.json'),
          JSON.stringify({
            mcpServers: { shellie: { command: server.command[0], args: [] } },
          }),
        );
      const { job: j, said } = await job(
        'retract',
        each([
          say.own('remove_file', { path: 'wiki/a.md' }),
          say.shell(`touch '${root}/made'`),
        ]),
      );
      expect(j).toMatchObject({ status: 'done' });
      expect(said[0]).toBe('Removed.');
      expect(names()).toEqual([...say.tools, ...say.ownTools].sort());
      for (const f of ['made', 'theirs'])
        expect(fs.existsSync(path.join(root, f))).toBe(false);
    }, 100_000);

    it('has exactly the tools of its kind', async () => {
      await job('digest', []);
      expect(names()).toEqual([...say.tools, ...say.ownTools].sort());
      const settle = model.seen[0];
      expect(
        `${settle.text}${'system' in settle ? settle.system : ''}`,
      ).toMatch(/git_read/);
      await job('relate', [], {
        rights: () => ({
          claudeTools: RELATE_TOOLS,
          claudeFlags: [],
          opencodePermission: relateOpencodePermission([]),
        }),
      });
      expect(names()).toEqual(say.reading);
      await job('ways', [], {
        rights: () => ({
          claudeTools: '',
          claudeFlags: [],
          opencodePermission: linkOpencodePermission(),
        }),
      });
      expect(names()).toEqual(say.none);
    }, 200_000);

    it('has its tokens counted, in its own session', async () => {
      const { job: j } = await job('digest', [
        ...each([say.own('git_read', { args: ['log'] })]),
      ]);
      const records =
        agent === 'opencode'
          ? new OpenCodeReader(openCodeDbPath()).read(0).records
          : fs
              .readdirSync(env.CLAUDE_CONFIG_DIR, {
                recursive: true,
                encoding: 'utf8',
              })
              .filter((f) => f.endsWith('.jsonl'))
              .flatMap((f) =>
                fs
                  .readFileSync(path.join(env.CLAUDE_CONFIG_DIR, f), 'utf8')
                  .split('\n')
                  .flatMap((l) => parseTranscriptLine(l) ?? []),
              );
      expect(records.length).toBeGreaterThan(0);
      for (const r of records)
        expect(r).toMatchObject({ sessionId: j.sessionId, cwd: brain });
      expect(JSON.stringify(records)).toMatch(/"input\w*":[1-9]/);
    }, 100_000);

    it('reaches Shellie’s tools past the proxy of a company', async () => {
      env = { ...env, HTTP_PROXY: 'http://127.0.0.1:9', http_proxy: '' };
      const { job: j, said } = await job(
        'retract',
        each([say.own('remove_file', { path: 'wiki/a.md' })]),
      );
      expect(j).toMatchObject({ status: 'done' });
      expect(said).toEqual(['Removed.']);
    }, 100_000);

    it('keeps no sync that was told nothing of what changed', async () => {
      fs.writeFileSync(inBrain('.git/HEAD'), 'ref: refs/heads/gone\n');
      const state = JSON.stringify({ schemaVersion: 1, lastSyncCommit: first });
      const put = vi.fn(async () => undefined);
      const { job: j } = await job(
        'sync',
        each([
          say.own('git_read', { args: ['diff', '--stat', first, 'HEAD'] }),
          say.read(inBrain('brain/state.json')),
          say.write(inBrain('brain/state.json'), state),
        ]),
        { discard: put },
      );
      expect(j).toMatchObject({
        status: 'failed',
        error:
          'There are no commits yet, or the current branch cannot be read.',
      });
      expect(put).toHaveBeenCalledOnce();
      expect((await readState(brain)).state?.lastSyncCommit).toBe(first);
    }, 100_000);
  },
);
