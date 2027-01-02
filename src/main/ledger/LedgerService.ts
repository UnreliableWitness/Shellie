import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { BudgetRecord, BudgetTokens } from '../../shared/budget';
import { saysMore, storedVendorOf, tokensOf } from '../../shared/budget';
import type { AgentTool } from '../../shared/agentTools';
import type { CostRecord } from '../../shared/ledger';
import type { UsageEvent, UsageRecord } from '../../shared/usage';
import type { FileCursor } from '../budget/claudeTranscripts';
import type { ClaudeTranscriptReader } from '../budget/claudeTranscripts';
import type {
  CodexCursor,
  CodexRead,
  CodexSessionReader,
} from '../budget/codexSessions';
import type { OpenCodeRead } from '../budget/openCodeRemote';
import { budgetRecordsFromUsage } from '../budget/usageRecords';
import { tick } from '../async';
import { writeAtomic } from '../fsRetry';
import { priceBook } from '../pricing/priceBook';
import { normalizeModel } from '../pricing/RateTable';
import { round6 } from '../../shared/text';
import { modelLabeler } from '../pricing/RateTable';
import {
  attribute,
  dreamFilled,
  dreamOf,
  isBrainRecord,
  merge,
  movedTo,
  raises,
  taskOf,
  type AttributionContext,
} from './attribute';
import type { LedgerStore } from './LedgerStore';
import { priceRecord } from './price';
import { shareValues } from '../usage/shareValues';
import { dayKey } from '../../shared/time';

type LedgerServiceDeps = {
  store: LedgerStore;
  claude: { read: ClaudeTranscriptReader['read'] };
  openCode: { read: OpenCodeRead };
  codex: { read: CodexSessionReader['read'] };
  /** The usage store's records: Copilot CLI requests and PR-summary runs enter the ledger from here. */
  usageRecords: () => UsageRecord[];
  context: () => AttributionContext;
  /** Awaited before each pass reads the context: what the context needs read first (the GitHub names at launch). */
  contextReady?: () => Promise<unknown>;
  isBillable: (taskId: string, sessionId: string) => boolean;
  /** Changes whenever `isBillable` may answer differently; without it every pass re-checks every stored record. */
  billableVersion?: () => number;
  developer: () => string | null;
  version: string;
  /** OpenCode and Codex requests attributed to a task, for the Usage tab (the usage store dedupes by id). */
  toUsage: (events: UsageEvent[]) => void;
  changed: () => void;
  /** Counts only, never amounts. */
  telemetry?: (event: string, props: Record<string, number>) => void;
  now?: () => Date;
};

type Cursors = {
  claude: Record<string, FileCursor>;
  openCode: number;
  codex: Record<string, CodexCursor>;
};
/**
 * What attribution and billable need that the record leaves out (never sent): session, folder, task id; and
 * for the Usage tab's lineage, a child session's parent and agent.
 */
type Input = {
  id: string;
  s: string;
  c: string | null;
  t?: string;
  p?: string;
  a?: string;
};

/** The session and the task of a stored record, by its id (see `LedgerService.lookup`). */
export type RecordLookup = {
  sessionOf: (recordId: string) => string | null;
  taskOf: (recordId: string) => string | null;
  /** The session that started the record's own, for a helper of OpenCode. */
  parentOf: (recordId: string) => string | null;
};

/** Model labels from the price book's rates, built again only when those rates change. */
let labeled: { rates: unknown; fn: (model: string) => string } | null = null;
const label = (model: string) => {
  const rates = priceBook.rates();
  if (labeled?.rates !== rates) labeled = { rates, fn: modelLabeler(rates) };
  return labeled.fn(model);
};
/** What `ledger.records` calls each tool. */
const COUNT_NAME = {
  'claude-code': 'claudeCode',
  opencode: 'opencode',
  'copilot-cli': 'copilotCli',
  codex: 'codex',
} as const satisfies Record<AgentTool, string>;
/** OpenCode rows per synchronous database read, and records handled between yields to the event loop. */
const OPENCODE_CHUNK = 1000;
const WORK_CHUNK = 500;
const UPSERT_CHUNK = 2000;

const tokensIn = (t: BudgetTokens): BudgetTokens => ({
  inputTokens: t.inputTokens,
  outputTokens: t.outputTokens,
  cacheReadTokens: t.cacheReadTokens,
  cacheWrite5mTokens: t.cacheWrite5mTokens,
  cacheWrite1hTokens: t.cacheWrite1hTokens,
});

