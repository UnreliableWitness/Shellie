import { promises as fs, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usedOf } from '../agents/claudeOutput';
import { priceRecord } from '../ledger/price';
import { priceBook } from '../pricing/priceBook';
import {
  codexHome,
  CodexSessionReader,
  isCodexConversation,
  latestCodexSession,
  sessionMeter,
  sessionRequests,
} from './codexSessions';

let home: string;
beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), 'shellie-codex-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const AT = '2026-12-26T06:47:09.455Z';
const line = (type: string, payload: object) =>
  `${JSON.stringify({ timestamp: AT, type, payload })}\n`;
const meta = (o: object = {}) =>
  line('session_meta', {
    session_id: 'root',
    id: 'root',
    cwd: '/work',
    cli_version: '0.180.0',
    model_provider: 'openai',
    ...o,
  });
const turn = (o: object = {}) =>
  line('turn_context', { cwd: '/work', model: 'gpt-6.2-sol', ...o });
const tier = (service_tier?: string) =>
  line('event_msg', {
    type: 'thread_settings_applied',
    thread_settings: { model: 'gpt-6.2-sol', service_tier },
  });
const usage = {
  input_tokens: 1000,
  cached_input_tokens: 400,
  cache_write_input_tokens: 100,
  output_tokens: 50,
  reasoning_output_tokens: 20,
  total_tokens: 1050,
};
const request = (id: string, o: object = {}) =>
  line('token_usage_record', {
    response_id: id,
    model: 'gpt-6.2-sol',
    usage,
    ...o,
  });
const count = line('event_msg', {
  type: 'token_count',
  info: { last_token_usage: usage },
});

const NAME = 'rollout-2026-12-26T07-47-08-root.jsonl';
const day = () => path.join(home, 'sessions', '2026', '12', '26');
async function put(text: string | Buffer, name = NAME, dir = day()) {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, name), text);
}
const add = (text: string) => fs.appendFile(path.join(day(), NAME), text);
const reader = () => new CodexSessionReader(home);

