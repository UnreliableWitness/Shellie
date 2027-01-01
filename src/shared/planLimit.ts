/**
 * The limit of a person's own plan with Anthropic or OpenAI (5 hours, a week, one model), as Claude Code and Codex
 * write it down. It has nothing to do with the budgets a person sets: it can be reached while those have room.
 */

import { z } from 'zod';
import type { BudgetRecord, Vendor } from './budget';
import { CLAUDE_TASK_MODELS, stepLabel } from './taskOrder';

export const PlanLimitSchema = z.object({
  agent: z.enum(['claude', 'codex']),
  /** The one model it is for (`fable`); null: the whole plan. */
  model: z.string().nullable(),
  /** When it was said, and when it resets (ISO). */
  at: z.string(),
  until: z.string(),
});
export type PlanLimit = z.infer<typeof PlanLimitSchema>;

/** What an agent wrote of its plan at one moment. `until` null: it has room. */
export type PlanSaid = Omit<PlanLimit, 'until'> & { until: string | null };

/** The budget an agent with such a limit is paid from. */
export const PLAN_VENDOR: Record<PlanLimit['agent'], Vendor> = {
  claude: 'claude',
  codex: 'openai',
};

/** How long an agent is left alone when it is used up and nothing says until when. */
export const UNTOLD_MS = 30 * 60_000;
/** Such a limit, said at this moment. */
export const untoldUntil = (at: string): string =>
  new Date(Date.parse(at) + UNTOLD_MS).toISOString();

/** An answer this long after a limit was said means that it is over; one sooner had begun before it. */
const GRACE_MS = 2 * 60_000;

/** The model of a limit in the name of a whole model: `fable` in `claude-fable-5-2`, `claude-code:fable`. */
const isModel = (limit: PlanLimit, model: string | null): boolean =>
  limit.model === null ||
  (model !== null && model.toLowerCase().includes(limit.model));

/** The limits that still hold, after what the agents wrote since. */
export function planLimits(
  before: readonly PlanLimit[],
  said: readonly PlanSaid[],
  records: readonly Pick<BudgetRecord, 'tool' | 'model' | 'at'>[],
  now: Date,
): PlanLimit[] {
  const by = new Map<string, PlanSaid>(
    before.map((l) => [`${l.agent} ${l.model ?? ''}`, l]),
  );
  for (const s of said) {
    const key = `${s.agent} ${s.model ?? ''}`;
    const old = by.get(key);
    if (old && Date.parse(s.at) < Date.parse(old.at)) continue;
    // Claude Code names the limit it met: a week's can still hold behind one of five hours.
    const longer =
      s.agent === 'claude' &&
      s.until !== null &&
      old?.until &&
      Date.parse(old.until) > Date.parse(s.until);
    by.set(key, longer ? { ...s, until: old.until } : s);
  }
  return [...by.values()].filter((l): l is PlanLimit => {
    if (l.until === null || Date.parse(l.until) <= now.getTime()) return false;
    if (l.agent !== 'claude') return true;
    // Claude Code says when it is refused, not when it is let through again (another account, a bigger plan).
    const over = Date.parse(l.at) + GRACE_MS;
    return !records.some(
      (r) =>
        r.tool === 'claude-code' &&
        Date.parse(r.at) > over &&
        isModel(l as PlanLimit, r.model),
    );
  });
}

/** The limit that stops this agent, with this model; the one that lasts longest of several. */
export function planLimitOf(
  limits: readonly PlanLimit[] | undefined,
  { agent, model }: { agent: string; model?: string | null },
): PlanLimit | null {
  return (
    (limits ?? [])
      .filter((l) => l.agent === agent && isModel(l, model ?? null))
      .sort((a, b) => Date.parse(b.until) - Date.parse(a.until))[0] ?? null
  );
}

/** "19:40", "Mon 03:00", "Mon 21 Dec". */
export function untilWords(until: string, now: Date = new Date()): string {
  const d = new Date(until);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  const day = d.toLocaleDateString('en-GB', { weekday: 'short' });
  return d.getTime() - now.getTime() < 6 * 86_400_000
    ? `${day} ${time}`
    : `${day} ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
}

/** On a card or a row: "At its plan's limit until 19:40". */
export const atLimitWords = (l: PlanLimit): string =>
  `At its plan’s limit until ${untilWords(l.until)}`;
/** Whose limit it is, in a sentence: "Claude Code", "Claude Code · Fable". */
export const planLimitName = (l: Pick<PlanLimit, 'agent' | 'model'>): string =>
  stepLabel(l);

/** The model named in Claude Code's own sentence ("You've hit your Fable limit"), or in the kind of limit. */
export const claudeLimitModel = (
  kind: string,
  sentence: string,
): string | null => {
  const named = /hit your ([a-z]+) limit/i.exec(sentence)?.[1]?.toLowerCase();
  const kinds = /^seven_day_([a-z]+)$/.exec(kind)?.[1];
  return (
    CLAUDE_TASK_MODELS.find((m) => m === named) ??
    CLAUDE_TASK_MODELS.find((m) => m === kinds) ??
    null
  );
};
