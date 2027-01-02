import { z } from 'zod';
import type { AgentTool } from './agentTools';
import { BudgetSettingsSchema, defaultBudgetSettings } from './budget';
import { defaultEditorPrefs, EditorPrefsSchema } from './editors';
import { AGENT_IDS } from './agents';
import { AgentModelsSchema, MAX_TASK_STEPS, TaskStepSchema } from './taskOrder';
import { defaultTerminals, DefaultTerminalsSchema } from './terminals';
import { PR_SUMMARY_MODELS } from './prDraft';
import { DEFAULT_LOOK, LOOKS } from './look';
import { THEMES } from './theme';
import { defaultDreamingAll, DreamingAllSchema } from './dreams';
import { BotsAllSchema, defaultBotsAll } from './bots';
import { WorkHoursSchema } from './time';

export type UsageTool = AgentTool;

/** One AI request as captured from telemetry, before pricing. */
export type UsageEvent = {
  id: string;
  taskId: string;
  tool: UsageTool;
  sessionId: string;
  model: string;
  at: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  fast: boolean;
  /** Set on Shellie's own `claude -p` run for the PR description. */
  source?: 'pr-summary' | 'brain';
  /** The subagent that made the request (Claude Code's `query_source`, OpenCode's agent); absent on the main thread. */
  agent?: string;
  /** OpenCode: the session that spawned this (subagent) session. */
  parentSessionId?: string;
  /** The reasoning effort, when the tool reports one (Claude Code). */
  effort?: string;
};

export type RateSnapshot = {
  inputPerM: number;
  cachedInputPerM: number;
  cacheWritePerM: number;
  outputPerM: number;
};

export type UsageRecord = UsageEvent & {
  costUsd: number | null;
  rateId: string | null;
  rate: RateSnapshot | null;
};

const RateSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  match: z.array(z.string().min(1)).min(1),
  minInputTokens: z.number().int().min(0),
  fast: z.boolean(),
  inputPerM: z.number().min(0),
  cachedInputPerM: z.number().min(0),
  cacheWritePerM: z.number().min(0),
  /** 1-hour cache write price; absent means the 5-minute price applies. */
  cacheWrite1hPerM: z.number().min(0).optional(),
  outputPerM: z.number().min(0),
});
export type Rate = z.infer<typeof RateSchema>;

/** A price the person set for a model without an official rate (USD per million tokens). */
const OwnPriceSchema = z.object({
  model: z.string().min(1),
  inputPerM: z.number().min(0),
  outputPerM: z.number().min(0),
  cachedInputPerM: z.number().min(0),
  cacheWritePerM: z.number().min(0),
  cacheWrite1hPerM: z.number().min(0).optional(),
});
export type OwnPrice = z.infer<typeof OwnPriceSchema>;

/** A model the ledger holds requests of without a price (AI and cost › Prices). */
export type UnpricedModel = {
  model: string;
  tool: string;
  requests: number;
  /** The official rate of the same family, for "Same as …"; null without one. */
  like?: Rate | null;
};

/** Built-in exchange rate used for every EUR amount, so all teammates on the same Shellie version write identical numbers. Changes only with an app update. */
export const OFFICIAL_USD_TO_EUR = 0.92;

/** What Home offers once, when it is of use. */
export const OFFER_IDS = ['colleague', 'dreaming', 'triage'] as const;
export type OfferId = (typeof OFFER_IDS)[number];

const OnboardingSchema = z.object({
  dismissedAt: z.string().nullable().default(null),
  agentsCheckedAt: z.string().nullable().default(null),
  tracker: z.literal('none').nullable().default(null),
  /** `none`: the brain was skipped in a version that had that. Read by nothing since a project always gets one. */
  brain: z.enum(['none']).nullable().default(null),
  /** Set on the first start of the version with the first-run page, so its migration for existing installs runs once. */
  migrated: z.boolean().default(false),
  /** Home's setup line dismissed, one key per set of failing needed checks (their ids sorted and joined). */
  setupDismissed: z.array(z.string()).default([]),
  /** The project (its connection's id) whose Set up was not finished: the app opens on it again. */
  settingUp: z.string().optional(),
  /** The projects whose Set up was left half way: their Home and My work lead back to it. */
  setUpLeft: z.array(z.string()).optional(),
});

