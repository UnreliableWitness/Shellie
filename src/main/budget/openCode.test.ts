import {
  existsSync,
  mkdtempSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { prRequestLine, withoutPrRequests } from '../prDraft/protocol';
import {
  OpenCodeReader,
  dbSizeBucket,
  dreamReadReporter,
  openCodeDbPath,
  parseOpenCodeMessage,
} from './openCode';

const msg = (
  o: Partial<{
    provider: string;
    model: string;
    role: string;
    completed: number | null;
    output: number;
  }> = {},
) =>
  JSON.stringify({
    role: o.role ?? 'assistant',
    path: { cwd: '/w/repo', root: '/w/repo' },
    cost: 0,
    tokens: {
      total: 0,
      input: 3,
      output: o.output ?? 4,
      reasoning: 0,
      cache: { write: 12018, read: 7 },
    },
    modelID: o.model ?? 'claude-sonnet-5-5',
    providerID: o.provider ?? 'anthropic',
    time: {
      created: 1792384827209,
      completed: o.completed === undefined ? 1792384829895 : o.completed,
    },
  });

describe('parseOpenCodeMessage', () => {
  it('maps tokens and provider', () => {
    expect(parseOpenCodeMessage('m1', 'ses1', msg())).toEqual({
      id: 'oc:m1',
      tool: 'opencode',
      sessionId: 'ses1',
      model: 'claude-sonnet-5-5',
      provider: 'anthropic',
      at: new Date(1792384827209).toISOString(),
      cwd: '/w/repo',
      fast: false,
      inputTokens: 3,
      outputTokens: 4,
      cacheReadTokens: 7,
      cacheWrite5mTokens: 12018,
      cacheWrite1hTokens: 0,
    });
  });
  // 1000 in, 50 out of which 30 are reasoning, as the provider counts them.
  it.each([
    ['1.3.17 and later keep it apart', 20, 1050, 50, 30],
    ['before that it is in the output already', 50, 1050, 50, undefined],
    ['nothing says which it is', 20, undefined, 20, undefined],
  ])('counts the reasoning once: %s', (_, output, total, out, reasoning) => {
    const d = JSON.parse(msg());
    d.tokens = {
      ...(total === undefined ? {} : { total }),
      input: 900,
      output,
      reasoning: 30,
      cache: { read: 60, write: 40 },
    };
    const r = parseOpenCodeMessage('m1', 'ses1', JSON.stringify(d));
    expect(r?.outputTokens).toBe(out);
    expect(r?.reasoningTokens).toBe(reasoning);
  });
  it("gives a child session's message its parent and agent", () => {
    const data = JSON.stringify({ ...JSON.parse(msg()), agent: 'explore' });
    expect(parseOpenCodeMessage('m1', 'ses2', data, 'ses1')).toMatchObject({
      sessionId: 'ses2',
      parentSessionId: 'ses1',
      agentLabel: 'explore',
    });
    const top = parseOpenCodeMessage('m1', 'ses1', data, null);
    expect(top).not.toHaveProperty('parentSessionId');
    expect(top).not.toHaveProperty('agentLabel');
  });
  it('skips user messages, unfinished messages and bad JSON', () => {
    expect(parseOpenCodeMessage('m', 's', msg({ role: 'user' }))).toBeNull();
    expect(parseOpenCodeMessage('m', 's', msg({ completed: null }))).toBeNull();
    expect(parseOpenCodeMessage('m', 's', '{')).toBeNull();
  });
});

describe('openCodeDbPath', () => {
  it('uses XDG_DATA_HOME', () =>
    expect(openCodeDbPath({ XDG_DATA_HOME: '/x' }, '/h')).toBe(
      path.join('/x', 'opencode', 'opencode.db'),
    ));
  it('defaults to ~/.local/share', () =>
    expect(openCodeDbPath({}, '/h')).toBe(
      path.join('/h', '.local', 'share', 'opencode', 'opencode.db'),
    ));
});

describe('OpenCodeReader', () => {
  const makeDb = () => {
    const file = path.join(
      mkdtempSync(path.join(os.tmpdir(), 'oc-')),
      'opencode.db',
    );
    const db = new DatabaseSync(file);
    db.exec(
      `CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)`,
    );
    const put = (id: string, updated: number, data: string, session = 'ses1') =>
      db
        .prepare('INSERT OR REPLACE INTO message VALUES (?, ?, ?, ?, ?)')
        .run(id, session, 1, updated, data);
    return { file, put, db, close: () => db.close() };
  };

  it('reads new messages after the cursor, all providers', () => {
    const { file, put, close } = makeDb();
    put('m1', 100, msg());
    put(
      'm2',
      200,
      msg({ provider: 'github-copilot', model: 'claude-sonnet-4.6' }),
    );
    const reader = new OpenCodeReader(file);
    const first = reader.read(0);
    expect(first.records.map((r) => [r.id, r.provider])).toEqual([
      ['oc:m1', 'anthropic'],
      ['oc:m2', 'github-copilot'],
    ]);
    expect(first.cursor).toBe(200);
    put('m1', 300, msg({ output: 400 }));
    const second = reader.read(first.cursor);
    // Rows at the cursor come back again (time_updated >= cursor); the store ignores the repeat.
    expect(second.records.map((r) => [r.id, r.outputTokens])).toEqual([
      ['oc:m2', 4],
      ['oc:m1', 400],
    ]);
    expect(second.cursor).toBe(300);
    close();
  });

  it('reads a page at a time, after the last row of the previous page', () => {
    const { file, put, close } = makeDb();
    // Five rows, three in the same millisecond: paging must not stall or skip.
    put('a', 100, msg());
    put('b', 200, msg());
    put('c', 200, msg());
    put('d', 200, msg());
    put('e', 300, msg());
    const reader = new OpenCodeReader(file);
    const seen: string[] = [];
    let after: { t: number; id: string } | undefined;
    let cursor = 0;
    for (let i = 0; i < 10; i++) {
      const p = reader.read(0, { limit: 2, after });
      expect(p.records.length).toBeLessThanOrEqual(2);
      seen.push(...p.records.map((r) => r.id));
      cursor = Math.max(cursor, p.cursor);
      if (!p.more) break;
      after = p.last;
    }
    expect(seen).toEqual(['oc:a', 'oc:b', 'oc:c', 'oc:d', 'oc:e']);
    expect(cursor).toBe(300);
    close();
  });

  it('answers a read of unchanged files without querying, and sees the next write', () => {
    const { file, put, close } = makeDb();
    put('m1', 100, msg());
    put('m2', 200, msg());
    const reader = new OpenCodeReader(file);
    const first = reader.read(0);
    // A query would bring m2 back (time_updated >= cursor); nothing changed, so nothing is read.
    expect(reader.read(first.cursor).records).toEqual([]);
    put('m3', 300, msg());
    const next = reader.read(first.cursor);
    expect(next.records.map((r) => r.id)).toEqual(['oc:m2', 'oc:m3']);
    expect(next.cursor).toBe(300);
    // Another cursor than the one the last read returned is always queried.
    expect(reader.read(100).records.map((r) => r.id)).toEqual([
      'oc:m1',
      'oc:m2',
      'oc:m3',
    ]);
    close();
  });

  it('skips a paged read of unchanged files at the cursor its pages ended on', () => {
    const { file, put, close } = makeDb();
    put('a', 100, msg());
    put('b', 200, msg());
    const reader = new OpenCodeReader(file);
    const one = reader.read(0, { limit: 2 });
    expect(one.more).toBe(true);
    // The second page comes back empty; the cursor is still the newest of the pages.
    const two = reader.read(0, { limit: 2, after: one.last });
    expect(two.records).toEqual([]);
    expect(two.more).toBe(false);
    const again = reader.read(Math.max(one.cursor, two.cursor), { limit: 2 });
    expect(again).toEqual({
      records: [],
      cursor: 200,
      found: true,
      more: false,
    });
    close();
  });

  it("reads a child session's parent from the session table", () => {
    const { file, put, close, db } = makeDb();
    db.exec(
      `CREATE TABLE session (id text PRIMARY KEY, parent_id text, title text NOT NULL)`,
    );
    db.prepare('INSERT INTO session VALUES (?, ?, ?)').run('ses1', null, 'a');
    db.prepare('INSERT INTO session VALUES (?, ?, ?)').run('ses2', 'ses1', 'b');
    put('m1', 100, msg());
    put('m2', 200, msg(), 'ses2');
    put('m3', 300, msg(), 'ses3');
    const r = new OpenCodeReader(file).read(0);
    expect(r.records.map((x) => [x.sessionId, x.parentSessionId])).toEqual([
      ['ses1', undefined],
      ['ses2', 'ses1'],
      ['ses3', undefined],
    ]);
    close();
  });

  it('starts a first read (cursor 0) at `since`', () => {
    const { file, put, close } = makeDb();
    put('old', 100, msg());
    put('new', 500, msg());
    const r = new OpenCodeReader(file, { since: 500 }).read(0);
    expect(r.records.map((x) => x.id)).toEqual(['oc:new']);
    expect(r.cursor).toBe(500);
    close();
  });

  it('reports a missing database as not found', () =>
    expect(new OpenCodeReader('/no/such.db').read(5)).toEqual({
      records: [],
      cursor: 5,
      found: false,
    }));
});

describe('OpenCodeReader.terminalSession', () => {
  const makeDb = (withParent = true) => {
    const file = path.join(
      mkdtempSync(path.join(os.tmpdir(), 'oc-ses-')),
      'opencode.db',
    );
    const db = new DatabaseSync(file);
    db.exec(
      `CREATE TABLE session (id text PRIMARY KEY, project_id text NOT NULL, ${withParent ? 'parent_id text, ' : ''}slug text NOT NULL, directory text NOT NULL, title text NOT NULL, version text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL)`,
    );
    const put = (
      id: string,
      directory: string,
      created: number,
      o: { parent?: string; title?: string } = {},
    ) => {
      const title = o.title ?? 'New session';
      if (withParent)
        db.prepare(
          'INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).run(
          id,
          'p',
          o.parent ?? null,
          id,
          directory,
          title,
          '1',
          created,
          created,
        );
      else
        db.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
          id,
          'p',
          id,
          directory,
          title,
          '1',
          created,
          created,
        );
    };
    return { file, put, db, close: () => db.close() };
  };

  it('finds the earliest top-level session in the folder since a time, never a job', () => {
    const { file, put, close } = makeDb();
    put('ses_old', '/b', 50);
    put('ses_job', '/b', 110, { title: 'Shellie brain job: capture' });
    put('ses_excluded', '/b', 115);
    put('ses_child', '/b', 118, { parent: 'ses_term' });
    put('ses_term', '/b', 120);
    put('ses_later', '/b', 150);
    put('ses_other', '/elsewhere', 105);
    const reader = new OpenCodeReader(file);
    expect(reader.terminalSession(['/b'], 100, new Set(['ses_excluded']))).toBe(
      'ses_term',
    );
    expect(reader.terminalSession(['/b'], 130, new Set())).toBe('ses_later');
    expect(reader.terminalSession(['/b'], 200, new Set())).toBeNull();
    expect(reader.terminalSession(['/c'], 0, new Set())).toBeNull();
    // OpenCode stores the real path: either spelling of the folder matches.
    expect(
      reader.terminalSession(['/tmp/x', '/elsewhere'], 100, new Set()),
    ).toBe('ses_other');
    close();
  });

  it('reads a database without parent_id, and none at all', () => {
    const { file, put, close } = makeDb(false);
    put('ses_a', '/b', 10);
    expect(new OpenCodeReader(file).terminalSession(['/b'], 0, new Set())).toBe(
      'ses_a',
    );
    close();
    expect(
      new OpenCodeReader('/nope/opencode.db').terminalSession(
        ['/b'],
        0,
        new Set(),
      ),
    ).toBeNull();
  });

  it('waits only a moment for a session when the database is locked or broken', () => {
    const { file, db, put, close } = makeDb();
    put('ses_a', '/b', 10);
    const reader = new OpenCodeReader(file);
    db.exec('BEGIN EXCLUSIVE');
    const from = Date.now();
    expect(reader.sessionExists('ses_a')).toBeNull();
    expect(() => reader.sessionFolder('ses_a')).toThrow('locked');
    expect(() => reader.sessionTitled('x')).toThrow('locked');
    // The long wait of the other questions would make it six seconds; a busy computer stretches a short one.
    expect(Date.now() - from).toBeLessThan(3000);
    db.exec('ROLLBACK');
    expect(reader.sessionExists('ses_a')).toBe(true);
    close();
    writeFileSync(
      file,
      'no database at all, whatever its name says '.repeat(99),
    );
    expect(reader.sessionExists('ses_a')).toBeNull();
  });

  it('finds a session by its exact title, and the folder of one', () => {
    const { file, put, close } = makeDb();
    put('ses_a', '/b', 10, { title: 'Shellie bot build 1' });
    put('ses_b', '/c', 20, { title: 'Shellie bot build 1' });
    put('ses_c', '/d', 30, { title: 'Shellie bot build 10' });
    const reader = new OpenCodeReader(file);
    expect(reader.sessionTitled('Shellie bot build 1')).toBe('ses_b');
    expect(reader.sessionTitled('Shellie bot build %')).toBeNull();
    expect(reader.sessionFolder('ses_a')).toBe('/b');
    expect(reader.sessionFolder('ses_gone')).toBeNull();
    close();
    const none = new OpenCodeReader('/nope/opencode.db');
    expect(none.sessionTitled('x')).toBeNull();
    expect(none.sessionFolder('x')).toBeNull();
  });

  it('says whether a session exists; unknown (null) without a database', () => {
    const { file, put, close } = makeDb();
    put('ses_a', '/b', 10);
    const reader = new OpenCodeReader(file);
    expect(reader.sessionExists('ses_a')).toBe(true);
    expect(reader.sessionExists('ses_gone')).toBe(false);
    close();
    expect(new OpenCodeReader('/nope/opencode.db').sessionExists('ses_a')).toBe(
      null,
    );
  });
});

