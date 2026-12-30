import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { CostRecord } from '../../shared/ledger';
import { tick } from '../async';
import { monthFiles, writeAtomic } from '../fsRetry';
import { shareValues } from '../usage/shareValues';
import { serverRecord } from './serverRecord';

/** `YYYY-MM` (UTC) of an ISO timestamp, or of now when it has no usable month. */
const monthOf = (iso: string): string => {
  const m = typeof iso === 'string' ? iso.slice(0, 7) : '';
  return /^\d{4}-\d{2}$/.test(m) ? m : new Date().toISOString().slice(0, 7);
};

/** The value with the keys of every object in it sorted. */
const sorted = (v: unknown): unknown => {
  if (!v || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(sorted);
  const from = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(from).sort()) out[k] = sorted(from[k]);
  return out;
};
/** JSON with sorted keys, so two equal records hash and compare equal whatever their key order. */
const canonical = (v: unknown): string => JSON.stringify(sorted(v));

/** How long sent marks may wait in memory before `sent.json` is written. */
const SENT_WRITE_MS = 5000;
/** Brain and dream records stay on this machine, and a bot record the server cannot be told about yet (see serverRecord). */
const isLocalOnly = (r: CostRecord | undefined): boolean =>
  r !== undefined && serverRecord(r) === null;

const hashOf = (r: CostRecord): string =>
  createHash('sha1').update(canonical(r)).digest('hex');

/**
 * One cost record per AI request in monthly JSON-lines files; an upsert appends the new version
 * and the latest line per id wins. `sent.json` holds the hash of the version the server accepted.
 */
