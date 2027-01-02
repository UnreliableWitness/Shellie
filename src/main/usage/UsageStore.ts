import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AGENT_TOOLS } from '../../shared/agentTools';
import {
  type ModelTotals,
  type Rate,
  type SessionSummary,
  type TaskUsage,
  type UsageEvent,
  type UsageRecord,
} from '../../shared/usage';
import { round6 } from '../../shared/text';
import { buildUsageTree } from '../../shared/usageViews';
import { serial, tick } from '../async';
import { monthFiles } from '../fsRetry';
import { priceBook } from '../pricing/priceBook';
import { modelLabeler, normalizeModel, priceEvent } from '../pricing/RateTable';
import { JsonFileStore } from './JsonFileStore';
import { shareValues } from './shareValues';

const BillableSchema = z.record(z.string(), z.array(z.string()));
type Billable = z.infer<typeof BillableSchema>;

/** `YYYY-MM` of an ISO timestamp, or of now when the timestamp has no usable month. */
const monthOf = (iso: string): string => {
  const m = iso.slice(0, 7);
  return /^\d{4}-\d{2}$/.test(m) ? m : new Date().toISOString().slice(0, 7);
};

/** Priced usage records in append-only monthly JSON-lines files, indexed in memory by task. */
export class UsageStore extends EventEmitter<{ changed: [taskId: string] }> {
  private readonly byId = new Map<string, UsageRecord>();
  private readonly byTask = new Map<string, UsageRecord[]>();
  private notBillable = new Map<string, Set<string>>();
  private readonly serial = serial();
  /** Task id to the session ids marked not billable; stored compact. */
  private readonly billable: JsonFileStore<Billable>;

  constructor(
    private readonly dir: string,
    private readonly rates: () => Rate[],
    /** The sessions in which Shellie drafted something for a task (`Task.draftSessions`). */
    private readonly draftsOf: (taskId: string) => readonly string[] = () => [],
  ) {
    super();
    priceBook.onChange((c) => {
      if (c.rates) this.reprice(new Set(c.models));
    });
    this.billable = new JsonFileStore(
      path.join(dir, 'billable.json'),
      BillableSchema,
      () => ({}),
      0,
    );
  }

  async load(): Promise<{
    damagedLines: number;
    billableBackup: string | null;
  }> {
    let damaged = 0;
    let n = 0;
    const share = shareValues<UsageRecord>(
      [
        'taskId',
        'tool',
        'sessionId',
        'model',
        'parentSessionId',
        'agent',
        'rateId',
      ],
      ['rate'],
    );
    for (const f of await monthFiles(this.dir)) {
      const text = await fs.readFile(path.join(this.dir, f), 'utf8');
      for (const line of text.split('\n')) {
        // Read during the launch, while the window loads: let the event loop run between batches.
        if (++n % 2000 === 0) await tick();
        if (!line.trim()) continue;
        try {
          const rec = JSON.parse(line) as UsageRecord;
          if (typeof rec.id !== 'string' || typeof rec.taskId !== 'string')
            throw new Error('bad record');
          this.index(share(rec));
        } catch {
          damaged++;
        }
      }
    }
    const billable = await this.billable.load();
    this.billableChanges++;
    this.notBillable = new Map(
      Object.entries(this.billable.value).map(([t, ids]) => [t, new Set(ids)]),
    );
    const billableBackup = billable.backup ?? null;
    // Records written before their model had a price get one now (the files keep what was written).
    this.reprice();
    return { damagedLines: damaged, billableBackup };
  }

  add(e: UsageEvent): Promise<UsageRecord | null> {
    return this.addMany([e]).then((recs) => recs[0] ?? null);
  }

