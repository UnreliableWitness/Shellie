import fs from 'node:fs';
import path from 'node:path';
import {
  DROP_LOG_ENV,
  DROP_LOG_FILE,
  type DropLogRecord,
} from '../shared/dropLog';

export const dropLogEnabled = (env: NodeJS.ProcessEnv): boolean =>
  env[DROP_LOG_ENV] === '1';

/** A media type or format name as it is; anything else (it could be a name or a path) becomes `?`. */
const token = (v: unknown, max: number): string =>
  typeof v === 'string' && v.length <= max && /^[\w.+\-/]*$/.test(v) ? v : '?';

const count = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;

/** One line of the drop log from what the renderer sent; null when it is not a record. Never a file name or path. */
export function dropLogLine(raw: unknown, now: Date): string | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Partial<DropLogRecord>;
  const list = <T>(v: T[] | undefined) =>
    Array.isArray(v) ? v.slice(0, 50) : [];
  const types = list(r.types).map((t) => token(t, 100));
  const items = list(r.items).map((i) => {
    const o = (i ?? {}) as { kind?: unknown; type?: unknown };
    return `${token(o.kind, 20)}:${token(o.type, 100)}`;
  });
  const files = list(r.files).map((f) => {
    const o = (f ?? {}) as {
      ext?: unknown;
      bytes?: unknown;
      hasPath?: unknown;
    };
    const ext =
      typeof o.ext === 'string' ? o.ext.replace(/[^\w]/g, '').slice(0, 10) : '';
    return `${ext || '-'}/${count(o.bytes)}B/path=${o.hasPath === true ? 'yes' : 'no'}`;
  });
  const stage = r.stage === 'enter' ? ' stage=enter' : '';
  return `${now.toISOString()}${stage} types=[${types.join(',')}] items=[${items.join(',')}] files.length=${files.length} files=[${files.join(', ')}]\n`;
}

/** Appends one drop to `<userData>/drop-log.txt`; ignored unless the app was started with SHELLIE_DROP_LOG=1. */
export function appendDropLog(
  userData: string,
  env: NodeJS.ProcessEnv,
  raw: unknown,
  now = new Date(),
): void {
  if (!dropLogEnabled(env)) return;
  const line = dropLogLine(raw, now);
  if (!line) return;
  try {
    fs.appendFileSync(path.join(userData, DROP_LOG_FILE), line);
  } catch {
    // A debug aid never breaks the drop.
  }
}
