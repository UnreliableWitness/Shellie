import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Task } from '../../shared/types';
import type { Turn } from '../sessions/sessionDigest';
import { testTask as aTask } from '../test-helpers/task';
import { createTaskWriter } from './taskWriter';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup(
  over: Partial<Task> = {},
  o: {
    claude?: boolean;
    answer?: string;
    fails?: boolean;
    report?: string;
  } = {},
) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'shellie-writer-'));
  dirs.push(root);
  const home = path.join(root, 'web');
  const second = path.join(root, 'api');
  for (const f of [home, second]) mkdirSync(f);
  const brief = path.join(root, 'task.md');
  writeFileSync(brief, 'Customers find nothing. hunter2');
  const ws = (id: string, folder: string, dropped = false) => ({
    id,
    repoId: id,
    branch: 'b',
    worktreePath: folder,
    baseRef: 'origin/main',
    baseSha: null,
    source: 'use' as const,
    summary: null,
    pullRequest: null,
    reopen: null,
    dropped,
  });
  let task = aTask({
    id: 't1',
    repoId: 'web',
    worktreePath: home,
    extraWorkspaces: [
      ws('api', second),
      ws('old', path.join(root, 'old'), true),
    ],
    ...over,
  } as Partial<Task>);
  const turns: Turn[] = [{ who: 'Developer', text: 'fix it, hunter2' }];
  const logs: Record<string, string> = { web: '- a1 One', api: '- b2 Two' };
  const ran: [string, string, string][] = [];
  const runs: {
    cwd: string;
    input: string;
    wasEmpty: boolean;
    args: string[];
    env?: Record<string, string>;
    settings: string | null;
  }[] = [];
  const writer = createTaskWriter({
    git: {
      branchChanges: async (folder: string) => ({
        log: logs[path.basename(folder)],
        stat: '',
        diff: '',
      }),
    },
    platform: {
      claudeCommand: (_: unknown, args: string[]) => ({ file: 'claude', args }),
      opencodeCommand: () => ({ file: 'opencode', args: [] }),
    },
    repos: { repoName: (id: string) => id },
    settings: { get: () => ({ receiverPort: 1 }) },
    usageDir: root,
    claudeFound: () => o.claude ?? true,
    runAgent: async (
      cmd: { file: string; args: string[] },
      r: { cwd: string; input: string; env?: Record<string, string> },
    ) => {
      // What the person's OpenCode settings are, asked first.
      if (!r.input?.includes('# The work'))
        return JSON.stringify({ agent: {} }, null, 2);
      runs.push({
        cwd: r.cwd,
        input: r.input,
        wasEmpty: readdirSync(r.cwd).length === 0,
        args: cmd.args,
        env: r.env,
        settings: cmd.args.includes('--settings')
          ? readFileSync(cmd.args[cmd.args.indexOf('--settings') + 1], 'utf8')
          : null,
      });
      if (o.fails) throw new Error('no more tokens');
      const text = o.answer ?? 'Visitors can search again.';
      return cmd.file === 'claude'
        ? JSON.stringify({
            type: 'result',
            subtype: 'success',
            is_error: false,
            result: text,
            session_id: 'S9',
          })
        : [
            { type: 'step_start', sessionID: 'O9' },
            { type: 'text', sessionID: 'O9', part: { text } },
          ]
            .map((e) => JSON.stringify(e))
            .join('\n');
    },
    taskById: () => task,
    taskFile: () => brief,
    taskTurns: async () => turns,
    diffMatcher: () => ({
      mask: (text: string) => ({
        text: text.replaceAll('hunter2', '[PASSWORD]'),
      }),
    }),
    worktreeDenyTargets: async () => [],
    buildReport: () => o.report ?? null,
    ran: async (...a: [string, string, string]) => void ran.push(a),
  } as never);
  return {
    writer,
    runs,
    ran,
    turns,
    logs,
    brief,
    home,
    change: (p: Partial<Task>) => (task = { ...task, ...p }),
  };
}
const go = new AbortController().signal;