  /**
   * Prices and stores the events not seen before: one append per month file and one `changed` per task, so a
   * batch from the receiver does not cost a write and a broadcast per request. Returns the records stored.
   */
  addMany(events: UsageEvent[]): Promise<UsageRecord[]> {
    return this.serial(async () => {
      const recs: UsageRecord[] = [];
      const seen = new Set<string>();
      const byMonth = new Map<string, string>();
      for (const e of events) {
        if (this.byId.has(e.id) || seen.has(e.id)) continue;
        seen.add(e.id);
        const rec: UsageRecord = { ...e, ...priceEvent(this.rates(), e) };
        recs.push(rec);
        const m = monthOf(e.at);
        byMonth.set(m, `${byMonth.get(m) ?? ''}${JSON.stringify(rec)}\n`);
      }
      if (recs.length === 0) return recs;
      await fs.mkdir(this.dir, { recursive: true });
      for (const [m, text] of byMonth)
        await fs.appendFile(
          path.join(this.dir, `records-${m}.jsonl`),
          text,
          'utf8',
        );
      const tasks = new Set<string>();
      for (const rec of recs) {
        this.index(rec);
        tasks.add(rec.taskId);
      }
      for (const taskId of tasks) this.emit('changed', taskId);
      return recs;
    });
  }

  /** A task's records oldest first; the store's own list, not to be changed by the caller. */
  records(taskId: string): UsageRecord[] {
    return this.byTask.get(taskId) ?? [];
  }

  /** Every loaded record, across tasks. */
  allRecords(): UsageRecord[] {
    return [...this.byId.values()];
  }

  /** Bumped whenever a billable flag changes, so a reader can tell its last look is still current. */
  billableVersion(): number {
    return this.billableChanges;
  }
  private billableChanges = 0;

  isBillable(taskId: string, sessionId: string): boolean {
    return !this.notBillable.get(taskId)?.has(sessionId);
  }

  setBillable(
    taskId: string,
    sessionId: string,
    billable: boolean,
  ): Promise<void> {
    return this.serial(async () => {
      const next = new Map<string, Set<string>>();
      for (const [t, ids] of this.notBillable) next.set(t, new Set(ids));
      const set = next.get(taskId) ?? new Set<string>();
      if (billable) set.delete(sessionId);
      else set.add(sessionId);
      // A draft marked by hand stays as marked until the rest of the task changes.
      if (!this.draftsOf(taskId).includes(sessionId))
        this.withDrafts(taskId, set);
      next.set(taskId, set);
      await this.billable.update(() =>
        Object.fromEntries(
          [...next].filter(([, s]) => s.size > 0).map(([t, s]) => [t, [...s]]),
        ),
      );
      this.notBillable = next;
      this.billableChanges++;
      this.emit('changed', taskId);
    });
  }

  /**
   * A draft is own work when all the rest of the task is, and billable otherwise, so that Shellie's own run never brings
   * a task of own work into what a customer pays.
   */
  private withDrafts(taskId: string, set: Set<string>): void {
    const drafts = this.draftsOf(taskId);
    if (drafts.length === 0) return;
    // The marked ones too: OpenCode's use has no records here.
    const rest = [
      ...this.records(taskId).map((r) => r.sessionId),
      ...set,
    ].filter((id) => !drafts.includes(id));
    const isOwn = rest.length > 0 && rest.every((id) => set.has(id));
    for (const id of drafts)
      if (isOwn) set.add(id);
      else set.delete(id);
  }

  /** Marks the task's drafts as the rest of it is; called when one ran. */
  async settleDrafts(taskId: string): Promise<void> {
    const drafts = this.draftsOf(taskId);
    const other = [
      ...this.records(taskId).map((r) => r.sessionId),
      ...(this.notBillable.get(taskId) ?? []),
    ].find((id) => !drafts.includes(id));
    if (other)
      await this.setBillable(taskId, other, this.isBillable(taskId, other));
  }

