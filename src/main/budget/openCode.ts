import { existsSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BRAIN_JOB_TITLE } from '../../shared/brain';
import {
  type BudgetRecord,
  type BudgetTokens,
  tokensOf,
} from '../../shared/budget';
import { BOT_JOB_TITLE } from '../../shared/bots';
import { DREAM_JOB_TITLE } from '../../shared/dreams';
import { PR_JOB_TITLE, PR_REQUEST_PREFIX } from '../../shared/prDraft';
import type { Turn } from '../brain/sessionDigest';
import { byTier, type Sized } from '../pricing/requests';
import type { FoundSession } from '../sessions/allSessions';
import type { TurnAt } from '../sessions/claudeTranscript';
import { ranText, type WorkTurn } from '../sessions/workDigest';
import { writeHitsFromOpenCodeTool } from '../workspaces/sessionLog';

const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);

/**
 * The tokens of one request as OpenCode writes them, in a message and in what it says as it goes. It prices reasoning as
 * output, but where it counts it differs: 1.2.10 and 1.3.0 have it in `output` already, 1.3.17 and later beside it. Only
 * its `total` tells which, so without one the reasoning is not added. `reasoningTokens`: what was added.
 */
export function openCodeTokens(
  tokens: unknown,
): BudgetTokens & { reasoningTokens?: number } {
  const t = (tokens ?? {}) as Record<string, unknown>;
  const cache = (t.cache ?? {}) as Record<string, unknown>;
  const [input, output, read, write] = [
    n(t.input),
    n(t.output),
    n(cache.read),
    n(cache.write),
  ];
  const apart = input + output + read + write < n(t.total) ? n(t.reasoning) : 0;
  return {
    inputTokens: input,
    outputTokens: output + apart,
    ...(apart > 0 ? { reasoningTokens: apart } : {}),
    cacheReadTokens: read,
    // OpenCode does not say which cache TTL it wrote; priced as 5-minute writes (spec, our call).
    cacheWrite5mTokens: write,
    cacheWrite1hTokens: 0,
  };
}

/** One OpenCode `message` row as a budget record; null unless it is a finished assistant message. A child session (a subagent) carries its parent. */
export function parseOpenCodeMessage(
  id: string,
  sessionId: string,
  data: string,
  parentSessionId?: string | null,
): BudgetRecord | null {
  let d: {
    role?: string;
    agent?: string;
    mode?: string;
    modelID?: string;
    providerID?: string;
    path?: { cwd?: string };
    tokens?: unknown;
    time?: { created?: number; completed?: number | null };
  };
  try {
    d = JSON.parse(data);
  } catch {
    return null;
  }
  if (
    d.role !== 'assistant' ||
    !d.time?.completed ||
    !d.time.created ||
    !d.modelID
  )
    return null;
  const agent = d.agent ?? d.mode;
  return {
    id: `oc:${id}`,
    tool: 'opencode',
    sessionId,
    model: d.modelID,
    provider: d.providerID ?? '',
    at: new Date(d.time.created).toISOString(),
    cwd: d.path?.cwd ?? null,
    fast: false,
    ...openCodeTokens(d.tokens),
    ...(parentSessionId && {
      parentSessionId,
      ...(agent && { agentLabel: agent }),
    }),
  };
}

export function openCodeDbPath(
  env: NodeJS.ProcessEnv = process.env,
  home = os.homedir(),
): string {
  const base = env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  return path.join(base, 'opencode', 'opencode.db');
}

/** Size and modification time of the database and its write-ahead log; any write OpenCode makes changes one of them. */
function fingerprint(file: string): string {
  const part = (f: string) => {
    try {
      const st = statSync(f);
      return `${st.size}:${st.mtimeMs}`;
    } catch {
      return '-';
    }
  };
  return `${part(file)}|${part(`${file}-wal`)}`;
}

/** The bytes of the database and its write-ahead log together. */
function dbBytes(file: string): number {
  const size = (f: string) => {
    try {
      return statSync(f).size;
    } catch {
      return 0;
    }
  };
  return size(file) + size(`${file}-wal`);
}

