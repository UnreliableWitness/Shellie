import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { prRequestLine, withoutPrRequests } from '../prDraft/protocol';
import {
  type FoundSession,
  isOwnRun,
  type OwnRuns,
  listClaudeSessions,
  ownRunsOf,
  type SessionCache,
} from './allSessions';
import { claudeWorkTurns } from './workDigest';

const line = (
  type: 'user' | 'assistant',
  content: unknown,
  o: Record<string, unknown> = {},
) =>
  JSON.stringify({
    cwd: '/w/webshop',
    sessionId: 's1',
    gitBranch: 'main',
    type,
    message: { role: type, content },
    timestamp: '2026-12-01T10:00:00.000Z',
    ...o,
  });

function projects() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'all-sessions-'));
  const put = (rel: string, lines: string[]) => {
    const file = path.join(root, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${lines.join('\n')}\n`);
    return file;
  };
  return { root, put };
}

describe('listClaudeSessions', () => {
  it('gives a session its first folder, last branch, times and what a person typed', async () => {
    const { root, put } = projects();
    const file = put('-w-webshop/s1.jsonl', [
      JSON.stringify({ type: 'summary', summary: 'x' }),
      line('user', 'Add a basket'),
      line(
        'assistant',
        [
          {
            type: 'tool_use',
            name: 'Bash',
            input: { command: 'ls', cwd: '/not/this', gitBranch: 'nor-this' },
          },
        ],
        { gitBranch: 'feature/basket', cwd: '/w/webshop/src' },
      ),
      line('user', [{ type: 'tool_result', content: 'out' }], {
        gitBranch: 'feature/basket',
      }),
      line('user', '<command-name>/clear</command-name>', {
        gitBranch: 'feature/basket',
      }),
      line('user', prRequestLine('.shellie/pr.md'), {
        gitBranch: 'feature/basket',
      }),
      line('user', 'And test it', {
        gitBranch: 'feature/basket',
        timestamp: '2026-12-01T11:30:00.000Z',
      }),
    ]);
    const [s, ...rest] = await listClaudeSessions(root, new Map());
    expect(rest).toEqual([]);
    expect(s).toEqual({
      agent: 'claude',
      id: 's1',
      folder: '/w/webshop',
      branch: 'feature/basket',
      first: Date.parse('2026-12-01T10:00:00.000Z'),
      last: Date.parse('2026-12-01T11:30:00.000Z'),
      typed: 2,
      title: null,
    });
    // The count is the digest's own.
    expect(
      withoutPrRequests(await claudeWorkTurns(file)).filter(
        (t) => t.who === 'Developer',
      ),
    ).toHaveLength(2);
  });

  it('lists only files directly under a project folder, never a subagent', async () => {
    const { root, put } = projects();
    put('p/s1.jsonl', [line('user', 'Hello')]);
    put('p/s1/subagents/agent-1.jsonl', [line('user', 'Look')]);
    put('p/subagents/agent-2.jsonl', [line('user', 'Look')]);
    put('loose.jsonl', [line('user', 'Loose')]);
    const found = await listClaudeSessions(root, new Map());
    expect(found.map((s) => s.id)).toEqual(['s1']);
  });

  it('leaves out a file that names no folder, and is empty without a projects folder', async () => {
    const { root, put } = projects();
    put('p/s1.jsonl', [JSON.stringify({ type: 'summary' }), 'not json']);
    expect(await listClaudeSessions(root, new Map())).toEqual([]);
    expect(await listClaudeSessions('/no/such/dir', new Map())).toEqual([]);
  });

  it('says no branch for a session on a commit without one', async () => {
    const { root, put } = projects();
    put('p/s1.jsonl', [line('user', 'Hello', { gitBranch: 'HEAD' })]);
    put('p/s2.jsonl', [line('user', 'Hello', { gitBranch: '' })]);
    const found = await listClaudeSessions(root, new Map());
    expect(found.map((s) => s.branch)).toEqual([null, null]);
  });

  it('reads no unchanged file again, a changed one does, and forgets one that is gone', async () => {
    const { root, put } = projects();
    const file = put('p/s1.jsonl', [line('user', 'Hello')]);
    const gone = put('p/s2.jsonl', [line('user', 'Hello')]);
    const at = new Date('2026-12-02T10:00:00Z');
    utimesSync(file, at, at);
    const cache: SessionCache = new Map();
    const before = await listClaudeSessions(root, cache);
    expect(before.map((s) => s.folder)).toEqual(['/w/webshop', '/w/webshop']);
    // Other bytes behind the same size, time and inode: reading the file again would show them.
    const { size } = statSync(file);
    put('p/s1.jsonl', [line('user', 'Hello', { cwd: '/w/another' })]);
    expect(statSync(file).size).toBe(size);
    utimesSync(file, at, at);
    rmSync(gone);
    const again = await listClaudeSessions(root, cache);
    expect(again).toHaveLength(1);
    expect(again[0]).toBe(before.find((s) => s.id === 's1'));
    expect([...cache.keys()]).toEqual([file]);
    const later = new Date('2026-12-02T11:00:00Z');
    utimesSync(file, later, later);
    const changed = await listClaudeSessions(root, cache);
    expect(changed[0].folder).toBe('/w/another');
  });
});

const found = (o: Partial<FoundSession> = {}): FoundSession => ({
  agent: 'claude',
  id: 'mine',
  folder: '/w/webshop',
  branch: null,
  first: 0,
  last: 0,
  typed: 3,
  title: null,
  ...o,
});

describe('isOwnRun', () => {
  let own: OwnRuns;
  beforeAll(async () => {
    own = await ownRunsOf(
      ['/data/bots', '/data/builds', '/data/dreams'],
      [['bot-1'], new Set(['ask-1'])],
    );
  });

  it('knows a run by its folder, its id or its title', () => {
    expect(isOwnRun(found({ folder: '/data/bots/shop/triage' }), own)).toBe(
      true,
    );
    expect(isOwnRun(found({ id: 'bot-1' }), own)).toBe(true);
    expect(isOwnRun(found({ id: 'ask-1' }), own)).toBe(true);
    for (const title of [
      'Shellie brain job: capture',
      'Shellie bot shop: triage',
      'Shellie dream shop: x',
      'Shellie PR description',
    ])
      expect(isOwnRun(found({ agent: 'opencode', title }), own)).toBe(true);
  });

  it("leaves a person's sessions alone, one in a brain's folder too", () => {
    expect(isOwnRun(found(), own)).toBe(false);
    expect(isOwnRun(found({ folder: '/data/brains/shop' }), own)).toBe(false);
    expect(isOwnRun(found({ folder: '/data/bots-of-mine' }), own)).toBe(false);
    expect(isOwnRun(found({ title: 'Fix the Shellie bot' }), own)).toBe(false);
  });

  it('matches a Windows folder in another case', () => {
    const win = { ...own, folders: ['C:\\Users\\An\\Shellie\\bots'] };
    const s = found({ folder: 'c:/users/an/shellie/BOTS/shop' });
    expect(isOwnRun(s, win, path.win32)).toBe(true);
  });
});