describe('OpenCodeReader.sessionTexts', () => {
  const makeDb = () => {
    const file = path.join(
      mkdtempSync(path.join(os.tmpdir(), 'oc-txt-')),
      'opencode.db',
    );
    const db = new DatabaseSync(file);
    db.exec(
      'CREATE TABLE session (id text PRIMARY KEY, project_id text NOT NULL, parent_id text, slug text NOT NULL, directory text NOT NULL, title text NOT NULL, version text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL)',
    );
    db.exec(
      'CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)',
    );
    db.exec(
      'CREATE TABLE part (id text PRIMARY KEY, message_id text NOT NULL, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)',
    );
    const session = (
      id: string,
      directory: string,
      created: number,
      o: { parent?: string; title?: string } = {},
    ) =>
      db
        .prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(
          id,
          'p',
          o.parent ?? null,
          id,
          directory,
          o.title ?? 'New session',
          '1',
          created,
          created,
        );
    let n = 0;
    /** One message with its parts, each a text unless given as an object. */
    const say = (
      sessionId: string,
      role: string,
      t: number,
      parts: (string | Record<string, unknown>)[],
    ) => {
      const id = `msg_${++n}`;
      db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)').run(
        id,
        sessionId,
        t,
        t,
        JSON.stringify({ role }),
      );
      parts.forEach((p, i) =>
        db
          .prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)')
          .run(
            `prt_${n}_${i}`,
            id,
            sessionId,
            t + i,
            t + i,
            JSON.stringify(
              typeof p === 'string' ? { type: 'text', text: p } : p,
            ),
          ),
      );
    };
    return { file, session, say, close: () => db.close() };
  };

  it("returns each top-level session's texts in order, roles mapped, consecutive agent parts joined", () => {
    const { file, session, say, close } = makeDb();
    session('ses_b', '/w', 200);
    session('ses_a', '/private/w', 100);
    session('ses_child', '/w', 150, { parent: 'ses_a' });
    session('ses_job', '/w', 160, { title: 'Shellie brain job: capture' });
    session('ses_other', '/elsewhere', 120);
    say('ses_a', 'user', 100, [
      'Fix the bug',
      { type: 'text', text: 'injected', synthetic: true },
    ]);
    say('ses_a', 'assistant', 110, [
      'Looking.',
      { type: 'tool', tool: 'read' },
      'Found it.',
    ]);
    say('ses_a', 'assistant', 120, ['Fixed.']);
    say('ses_a', 'user', 130, ['Thanks']);
    say('ses_child', 'user', 150, ['subagent task']);
    say('ses_job', 'user', 160, ['job prompt']);
    say('ses_other', 'user', 120, ['elsewhere']);
    say('ses_b', 'user', 200, ['Second']);
    expect(new OpenCodeReader(file).sessionTexts(['/w', '/private/w'])).toEqual(
      [
        [
          { who: 'Developer', text: 'Fix the bug' },
          { who: 'Agent', text: 'Looking.\nFound it.\nFixed.' },
          { who: 'Developer', text: 'Thanks' },
        ],
        [{ who: 'Developer', text: 'Second' }],
      ],
    );
    expect(new OpenCodeReader(file).sessionTexts(['/w'], 150)).toEqual([
      [{ who: 'Developer', text: 'Second' }],
    ]);
    close();
    expect(
      new OpenCodeReader('/nope/opencode.db').sessionTexts(['/w']),
    ).toEqual([]);
  });

  it('sessionTurns gives the same turns with when each was said (epoch ms, a joined turn its last message)', () => {
    const { file, session, say, close } = makeDb();
    session('ses_a', '/w', 100);
    say('ses_a', 'user', 1_763_600_000_000, ['Fix the bug']);
    say('ses_a', 'assistant', 1_763_600_001_000, ['Looking.']);
    say('ses_a', 'assistant', 1_763_600_002_000, ['Fixed.']);
    const r = new OpenCodeReader(file);
    expect(r.sessionTurns(['/w'])).toEqual([
      [
        { who: 'Developer', text: 'Fix the bug', at: 1_763_600_000_000 },
        { who: 'Agent', text: 'Looking.\nFixed.', at: 1_763_600_002_000 },
      ],
    ]);
    expect(r.sessionTexts(['/w'])).toEqual([
      [
        { who: 'Developer', text: 'Fix the bug' },
        { who: 'Agent', text: 'Looking.\nFixed.' },
      ],
    ]);
    close();
    expect(
      new OpenCodeReader('/nope/opencode.db').sessionTurns(['/w']),
    ).toEqual([]);
  });
});

