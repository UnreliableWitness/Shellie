import { promises as fs } from 'node:fs';
import path from 'node:path';
import { BrainRunSchema, type BrainRun } from '../../shared/brainRuns';
import { readTextIfExists, writeAtomic } from '../fsRetry';

/** How many days of runs the log keeps. */
const RUN_LOG_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const PLAIN_ID = /^[\w-]+$/;

/**
 * The brain's run log: one append-only `<brainId>.jsonl` per brain in Shellie's data folder (never the brain's own
 * folder, so it makes no commit). Every call for one brain goes through one promise chain, so appends, the prune and
 * `remove` never overlap. Nothing here throws into the caller: a failed write is reported with console.error.
 */
export class RunLog {
  private readonly dir: string;
  private readonly now: () => Date;
  private readonly tails = new Map<string, Promise<void>>();
  /** Bumped by `remove`: an append queued under an older number is dropped. */
  private readonly generation = new Map<string, number>();
  private readonly pruned = new Map<string, number>();

  constructor(d: { dir: string; now?: () => Date }) {
    this.dir = d.dir;
    this.now = d.now ?? (() => new Date());
  }

  /** Whether the brain id is a plain file name; one that is not is reported and refused. */
  private plain(brainId: string): boolean {
    if (PLAIN_ID.test(brainId)) return true;
    console.error('[brain] run log', new Error(`bad brain id: ${brainId}`));
    return false;
  }

  private file(brainId: string): string {
    return path.join(this.dir, `${brainId}.jsonl`);
  }

  private queue<T>(brainId: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.tails.get(brainId) ?? Promise.resolve()).then(fn);
    this.tails.set(
      brainId,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  private cutoff(): number {
    return this.now().getTime() - RUN_LOG_DAYS * DAY_MS;
  }

  /**
   * The runs on the lines of `text` that parse and are not too old, in line order; `dropped` when a line was left out
   * (malformed or too old).
   */
  private parse(text: string): { runs: BrainRun[]; dropped: boolean } {
    const cutoff = this.cutoff();
    const runs: BrainRun[] = [];
    let dropped = false;
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let parsed;
      try {
        parsed = BrainRunSchema.safeParse(JSON.parse(line));
      } catch {
        dropped = true;
        continue;
      }
      if (!parsed.success || !(new Date(parsed.data.at).getTime() >= cutoff)) {
        dropped = true;
        continue;
      }
      runs.push(parsed.data);
    }
    return { runs, dropped };
  }

  /** Adds one line. Never rejects. */
  async append(run: BrainRun): Promise<void> {
    const id = run.brainId;
    if (!this.plain(id)) return;
    const gen = this.generation.get(id) ?? 0;
    try {
      await this.queue(id, async () => {
        if ((this.generation.get(id) ?? 0) !== gen) return;
        await fs.mkdir(this.dir, { recursive: true });
        const file = this.file(id);
        const t = this.now().getTime();
        const last = this.pruned.get(id);
        if (last === undefined || t - last >= DAY_MS) {
          try {
            const text = await readTextIfExists(file);
            const kept = text === null ? null : this.parse(text);
            // Rewritten only when a line goes.
            if (kept?.dropped)
              await writeAtomic(
                file,
                kept.runs.map((r) => `${JSON.stringify(r)}\n`).join(''),
                `.${process.pid}.tmp`,
              );
            // Marked only when it worked, so a failed prune is tried again on the next append.
            this.pruned.set(id, t);
          } catch (e) {
            console.error('[brain] run log', e);
          }
        }
        // The leading newline ends a half line a crash left, so it cannot swallow this run.
        await fs.appendFile(file, `\n${JSON.stringify(run)}\n`, 'utf8');
      });
    } catch (e) {
      console.error('[brain] run log', e);
    }
  }

  /** The brain's runs, oldest first; the last line of a repeated id wins. */
  async read(brainId: string): Promise<BrainRun[]> {
    if (!this.plain(brainId)) return [];
    try {
      const text = await this.queue(brainId, () =>
        readTextIfExists(this.file(brainId)),
      );
      if (text === null) return [];
      const byId = new Map<string, BrainRun>();
      for (const r of this.parse(text).runs) {
        byId.delete(r.id);
        byId.set(r.id, r);
      }
      return [...byId.values()];
    } catch (e) {
      console.error('[brain] run log', e);
      return [];
    }
  }

  /** Deletes the brain's log. Appends already waiting are dropped; later ones start a new file. */
  async remove(brainId: string): Promise<void> {
    if (!this.plain(brainId)) return;
    this.generation.set(brainId, (this.generation.get(brainId) ?? 0) + 1);
    try {
      await this.queue(brainId, async () => {
        this.pruned.delete(brainId);
        await fs.rm(this.file(brainId), { force: true });
      });
    } catch (e) {
      console.error('[brain] run log', e);
    }
  }
}
