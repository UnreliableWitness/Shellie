import type {
  AlertKind,
  BudgetRecord,
  BudgetSettings,
  Vendor,
} from '../../shared/budget';
import type { AgentTool } from '../../shared/agentTools';
import {
  budgetMonth,
  BUDGETS,
  dayKey,
  VENDORS,
  vendorOf,
} from '../../shared/budget';
import { type BudgetView, budgetView } from '../../shared/budgetView';
import { type BudgetToday, budgetToday } from '../../shared/budgetToday';
import {
  type PlanLimit,
  planLimitOf,
  planLimits,
  type PlanSaid,
  untoldUntil,
} from '../../shared/planLimit';
import type { Task } from '../../shared/types';
import { eur } from '../../shared/text';
import { taskWorkspaces } from '../../shared/workspaces';
import { isInside } from '../paths';
import { OFFICIAL_RATES } from '../pricing/officialRates';
import { modelLabeler } from '../pricing/RateTable';
import { tabSessionIds } from '../sessions/taskTabs';
import type { BudgetStore } from './BudgetStore';
import type { ClaudeTranscriptReader } from './claudeTranscripts';
import type { CodexRead, CodexSessionReader } from './codexSessions';
import type { OpenCodeRead } from './openCodeRemote';

const ALERT_TEXT: Record<AlertKind, string> = {
  at80: '80% used',
  forecastOver: 'on pace to go over',
  at100: 'used up',
};

type BudgetServiceDeps = {
  store: BudgetStore;
  claude: { read: ClaudeTranscriptReader['read'] };
  openCode: { read: OpenCodeRead };
  codex: { read: CodexSessionReader['read'] };
  settings: (v: Vendor) => BudgetSettings;
  /** Records from Shellie's own usage store: Copilot CLI requests and PR-summary runs. */
  extra: () => BudgetRecord[];
  /** Called once per pass; returns the in-Shellie test for that pass's records. */
  inShellie: () => (r: BudgetRecord) => boolean;
  now?: () => Date;
  changed: () => void;
  /** A plan's limit was reached, or is over. */
  planChanged?: (limits: PlanLimit[]) => void;
  notify: (n: { title: string; body: string }) => void;
  telemetry?: (vendor: Vendor, kind: AlertKind | 'today') => void;
};

const label = modelLabeler(OFFICIAL_RATES);

/** Reads Claude Code, OpenCode, Codex and Shellie's own usage into the budget rollup, on a timer and on demand, and raises each budget's alerts. */
export class BudgetService {
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** The day of the last pass; null until one succeeded since the app started. */
  private day: string | null = null;
  constructor(private readonly d: BudgetServiceDeps) {}

  private now() {
    return this.d.now?.() ?? new Date();
  }

