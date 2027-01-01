import { z } from 'zod';
import type { AgentTool } from './agentTools';
import { dayKey } from './time';

export const BudgetSettingsSchema = z.object({
  /** The monthly budget in EUR; null means no budget (spend shown, no alerts). */
  monthlyEur: z.number().positive().nullable(),
  /** Day of the month the budget resets on (1-28). */
  monthStartDay: z.number().int().min(1).max(28),
  alerts: z.object({
    at80: z.boolean(),
    forecastOver: z.boolean(),
    at100: z.boolean(),
  }),
  /** Unattended work waits for tomorrow once today's share is used; left out means it does. */
  spread: z.boolean().optional(),
});
export type BudgetSettings = z.infer<typeof BudgetSettingsSchema>;
export const defaultBudgetSettings = (): BudgetSettings => ({
  monthlyEur: null,
  monthStartDay: 1,
  alerts: { at80: true, forecastOver: true, at100: true },
});

export type BudgetTool = AgentTool;

/** What the app says about one monthly budget. */
type BudgetCard = {
  name: string;
  settingsKey:
    | 'claudeBudget'
    | 'copilotBudget'
    | 'openaiBudget'
    | 'otherBudget';
  /** What counts in it, after "the spend of". */
  counts: string;
  /** What its figures are based on. */
  info: string;
};

/**
 * One card per monthly budget: a budget belongs to who sends the bill, not to the agent, because OpenCode can spend
 * from any of them.
 */
export const BUDGETS = {
  claude: {
    name: 'Claude',
    settingsKey: 'claudeBudget',
    counts: 'Claude Code and OpenCode (Anthropic)',
    info: "Estimated at Anthropic API list prices in EUR. Your company's invoice may differ. Claude models through GitHub Copilot count in the Copilot budget.",
  },
  copilot: {
    name: 'Copilot',
    settingsKey: 'copilotBudget',
    counts:
      'Copilot CLI and OpenCode (GitHub Copilot), Claude models used through Copilot included,',
    info: "Estimated at GitHub Copilot list prices in EUR. Credits included with your seat aren't subtracted.",
  },
  openai: {
    name: 'OpenAI',
    settingsKey: 'openaiBudget',
    counts: 'Codex and OpenCode (OpenAI)',
    info: "Estimated at OpenAI API list prices in EUR. Your company's invoice may differ. OpenAI models through GitHub Copilot count in the Copilot budget.",
  },
  other: {
    name: 'Other',
    settingsKey: 'otherBudget',
    counts: 'OpenCode through every other provider',
    info: 'Estimated at list prices in EUR, or at the prices you set yourself. A model without a price is not in the total.',
  },
} as const satisfies Record<string, BudgetCard>;

/** Which budget a request counts against. */
export type Vendor = keyof typeof BUDGETS;
export const VENDORS = Object.keys(BUDGETS) as readonly Vendor[];

type Paid = { tool: BudgetTool; provider: string };

/** The budget a request is in: each is in exactly one. */
export function vendorOf(r: Paid): Vendor {
  if (r.tool === 'claude-code') return 'claude';
  if (r.tool === 'copilot-cli') return 'copilot';
  if (r.provider === 'anthropic') return 'claude';
  if (r.provider === 'github-copilot') return 'copilot';
  if (r.provider === 'openai') return 'openai';
  return 'other';
}

/** The vendor as it is written to files and sent to the cost server. */
export type StoredVendor = 'claude' | 'copilot' | null;

/**
 * Null for the budgets that came later (2026-12-26): an older Shellie cannot read a file that names them, and a
 * changed record would be sent to the cost server again. Read a budget with `vendorOf`, never from this.
 */
export function storedVendorOf(r: Paid): StoredVendor {
  const v = vendorOf(r);
  return v === 'claude' || v === 'copilot' ? v : null;
}

export type BudgetTokens = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
};

/** One AI request in the budget's local store, before rollup. */
export type BudgetRecord = BudgetTokens & {
  id: string;
  tool: BudgetTool;
  sessionId: string;
  model: string;
  provider: string;
  at: string;
  cwd: string | null;
  fast: boolean;
  /** The Shellie task the request belongs to, when known (Copilot CLI, PR summaries). */
  taskId?: string;
  /** OpenCode: the session that spawned this one, when it is a subagent's session. */
  parentSessionId?: string;
  /** OpenCode: the subagent's agent name, on a child session's requests. */
  agentLabel?: string;
  /** OpenCode: the reasoning Shellie added to `outputTokens`; left out when OpenCode had it in there, or had none. */
  reasoningTokens?: number;
};

/** One rollup row: a day x tool x model x provider x vendor x inShellie x fast. */
export type BudgetRow = BudgetTokens & {
  tool: BudgetTool;
  model: string;
  provider: string;
  /** As stored; the budget it counts against is `vendorOf`. */
  vendor: StoredVendor;
  inShellie: boolean;
  requests: number;
  fast: boolean;
  costEur: number | null;
};

/** A budget month: start inclusive, end exclusive, days as local 'YYYY-MM-DD' keys. */
type BudgetMonth = { start: Date; end: Date; days: string[] };

/** The alert thresholds the budget band can raise. */
export type AlertKind = 'at80' | 'forecastOver' | 'at100';

export { dayKey };

/** The budget month containing `now` (or `offset` months from it), starting on `startDay`. */
export function budgetMonth(
  now: Date,
  startDay: number,
  offset = 0,
): BudgetMonth {
  const before = now.getDate() < startDay ? -1 : 0;
  const start = new Date(
    now.getFullYear(),
    now.getMonth() + before + offset,
    startDay,
  );
  const end = new Date(start.getFullYear(), start.getMonth() + 1, startDay);
  const days: string[] = [];
  for (const d = new Date(start); d < end; d.setDate(d.getDate() + 1)) {
    days.push(dayKey(d));
  }
  return { start, end, days };
}

/**
 * Whether a request that is read again says more than the copy that was kept. What it says more only by its reasoning
 * does not count: Shellie left that out until 2026-12-23, and what was kept then stays as it is.
 */
export const saysMore = (r: BudgetRecord, kept: BudgetTokens): boolean =>
  tokensOf(r) - (r.reasoningTokens ?? 0) > tokensOf(kept);

/** All five token kinds added together. */
export const tokensOf = (t: BudgetTokens): number =>
  t.inputTokens +
  t.outputTokens +
  t.cacheReadTokens +
  t.cacheWrite5mTokens +
  t.cacheWrite1hTokens;

/**
 * What a brain's daily limit counts: all but the text that was read again from the cache. Every step of an agent reads
 * the whole conversation again, at about a tenth of the price, and that alone was most of a brain's day.
 */
export const newTokensOf = (t: BudgetTokens): number =>
  tokensOf(t) - t.cacheReadTokens;