export const AppSettingsSchema = z.object({
  version: z.literal(1),
  receiverPort: z.number().int().min(1024).max(65535),
  /** Legacy: the time write-back to Azure DevOps is gone; the boot migration only removes this from the settings file. */
  writeTimeToAdo: z.boolean().optional(),
  /** Minutes without input before a terminal stops counting as active. */
  idleMinutes: z.number().int().min(1).max(60).default(5),
  workHours: WorkHoursSchema.default({
    start: '09:00',
    end: '17:00',
    days: [1, 2, 3, 4, 5],
  }),
  showSplash: z.boolean().default(true),
  /** Notify when an agent finishes its turn (blocked agents always notify). */
  notifyOnDone: z.boolean().default(true),
  /** The model of the headless Claude Code run that writes a PR description when the task's tab cannot be asked; Sonnet when unset. */
  prSummaryModel: z.enum(PR_SUMMARY_MODELS).optional(),
  /** False: Finish does not draft by itself what a customer reads about the task on an invoice. */
  invoiceDrafts: z.boolean().optional(),
  /**
   * Say what there is to read in a brain: Home's Reading band, the dot on a brain in the nav, "Before you start" on
   * a task and the notice when a build brings something. The reading list itself stays.
   */
  readingNudges: z.boolean().default(true),
  /** Offer sharing a brain through a Teams folder. Off until it was tried on more computers; then this goes away. */
  teamsSharing: z.boolean().default(false),
  /** Light or dark look; `system` follows the OS appearance (sets nativeTheme.themeSource). */
  theme: z.enum(THEMES).default('system'),
  /** The colours and shapes on screen, in either theme. One a newer Shellie wrote reads as the default. */
  look: z.enum(LOOKS).default(DEFAULT_LOOK).catch(DEFAULT_LOOK),
  /** The developer's monthly Claude budget (Home's Claude budget band). */
  claudeBudget: BudgetSettingsSchema.default(defaultBudgetSettings()),
  /** The developer's monthly Copilot budget (Copilot CLI and OpenCode through GitHub Copilot). */
  copilotBudget: BudgetSettingsSchema.default(defaultBudgetSettings()),
  /** The developer's monthly OpenAI budget. */
  openaiBudget: BudgetSettingsSchema.default(defaultBudgetSettings()),
  /** The developer's monthly budget for every other provider. */
  otherBudget: BudgetSettingsSchema.default(defaultBudgetSettings()),
  /** Each new task goes to the agent whose budget has the most left today, not only when the own one has nothing. */
  shareTasks: z.boolean().default(false),
  /** The agents and models a new task may start on, in the person's order; absent: Shellie picks who takes over. */
  taskOrder: z
    .array(TaskStepSchema)
    .max(MAX_TASK_STEPS)
    .optional()
    .catch(undefined),
  /** The model of an agent outside that order, for when a person picks it at Start. */
  agentModels: AgentModelsSchema.optional().catch(undefined),
  /** The agents that were seen on this computer: one that is not in it is new, and said once. */
  agentsKnown: z.array(z.enum(AGENT_IDS)).optional().catch(undefined),
  /** Budgets a person let unattended work pass: the first day of the period it holds for. */
  budgetGoOn: z
    .object({
      claude: z.string().optional(),
      copilot: z.string().optional(),
      openai: z.string().optional(),
      other: z.string().optional(),
    })
    .optional(),
  /** Prices for models without an official rate, and the dollar-to-euro rate (AI and cost › Prices). */
  prices: z
    .object({
      own: z.array(OwnPriceSchema).default([]),
      usdToEur: z.number().positive().default(OFFICIAL_USD_TO_EUR),
    })
    .default({ own: [], usdToEur: OFFICIAL_USD_TO_EUR }),
  /** Send anonymous usage and error data (see docs/telemetry.md). */
  sendTelemetry: z.boolean().default(true),
  /** What a quit does with running terminals: ask, keep them running in the terminal host, or stop them. */
  terminalsOnQuit: z.enum(['ask', 'keep', 'stop']).default('ask'),
  /** Which editor Open in editor uses, globally and per repo. */
  editor: EditorPrefsSchema.default(defaultEditorPrefs()),
  /** The agent and the shell a new task opens (Settings > Coding agents). One agent: `oneAgent` sees to it on load. */
  defaultTerminals: DefaultTerminalsSchema.default(defaultTerminals()),
  /** Secrets: how long a task stays on Production before Shellie puts it back on Development. */
  secrets: z
    .object({
      productionMinutes: z.number().int().min(5).max(480).default(60),
    })
    .default({ productionMinutes: 60 }),
  /** First-run state: dismissed Get started, the one-time agent pre-tick, a chosen "no tracker". */
  onboarding: OnboardingSchema.default({
    dismissedAt: null,
    agentsCheckedAt: null,
    tracker: null,
    brain: null,
    migrated: false,
    setupDismissed: [],
  }),
  /** The offers on Home a person answered, with either button: each comes once. */
  offersAnswered: z.array(z.enum(OFFER_IDS)).optional().catch(undefined),
  /** The projects (connection ids) whose offer of a brain was answered: that one comes once per project. */
  brainOfferAnswered: z.array(z.string()).optional().catch(undefined),
  /** Repositories (ids) whose `.shellie.yml` the person keeps: Needs you does not ask to move it again. */
  keepShellieYml: z.array(z.string()).optional(),
  /** The version whose What's new card on Home was dismissed (or a fresh install's first version); unset before #126. */
  whatsNewSeen: z.string().nullable().optional(),
  /** Auto-update (packaged Windows builds). No UI yet: set false in settings.json to turn it off. */
  autoUpdate: z.boolean().optional(),
  /** The "Dreams can now update the brain" line was shown until the dream setup was opened. */
  dreamBrainNoticeSeen: z.boolean().optional(),
  /**
   * Dreams: idle-time skill and rule proposals from past agent sessions. A block that does not parse (hand-edited, an
   * old shape) loads as dreaming off, and the rest of the file still loads. Writers validate it first
   * (`dream:save`), since a bad block written here would also become dreaming off without an error.
   */
  dreaming: DreamingAllSchema.default(defaultDreamingAll()).catch(() =>
    defaultDreamingAll(),
  ),
  /**
   * Bots, per project: whether this computer runs them, on which model and limit, and what the person accepted.
   * Written only through `SettingsStore.updateBots`. A block that does not parse loads as bots off.
   */
  bots: BotsAllSchema.catch(() => defaultBotsAll()),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;
/** What a quit does with the terminals still running. */
export type TerminalsOnQuit = AppSettings['terminalsOnQuit'];
/** The required fields; every other setting takes its schema default. */
export const defaultSettings = (): AppSettings =>
  AppSettingsSchema.parse({ version: 1, receiverPort: 4319 });

export type SessionSummary = {
  sessionId: string;
  tool: UsageTool;
  startedAt: string;
  lastAt: string;
  models: string[];
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number; // priced part only
  unpricedRequests: number;
  billable: boolean;
};

type ToolTotals = { costUsd: number; sessions: number; tokens: number };

/** One billable, priced request from the last 6 hours, for the usage timeline. */
export type RecentPoint = { at: string; tool: UsageTool; costEur: number };

/** Billable usage of one model (by readable label) through one tool, for the Usage tab's ring. */
export type ModelTotals = {
  tool: UsageTool;
  /** The first raw model id seen, such as `claude-sonnet-5-5`. */
  model: string;
  /** The rate table's readable name, such as "Claude Sonnet 5.5", else the normalized id. */
  label: string;
  costEur: number;
  tokens: number;
  requests: number;
  unpricedRequests: number;
};

export type TaskUsage = {
  taskId: string;
  sessions: SessionSummary[];
  billable: { costUsd: number; costEur: number; tokens: number };
  byTool: Record<UsageTool, ToolTotals & { costEur: number }>;
  unpricedRequests: number;
  usdToEur: number;
  recent: RecentPoint[];
  /** Billable sessions per model, most expensive first. */
  byModel: ModelTotals[];
  /** Billable sessions as trees of their subagents, oldest first; absent from older main processes. */
  lineage?: UsageNode[];
};

/** One node of the Usage tab's lineage: a session (root) or a subagent. Totals include the children. */
export type UsageNode = {
  id: string;
  /** The subagent's name; empty on a session root (the main thread). */
  label: string;
  tool: UsageTool;
  /** The model of most of the node's own requests, and its readable name. */
  model: string;
  modelLabel: string;
  /** The effort of the node's own requests, when the tool reports one. */
  effort: string | null;
  parentId: string | null;
  startedAt: string;
  costUsd: number;
  costEur: number;
  tokens: number;
  requests: number;
  unpricedRequests: number;
  children: UsageNode[];
};

export type ReceiverStatus = {
  listening: boolean;
  port: number;
  error: string | null;
  copilot: { records: number; unreadable: number };
};

/** The row of the port usage comes in on, in Settings. */
export const USAGE_PORT_SECTION = 'user-cost-port';

/** What to say while AI usage is not captured. */
export const captureOffText = (error: string | null | undefined): string =>
  `AI usage capture is off: ${error ?? 'the usage receiver is not running'}. Pick another port in Settings › This computer.`;