describe('CodexSessionReader', () => {
  it('reads one record per request, without counting cached tokens twice', async () => {
    await put(meta() + turn() + request('r1') + count);
    const r = await reader().read({});
    expect(r.found).toBe(true);
    expect(r.uncounted).toEqual([]);
    expect(r.records).toEqual([
      {
        id: 'cx:r1',
        tool: 'codex',
        sessionId: 'root',
        model: 'gpt-6.2-sol',
        provider: 'openai',
        at: AT,
        cwd: '/work',
        fast: false,
        inputTokens: 500,
        cacheReadTokens: 400,
        cacheWrite5mTokens: 100,
        cacheWrite1hTokens: 0,
        outputTokens: 50,
      },
    ]);
  });

  it('says when a window of the plan is full, and when it has room again', async () => {
    const plan = (used: number, o: object = {}) =>
      line('event_msg', {
        type: 'token_count',
        info: null,
        rate_limits: {
          limit_id: 'codex',
          primary: { used_percent: used, window_minutes: 300, resets_at: 1000 },
          secondary: {
            used_percent: 40,
            window_minutes: 10080,
            resets_at: 9000,
          },
          credits: { has_credits: false, unlimited: false, balance: null },
          ...o,
        },
      });
    const said = { agent: 'codex', model: null, at: AT };
    await put(meta() + plan(20) + plan(100));
    const a = await reader().read({});
    expect(a.limits).toEqual([
      { ...said, until: new Date(1_000_000).toISOString() },
    ]);
    // Stopped below 100%: the fullest window says until when.
    await put(
      meta() + plan(99, { rate_limit_reached_type: 'rate_limit_reached' }),
      'rollout-stopped.jsonl',
    );
    // A fork's copy of a plan with room lifts nothing.
    await put(
      meta({ id: 'fork', forked_from_id: 'root' }) + plan(5),
      'rollout-fork.jsonl',
    );
    const more = await reader().read(a.cursors);
    expect(more.limits).toEqual(a.limits);
    await fs.rm(path.join(day(), 'rollout-stopped.jsonl'));
    await fs.rm(path.join(day(), 'rollout-fork.jsonl'));
    // Nothing new, nothing said.
    expect((await reader().read(a.cursors)).limits).toEqual([]);
    await add(plan(3));
    const b = await reader().read(a.cursors);
    expect(b.limits).toEqual([{ ...said, until: null }]);
    // With credits it goes on; another limit than the plan's says nothing.
    await add(plan(100, { credits: { has_credits: true } }));
    const c = await reader().read(b.cursors);
    expect(c.limits).toEqual([{ ...said, until: null }]);
    await add(plan(100, { limit_id: 'codex_other' }) + count);
    expect((await reader().read(c.cursors)).limits).toEqual([]);
  });

  it('holds the plan for a while when Codex was stopped and names no moment', async () => {
    const plan = (o: object) =>
      line('event_msg', {
        type: 'token_count',
        info: null,
        rate_limits: { limit_id: 'codex', ...o },
      });
    const untold = {
      agent: 'codex',
      model: null,
      at: AT,
      until: new Date(Date.parse(AT) + 30 * 60_000).toISOString(),
    };
    const reached = {
      rate_limit_reached_type: 'workspace_owner_credits_depleted',
    };
    await put(meta() + plan(reached));
    const a = await reader().read({});
    expect(a.limits).toEqual([untold]);
    await add(plan({ ...reached, primary: { used_percent: 100 } }));
    const b = await reader().read(a.cursors);
    expect(b.limits).toEqual([untold]);
    // The windows have room: it is the credits that are gone, and no window's reset brings them back.
    await add(
      plan({ ...reached, primary: { used_percent: 20, resets_at: 9e9 } }),
    );
    const c = await reader().read(b.cursors);
    expect(c.limits).toEqual([untold]);
    // Without either it says nothing.
    await add(plan({}));
    expect((await reader().read(c.cursors)).limits).toEqual([]);
  });

  it('is not found without a Codex folder', async () => {
    expect(
      await new CodexSessionReader(path.join(home, 'no')).read({}),
    ).toEqual({
      records: [],
      cursors: {},
      found: false,
      limits: [],
      uncounted: [],
    });
  });

  it('reads only what was added, and keeps what the file said before', async () => {
    await put(meta({ cwd: '/old' }) + turn({ cwd: '/new' }) + tier('priority'));
    const a = await reader().read({});
    expect(a.records).toEqual([]);
    await add(request('r1', { model: undefined }));
    // Cursors go through a file between passes.
    const b = await reader().read(JSON.parse(JSON.stringify(a.cursors)));
    expect(b.records).toMatchObject([
      { id: 'cx:r1', cwd: '/new', model: 'gpt-6.2-sol', fast: true },
    ]);
    expect((await reader().read(b.cursors)).records).toEqual([]);
    await add(tier('default') + request('r2'));
    expect((await reader().read(b.cursors)).records).toMatchObject([
      { id: 'cx:r2', fast: false },
    ]);
  });

  it('leaves a line that is written half for the next pass', async () => {
    const whole = request('r1');
    await put(meta() + turn() + whole.slice(0, 40));
    const a = await reader().read({});
    expect(a.records).toEqual([]);
    await add(whole.slice(40));
    expect((await reader().read(a.cursors)).records).toHaveLength(1);
  });

  it('does not read a session again once it is compressed or archived', async () => {
    const text = meta() + turn() + request('r1');
    await put(text);
    const a = await reader().read({});
    rmSync(path.join(home, 'sessions'), { recursive: true });
    const archive = path.join(home, 'archived_sessions');
    await put(zstdCompressSync(Buffer.from(text)), `${NAME}.zst`, archive);
    expect((await reader().read(a.cursors)).records).toEqual([]);
    // A Shellie that first starts now still counts it.
    expect((await reader().read({})).records).toMatchObject([{ id: 'cx:r1' }]);
  });

  it('reads the rest of a session that was compressed before it was all read', async () => {
    const text = meta() + turn() + request('r1');
    await put(text);
    const a = await reader().read({});
    rmSync(path.join(day(), NAME));
    await put(
      zstdCompressSync(Buffer.from(text + request('r2'))),
      `${NAME}.zst`,
    );
    const b = await reader().read(a.cursors);
    expect(b.records).toMatchObject([{ id: 'cx:r2', cwd: '/work' }]);
    // And going on with it makes it a plain file again.
    rmSync(path.join(day(), `${NAME}.zst`));
    await put(text + request('r2') + request('r3'));
    expect((await reader().read(b.cursors)).records).toMatchObject([
      { id: 'cx:r3' },
    ]);
  });

  it('gives cheap, slow requests a model name of their own, which has its own price', async () => {
    await put(meta() + turn() + tier('flex') + request('r1'));
    expect((await reader().read({})).records).toMatchObject([
      { model: 'gpt-6.2-sol-flex', fast: false },
    ]);
  });

  it('reads what Codex’s own check of an approval used', async () => {
    const check = (o: object) =>
      line('event_msg', {
        type: 'raw_response_completed',
        response_id: 'g1',
        token_usage: usage,
        ...o,
      });
    await put(
      meta() +
        turn() +
        check({ guardian: { parent_turn_id: 't', model: 'gpt-6-luna' } }) +
        // Without that mark it is a request that has its own line.
        check({ response_id: 'r1' }),
    );
    expect((await reader().read({})).records).toMatchObject([
      { id: 'cx:g1', model: 'gpt-6-luna', sessionId: 'root', inputTokens: 500 },
    ]);
  });

  it('leaves a request that a fork copied with the session that made it', async () => {
    await put(
      meta({ id: 'fork', session_id: 'fork', forked_from_id: 'root' }) +
        turn() +
        request('r1', { thread_id: 'root', session_id: 'root' }) +
        request('r2', { thread_id: 'fork', session_id: 'fork' }),
    );
    const { records } = await reader().read({});
    expect(records.map((r) => [r.id, r.sessionId, r.parentSessionId])).toEqual([
      ['cx:r1', 'root', undefined],
      ['cx:r2', 'fork', undefined],
    ]);
  });

  it('gives a helper’s requests the session that started it', async () => {
    await put(meta({ id: 'child' }) + turn() + request('r1'));
    expect((await reader().read({})).records).toMatchObject([
      { sessionId: 'child', parentSessionId: 'root' },
    ]);
  });

  it('keeps the provider a person set themselves', async () => {
    await put(meta({ model_provider: 'azure' }) + turn() + request('r1'));
    expect((await reader().read({})).records[0]!.provider).toBe('azure');
  });

  it('says when a Codex too old to count was used', async () => {
    await put(meta({ cli_version: '0.140.0' }) + turn() + count);
    const a = await reader().read({});
    expect(a).toMatchObject({ records: [], uncounted: [AT] });
    // Still said on a pass that finds nothing new.
    expect((await reader().read(a.cursors)).uncounted).toEqual([AT]);
  });

  it('does not take a fork of a counted session for an old Codex', async () => {
    // A fork copies the counts of its parent, not its requests.
    await put(meta({ id: 'fork', forked_from_id: 'root' }) + count);
    expect((await reader().read({})).uncounted).toEqual([]);
  });

  it('takes only the first header for the file’s own: a fork copies its parent’s', async () => {
    await put(
      meta({ id: 'fork', session_id: 'fork', forked_from_id: 'root' }) +
        meta() +
        turn() +
        request('r1'),
    );
    const [r] = (await reader().read({})).records;
    expect(r!.sessionId).toBe('fork');
    expect(r!.parentSessionId).toBeUndefined();
  });

  it('counts a session it cannot read among those that are missing', async () => {
    await put('not zstd', 'rollout-x-broken.jsonl.zst');
    const r = await reader().read({});
    expect(r.uncounted).toEqual([
      (
        await fs.stat(path.join(day(), 'rollout-x-broken.jsonl.zst'))
      ).mtime.toISOString(),
    ]);
  });

  it('skips a file that cannot be read and lines that are no JSON', async () => {
    await put('not zstd', 'rollout-x-broken.jsonl.zst');
    await put(`${meta()}nonsense\nnull\n${turn()}${request('r1')}`);
    expect((await reader().read({})).records).toHaveLength(1);
  });

  it('leaves out files from before `since`', async () => {
    await put(meta() + turn() + request('r1'));
    const old = new Date('2026-01-01');
    await fs.utimes(path.join(day(), NAME), old, old);
    const r = new CodexSessionReader(home, { since: Date.now() - 1000 });
    const a = await r.read({});
    expect(a.records).toEqual([]);
    await add(request('r2'));
    // Gone on with now: what was said before is known, what was spent before stays out.
    expect((await r.read(a.cursors)).records).toMatchObject([
      { id: 'cx:r2', cwd: '/work', sessionId: 'root' },
    ]);
  });
});