  summarize(taskId: string, now = Date.now()): TaskUsage {
    const records = this.records(taskId);
    const sessions = new Map<string, SessionSummary>();
    for (const r of records) {
      const s = sessions.get(r.sessionId) ?? {
        sessionId: r.sessionId,
        tool: r.tool,
        startedAt: r.at,
        lastAt: r.at,
        models: [],
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0,
        unpricedRequests: 0,
        billable: this.isBillable(taskId, r.sessionId),
      };
      if (r.at > s.lastAt) s.lastAt = r.at;
      if (r.at < s.startedAt) s.startedAt = r.at;
      s.requests++;
      if (!s.models.includes(r.model)) s.models.push(r.model);
      s.inputTokens += r.inputTokens;
      s.outputTokens += r.outputTokens;
      s.cacheReadTokens += r.cacheReadTokens;
      s.cacheWriteTokens += r.cacheWriteTokens;
      if (r.costUsd === null) s.unpricedRequests++;
      else s.costUsd = round6(s.costUsd + r.costUsd);
      sessions.set(r.sessionId, s);
    }
    const list = [...sessions.values()].sort((a, b) =>
      a.startedAt.localeCompare(b.startedAt),
    );
    const factor = priceBook.usdToEur();
    const tokensOf = (s: SessionSummary) =>
      s.inputTokens + s.outputTokens + s.cacheReadTokens + s.cacheWriteTokens;
    const billableList = list.filter((s) => s.billable);
    const byTool = Object.fromEntries(
      AGENT_TOOLS.map((tool) => {
        const ss = billableList.filter((s) => s.tool === tool);
        const costUsd = round6(ss.reduce((n, s) => n + s.costUsd, 0));
        return [
          tool,
          {
            costUsd,
            costEur: round6(costUsd * factor),
            sessions: ss.length,
            tokens: ss.reduce((n, s) => n + tokensOf(s), 0),
          },
        ];
      }),
    ) as TaskUsage['byTool'];
    const costUsd = round6(billableList.reduce((n, s) => n + s.costUsd, 0));
    const since = now - 6 * 3600_000;
    const recent = records
      .filter((r) => r.costUsd !== null && sessions.get(r.sessionId)!.billable)
      .filter((r) => {
        const t = Date.parse(r.at);
        return t >= since && t <= now;
      })
      .map((r) => ({
        at: r.at,
        tool: r.tool,
        costEur: round6(r.costUsd! * factor),
      }))
      .sort((a, b) => a.at.localeCompare(b.at));
    const label = modelLabeler(this.rates());
    const models = new Map<string, ModelTotals>();
    for (const r of records) {
      if (!sessions.get(r.sessionId)!.billable) continue;
      const name = label(r.model);
      const key = `${r.tool}\u0000${name}`;
      const m = models.get(key) ?? {
        tool: r.tool,
        model: r.model,
        label: name,
        costEur: 0,
        tokens: 0,
        requests: 0,
        unpricedRequests: 0,
      };
      m.requests++;
      m.tokens +=
        r.inputTokens + r.outputTokens + r.cacheReadTokens + r.cacheWriteTokens;
      if (r.costUsd === null) m.unpricedRequests++;
      else m.costEur = round6(m.costEur + r.costUsd * factor);
      models.set(key, m);
    }
    const byModel = [...models.values()].sort(
      (a, b) => b.costEur - a.costEur || b.tokens - a.tokens,
    );
    return {
      taskId,
      sessions: list,
      billable: {
        costUsd,
        costEur: round6(costUsd * factor),
        tokens: billableList.reduce((n, s) => n + tokensOf(s), 0),
      },
      byTool,
      unpricedRequests: list.reduce((n, s) => n + s.unpricedRequests, 0),
      usdToEur: factor,
      recent,
      byModel,
      lineage: buildUsageTree(records, {
        billable: (sessionId) => sessions.get(sessionId)!.billable,
        label,
        usdToEur: factor,
      }),
    };
  }

  /** Prices the records that had no price, now that a rate may exist (a Shellie update, a price the person set). */
  reprice(models: ReadonlySet<string> = new Set()): void {
    const rates = this.rates();
    const tasks = new Set<string>();
    for (const rec of this.byId.values()) {
      // Unpriced ones, and those of a model whose own price was corrected or removed.
      if (rec.costUsd !== null && !models.has(normalizeModel(rec.model)))
        continue;
      const p = priceEvent(rates, rec);
      if (p.costUsd === rec.costUsd && p.rateId === rec.rateId) continue;
      // In place: the per-task lists hold the same objects.
      Object.assign(rec, p);
      tasks.add(rec.taskId);
    }
    for (const taskId of tasks) this.emit('changed', taskId);
  }

  private index(rec: UsageRecord): void {
    if (this.byId.has(rec.id)) return;
    this.byId.set(rec.id, rec);
    const list = this.byTask.get(rec.taskId) ?? [];
    // Kept sorted by time: records arrive almost always in order, so this is an append, rarely a search.
    const last = list[list.length - 1];
    if (!last || rec.at >= last.at) list.push(rec);
    else {
      let i = list.length - 1;
      while (i > 0 && list[i - 1].at > rec.at) i--;
      list.splice(i, 0, rec);
    }
    this.byTask.set(rec.taskId, list);
  }
}