export class LedgerStore {
  private readonly byId = new Map<string, CostRecord>();
  /**
   * Hash of each record's current version, kept so dirty() only compares strings. A load does not fill
   * these: `prepareHashes` does afterwards, and `hash` works out one that is asked for sooner.
   */
  private readonly hashes = new Map<string, string>();
  /** Counts the loads, so hashing that is still running stops when the next load starts. */
  private loads = 0;
  private sent: Record<string, string> = {};
  /**
   * The ids whose current version the server has not accepted, kept up to date from the first time they are asked
   * for: finding them compares every record's hash. Null until then, and after what changes them all.
   */
  private unsent: Set<string> | null = null;
  private view: Iterable<CostRecord> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly dir: string) {}

  private file(month: string): string {
    return path.join(this.dir, `records-${month}.jsonl`);
  }

  private get sentFile(): string {
    return path.join(this.dir, 'sent.json');
  }

  /** Runs `fn` after every earlier write, whether or not those succeeded. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn, fn);
    this.queue = result.catch(() => undefined);
    return result;
  }

  /** The hash of the stored version of `id`, worked out on first use. */
  private hash(id: string): string | undefined {
    const known = this.hashes.get(id);
    if (known !== undefined) return known;
    const r = this.byId.get(id);
    if (!r) return undefined;
    const hash = hashOf(r);
    const sent = this.sent[id];
    // The same text once, for nearly every record.
    this.hashes.set(id, sent === hash ? sent : hash);
    return hash;
  }

  /**
   * Hashes every record a little at a time, for whoever loaded the store to start once its own loading is done.
   * Hashing was the slow part of a load (0.27 s of 0.37 s for 83,000 records) and only sending to the cost
   * server needs every hash, so the first figures on screen do not wait for it.
   */
  async prepareHashes(): Promise<void> {
    const load = this.loads;
    let n = 0;
    // oxlint-disable-next-line unicorn/no-useless-spread -- a copy: records can come in while the loop waits
    for (const id of [...this.byId.keys()]) {
      if (n++ % 500 === 0) await tick();
      if (load !== this.loads) return;
      this.hash(id);
    }
  }

  /** The ids not sent in their current version, local-only records among them (what is local-only can change). */
  private unsentIds(): Set<string> {
    if (!this.unsent) {
      this.unsent = new Set();
      for (const id of this.byId.keys()) this.noteSent(id);
    }
    return this.unsent;
  }

  /** Files `id` as sent or not, after its version or its mark changed. */
  private noteSent(id: string): void {
    if (!this.unsent) return;
    if (this.sent[id] === this.hash(id)) this.unsent.delete(id);
    else this.unsent.add(id);
  }

  async load(): Promise<void> {
    this.loads++;
    this.byId.clear();
    this.hashes.clear();
    this.unsent = null;
    this.view = null;
    const share = shareValues<CostRecord>(
      [
        'tool',
        'provider',
        'vendor',
        'model',
        'modelLabel',
        'rateId',
        'developer',
        'shellieVersion',
      ],
      ['attribution'],
    );
    for (const f of await monthFiles(this.dir)) {
      const text = await fs.readFile(path.join(this.dir, f), 'utf8');
      const lines = text.split('\n').filter((l) => l.trim());
      const live = new Map<string, CostRecord>();
      for (const [i, line] of lines.entries()) {
        // A month file can hold tens of thousands of lines: let the event loop run between batches.
        if (i > 0 && i % 2000 === 0) await tick();
        try {
          const rec = JSON.parse(line) as CostRecord;
          if (typeof rec.id !== 'string' || typeof rec.at !== 'string')
            throw new Error('bad');
          share(rec);
          live.set(rec.id, rec);
          this.byId.set(rec.id, rec);
        } catch {
          // A torn or damaged line is skipped; the rest of the file still loads.
        }
      }
      // A last line without its newline is a torn write: rewrite so the next append starts clean.
      const torn = text.length > 0 && !text.endsWith('\n');
      if (torn || lines.length - live.size > live.size) {
        const month = f.slice('records-'.length, -'.jsonl'.length);
        await this.serial(() => this.rewrite(month, [...live.values()]));
      }
    }
    try {
      const raw = JSON.parse(
        await fs.readFile(this.sentFile, 'utf8'),
      ) as unknown;
      this.sent =
        raw && typeof raw === 'object' && !Array.isArray(raw)
          ? (raw as never)
          : {};
    } catch {
      this.sent = {};
    }
    this.unsent = null;
    this.view = null;
  }

  private async rewrite(month: string, recs: CostRecord[]): Promise<void> {
    await writeAtomic(
      this.file(month),
      recs.map((r) => `${JSON.stringify(r)}\n`).join(''),
    );
  }

  get(id: string): CostRecord | undefined {
    return this.byId.get(id);
  }

  all(): CostRecord[] {
    return [...this.byId.values()];
  }

  /**
   * The records without a copy, for the report and a task's cost. The same object until a record changes, so what was
   * worked out from it can be kept with it (`ledgerEurByTask`).
   */
  values(): Iterable<CostRecord> {
    return (this.view ??= {
      [Symbol.iterator]: () => this.byId.values(),
    });
  }

  /** Appends the records that differ from the stored version; returns the ids that changed. */
  upsert(recs: CostRecord[]): Promise<string[]> {
    return this.serial(async () => {
      const changed = new Map<string, CostRecord>();
      const hashes = new Map<string, string>();
      for (const r of recs) {
        const hash = hashOf(r);
        if ((hashes.get(r.id) ?? this.hash(r.id)) === hash) continue;
        changed.set(r.id, r);
        hashes.set(r.id, hash);
      }
      if (changed.size === 0) return [];
      const byMonth = new Map<string, string>();
      for (const r of changed.values()) {
        const m = monthOf(r.at);
        byMonth.set(m, `${byMonth.get(m) ?? ''}${JSON.stringify(r)}\n`);
      }
      await fs.mkdir(this.dir, { recursive: true });
      for (const [m, text] of byMonth)
        await fs.appendFile(this.file(m), text, 'utf8');
      for (const r of changed.values()) {
        this.byId.set(r.id, r);
        this.hashes.set(r.id, hashes.get(r.id)!);
        this.noteSent(r.id);
      }
      this.view = null;
      return [...changed.keys()];
    });
  }

  /** Records whose current version the server has not accepted, oldest first. */
  dirty(limit: number): CostRecord[] {
    return [...this.unsentIds()]
      .map((id) => this.byId.get(id)!)
      .filter((r) => !isLocalOnly(r))
      .sort((a, b) =>
        a.at < b.at
          ? -1
          : a.at > b.at
            ? 1
            : a.id < b.id
              ? -1
              : a.id > b.id
                ? 1
                : 0,
      )
      .slice(0, limit);
  }

  /** How many records dirty() would return, without sorting them. */
  dirtyCount(): number {
    let n = 0;
    for (const id of this.unsentIds()) if (!isLocalOnly(this.byId.get(id))) n++;
    return n;
  }

  /**
   * Marks the versions the server accepted. Kept in memory at once and written within SENT_WRITE_MS, or by
   * `flushSent`: a full resend marks hundreds of batches, and `sent.json` holds one entry per record. A crash
   * in between only resends what the server already has.
   */
  markSent(recs: CostRecord[]): Promise<void> {
    for (const r of recs) {
      this.sent[r.id] = hashOf(r);
      if (this.byId.has(r.id)) this.noteSent(r.id);
    }
    this.sentDirty = true;
    this.sentTimer ??= setTimeout(() => {
      this.sentTimer = null;
      this.flushSent().catch((e) =>
        console.warn('[ledger] could not save sent.json', e),
      );
    }, SENT_WRITE_MS);
    this.sentTimer.unref?.();
    return Promise.resolve();
  }

  /** New server or Disconnect: everything is dirty again. Written at once. */
  resetSent(): Promise<void> {
    for (const k of Object.keys(this.sent)) delete this.sent[k];
    this.unsent = null;
    this.sentDirty = true;
    return this.flushSent();
  }

  /** Writes the sent marks kept in memory; nothing when there are none. */
  flushSent(): Promise<void> {
    if (this.sentTimer) clearTimeout(this.sentTimer);
    this.sentTimer = null;
    return this.serial(async () => {
      if (!this.sentDirty) return;
      this.sentDirty = false;
      try {
        await fs.mkdir(this.dir, { recursive: true });
        await writeAtomic(this.sentFile, JSON.stringify(this.sent));
      } catch (e) {
        this.sentDirty = true;
        throw e;
      }
    });
  }

  private sentDirty = false;
  private sentTimer: ReturnType<typeof setTimeout> | null = null;
}