describe('what one session used', () => {
  const small = {
    inputTokens: 500,
    cacheReadTokens: 400,
    cacheWrite5mTokens: 100,
    cacheWrite1hTokens: 0,
    outputTokens: 50,
  };

  it('gives its requests as they are priced, and those of no other session', async () => {
    await put(meta() + turn() + request('r1') + request('r2'));
    await put(meta({ id: 'x' }) + turn() + request('r3'), 'rollout-1-x.jsonl');
    const one = { model: 'gpt-6.2-sol', t: small, size: 1000 };
    expect(await sessionRequests(home, 'root')).toEqual([one, one]);
  });

  it.each([
    ['without a tier', undefined, 1],
    ['in the dearer lane', 'priority', 2],
  ])('costs what the ledger says, %s', async (_, asked, times) => {
    await put(meta() + turn() + tier(asked) + request('r1') + request('r2'));
    const { records } = await reader().read({});
    const ledger = records.map(
      (r) => priceRecord(priceBook.rates(), r.model, r.fast, r)!.costEur,
    );
    const normal = priceRecord(
      priceBook.rates(),
      'gpt-6.2-sol',
      false,
      small,
    )!.costEur;
    const { eur } = usedOf(await sessionRequests(home, 'root'));
    expect(eur).toBe(ledger[0]! + ledger[1]!);
    expect(eur).toBeCloseTo(2 * times * normal, 5);
  });

  it('has none without a file', async () => {
    expect(await sessionRequests(home, 'root')).toEqual([]);
    expect(await sessionRequests(`${home}/no`, 'root')).toEqual([]);
  });

  it('is followed by reading only what was added', async () => {
    await put(meta() + turn() + request('r1'));
    const read = sessionMeter(home, 'root');
    expect(await read()).toHaveLength(1);
    // Of the same length, so only a second reading would tell.
    const file = path.join(day(), NAME);
    const was = await fs.readFile(file, 'utf8');
    await fs.writeFile(file, was.replaceAll('gpt-6.2-sol', 'gpt-0.0-sol'));
    await add(request('r2'));
    // Two at once count nothing twice.
    const [a, b] = await Promise.all([read(), read()]);
    expect(a.map((r) => r.model)).toEqual(['gpt-6.2-sol', 'gpt-6.2-sol']);
    expect(b).toEqual(a);
  });
});