describe('OpenCodeReader session reads for the PR draft', () => {
  const makeDb = () => {
    const file = path.join(
      mkdtempSync(path.join(os.tmpdir(), 'oc-pr-')),
      'opencode.db',
    );
    const db = new DatabaseSync(file);
    db.exec(
      'CREATE TABLE session (id text PRIMARY KEY, project_id text NOT NULL, parent_id text, slug text NOT NULL, directory text NOT NULL, title text NOT NULL, version text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL)',
    );
    db.exec(
      'CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)',
    );
    db.exec(
      'CREATE TABLE part (id text PRIMARY KEY, message_id text NOT NULL, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)',
    );
    const session = (
      id: string,
      created: number,
      updated: number,
      o: { parent?: string; title?: string; dir?: string } = {},
    ) =>
      db
        .prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(
          id,
          'p',
          o.parent ?? null,
          id,
          o.dir ?? '/w',
          o.title ?? 'New session',
          '1',
          created,
          updated,
        );
    let n = 0;
    const say = (
      sessionId: string,
      role: string,
      t: number,
      parts: (string | Record<string, unknown>)[],
    ) => {
      const id = `msg_${++n}`;
      db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)').run(
        id,
        sessionId,
        t,
        t,
        JSON.stringify({ role }),
      );
      parts.forEach((p, i) =>
        db
          .prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)')
          .run(
            `prt_${n}_${i}`,
            id,
            sessionId,
            t + i,
            t + i,
            JSON.stringify(
              typeof p === 'string' ? { type: 'text', text: p } : p,
            ),
          ),
      );
    };
    return { file, session, say, close: () => db.close() };
  };

  it('latestSession picks the top-level session updated last, not jobs, children or the PR run', () => {
    const { file, session, close } = makeDb();
    session('ses_old', 100, 500);
    session('ses_new', 200, 900);
    session('ses_child', 210, 990, { parent: 'ses_new' });
    session('ses_pr', 220, 995, { title: 'Shellie PR description' });
    session('ses_job', 230, 999, { title: 'Shellie brain job: capture' });
    session('ses_far', 240, 999, { dir: '/elsewhere' });
    close();
    const r = new OpenCodeReader(file);
    expect(r.latestSession(['/w'])).toEqual({ id: 'ses_new', updatedAt: 900 });
    expect(r.latestSession(['/w'], 150)).toEqual({
      id: 'ses_new',
      updatedAt: 900,
    });
    expect(r.latestSession(['/w'], 300)).toBeNull();
    expect(
      new OpenCodeReader('/nope/opencode.db').latestSession(['/w']),
    ).toBeNull();
  });

  it('turnsSince gives the turns from a time on, with when each was said', () => {
    const { file, session, say, close } = makeDb();
    session('ses_a', 100, 100);
    say('ses_a', 'user', 100, ['Fix it']);
    say('ses_a', 'assistant', 110, ['Fixed.']);
    say('ses_a', 'user', 200, ['Shellie: write the pull request description']);
    say('ses_a', 'assistant', 210, [
      'Reading.',
      { type: 'tool', tool: 'read', state: { output: 'x'.repeat(1000) } },
      'Here it is.',
    ]);
    close();
    expect(new OpenCodeReader(file).turnsSince('ses_a', 200)).toEqual([
      {
        who: 'Developer',
        text: 'Shellie: write the pull request description',
        at: 200,
      },
      { who: 'Agent', text: 'Reading.\nHere it is.', at: 210 },
    ]);
    expect(new OpenCodeReader(file).turnsSince('ses_none', 0)).toEqual([]);
  });

  it('writtenPaths gives the paths of edits, patches and writing git commands in the task sessions', () => {
    const { file, session, say, close } = makeDb();
    session('ses_a', 100, 100);
    session('ses_old', 50, 50);
    session('ses_job', 120, 120, { title: 'Shellie brain job: capture' });
    session('ses_far', 130, 130, { dir: '/elsewhere' });
    const call = (tool: string, input: Record<string, unknown>) => ({
      type: 'tool',
      tool,
      state: { status: 'completed', input, output: 'x'.repeat(100) },
    });
    say('ses_a', 'assistant', 100, [
      'Editing.',
      call('read', { filePath: '/r/read.md' }),
      call('edit', { filePath: '/r/a.md', oldString: 'a', newString: 'b' }),
      call('write', { filePath: 'rel/b.md', content: 'x' }),
      call('patch', {
        patchText:
          '*** Begin Patch\n*** Update File: /p/c.ts\n@@\n-a\n+b\n*** Add File: /q/d.ts\n+x\n*** End Patch',
      }),
      call('bash', { command: 'git -C /g commit -am x' }),
      call('bash', { command: 'git status', workdir: '/s' }),
      call('bash', { command: 'git commit -am x', workdir: '/h' }),
      call('edit', { filePath: '/r/a.md' }),
    ]);
    say('ses_old', 'assistant', 50, [call('edit', { filePath: '/old' })]);
    say('ses_job', 'assistant', 120, [call('edit', { filePath: '/job' })]);
    say('ses_far', 'assistant', 130, [call('edit', { filePath: '/far' })]);
    close();
    expect(new OpenCodeReader(file).writtenPaths(['/w'], 100)).toEqual({
      paths: ['/r/a.md', '/w/rel/b.md', '/p/c.ts', '/q/d.ts', '/g', '/h'].map(
        (p) => path.resolve(p),
      ),
      watermark: 108,
    });
    expect(
      new OpenCodeReader('/nope/opencode.db').writtenPaths(['/w'], 0, 42),
    ).toEqual({ paths: [], watermark: 42 });
  });

  it('writtenPaths with sincePart reads only the parts updated after it', () => {
    const { file, session, say, close } = makeDb();
    session('ses_a', 100, 100);
    const edit = (filePath: string) => ({
      type: 'tool',
      tool: 'edit',
      state: { status: 'completed', input: { filePath } },
    });
    say('ses_a', 'assistant', 100, [edit('/r/a.md'), edit('/r/b.md')]);
    say('ses_a', 'assistant', 200, [edit('/r/c.md')]);
    close();
    const r = new OpenCodeReader(file);
    expect(r.writtenPaths(['/w'], 100, 100)).toEqual({
      paths: [path.resolve('/r/b.md'), path.resolve('/r/c.md')],
      watermark: 200,
    });
    // No new parts: nothing, and the watermark stays.
    expect(r.writtenPaths(['/w'], 100, 200)).toEqual({
      paths: [],
      watermark: 200,
    });
  });

  it('writtenPaths from the last watermark of unchanged files does not open the database', () => {
    const { file, session, say, close } = makeDb();
    session('ses_a', 100, 100);
    say('ses_a', 'assistant', 100, [
      {
        type: 'tool',
        tool: 'edit',
        state: { status: 'completed', input: { filePath: '/r/a.md' } },
      },
    ]);
    close();
    pinFingerprint(file);
    const r = new OpenCodeReader(file);
    const first = r.writtenPaths(['/w'], 100);
    expect(first.paths).toEqual([path.resolve('/r/a.md')]);
    corruptKeepingFingerprint(file);
    expect(r.writtenPaths(['/w'], 100, first.watermark)).toEqual({
      paths: [],
      watermark: first.watermark,
    });
    // Another watermark is always queried (and the broken file says so).
    expect(() => r.writtenPaths(['/w'], 100, 0)).toThrow();
  });

  it('sessionTexts leaves the PR run out like a brain job', () => {
    const { file, session, say, close } = makeDb();
    session('ses_a', 100, 100);
    session('ses_pr', 120, 120, { title: 'Shellie PR description' });
    say('ses_a', 'user', 100, ['Mine']);
    say('ses_pr', 'user', 120, ['The prompt']);
    close();
    expect(new OpenCodeReader(file).sessionTexts(['/w'])).toEqual([
      [{ who: 'Developer', text: 'Mine' }],
    ]);
  });

  it('sessionTexts leaves a bot run out', () => {
    const { file, session, say, close } = makeDb();
    session('ses_a', 100, 100);
    session('ses_bot', 120, 120, { title: 'Shellie bot c1: triage' });
    say('ses_a', 'user', 100, ['Mine']);
    say('ses_bot', 'user', 120, ['The job']);
    close();
    expect(new OpenCodeReader(file).sessionTexts(['/w'])).toEqual([
      [{ who: 'Developer', text: 'Mine' }],
    ]);
  });
});