/** One `dreamTokens` read that opened the database: how long it held the caller, the files' bytes and the rows read. */
export type DreamRead = {
  ms: number;
  bytes: number;
  rows: number;
  /** The read threw (a locked database after its wait, a broken file); `rows` is 0. */
  failed?: boolean;
};

/** A read this long is reported: as long as one `main.stall` reports. */
const SLOW_DREAM_READ_MS = 1000;
/** At most this many reads are reported in one launch. */
const DREAM_READS_MAX = 20;

/** The database's size in MB as a coarse bucket, never the exact number. */
export function dbSizeBucket(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb < 10) return '<10';
  if (mb < 100) return '10-100';
  if (mb < 1000) return '100-1000';
  return '>1000';
}

/**
 * The `onDreamRead` that sends `opencode.dreamTokens` (#758): the launch's first read and every slow one, so a cold or
 * locked database at startup shows apart from a large one. `uptimeMs`: how long the app has run.
 */
export function dreamReadReporter(
  send: (
    props: Record<string, string | number | boolean>,
    measurements: Record<string, number>,
  ) => void,
  uptimeMs: () => number,
): (read: DreamRead) => void {
  let sent = 0;
  return (read) => {
    if (sent >= DREAM_READS_MAX) return;
    if (sent > 0 && !read.failed && read.ms < SLOW_DREAM_READ_MS) return;
    sent++;
    send(
      {
        size: dbSizeBucket(read.bytes),
        rows: read.rows,
        firstMinute: uptimeMs() < 60_000,
        failed: read.failed === true,
      },
      { durationMs: Math.round(read.ms) },
    );
  };
}

/** Whether the database's `session` table has `parent_id` (subagents); older databases have flat sessions. */
const hasParentId = (db: DatabaseSync) =>
  (db.prepare('PRAGMA table_info(session)').all() as { name: string }[]).some(
    (c) => c.name === 'parent_id',
  );