describe('a session file that is written anew', () => {
  it('counts each request once', async () => {
    await put(meta() + turn() + request('r1'));
    const read = sessionMeter(home, 'root');
    await read();
    const file = path.join(day(), NAME);
    await fs.writeFile(`${file}.new`, meta() + turn() + request('r1'));
    await fs.appendFile(`${file}.new`, request('r2'));
    await fs.rename(`${file}.new`, file);
    expect(await read()).toHaveLength(2);
  });
});

describe('codexHome', () => {
  it('follows CODEX_HOME, else .codex in the home folder', () => {
    expect(codexHome({ CODEX_HOME: '/c' }, '/home/me')).toBe('/c');
    expect(codexHome({}, '/home/me')).toBe(path.join('/home/me', '.codex'));
  });
});

describe('latestCodexSession', () => {
  const at = async (name: string, minute: number) => {
    const d = new Date(Date.UTC(2026, 11, 26, 10, minute));
    await fs.utimes(path.join(day(), name), d, d);
  };
  const since = Date.UTC(2026, 11, 26, 10);

  it('finds the last one of the folder, not a helper’s, a script’s, another folder’s or one from before', async () => {
    const of = (id: string, o: object = {}) =>
      meta({ id, session_id: id, ...o });
    await put(of('old'), 'rollout-1.jsonl');
    await at('rollout-1.jsonl', -5);
    await put(of('a'), 'rollout-2.jsonl');
    await at('rollout-2.jsonl', 1);
    await put(zstdCompressSync(Buffer.from(of('b'))), 'rollout-3.jsonl.zst');
    await at('rollout-3.jsonl.zst', 2);
    await put(of('helper', { session_id: 'b' }), 'rollout-4.jsonl');
    await at('rollout-4.jsonl', 3);
    await put(of('else', { cwd: '/other' }), 'rollout-5.jsonl');
    await at('rollout-5.jsonl', 4);
    await put(of('script', { source: 'exec' }), 'rollout-7.jsonl');
    await at('rollout-7.jsonl', 6);
    await put('broken', 'rollout-6.jsonl');
    await at('rollout-6.jsonl', 5);
    expect(await latestCodexSession(home, ['/work'], since)).toBe('b');
    expect(await latestCodexSession(home, ['/none'], since)).toBeNull();
    expect(await latestCodexSession(`${home}/no`, ['/work'], since)).toBeNull();
  });
});