describe('the material of a text for the invoice', () => {
  it('has every repository still in the task', async () => {
    const { writer } = setup();
    const m = (await writer.invoiceMaterial('t1'))!;
    expect(m.material.changes.map((c) => [c.repo, c.log])).toEqual([
      ['web', '- a1 One'],
      ['api', '- b2 Two'],
    ]);
    expect(m.material.brief).toContain('Customers find nothing');
    expect(m.material.report).toBeNull();
  });

  it('takes the kept commit titles where the folder is gone', async () => {
    const { writer, change } = setup();
    change({
      worktreePath: '/nowhere/web',
      summary: { commits: [{ sha: 'a', subject: 'Kept title' }] } as never,
    });
    const m = (await writer.invoiceMaterial('t1'))!;
    expect(m.material.changes[0]).toMatchObject({
      repo: 'web',
      log: 'Kept title',
      diff: '',
    });
  });

  it('is none without a conversation, a commit or a change, also when there are notes', async () => {
    const { writer, turns, logs } = setup();
    turns.length = 0;
    logs.web = '';
    logs.api = '';
    expect(await writer.invoiceMaterial('t1')).toBeNull();
  });

  it('has the report and not the conversation where the Implementer worked', async () => {
    const { writer } = setup(
      { botBuild: 'b1' },
      { report: 'The search was changed.' },
    );
    const m = (await writer.invoiceMaterial('t1'))!;
    expect(m.material.turns).toEqual([]);
    expect(m.material.report).toBe('The search was changed.');
  });

  it('works for a task without a repository', async () => {
    const { writer } = setup({ repoId: null, extraWorkspaces: [] });
    const m = (await writer.invoiceMaterial('t1'))!;
    expect(m.material.changes).toEqual([]);
    expect(m.material.turns).toHaveLength(1);
  });

  it('tells new work from the same work', async () => {
    const { writer, turns, logs, brief } = setup();
    const basis = async () => (await writer.invoiceMaterial('t1'))!.basis;
    const first = await basis();
    writeFileSync(brief, 'other notes');
    expect(await basis()).toBe(first);
    turns.push({ who: 'Claude', text: 'done' });
    const second = await basis();
    expect(second).not.toBe(first);
    logs.api = '- b2 Two\n- c3 Three';
    expect(await basis()).not.toBe(second);
  });
});

describe('the run that writes it', () => {
  it.each([
    [true, 'claude-code'],
    [false, 'opencode'],
  ] as const)(
    'stands in an empty folder and is noted for the task (Claude Code: %s)',
    async (claude, tool) => {
      const { writer, runs, ran, home } = setup({}, { claude });
      const m = (await writer.invoiceMaterial('t1'))!;
      expect(await writer.writeInvoice('t1', m.material, 'Dutch', go)).toEqual({
        text: 'Visitors can search again.',
        agent: claude ? 'claude' : 'opencode',
      });
      expect(runs).toHaveLength(1);
      expect(runs[0].input).toContain('in Dutch');
      expect(runs[0].wasEmpty).toBe(true);
      expect(runs[0].cwd).not.toContain(home);
      expect(existsSync(runs[0].cwd)).toBe(false);
      const { args } = runs[0];
      expect(ran).toEqual([
        ['t1', tool, claude ? args[args.indexOf('--session-id') + 1] : 'O9'],
      ]);
      // A work item that asks for a file gets none.
      if (claude)
        expect(JSON.parse(runs[0].settings!).permissions.deny).toEqual(
          expect.arrayContaining(['Read', 'Grep', 'Glob']),
        );
      else
        expect(
          JSON.parse(runs[0].env!.OPENCODE_CONFIG_CONTENT).permission,
        ).toEqual({ '*': 'deny' });
    },
  );

  it('never sends or gives back a stored secret', async () => {
    const { writer, runs } = setup({}, { answer: 'The password is hunter2.' });
    const m = (await writer.invoiceMaterial('t1'))!;
    const r = await writer.writeInvoice('t1', m.material, 'English', go);
    expect(runs[0].input).not.toContain('hunter2');
    expect(r).toMatchObject({ text: 'The password is [PASSWORD].' });
  });

  it('says why there is none, and leaves no folder', async () => {
    const bad = setup({}, { fails: true });
    const m = (await bad.writer.invoiceMaterial('t1'))!;
    expect(
      await bad.writer.writeInvoice('t1', m.material, 'English', go),
    ).toEqual({ error: expect.stringContaining('no more tokens') });
    expect(existsSync(bad.runs[0].cwd)).toBe(false);
    // What it used before it failed is the task's too.
    expect(bad.ran).toHaveLength(1);
    const empty = setup({}, { answer: '```\n```' });
    expect(
      await empty.writer.writeInvoice('t1', m.material, 'English', go),
    ).toEqual({ error: 'The agent gave no text' });
  });
});