const json = (raw: string): Record<string, unknown> => {
  try {
    const v: unknown = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** How many answers a reader's memo keeps before it starts again. */
const MEMO_MAX = 200;

/** How long a look for one session waits for a busy database: the whole app waits with it. */
const BRIEF_MS = 100;

/** Reads OpenCode's SQLite database read-only; OpenCode may be writing (WAL), so a busy database waits briefly. */
export class OpenCodeReader {
  /**
   * The files as they were before the last read that reached the end, and the cursor it returned. Its
   * `message` table has no index on `time_updated`, so every query reads the whole table: a read at that
   * cursor of unchanged files is answered without opening the database.
   */
  private unchanged: { fingerprint: string; cursor: number } | null = null;
  /** A paged read in progress: the fingerprint taken at its first page and the newest cursor of its pages so far. */
  private paging: { fingerprint: string; cursor: number } | null = null;
  /**
   * Per `writtenPaths` folders and `since`: the files' fingerprint before its last read and the watermark it returned.
   * A read from that watermark of unchanged files finds nothing new, so it is answered without opening the database.
   */
  private written = new Map<
    string,
    { fingerprint: string; watermark: number }
  >();
  /** `dreamTokens` answers per (since, until, prefix), with the files' fingerprint they were read at. */
  private dreams = new Map<
    string,
    {
      fingerprint: string;
      value: { tokens: number; requests: Sized[] };
    }
  >();

  constructor(
    private readonly file: string,
    private readonly opts: {
      /** First read (cursor 0) starts here, epoch ms: the same window as the transcripts. */
      since?: number;
      /** Told of every `dreamTokens` read that opened the database; a memo hit tells nothing. */
      onDreamRead?: (read: DreamRead) => void;
    } = {},
  ) {}

  /**
   * Messages updated at or after `cursor`. With `page`, at most `limit` rows, ordered by (time_updated, id)
   * and starting after `page.after`, so a caller can read a large backlog in chunks; `more` says another
   * page may follow and `last` is where it starts.
   */
  read(
    cursor: number,
    page?: { limit: number; after?: { t: number; id: string } },
  ): {
    records: BudgetRecord[];
    cursor: number;
    found: boolean;
    more?: boolean;
    last?: { t: number; id: string };
  } {
    if (!existsSync(this.file)) return { records: [], cursor, found: false };
    const after = page?.after;
    // Taken before the query, so a write during it shows as a change next time.
    let fp: string;
    if (after && this.paging) fp = this.paging.fingerprint;
    else {
      fp = fingerprint(this.file);
      if (
        this.unchanged?.fingerprint === fp &&
        this.unchanged.cursor === cursor
      )
        return page
          ? { records: [], cursor, found: true, more: false }
          : { records: [], cursor, found: true };
      this.paging = page ? { fingerprint: fp, cursor } : null;
    }
    const from = cursor === 0 ? (this.opts.since ?? 0) : cursor;
    const db = new DatabaseSync(this.file, { readOnly: true, timeout: 2000 });
    try {
      // A subagent runs in a child session; older databases without `session.parent_id` read as flat sessions.
      const parent = hasParentId(db)
        ? ', (SELECT parent_id FROM session WHERE session.id = message.session_id) AS parent_id'
        : '';
      const rows = (
        page
          ? db
              .prepare(
                after
                  ? `SELECT id, session_id, time_updated, data${parent} FROM message WHERE time_updated > ? OR (time_updated = ? AND id > ?) ORDER BY time_updated, id LIMIT ?`
                  : `SELECT id, session_id, time_updated, data${parent} FROM message WHERE time_updated >= ? ORDER BY time_updated, id LIMIT ?`,
              )
              .all(
                ...(after
                  ? [after.t, after.t, after.id, page.limit]
                  : [from, page.limit]),
              )
          : db
              .prepare(
                `SELECT id, session_id, time_updated, data${parent} FROM message WHERE time_updated >= ? ORDER BY time_updated`,
              )
              // `>=`: a row updated in the same millisecond as the cursor is not missed; the store ignores repeats.
              .all(from)
      ) as {
        id: string;
        session_id: string;
        time_updated: number;
        data: string;
        parent_id?: string | null;
      }[];
      const records: BudgetRecord[] = [];
      let next = from;
      for (const r of rows) {
        next = Math.max(next, r.time_updated);
        const rec = parseOpenCodeMessage(
          r.id,
          r.session_id,
          r.data,
          r.parent_id,
        );
        if (rec) records.push(rec);
      }
      if (!page) {
        this.unchanged = { fingerprint: fp, cursor: next };
        return { records, cursor: next, found: true };
      }
      const lastRow = rows.at(-1);
      const more = rows.length === page.limit;
      // A paged read's cursor is the largest of its pages (the last one can come back empty).
      if (this.paging) this.paging.cursor = Math.max(this.paging.cursor, next);
      if (!more) {
        this.unchanged = {
          fingerprint: fp,
          cursor: this.paging?.cursor ?? next,
        };
        this.paging = null;
      }
      return {
        records,
        cursor: next,
        found: true,
        more,
        last: lastRow ? { t: lastRow.time_updated, id: lastRow.id } : after,
      };
    } finally {
      db.close();
    }
  }

  /**
   * The brain terminal's session: the earliest top-level session OpenCode made in one of `dirs` (a folder and its real
   * path) at or after `since` (epoch ms), not a brain job's (by title) and not in `exclude`; null when none.
   */
  terminalSession(
    dirs: readonly string[],
    since: number,
    exclude: ReadonlySet<string>,
  ): string | null {
    if (!existsSync(this.file) || dirs.length === 0) return null;
    const db = new DatabaseSync(this.file, { readOnly: true, timeout: 2000 });
    try {
      return (
        topSessions(db, dirs, since).find((id) => !exclude.has(id)) ?? null
      );
    } finally {
      db.close();
    }
  }

  /** Whether OpenCode has a session with this id; null (unknown) when there is no database or it cannot be read. */
  sessionExists(id: string): boolean | null {
    if (!existsSync(this.file)) return null;
    try {
      const db = new DatabaseSync(this.file, {
        readOnly: true,
        timeout: BRIEF_MS,
      });
      try {
        return (
          db.prepare('SELECT 1 FROM session WHERE id = ?').get(id) !== undefined
        );
      } finally {
        db.close();
      }
    } catch {
      return null;
    }
  }

  /** The folder a session belongs to, in which alone OpenCode goes on with it; null when there is no such session. */
  sessionFolder(id: string): string | null {
    if (!existsSync(this.file)) return null;
    const db = new DatabaseSync(this.file, {
      readOnly: true,
      timeout: BRIEF_MS,
    });
    try {
      const row = db
        .prepare('SELECT directory FROM session WHERE id = ?')
        .get(id) as { directory: string } | undefined;
      return row?.directory ?? null;
    } finally {
      db.close();
    }
  }

  /** The newest session with exactly this title; null when there is none. */
  sessionTitled(title: string): string | null {
    if (!existsSync(this.file)) return null;
    const db = new DatabaseSync(this.file, {
      readOnly: true,
      timeout: BRIEF_MS,
    });
    try {
      const row = db
        .prepare(
          'SELECT id FROM session WHERE title = ? ORDER BY time_created DESC, id DESC LIMIT 1',
        )
        .get(title) as { id: string } | undefined;
      return row?.id ?? null;
    } finally {
      db.close();
    }
  }

  /**
   * What was said in each top-level session OpenCode made in one of `dirs` (a folder and its real path) at or after
   * `since` (epoch ms), oldest first, brain jobs left out: text parts by the message's role, not the ones OpenCode
   * injected (`synthetic`), the agent's consecutive texts as one turn.
   */
  sessionTexts(dirs: readonly string[], since = 0): Turn[][] {
    return this.sessionTurns(dirs, since).map((turns) =>
      turns.map(({ who, text }) => ({ who, text })),
    );
  }

  /** `sessionTexts` with when each turn was said (`at`, epoch ms: its message's creation, a joined turn's last). */
  sessionTurns(dirs: readonly string[], since = 0): TurnAt[][] {
    if (!existsSync(this.file) || dirs.length === 0) return [];
    const db = new DatabaseSync(this.file, { readOnly: true, timeout: 2000 });
    try {
      const ids = topSessions(db, dirs, since);
      if (ids.length === 0) return [];
      const bySession = textTurns(
        textRows(
          db,
          `part.session_id IN (${ids.map(() => '?').join(', ')})`,
          ids,
        ),
      );
      return ids.map((id) => bySession.get(id) ?? []);
    } finally {
      db.close();
    }
  }

  /**
   * The top-level sessions in one of `dirs` updated at or after `since` (epoch ms), oldest first, Shellie's own runs
   * left out.
   */
  sessionIds(dirs: readonly string[], since: number): string[] {
    if (!existsSync(this.file) || dirs.length === 0) return [];
    const db = new DatabaseSync(this.file, { readOnly: true, timeout: 2000 });
    try {
      return topSessions(db, dirs, since, 'time_updated');
    } finally {
      db.close();
    }
  }

  /**
   * Each session's texts and tool calls in order, as `sessionTurns` reads texts, a `Ran` turn per tool call. Of a tool
   * part only its name and input are selected (in SQL), so tool output never reaches JS.
   */
  sessionWork(sessionIds: readonly string[]): WorkTurn[][] {
    if (!existsSync(this.file) || sessionIds.length === 0) return [];
    const db = new DatabaseSync(this.file, { readOnly: true, timeout: 2000 });
    try {
      const rows: WorkRow[] = [];
      for (let i = 0; i < sessionIds.length; i += IDS_PER_QUERY)
        rows.push(...workRows(db, sessionIds.slice(i, i + IDS_PER_QUERY)));
      const bySession = workTurns(rows);
      return sessionIds.map((id) => bySession.get(id) ?? []);
    } finally {
      db.close();
    }
  }

  /**
   * Every top-level session, Shellie's own runs too, oldest first. Reads every typed message of the database: from the
   * app, ask it of the worker (`OpenCodeRemote`).
   */
  allSessions(): FoundSession[] {
    if (!existsSync(this.file)) return [];
    const db = new DatabaseSync(this.file, { readOnly: true, timeout: 2000 });
    try {
      const rows = db
        .prepare(
          `SELECT id, directory, title, time_created AS first, time_updated AS last FROM session${hasParentId(db) ? ' WHERE parent_id IS NULL' : ''} ORDER BY time_created, id`,
        )
        .all() as {
        id: string;
        directory: string;
        title: string;
        first: number;
        last: number;
      }[];
      const typed = new Map<string, number>();
      for (let i = 0; i < rows.length; i += IDS_PER_QUERY)
        for (const r of typedCounts(
          db,
          rows.slice(i, i + IDS_PER_QUERY).map((s) => s.id),
        ))
          typed.set(r.session_id, r.typed);
      return rows.map(({ id, directory, title, first, last }) => ({
        agent: 'opencode',
        id,
        folder: directory,
        branch: null,
        first,
        last,
        typed: typed.get(id) ?? 0,
        title,
      }));
    } finally {
      db.close();
    }
  }

  /** The top-level session in one of `dirs` updated last, created at or after `since`; Shellie's own runs left out. */
  latestSession(
    dirs: readonly string[],
    since = 0,
  ): { id: string; updatedAt: number } | null {
    if (!existsSync(this.file) || dirs.length === 0) return null;
    const db = new DatabaseSync(this.file, { readOnly: true, timeout: 2000 });
    try {
      const f = taskSessions(db, dirs, since);
      const row = db
        .prepare(
          `SELECT id, time_updated AS updated FROM session WHERE ${f.where} ORDER BY time_updated DESC, id DESC LIMIT 1`,
        )
        .get(...f.params) as { id: string; updated: number } | undefined;
      return row ? { id: row.id, updatedAt: row.updated } : null;
    } finally {
      db.close();
    }
  }

  /**
   * The paths written by tool calls (edit, write, patch, writing git commands) in the top-level sessions in one of
   * `dirs` created at or after `since` (epoch ms), Shellie's own runs left out. Only those tool parts' inputs are
   * selected (in SQL), so tool output never reaches JS. Only parts updated after `sincePart` (epoch ms) are read;
   * `watermark` is the latest update among them (`sincePart` when none), the `sincePart` of the next read. A tool
   * part gets its input after it is created, so the bound is on its update time, not its creation time.
   */
  writtenPaths(
    dirs: readonly string[],
    since = 0,
    sincePart = 0,
  ): { paths: string[]; watermark: number } {
    const none = { paths: [], watermark: sincePart };
    if (!existsSync(this.file) || dirs.length === 0) return none;
    const key = `${dirs.join('\0')}\n${since}`;
    // Taken before the query, so a write during it shows as a change next time.
    const fp = fingerprint(this.file);
    const last = this.written.get(key);
    if (last?.fingerprint === fp && last.watermark === sincePart) return none;
    const remember = (watermark: number) => {
      if (this.written.size >= MEMO_MAX) this.written.clear();
      this.written.set(key, { fingerprint: fp, watermark });
    };
    const db = new DatabaseSync(this.file, { readOnly: true, timeout: 2000 });
    try {
      const ids = topSessions(db, dirs, since);
      if (ids.length === 0) {
        remember(sincePart);
        return none;
      }
      const tool = `(CASE WHEN json_valid(part.data) THEN json_extract(part.data, '$.tool') END)`;
      const rows = db
        .prepare(
          `SELECT ${tool} AS tool, json_extract(part.data, '$.state.input') AS input, session.directory AS directory, part.time_updated AS updated FROM part JOIN session ON session.id = part.session_id WHERE part.session_id IN (${ids.map(() => '?').join(', ')}) AND part.time_updated > ? AND part.data LIKE '%"type":"tool"%' AND (CASE WHEN json_valid(part.data) THEN json_extract(part.data, '$.type') END) = 'tool' AND ${tool} IN (${WRITING_TOOLS.map(() => '?').join(', ')}) ORDER BY part.time_created, part.id`,
        )
        .all(...ids, sincePart, ...WRITING_TOOLS) as {
        tool: string;
        input: string | null;
        directory: string;
        updated: number;
      }[];
      const paths: string[] = [];
      let watermark = sincePart;
      for (const r of rows) {
        watermark = Math.max(watermark, r.updated);
        for (const hit of writeHitsFromOpenCodeTool(
          r.tool,
          json(r.input ?? ''),
          r.directory || null,
        ))
          if (!paths.includes(hit.path)) paths.push(hit.path);
      }
      remember(watermark);
      return { paths, watermark };
    } finally {
      db.close();
    }
  }

  /**
   * Every model (`provider/model`) that answered in a session or any session below it (a subagent's), in the order
   * they first answered: each assistant message counts, finished or not. Empty when there is no such session.
   */
  sessionModels(sessionId: string): string[] {
    if (!existsSync(this.file)) return [];
    const db = new DatabaseSync(this.file, { readOnly: true, timeout: 2000 });
    try {
      const rows = db
        .prepare(
          `${withChildren(db, 'SELECT id FROM session WHERE id = ?')} SELECT message.data AS data FROM message JOIN tree ON tree.id = message.session_id ORDER BY message.time_created, message.id`,
        )
        .all(sessionId) as { data: string }[];
      const models = new Set<string>();
      for (const r of rows) {
        const d = json(r.data);
        if (
          d.role === 'assistant' &&
          typeof d.modelID === 'string' &&
          d.modelID
        )
          models.add(
            `${typeof d.providerID === 'string' ? d.providerID : ''}/${d.modelID}`,
          );
      }
      return [...models];
    } finally {
      db.close();
    }
  }

  /**
   * The tokens of dream sessions (by title, and the sessions below them) in finished assistant messages created in
   * [`since`, `until`) (epoch ms): all five kinds added up, the way the ledger counts them, and per `provider/model`.
   * With `titlePrefix` (a project's, `dreamTitlePrefix`), only the sessions whose title starts with exactly that; a
   * dream session of before dreams were per project carries no project and so counts for none.
   */
  dreamTokens(
    since: number,
    until: number,
    titlePrefix: string = DREAM_JOB_TITLE,
  ): { tokens: number; requests: Sized[] } {
    const sums = byTier();
    let tokens = 0;
    if (!existsSync(this.file)) return { tokens, requests: [] };
    const key = `${since}\n${until}\n${titlePrefix}`;
    // Taken before the query, so a write during it shows as a change next time.
    const fp = fingerprint(this.file);
    const kept = this.dreams.get(key);
    // A copy: callers may change what they are given.
    const copy = (v: { tokens: number; requests: Sized[] }) => ({
      tokens: v.tokens,
      requests: v.requests.map((r) => ({ ...r, t: { ...r.t } })),
    });
    if (kept?.fingerprint === fp) return copy(kept.value);
    const began = performance.now();
    let reported = false;
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(this.file, { readOnly: true, timeout: 2000 });
      const rows = db
        .prepare(
          `${withChildren(db, 'SELECT id FROM session WHERE substr(title, 1, ?) = ?')} SELECT message.id AS id, message.session_id AS session_id, message.data AS data FROM message JOIN tree ON tree.id = message.session_id WHERE message.time_created >= ? AND message.time_created < ?`,
        )
        .all([...titlePrefix].length, titlePrefix, since, until) as {
        id: string;
        session_id: string;
        data: string;
      }[];
      reported = true;
      this.opts.onDreamRead?.({
        ms: performance.now() - began,
        bytes: dbBytes(this.file),
        rows: rows.length,
      });
      for (const r of rows) {
        const rec = parseOpenCodeMessage(r.id, r.session_id, r.data);
        if (!rec) continue;
        sums.add(`${rec.provider}/${rec.model}`, rec);
        tokens += tokensOf(rec);
      }
      const requests = sums.rows();
      if (this.dreams.size >= MEMO_MAX) this.dreams.clear();
      this.dreams.set(key, {
        fingerprint: fp,
        value: copy({ tokens, requests }),
      });
      return { tokens, requests };
    } catch (e) {
      // A locked database waits out its timeout and throws: that stall is the one worth telling apart.
      if (!reported)
        this.opts.onDreamRead?.({
          ms: performance.now() - began,
          bytes: dbBytes(this.file),
          rows: 0,
          failed: true,
        });
      throw e;
    } finally {
      db?.close();
    }
  }

  /** One session's turns from messages created at or after `since` (epoch ms), with when each was said. */
  turnsSince(sessionId: string, since = 0): TurnAt[] {
    if (!existsSync(this.file)) return [];
    const db = new DatabaseSync(this.file, { readOnly: true, timeout: 2000 });
    try {
      return (
        textTurns(
          textRows(db, 'part.session_id = ? AND message.time_created >= ?', [
            sessionId,
            since,
          ]),
        ).get(sessionId) ?? []
      );
    } finally {
      db.close();
    }
  }
}

/** OpenCode's tools that can write in a folder; reads and searches are left out. */
const WRITING_TOOLS = [
  'edit',
  'write',
  'multiedit',
  'patch',
  'apply_patch',
  'bash',
];

type TextRow = {
  session_id: string;
  message_id: string;
  created: number;
  data: string;
  message: string;
};

/**
 * The text parts matching `where`, in order. Only text parts are selected (in SQL), so tool output, often most of a
 * session's bytes, never reaches JS; a plain LIKE goes first so SQLite parses only the parts that may be text.
 */
function textRows(
  db: DatabaseSync,
  where: string,
  params: (string | number)[],
): TextRow[] {
  return db
    .prepare(
      `SELECT part.session_id AS session_id, part.message_id AS message_id, message.time_created AS created, part.data AS data, message.data AS message FROM part JOIN message ON message.id = part.message_id WHERE ${where} AND part.data LIKE '%"type":"text"%' AND (CASE WHEN json_valid(part.data) THEN json_extract(part.data, '$.type') END) = 'text' ORDER BY message.time_created, message.id, part.time_created, part.id`,
    )
    .all(...params) as TextRow[];
}

/** Rows as turns per session: the agent's texts between tool calls read as one turn, and so do the parts of one typed message. */
function textTurns(rows: TextRow[]): Map<string, TurnAt[]> {
  const bySession = new Map<string, TurnAt[]>();
  let lastMessage = '';
  for (const r of rows) {
    const part = json(r.data);
    if (
      part.type !== 'text' ||
      part.synthetic === true ||
      typeof part.text !== 'string'
    )
      continue;
    const text = part.text.trim();
    const role = json(r.message).role;
    if (!text || (role !== 'user' && role !== 'assistant')) continue;
    const who = role === 'user' ? 'Developer' : 'Agent';
    let turns = bySession.get(r.session_id);
    if (!turns) bySession.set(r.session_id, (turns = []));
    const prev = turns.at(-1);
    if (
      prev?.who === who &&
      (who === 'Agent' || lastMessage === r.message_id)
    ) {
      prev.text = `${prev.text}\n${text}`;
      prev.at = r.created;
    } else turns.push({ who, text, at: r.created });
    lastMessage = r.message_id;
  }
  return bySession;
}

/** How many session ids one query is given. */
const IDS_PER_QUERY = 500;

type WorkRow = {
  session_id: string;
  message_id: string;
  created: number;
  role: string | null;
  /** A text part's data; null for a tool part. */
  data: string | null;
  tool: string | null;
  input: string | null;
  /** The session's folder. */
  directory: string | null;
};

/** A field of a JSON column, null when the column holds no JSON. */
const field = (of: string, key: string) =>
  `(CASE WHEN json_valid(${of}) THEN json_extract(${of}, '$.${key}') END)`;

/**
 * How many messages a person typed in each of these sessions (none: no row), as `sessionWork` has them, Shellie's
 * PR-description requests left out. Counted in SQL, so no text reaches JS; the CROSS JOIN makes SQLite go from the
 * typed messages to their parts, never through every part.
 */
function typedCounts(
  db: DatabaseSync,
  ids: readonly string[],
): { session_id: string; typed: number }[] {
  const text = `trim(${field('part.data', 'text')}, char(9, 10, 13, 32))`;
  return db
    .prepare(
      `SELECT session_id, COUNT(*) AS typed FROM (SELECT message.session_id AS session_id FROM message CROSS JOIN part ON part.message_id = message.id WHERE message.session_id IN (${ids.map(() => '?').join(', ')}) AND ${field('message.data', 'role')} = 'user' AND part.data LIKE '%"type":"text"%' AND ${field('part.data', 'type')} = 'text' AND ${field('part.data', 'synthetic')} IS NOT 1 AND ${text} <> '' GROUP BY message.id HAVING MAX(substr(${text}, 1, ?) = ?) = 0) GROUP BY session_id`,
    )
    .all(...ids, PR_REQUEST_PREFIX.length, PR_REQUEST_PREFIX) as {
    session_id: string;
    typed: number;
  }[];
}

/** The text and tool parts of these sessions, in order. */
function workRows(db: DatabaseSync, ids: readonly string[]): WorkRow[] {
  const type = field('part.data', 'type');
  return db
    .prepare(
      `SELECT part.session_id AS session_id, part.message_id AS message_id, message.time_created AS created, ${field('message.data', 'role')} AS role, CASE WHEN ${type} = 'text' THEN part.data END AS data, CASE WHEN ${type} = 'tool' THEN ${field('part.data', 'tool')} END AS tool, CASE WHEN ${type} = 'tool' THEN ${field('part.data', 'state.input')} END AS input, (SELECT directory FROM session WHERE session.id = part.session_id) AS directory FROM part JOIN message ON message.id = part.message_id WHERE part.session_id IN (${ids.map(() => '?').join(', ')}) AND (part.data LIKE '%"type":"text"%' OR part.data LIKE '%"type":"tool"%') AND ${type} IN ('text', 'tool') ORDER BY message.time_created, message.id, part.time_created, part.id`,
    )
    .all(...ids) as WorkRow[];
}

/** Rows as turns per session, texts joined as in `textTurns`; a tool call between two keeps them apart. */
function workTurns(rows: WorkRow[]): Map<string, WorkTurn[]> {
  const bySession = new Map<string, WorkTurn[]>();
  let lastMessage = '';
  for (const r of rows) {
    let turns = bySession.get(r.session_id);
    if (!turns) bySession.set(r.session_id, (turns = []));
    if (r.data === null) {
      if (r.role === 'assistant' && r.tool)
        turns.push({
          who: 'Ran',
          text: ranText(r.tool, json(r.input ?? ''), r.directory || null),
          at: r.created,
        });
      continue;
    }
    const part = json(r.data);
    if (part.synthetic === true || typeof part.text !== 'string') continue;
    const text = part.text.trim();
    if (!text || (r.role !== 'user' && r.role !== 'assistant')) continue;
    const who = r.role === 'user' ? 'Developer' : 'Agent';
    const prev = turns.at(-1);
    if (
      prev?.who === who &&
      (who === 'Agent' || lastMessage === r.message_id)
    ) {
      prev.text = `${prev.text}\n${text}`;
      prev.at = r.created;
    } else turns.push({ who, text, at: r.created });
    lastMessage = r.message_id;
  }
  return bySession;
}

/**
 * `WITH RECURSIVE tree(id)`: the sessions `roots` selects and every session below them (subagents); a database without
 * `session.parent_id` has flat sessions, so only the roots.
 */
const withChildren = (db: DatabaseSync, roots: string) =>
  hasParentId(db)
    ? `WITH RECURSIVE tree(id) AS (${roots} UNION SELECT session.id FROM session JOIN tree ON session.parent_id = tree.id)`
    : `WITH tree(id) AS (${roots})`;

/** The sessions a person had in one of `dirs` since `since`: top-level, not Shellie's own runs (by title). */
function taskSessions(
  db: DatabaseSync,
  dirs: readonly string[],
  since: number,
  time: 'time_created' | 'time_updated' = 'time_created',
): { where: string; params: (string | number)[] } {
  return {
    where: `directory IN (${dirs.map(() => '?').join(', ')}) AND ${time} >= ? AND title NOT LIKE ? AND title NOT LIKE ? AND title NOT LIKE ? AND title NOT LIKE ?${hasParentId(db) ? ' AND parent_id IS NULL' : ''}`,
    params: [
      ...dirs,
      since,
      `${BRAIN_JOB_TITLE}%`,
      `${PR_JOB_TITLE}%`,
      `${DREAM_JOB_TITLE}%`,
      `${BOT_JOB_TITLE}%`,
    ],
  };
}

/** Top-level sessions in one of `dirs` created (or, by `time`, updated) at or after `since`, oldest first, Shellie's own runs left out. */
function topSessions(
  db: DatabaseSync,
  dirs: readonly string[],
  since: number,
  time?: 'time_created' | 'time_updated',
): string[] {
  const f = taskSessions(db, dirs, since, time);
  const rows = db
    .prepare(
      `SELECT id FROM session WHERE ${f.where} ORDER BY time_created, id`,
    )
    .all(...f.params) as { id: string }[];
  return rows.map((r) => r.id);
}