const asBudget = (r: CostRecord, i: Input): BudgetRecord => ({
  id: r.id,
  tool: r.tool,
  sessionId: i.s,
  model: r.model,
  provider: r.provider,
  at: r.at,
  cwd: i.c,
  fast: r.fast,
  ...(i.t ? { taskId: i.t } : {}),
  ...(i.p ? { parentSessionId: i.p } : {}),
  ...tokensIn(r),
});

/**
 * Fills the cost ledger: every request the transcripts, OpenCode and the usage store have, priced and
 * attributed. Its readers keep their own cursors (`cursors.json`, first run reads everything); the
 * inputs attribution needs stay local in `inputs.jsonl`, so stored records can move up later.
 */
export class LedgerService {
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private loaded: Promise<void> | null = null;
  private cursors: Cursors = { claude: {}, openCode: 0, codex: {} };
  private uncounted: string[] = [];
  private readonly inputs = new Map<string, Input>();
  /** The attribution context of the last pass; stored records are re-attributed when it changes. */
  private lastKey: string | null = null;
  /** The context itself, for `lookup`. */
  private lastCtx: AttributionContext | null = null;
  /** What the stored-record sweep depended on last time; an unchanged one means the sweep would change nothing. */
  private lastSweepKey: string | null = null;
  private readonly sentToUsage = new Set<string>();
  private firstPass = true;
  /** The person's prices changed: unpriced records get a price on the next sweep. */
  private repriceRates = false;
  /** The (normalized) models whose own price changed or went: their priced records are priced again. */
  private repriceModels = new Set<string>();
  /** The euro rate changed: this month's records get their euros again on the next sweep. */
  private repriceEur = false;
  private reportedDay: string | null = null;

  constructor(private readonly d: LedgerServiceDeps) {
    priceBook.onChange((c) => {
      if (c.rates) this.repriceRates = true;
      for (const m of c.models) this.repriceModels.add(m);
      if (c.usdToEur) this.repriceEur = true;
    });
  }

  private get cursorsFile() {
    return path.join(this.d.store.dir, 'cursors.json');
  }
  private get inputsFile() {
    return path.join(this.d.store.dir, 'inputs.jsonl');
  }