  pass(): Promise<void> {
    this.running ??= this.run()
      .catch((err) => {
        console.warn('[budget] pass failed', err);
      })
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async run() {
    const now = this.now();
    // Keep enough history for every budget: the start day whose previous month starts earliest.
    const monthStartDay = VENDORS.map((v) => this.d.settings(v).monthStartDay)
      .map((d) => ({ d, t: budgetMonth(now, d, -1).start.getTime() }))
      .reduce((a, b) => (b.t < a.t ? b : a)).d;
    const f = this.d.store.value;
    const claude = await this.d.claude.read(f.claudeCursors);
    let oc: { records: BudgetRecord[]; cursor: number; found: boolean };
    try {
      oc = await this.d.openCode.read(f.openCodeCursor);
    } catch (err) {
      console.warn('[budget] OpenCode database not readable this pass', err);
      oc = { records: [], cursor: f.openCodeCursor, found: f.sources.openCode };
    }
    let codex: Omit<CodexRead, 'uncounted'>;
    try {
      codex = await this.d.codex.read(f.codexCursors);
    } catch (err) {
      console.warn('[budget] Codex sessions not readable this pass', err);
      codex = {
        records: [],
        cursors: f.codexCursors,
        limits: [],
        found: f.sources.codex,
      };
    }
    let extra: BudgetRecord[] = [];
    try {
      extra = this.d.extra();
    } catch (err) {
      console.warn('[budget] usage store not readable this pass', err);
    }
    const changed = await this.d.store.apply({
      records: [...claude.records, ...oc.records, ...codex.records, ...extra],
      inShellie: this.d.inShellie(),
      now,
      monthStartDay,
      claudeCursors: claude.cursors,
      openCodeCursor: oc.cursor,
      codexCursors: codex.cursors,
      sources: {
        claudeCode: claude.found,
        openCode: oc.found,
        codex: codex.found,
      },
    });
    for (const vendor of VENDORS) {
      const v = this.view(vendor, 0);
      for (const kind of v.alertsDue) {
        await this.d.store.markAlert(`${vendor}:${v.startDay}`, kind);
        this.d.notify({
          title: `${BUDGETS[vendor].name} budget: ${ALERT_TEXT[kind]}`,
          body: `${eur(v.spentEur)} of ${eur(v.budgetEur ?? 0)} spent${v.forecastEur !== null ? `, on pace for ${eur(v.forecastEur)}` : ''}.`,
        });
        this.d.telemetry?.(vendor, kind);
      }
    }
    const today = dayKey(now);
    for (const vendor of VENDORS) {
      if (!this.d.settings(vendor).alerts.at100) continue;
      const b = budgetToday(vendor, this.view(vendor, 0), true);
      // Of a share that was nothing to begin with there is no news.
      if (!b?.holds || b.todayEur < 0.005) continue;
      if (!(await this.d.store.markShareUsed(vendor, today))) continue;
      this.d.notify({
        title: `${BUDGETS[vendor].name} budget: today’s share is used`,
        body: `${eur(b.todayEur)} of ${eur(b.shareEur)} spent today. Bots, dreams and the brain’s own jobs on it wait until tomorrow. Tasks you start yourself still run.`,
      });
      this.d.telemetry?.(vendor, 'today');
    }
    const limited = await this.keepLimits(
      [...(claude.limits ?? []), ...(codex.limits ?? [])],
      claude.records,
      now,
    );
    // Each day has its own share of the budget, also when nothing was used since; the first pass ends "reading".
    const newDay = this.day !== dayKey(now);
    this.day = dayKey(now);
    if (changed || newDay || limited) this.d.changed();
    if (limited) this.d.planChanged?.(this.limits());
  }

  view(vendor: Vendor, monthOffset: number): BudgetView {
    const s = this.d.settings(vendor);
    const f = this.d.store.value;
    const now = this.now();
    const monthKey = dayKey(
      budgetMonth(now, s.monthStartDay, monthOffset).start,
    );
    return budgetView({
      days: f.days,
      vendor,
      settings: s,
      now,
      monthOffset,
      fired: f.alerts[`${vendor}:${monthKey}`] ?? [],
      sources: f.sources,
      scanned: f.scanned,
      label,
    });
  }

  /** What is left today of each budget that has an amount. */
  today(): BudgetToday[] {
    return VENDORS.flatMap(
      (v) => budgetToday(v, this.view(v, 0), this.day !== null) ?? [],
    );
  }

  /** Takes in what the agents said of their plans; whether that changed which limits hold. */
  private async keepLimits(
    said: PlanSaid[],
    records: BudgetRecord[],
    now: Date,
  ): Promise<boolean> {
    const had = this.d.store.value.planLimits;
    const before = this.held(had);
    await this.d.store.setPlanLimits(planLimits(had, said, records, now));
    // Refused once more is no news.
    return this.held(this.d.store.value.planLimits) !== before;
  }

  /**
   * A run on Codex ended because it is used up. Its session tells until when for a window of the plan, not for credits
   * or a spend cap: Codex is then held for a while, or until a session says that the plan has room.
   */
  async codexUsedUp(): Promise<void> {
    const at = this.now().toISOString();
    await this.passNow();
    if (planLimitOf(this.limits(), { agent: 'codex' })) return;
    const said = { agent: 'codex' as const, model: null, at };
    const until = untoldUntil(at);
    if (!(await this.keepLimits([{ ...said, until }], [], this.now()))) return;
    this.d.changed();
    this.d.planChanged?.(this.limits());
  }

  private held(limits: PlanLimit[]): string {
    return JSON.stringify(
      limits.map((l) => [l.agent, l.model, l.until]).sort(),
    );
  }

  /** Reads what was written up to now, also when a pass was already under way. */
  async passNow(): Promise<void> {
    await this.running;
    await this.pass();
  }

  /** The limits of the person's plans that hold now. */
  limits(): PlanLimit[] {
    const now = this.now().getTime();
    return this.d.store.value.planLimits.filter(
      (l) => Date.parse(l.until) > now,
    );
  }

  /**
   * The agents used on this computer in the last 30 days, each with the budgets its tasks here were paid from in the
   * last seven. Use outside tasks says that it is signed in, not what a task on it is paid from.
   */
  paidLately(): Map<AgentTool, Set<Vendor>> {
    const back = (n: number) => {
      const d = this.now();
      d.setDate(d.getDate() - n);
      return dayKey(d);
    };
    const [month, week] = [back(29), back(6)];
    const by = new Map<AgentTool, Set<Vendor>>();
    for (const [day, rows] of Object.entries(this.d.store.value.days)) {
      if (day < month) continue;
      for (const r of rows) {
        const paid = by.get(r.tool) ?? new Set<Vendor>();
        if (day >= week && r.inShellie) paid.add(vendorOf(r));
        by.set(r.tool, paid);
      }
    }
    return by;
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

/** In Shellie: a record from the usage store (tagged with its task), a Claude Code session one of the tasks' Claude tabs ran (or the usage store saw for a task), or OpenCode working inside a task's worktree. Returns a per-pass factory so the task list and session sets are built once per pass. */
export function inShellieFor(
  tasks: () => Task[],
  extraSessions?: () => Set<string>,
): () => (r: BudgetRecord) => boolean {
  return () => {
    const all = tasks();
    const tabs = new Set(all.flatMap(tabSessionIds));
    let extra: Set<string> | null = null;
    const worktrees = all.flatMap((t) =>
      taskWorkspaces(t).flatMap((w) =>
        w.worktreePath ? [w.worktreePath] : [],
      ),
    );
    return (r) => {
      if (r.taskId) return true;
      if (r.tool === 'claude-code') {
        if (tabs.has(r.sessionId)) return true;
        extra ??= extraSessions?.() ?? new Set();
        return extra.has(r.sessionId);
      }
      const cwd = r.cwd;
      return !!cwd && worktrees.some((w) => isInside(w, cwd));
    };
  };
}