describe('OpenCodeReader dream reads', () => {
  const makeDb = (withParent = true) => {
    const file = path.join(
      mkdtempSync(path.join(os.tmpdir(), 'oc-dream-')),
      'opencode.db',
    );
    const db = new DatabaseSync(file);
    db.exec(
      `CREATE TABLE session (id text PRIMARY KEY, project_id text NOT NULL, ${withParent ? 'parent_id text, ' : ''}slug text NOT NULL, directory text NOT NULL, title text NOT NULL, version text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL)`,
    );
    db.exec(
      'CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)',
    );
    db.exec(
      'CREATE TABLE part (id text PRIMARY KEY, message_id text NOT NULL, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)',
    );
    const session = (
      id: string,
      title: string,
      o: { parent?: string; created?: number } = {},
    ) =>
      db
        .prepare(
          `INSERT INTO session VALUES (?, ?, ${withParent ? '?, ' : ''}?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          'p',
          ...(withParent ? [o.parent ?? null] : []),
          id,
          '/w',
          title,
          '1',
          o.created ?? 100,
          o.created ?? 100,
        );
    let n = 0;
    /** One message as OpenCode stores it: the model of an assistant message is `providerID` and `modelID` in `data`. */
    const message = (
      sessionId: string,
      t: number,
      o: {
        role?: string;
        provider?: string;
        model?: string;
        output?: number;
        /** Read from the cache; 7 when left out. */
        cacheRead?: number;
        completed?: number | null;
      } = {},
    ) => {
      const data = JSON.parse(
        msg({
          role: o.role,
          provider: o.provider,
          model: o.model,
          output: o.output,
          completed: o.completed,
        }),
      );
      data.time = {
        created: t,
        completed: o.completed === undefined ? t + 5 : o.completed,
      };
      if (o.cacheRead !== undefined) {
        data.tokens.cache.read = o.cacheRead;
        delete data.tokens.total;
      }
      if (o.role === 'user') {
        delete data.modelID;
        delete data.providerID;
        data.model = { providerID: 'zai', modelID: 'glm-5.3' };
      }
      db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)').run(
        `msg_${++n}`,
        sessionId,
        t,
        t,
        JSON.stringify(data),
      );
    };
    return { file, session, message, close: () => db.close() };
  };

  it('sessionModels names every model that answered in the session and its child sessions, once each', () => {
    const { file, session, message, close } = makeDb();
    session('ses_d', 'Shellie dream: propose');
    session('ses_c', 'Look around (@general subagent)', { parent: 'ses_d' });
    session('ses_gc', 'Deeper', { parent: 'ses_c' });
    session('ses_other', 'New session');
    message('ses_d', 100, { role: 'user' });
    message('ses_d', 110, { provider: 'zai', model: 'glm-5.3' });
    message('ses_d', 120, {
      provider: 'zai',
      model: 'glm-5.3',
      completed: null,
    });
    message('ses_c', 130, { provider: 'opencode', model: 'big-pickle' });
    message('ses_gc', 140, {
      provider: 'anthropic',
      model: 'claude-haiku-4-5',
    });
    message('ses_other', 150, { provider: 'openai', model: 'gpt-5' });
    close();
    const r = new OpenCodeReader(file);
    expect(r.sessionModels('ses_d')).toEqual([
      'zai/glm-5.3',
      'opencode/big-pickle',
      'anthropic/claude-haiku-4-5',
    ]);
    expect(r.sessionModels('ses_none')).toEqual([]);
    expect(
      new OpenCodeReader('/nope/opencode.db').sessionModels('ses_d'),
    ).toEqual([]);
  });

  it('sessionModels reads a database without parent_id as flat sessions', () => {
    const { file, session, message, close } = makeDb(false);
    session('ses_d', 'Shellie dream: test');
    message('ses_d', 110, { provider: 'zai', model: 'glm-5.3' });
    close();
    expect(new OpenCodeReader(file).sessionModels('ses_d')).toEqual([
      'zai/glm-5.3',
    ]);
  });

  it('dreamTokens counts the finished messages of dream sessions (and their children) inside the window', () => {
    const { file, session, message, close } = makeDb();
    session('ses_d1', 'Shellie dream: propose');
    session('ses_d2', 'Shellie dream: check');
    session('ses_dc', 'Child', { parent: 'ses_d2' });
    session('ses_task', 'Fix the bug');
    session('ses_job', 'Shellie brain job: capture');
    // Each assistant message: 3 input, 7 cache read, 12018 cache write, `output` output.
    message('ses_d1', 1000, { provider: 'zai', model: 'glm-5.3', output: 10 });
    message('ses_d1', 1500, { role: 'user' });
    message('ses_d2', 1999, { provider: 'zai', model: 'glm-5.3', output: 20 });
    message('ses_dc', 1200, { provider: 'zai', model: 'glm-5.3', output: 30 });
    message('ses_d2', 1300, {
      provider: 'zai',
      model: 'glm-5.3',
      completed: null,
    });
    message('ses_d1', 999, { provider: 'zai', model: 'glm-5.3', output: 1000 });
    message('ses_d1', 2000, {
      provider: 'zai',
      model: 'glm-5.3',
      output: 1000,
    });
    message('ses_task', 1100, {
      provider: 'zai',
      model: 'glm-5.3',
      output: 1000,
    });
    message('ses_job', 1100, {
      provider: 'zai',
      model: 'glm-5.3',
      output: 1000,
    });
    close();
    const each = 3 + 7 + 12018;
    expect(new OpenCodeReader(file).dreamTokens(1000, 2000)).toEqual({
      tokens: 3 * each + 10 + 20 + 30,
      requests: [
        {
          model: 'zai/glm-5.3',
          t: {
            inputTokens: 9,
            outputTokens: 60,
            cacheReadTokens: 21,
            cacheWrite5mTokens: 3 * 12018,
            cacheWrite1hTokens: 0,
          },
          size: each,
        },
      ],
    });
    expect(new OpenCodeReader('/nope/opencode.db').dreamTokens(0, 1)).toEqual({
      tokens: 0,
      requests: [],
    });
  });

  it('dreamTokens keeps large requests apart from small ones, as they have another price', () => {
    const { file, session, message, close } = makeDb();
    session('ses_d1', 'Shellie dream: propose');
    const haiku = { provider: 'anthropic', model: 'claude-haiku-5-5' };
    // 12,028 of input each: ten of them are over 100K together, and none is by itself.
    for (let i = 0; i < 10; i++)
      message('ses_d1', 1000 + i, { ...haiku, output: 1 });
    message('ses_d1', 1100, { ...haiku, output: 5, cacheRead: 150_000 });
    close();
    const { requests } = new OpenCodeReader(file).dreamTokens(1000, 2000);
    expect(requests.map((r) => [r.size > 100_000, r.t.outputTokens])).toEqual([
      [false, 10],
      [true, 5],
    ]);
  });

  it('dreamTokens answers the same window of unchanged files from its memo, as a copy', () => {
    const { file, session, message, close } = makeDb();
    session('ses_d1', 'Shellie dream: propose');
    message('ses_d1', 1000, { provider: 'zai', model: 'glm-5.3', output: 10 });
    close();
    pinFingerprint(file);
    const r = new OpenCodeReader(file);
    const first = r.dreamTokens(1000, 2000);
    first.requests[0].t.outputTokens = 0;
    corruptKeepingFingerprint(file);
    const again = r.dreamTokens(1000, 2000);
    expect(again.tokens).toBe(first.tokens);
    expect(again.requests[0].t.outputTokens).toBe(10);
    // Another window is queried.
    expect(() => r.dreamTokens(1000, 3000)).toThrow();
  });

  it('dreamTokens says how long a real read took, how large the files were and how many rows it read; a memo hit says nothing', () => {
    const { file, session, message, close } = makeDb();
    session('ses_d1', 'Shellie dream: propose');
    message('ses_d1', 1000, { provider: 'zai', model: 'glm-5.3', output: 10 });
    message('ses_d1', 1500, { role: 'user' });
    close();
    pinFingerprint(file);
    const reads: { ms: number; bytes: number; rows: number }[] = [];
    const r = new OpenCodeReader(file, { onDreamRead: (m) => reads.push(m) });
    r.dreamTokens(1000, 2000);
    const wal = `${file}-wal`;
    const bytes =
      statSync(file).size + (existsSync(wal) ? statSync(wal).size : 0);
    expect(reads).toEqual([{ ms: expect.any(Number), bytes, rows: 2 }]);
    expect(reads[0].ms).toBeGreaterThanOrEqual(0);
    r.dreamTokens(1000, 2000);
    expect(reads).toHaveLength(1);
    // A missing database is no read.
    const none: unknown[] = [];
    new OpenCodeReader('/nope/opencode.db', {
      onDreamRead: (m) => none.push(m),
    }).dreamTokens(0, 1);
    expect(none).toEqual([]);
  });

  it('dreamTokens says so when the read throws, as a locked database does after its wait', () => {
    const { file, close } = makeDb();
    close();
    // Not a database: the query throws, as a lock does after the timeout.
    writeFileSync(file, 'x'.repeat(4096));
    const reads: { failed?: boolean; rows: number }[] = [];
    const r = new OpenCodeReader(file, { onDreamRead: (m) => reads.push(m) });
    expect(() => r.dreamTokens(1000, 2000)).toThrow();
    expect(reads).toEqual([
      expect.objectContaining({
        failed: true,
        rows: 0,
        ms: expect.any(Number),
      }),
    ]);
  });

  it('dreamReadReporter sends the launch\u2019s first read and the slow ones, in buckets, and stops after twenty', () => {
    const sent: unknown[][] = [];
    let uptime = 5_000;
    const report = dreamReadReporter(
      (props, measurements) => sent.push([props, measurements]),
      () => uptime,
    );
    report({ ms: 6160.4, bytes: 300 * 1024 * 1024, rows: 41 });
    uptime = 120_000;
    report({ ms: 40, bytes: 1024, rows: 1 });
    report({ ms: 1200, bytes: 5 * 1024 * 1024, rows: 2 });
    report({ ms: 2000, bytes: 0, rows: 0, failed: true });
    expect(sent).toEqual([
      [
        { size: '100-1000', rows: 41, firstMinute: true, failed: false },
        { durationMs: 6160 },
      ],
      [
        { size: '<10', rows: 2, firstMinute: false, failed: false },
        { durationMs: 1200 },
      ],
      [
        { size: '<10', rows: 0, firstMinute: false, failed: true },
        { durationMs: 2000 },
      ],
    ]);
    for (let i = 0; i < 30; i++) report({ ms: 2000, bytes: 0, rows: 0 });
    expect(sent).toHaveLength(20);
    expect(dbSizeBucket(2000 * 1024 * 1024)).toBe('>1000');
    expect(dbSizeBucket(50 * 1024 * 1024)).toBe('10-100');
  });

  it('dreamTokens with a project\u2019s title prefix counts that project\u2019s dream sessions only', () => {
    const { file, session, message, close } = makeDb();
    session('ses_a', 'Shellie dream p1: propose');
    session('ses_ac', 'Child', { parent: 'ses_a' });
    session('ses_b', 'Shellie dream p2: propose');
    // Of before dreams were per project: no project's.
    session('ses_old', 'Shellie dream: propose');
    // A prefix is matched as it is written, never as a pattern.
    session('ses_like', 'Shellie dream pX: propose');
    for (const [id, output] of [
      ['ses_a', 10],
      ['ses_ac', 20],
      ['ses_b', 300],
      ['ses_old', 4000],
      ['ses_like', 50000],
    ] as const)
      message(id, 1000, { provider: 'zai', model: 'glm-5.3', output });
    close();
    const each = 3 + 7 + 12018;
    const r = new OpenCodeReader(file);
    expect(r.dreamTokens(0, 2000, 'Shellie dream p1:').tokens).toBe(
      2 * each + 30,
    );
    expect(r.dreamTokens(0, 2000, 'Shellie dream p2:').tokens).toBe(each + 300);
    expect(r.dreamTokens(0, 2000, 'Shellie dream p_:').tokens).toBe(0);
    expect(r.dreamTokens(0, 2000, 'Shellie dream p%').tokens).toBe(0);
    expect(r.dreamTokens(0, 2000).tokens).toBe(5 * each + 54330);
  });

  it('sessionTexts and latestSession leave dream sessions out', () => {
    const { file, session, close } = makeDb();
    session('ses_task', 'Fix the bug', { created: 100 });
    session('ses_dream', 'Shellie dream: propose', { created: 200 });
    close();
    const r = new OpenCodeReader(file);
    expect(r.sessionTexts(['/w'])).toHaveLength(1);
    expect(r.latestSession(['/w'])?.id).toBe('ses_task');
  });
});

/** Pins the database's mtime, so `corruptKeepingFingerprint` can put it back exactly. */
const PINNED = 1_000_000;
function pinFingerprint(file: string): void {
  utimesSync(file, PINNED, PINNED);
}

/** Overwrites the database with junk of the same size and pinned mtime: only a read that opens it notices. */
function corruptKeepingFingerprint(file: string): void {
  writeFileSync(file, Buffer.alloc(statSync(file).size, 1));
  pinFingerprint(file);
}

describe('OpenCodeReader.sessionWork and sessionIds', () => {
  const makeDb = (withParent = true) => {
    const file = path.join(
      mkdtempSync(path.join(os.tmpdir(), 'oc-work-')),
      'opencode.db',
    );
    const db = new DatabaseSync(file);
    db.exec(
      `CREATE TABLE session (id text PRIMARY KEY, project_id text NOT NULL, ${withParent ? 'parent_id text, ' : ''}slug text NOT NULL, directory text NOT NULL, title text NOT NULL, version text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL)`,
    );
    db.exec(
      'CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)',
    );
    db.exec(
      'CREATE TABLE part (id text PRIMARY KEY, message_id text NOT NULL, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)',
    );
    // Prepared once: the 1,201 sessions of the allSessions test each prepared their own.
    const insertSession = db.prepare(
      `INSERT INTO session VALUES (${Array.from({ length: withParent ? 9 : 8 }, () => '?').join(', ')})`,
    );
    const session = (
      id: string,
      updated: number,
      o: { parent?: string; title?: string; dir?: string } = {},
    ) => {
      insertSession.run(
        id,
        'p',
        ...(withParent ? [o.parent ?? null] : []),
        id,
        o.dir ?? '/w',
        o.title ?? 'New session',
        '1',
        1,
        updated,
      );
    };
    /** Many writes as one transaction: each on its own is a commit to disk, 1,201 of them took the Windows runner a minute. */
    const atOnce = (write: () => void) => {
      db.exec('BEGIN');
      write();
      db.exec('COMMIT');
    };
    let n = 0;
    const say = (
      sessionId: string,
      role: string,
      t: number,
      parts: (string | Record<string, unknown>)[],
    ) => {
      const id = `msg_${++n}`;
      db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)').run(
        id,
        sessionId,
        t,
        t,
        JSON.stringify({ role }),
      );
      parts.forEach((p, i) =>
        db
          .prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)')
          .run(
            `prt_${n}_${i}`,
            id,
            sessionId,
            t + i,
            t + i,
            JSON.stringify(
              typeof p === 'string' ? { type: 'text', text: p } : p,
            ),
          ),
      );
    };
    return { file, session, say, atOnce, close: () => db.close() };
  };
  const call = (tool: string, input: Record<string, unknown>) => ({
    type: 'tool',
    tool,
    state: {
      status: 'completed',
      input,
      output: 'OUTPUT {"type":"text","text":"OUTPUT"}',
    },
  });

  it('gives each session its texts and tool calls, never a tool output', () => {
    const { file, session, say, close } = makeDb();
    session('ses_a', 100);
    session('ses_b', 100);
    say('ses_a', 'user', 100, ['Fix it', 'please']);
    say('ses_a', 'assistant', 110, [
      'Looking.',
      call('bash', { command: 'npm test' }),
      call('read', { filePath: '/r/private.md' }),
      { type: 'reasoning', text: 'hm' },
      { type: 'text', text: 'injected', synthetic: true },
      'Done.',
    ]);
    say('ses_a', 'assistant', 120, ['And tidy.']);
    say('ses_b', 'user', 100, ['Other']);
    close();
    const work = new OpenCodeReader(file).sessionWork([
      'ses_b',
      'ses_none',
      'ses_a',
    ]);
    expect(work).toEqual([
      [{ who: 'Developer', text: 'Other', at: 100 }],
      [],
      [
        { who: 'Developer', text: 'Fix it\nplease', at: 100 },
        { who: 'Agent', text: 'Looking.', at: 110 },
        { who: 'Ran', text: 'Bash: npm test', at: 110 },
        { who: 'Ran', text: 'read', at: 110 },
        { who: 'Agent', text: 'Done.\nAnd tidy.', at: 120 },
      ],
    ]);
    expect(JSON.stringify(work)).not.toContain('OUTPUT');
  });

  it('keeps a fetch address and the paths inside the session’s folder, nothing else of an input', () => {
    const { file, session, say, close } = makeDb();
    session('ses_a', 100);
    say('ses_a', 'assistant', 100, [
      call('webfetch', {
        url: 'https://example.test/orders?token=made-up#x',
        format: 'text',
      }),
      call('read', { filePath: '/w/src/a.ts' }),
      call('grep', { pattern: 'private', path: '/w/src' }),
      call('glob', { pattern: 'private', path: 'docs' }),
      call('read', { filePath: '/elsewhere/a.ts' }),
      call('write', { filePath: '/w/src/a.ts', content: 'private' }),
    ]);
    close();
    expect(
      new OpenCodeReader(file).sessionWork(['ses_a'])[0].map((t) => t.text),
    ).toEqual([
      'WebFetch: https://example.test/orders',
      'Read: src/a.ts',
      'Grep: src',
      'Glob: docs',
      'read',
      'write',
    ]);
  });

  it('reads more sessions than one query takes, and none without a database', () => {
    const { file, session, say, close } = makeDb();
    const ids = Array.from({ length: 1201 }, (_, i) => `ses_${i}`);
    session('ses_1200', 100);
    say('ses_1200', 'user', 100, ['Last']);
    close();
    expect(new OpenCodeReader(file).sessionWork(ids)[1200]).toHaveLength(1);
    expect(new OpenCodeReader('/nope/opencode.db').sessionWork(['a'])).toEqual(
      [],
    );
  });

  it('sessionIds gives the top-level sessions of the folders updated since', () => {
    const { file, session, close } = makeDb();
    session('ses_old', 50);
    session('ses_a', 100);
    session('ses_b', 200, { dir: '/real/w' });
    session('ses_child', 200, { parent: 'ses_a' });
    session('ses_far', 200, { dir: '/elsewhere' });
    session('ses_job', 200, { title: 'Shellie brain job: capture' });
    close();
    const r = new OpenCodeReader(file);
    expect(r.sessionIds(['/w', '/real/w'], 100)).toEqual(['ses_a', 'ses_b']);
    expect(r.sessionIds([], 0)).toEqual([]);
    expect(
      new OpenCodeReader('/nope/opencode.db').sessionIds(['/w'], 0),
    ).toEqual([]);
  });

  it('sessionIds reads a database without parent_id', () => {
    const { file, session, close } = makeDb(false);
    session('ses_a', 100);
    close();
    expect(new OpenCodeReader(file).sessionIds(['/w'], 0)).toEqual(['ses_a']);
  });

  it('allSessions gives every top-level session with how often a person typed', () => {
    const { file, session, say, close } = makeDb();
    session('ses_a', 300, { title: 'A basket' });
    session('ses_child', 200, { parent: 'ses_a' });
    session('ses_job', 400, { title: 'Shellie brain job: ask', dir: '/b' });
    say('ses_a', 'user', 100, ['Fix it', 'please']);
    say('ses_a', 'assistant', 110, ['Looking.', call('read', {})]);
    say('ses_a', 'user', 120, [
      { type: 'text', text: 'Injected', synthetic: true },
      { type: 'text', text: ' \n' },
      { type: 'file', filename: 'a.png' },
    ]);
    say('ses_a', 'user', 130, [prRequestLine('.shellie/pr.md')]);
    say('ses_a', 'user', 140, ['Thanks']);
    say('ses_child', 'user', 100, ['Look']);
    close();
    const reader = new OpenCodeReader(file);
    expect(reader.allSessions()).toEqual([
      {
        agent: 'opencode',
        id: 'ses_a',
        folder: '/w',
        branch: null,
        first: 1,
        last: 300,
        typed: 2,
        title: 'A basket',
      },
      {
        agent: 'opencode',
        id: 'ses_job',
        folder: '/b',
        branch: null,
        first: 1,
        last: 400,
        typed: 0,
        title: 'Shellie brain job: ask',
      },
    ]);
    // The count is the digest's own.
    expect(
      withoutPrRequests(reader.sessionWork(['ses_a'])[0]).filter(
        (t) => t.who === 'Developer',
      ),
    ).toHaveLength(2);
  });

  it('allSessions reads more sessions than one query takes, a database without parent_id, and none without one', () => {
    const { file, session, say, atOnce, close } = makeDb(false);
    atOnce(() => {
      for (let i = 0; i < 1201; i++) session(`ses_${i}`, 100);
    });
    say('ses_1200', 'user', 100, ['Last']);
    close();
    const all = new OpenCodeReader(file).allSessions();
    expect(all).toHaveLength(1201);
    expect(all.filter((s) => s.typed > 0).map((s) => s.id)).toEqual([
      'ses_1200',
    ]);
    expect(new OpenCodeReader('/nope/opencode.db').allSessions()).toEqual([]);
  });
});