  private async load() {
    await this.d.store.load();
    try {
      const raw = JSON.parse(
        await fs.readFile(this.cursorsFile, 'utf8'),
      ) as Partial<Cursors>;
      this.cursors = {
        claude: raw.claude && typeof raw.claude === 'object' ? raw.claude : {},
        openCode: typeof raw.openCode === 'number' ? raw.openCode : 0,
        codex: raw.codex && typeof raw.codex === 'object' ? raw.codex : {},
      };
    } catch {
      this.cursors = { claude: {}, openCode: 0, codex: {} };
    }
    let text = '';
    try {
      text = await fs.readFile(this.inputsFile, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    let n = 0;
    const share = shareValues<Input>(['s', 'c', 't', 'p', 'a']);
    for (const line of text.split('\n')) {
      if (++n % 2000 === 0) await tick();
      if (!line.trim()) continue;
      try {
        const i = JSON.parse(line) as Input;
        if (typeof i.id === 'string' && typeof i.s === 'string')
          this.inputs.set(i.id, share(i));
      } catch {
        // A torn line is skipped; the file is rewritten below.
      }
    }
    // A last line without its newline is a torn write: rewrite so the next append starts clean.
    if (text.length > 0 && !text.endsWith('\n'))
      await writeAtomic(
        this.inputsFile,
        [...this.inputs.values()].map((i) => `${JSON.stringify(i)}\n`).join(''),
      );
    // Not waited for: the readers of the ledger (Home's figures, the Cost page) do not need the hashes.
    void this.d.store.prepareHashes();
  }

  pass(): Promise<void> {
    this.running ??= this.run()
      .catch((err) => {
        console.warn('[ledger] pass failed', err);
      })
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  /**
   * A pass that starts after this call (a running one is waited for), so it sees what changed before it. Only a
   * transcript line written in the last 0.1 s may wait for the next pass (`listTranscripts`).
   */
  async freshPass(): Promise<void> {
    if (this.running) await this.running;
    await this.pass();
  }

  /** When Codex sessions that cannot be counted (a Codex from before 0.153) were last used. */
  codexUncounted(): string[] {
    return this.uncounted;
  }

  /**
   * What the cost report asks about a record that the record leaves out, from its input line: the tool's session,
   * and the task it belongs to (a task without a connection is stored at repo level). Null without an input line.
   * It reads the tasks as the last pass saw them, which is as fresh as the stored attributions.
   */
  lookup(): RecordLookup {
    return {
      sessionOf: (id) => this.inputs.get(id)?.s ?? null,
      parentOf: (id) => this.inputs.get(id)?.p ?? null,
      taskOf: (id) => {
        const input = this.inputs.get(id);
        const r = this.d.store.get(id);
        if (!input || !r) return null;
        const ctx = (this.lastCtx ??= this.d.context());
        return taskOf(asBudget(r, input), ctx)?.t.id ?? null;
      },
    };
  }

  /**
   * Billable comes from the usage store for a task's session, also when the record sits at repo level because its
   * task has no connection; a task Shellie no longer has keeps the stored value; no task at all is billable.
   */
  private billableOf(
    r: CostRecord,
    i: Input,
    ctx: AttributionContext,
    stored: boolean,
  ) {
    const a = r.attribution;
    // A bot's run is billable, like a task's AI cost: it is work on the customer's items (owner, 2026-12-07).
    // Not what an ask about a bot or a model test cost: that is the team's own, with no run and no work item.
    // Nor a try of a bot, however it ended: trying is the team's own too. A run not known by its session (a real one
    // that goes or failed, or one forgotten) keeps what was stored, and so does a failed try from before that rule.
    if (a.level === 'bot') {
      if (a.bot === '') return false;
      const tried = ctx.botTriedOf(i.s);
      return tried === null ? stored : !tried;
    }
    // A dream is agent work on the customer's project: billable, like a bot's run (owner, 2026-12-12). Not the
    // setup's model test, which runs in the dreams folder without a dream.
    if (a.level === 'dream') return a.dreamId !== undefined;
    if (a.level === 'brain' || isBrainRecord(asBudget(r, i), ctx)) return false;
    const taskId =
      a.level === 'task'
        ? a.taskId
        : (taskOf(asBudget(r, i), ctx)?.t.id ?? i.t);
    if (!taskId) return true;
    if (!ctx.byId.has(taskId)) return stored;
    return this.d.isBillable(taskId, i.s);
  }

  /** The OpenCode backlog in bounded chunks, yielding between them, so a first backfill never blocks the main process. */
  private async readOpenCode(cursor: number) {
    const records: BudgetRecord[] = [];
    let next = cursor;
    let after: { t: number; id: string } | undefined;
    for (;;) {
      const page = await this.d.openCode.read(cursor, {
        limit: OPENCODE_CHUNK,
        after,
      });
      for (const r of page.records) records.push(r);
      next = Math.max(next, page.cursor);
      if (!page.more || !page.last) break;
      after = page.last;
      await tick();
    }
    return { records, cursor: next };
  }

  private build(
    r: BudgetRecord,
    ctx: AttributionContext,
    developer: string | null,
  ): CostRecord {
    const p = priceRecord(priceBook.rates(), r.model, r.fast, r);
    return {
      id: r.id,
      tool: r.tool,
      provider: r.provider,
      vendor: storedVendorOf(r),
      model: r.model,
      modelLabel: label(r.model),
      at: r.at,
      fast: r.fast,
      inputTokens: r.inputTokens,
      outputTokens: r.outputTokens,
      cacheReadTokens: r.cacheReadTokens,
      cacheWrite5mTokens: r.cacheWrite5mTokens,
      cacheWrite1hTokens: r.cacheWrite1hTokens,
      costUsd: p?.costUsd ?? null,
      costEur: p?.costEur ?? null,
      rateId: p?.rateId ?? null,
      billable: true,
      attribution: attribute(r, ctx),
      developer,
      shellieVersion: this.d.version,
    };
  }

  /** The stored records are loaded (the first pass loads them; a reader that comes first waits for it). */
  ready(): Promise<void> {
    return (this.loaded ??= this.load());
  }

  private async run() {
    await this.ready();
    await this.d.contextReady?.();
    const store = this.d.store;
    const claude = await this.d.claude.read(this.cursors.claude);
    let oc: { records: BudgetRecord[]; cursor: number };
    try {
      oc = await this.readOpenCode(this.cursors.openCode);
    } catch (err) {
      console.warn('[ledger] OpenCode database not readable this pass', err);
      oc = { records: [], cursor: this.cursors.openCode };
    }
    let codex: Pick<CodexRead, 'records' | 'cursors'>;
    try {
      const read = await this.d.codex.read(this.cursors.codex);
      this.uncounted = read.uncounted;
      codex = read;
    } catch (err) {
      console.warn('[ledger] Codex sessions not readable this pass', err);
      codex = { records: [], cursors: this.cursors.codex };
    }
    let extra: BudgetRecord[] = [];
    try {
      extra = budgetRecordsFromUsage(this.d.usageRecords());
    } catch (err) {
      console.warn('[ledger] usage store not readable this pass', err);
    }
    const ctx = this.d.context();
    const developer = this.d.developer();
    const billableVersion = this.d.billableVersion?.();
    const sweepKey =
      billableVersion === undefined
        ? null
        : JSON.stringify([ctx.key, developer, billableVersion, ctx.botTries]);
    // The usage store gives all it has at every pass. One the ledger has already would come out as it is stored, as
    // long as what it depends on is what it was (the same test as the sweep's below) and it has a price.
    const isQuiet =
      !this.firstPass &&
      !this.repriceRates &&
      !this.repriceEur &&
      sweepKey !== null &&
      sweepKey === this.lastSweepKey;
    const isStored = (r: BudgetRecord): boolean => {
      const prev = store.get(r.id);
      return (
        prev !== undefined &&
        prev.costEur !== null &&
        this.inputs.has(r.id) &&
        tokensOf(r) <= tokensOf(prev)
      );
    };
    const out = new Map<string, CostRecord>();
    const fresh: Input[] = [];
    let n = 0;
    for (const r of [
      ...claude.records,
      ...oc.records,
      ...codex.records,
      ...(isQuiet ? extra.filter((r) => !isStored(r)) : extra),
    ]) {
      if (++n % WORK_CHUNK === 0) await tick();
      let input = this.inputs.get(r.id);
      if (!input) {
        input = {
          id: r.id,
          s: r.sessionId,
          c: r.cwd,
          ...(r.taskId ? { t: r.taskId } : {}),
          ...(r.parentSessionId ? { p: r.parentSessionId } : {}),
          ...(r.agentLabel ? { a: r.agentLabel } : {}),
        };
        this.inputs.set(r.id, input);
        fresh.push(input);
      }
      const prev = out.get(r.id) ?? store.get(r.id);
      const m = merge(
        prev,
        this.build(
          prev && r.reasoningTokens && !saysMore(r, prev)
            ? { ...r, ...tokensIn(prev) }
            : r,
          ctx,
          developer,
        ),
      );
      out.set(r.id, {
        ...m,
        attribution: movedTo(m.attribution, ctx),
        billable: this.billableOf(m, input, ctx, prev?.billable ?? true),
      });
    }
    // Stored records the readers did not bring again: move up when the context changed, re-apply billable.
    // Each step reads only the context, the developer, the billable flags and the bots' tries, so with none changed
    // since the last sweep it would change nothing: skip it rather than walk every record every 30 s.
    const reattribute = ctx.key !== this.lastKey;
    const repriceRates = this.firstPass || this.repriceRates;
    const repriceEur = this.repriceEur;
    const repriceModels = this.repriceModels;
    this.repriceModels = new Set();
    this.repriceRates = false;
    this.repriceEur = false;
    const now = this.d.now?.() ?? new Date();
    // This calendar month, in local time: a new euro rate applies from here; earlier months keep theirs.
    const monthStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      1,
    ).toISOString();
    const sweep =
      repriceRates ||
      repriceEur ||
      sweepKey === null ||
      sweepKey !== this.lastSweepKey;
    for (const prev of sweep ? store.all() : []) {
      if (++n % WORK_CHUNK === 0) await tick();
      if (out.has(prev.id)) continue;
      const input = this.inputs.get(prev.id);
      let rec = prev;
      // Prices first: they need no input line (a torn one still gets its price).
      // A Shellie update or a price the person set may bring a rate for a model that had none; a corrected or
      // removed own price prices that model's records again (none left: no price).
      if (
        repriceRates &&
        (rec.costEur === null || repriceModels.has(normalizeModel(rec.model)))
      ) {
        const p = priceRecord(priceBook.rates(), rec.model, rec.fast, rec);
        if (p) {
          if (p.costUsd !== rec.costUsd || p.rateId !== rec.rateId)
            rec = { ...rec, ...p };
        } else if (rec.costEur !== null)
          rec = { ...rec, costUsd: null, costEur: null, rateId: null };
      }
      if (repriceEur && rec.costUsd !== null && rec.at >= monthStart) {
        const costEur = round6(rec.costUsd * priceBook.usdToEur());
        if (costEur !== rec.costEur) rec = { ...rec, costEur };
      }
      // The task's item was changed since: needs no input line either.
      const attribution = movedTo(rec.attribution, ctx);
      if (attribution !== rec.attribution) rec = { ...rec, attribution };
      if (!input) {
        if (rec !== prev) out.set(prev.id, rec);
        continue;
      }
      if (
        reattribute &&
        prev.attribution.level !== 'task' &&
        prev.attribution.level !== 'brain' &&
        prev.attribution.level !== 'dream' &&
        prev.attribution.level !== 'bot'
      ) {
        const a = attribute(asBudget(prev, input), ctx);
        if (raises(prev.attribution, a)) rec = { ...rec, attribution: a };
      }
      // A dream stored before dreams knew their project and id gets them from its folder (`dreamFilled`). A dream
      // record is never sent, so no sent hash moves.
      if (prev.attribution.level === 'dream') {
        const a = dreamFilled(prev.attribution, dreamOf(input.c, ctx));
        if (a !== prev.attribution) rec = { ...rec, attribution: a };
      }
      const billable = this.billableOf(rec, input, ctx, prev.billable);
      if (billable !== rec.billable) rec = { ...rec, billable };
      // Every record carries the email saved in Settings › Cost server; a disconnect leaves it as it was.
      if (developer !== null && rec.developer !== developer)
        rec = { ...rec, developer };
      if (rec !== prev) out.set(prev.id, rec);
    }
    if (fresh.length > 0) {
      await fs.mkdir(store.dir, { recursive: true });
      await fs.appendFile(
        this.inputsFile,
        fresh.map((i) => `${JSON.stringify(i)}\n`).join(''),
        'utf8',
      );
    }
    // In chunks with a yield between them; cursors are saved only after every chunk is stored.
    const all = [...out.values()];
    const changed: string[] = [];
    for (let i = 0; i === 0 || i < all.length; i += UPSERT_CHUNK) {
      if (i > 0) await tick();
      for (const id of await store.upsert(all.slice(i, i + UPSERT_CHUNK)))
        changed.push(id);
    }
    const next: Cursors = {
      claude: claude.cursors,
      openCode: oc.cursor,
      codex: codex.cursors,
    };
    if (JSON.stringify(next) !== JSON.stringify(this.cursors)) {
      await fs.mkdir(store.dir, { recursive: true });
      await writeAtomic(this.cursorsFile, JSON.stringify(next));
      this.cursors = next;
    }
    // Handed over in one batch: the usage store writes and announces each batch once.
    const toUsage: UsageEvent[] = [];
    for (const r of this.firstPass ? store.all() : out.values()) {
      const a = r.attribution;
      if (r.tool !== 'opencode' && r.tool !== 'codex') continue;
      if (a.level !== 'task') continue;
      if (this.sentToUsage.has(r.id)) continue;
      const input = this.inputs.get(r.id);
      if (!input) continue;
      this.sentToUsage.add(r.id);
      toUsage.push({
        id: r.id,
        taskId: a.taskId,
        tool: r.tool,
        sessionId: input.s,
        model: r.model,
        at: r.at,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        cacheReadTokens: r.cacheReadTokens,
        cacheWriteTokens: r.cacheWrite5mTokens + r.cacheWrite1hTokens,
        fast: r.fast,
        ...(input.p ? { parentSessionId: input.p } : {}),
        ...(input.a ? { agent: input.a } : {}),
      });
    }
    if (toUsage.length > 0) this.d.toUsage(toUsage);
    this.report();
    this.lastKey = ctx.key;
    this.lastCtx = ctx;
    this.lastSweepKey = sweepKey;
    this.firstPass = false;
    if (changed.length > 0) this.d.changed();
  }

  /** `ledger.records`: how many records of each tool and attribution level, at most once per local day. */
  private report() {
    if (!this.d.telemetry) return;
    const d = this.d.now?.() ?? new Date();
    const day = dayKey(d);
    if (day === this.reportedDay) return;
    this.reportedDay = day;
    const n = {
      claudeCode: 0,
      opencode: 0,
      copilotCli: 0,
      codex: 0,
      task: 0,
      repo: 0,
      brain: 0,
      dream: 0,
      bot: 0,
      none: 0,
    };
    for (const r of this.d.store.all()) {
      n[COUNT_NAME[r.tool]]++;
      n[r.attribution.level]++;
    }
    this.d.telemetry('ledger.records', n);
  }

  start(intervalMs = 30_000) {
    void this.pass();
    this.timer ??= setInterval(() => void this.pass(), intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