describe('isCodexConversation', () => {
  const is = (id: string, folders = ['/other', '/work']) =>
    isCodexConversation(home, id, folders);

  it('knows a person’s own, also when it is compressed', async () => {
    const of = (id: string) => meta({ id, session_id: id });
    await put(of('a-1'), 'rollout-1-a-1.jsonl');
    await put(
      zstdCompressSync(Buffer.from(of('b-1'))),
      'rollout-2-b-1.jsonl.zst',
    );
    expect(await is('a-1')).toBe(true);
    expect(await is('b-1')).toBe(true);
    // It ran in another folder.
    expect(await is('a-1', ['/other'])).toBe(false);
  });

  it('is not a script’s, a helper’s, a broken one, or one that is gone', async () => {
    await put(
      meta({ id: 'x-1', session_id: 'x-1', source: 'exec' }),
      'rollout-1-x-1.jsonl',
    );
    await put(meta({ id: 'x-2', session_id: 'a' }), 'rollout-1-x-2.jsonl');
    await put('broken', 'rollout-1-x-3.jsonl');
    await put('broken', 'rollout-1-x-5.jsonl.zst');
    for (const id of ['x-1', 'x-2', 'x-3', 'x-4', 'x-5', 'ses_opencode'])
      expect(await is(id), id).toBe(false);
    expect(await isCodexConversation(`${home}/no`, 'x-1', ['/work'])).toBe(
      false,
    );
  });

  it('cannot tell of one that cannot be read now', async () => {
    await put(meta({ id: 'a-1', session_id: 'a-1' }), 'rollout-1-a-1.jsonl');
    const busy = Object.assign(new Error('busy'), {
      code: 'EBUSY',
      syscall: 'open',
    });
    const open = vi.spyOn(fs, 'open').mockRejectedValue(busy);
    expect(await is('a-1')).toBeNull();
    open.mockRestore();
    const list = vi.spyOn(fs, 'readdir').mockRejectedValue(busy);
    expect(await is('a-1')).toBeNull();
    list.mockRestore();
    expect(await is('a-1')).toBe(true);
  });
});
