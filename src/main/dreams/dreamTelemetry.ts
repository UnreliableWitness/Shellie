/**
 * The dream events (spec section 9, `docs/telemetry.md`): enums, counts and booleans only. No model, repo, branch,
 * file name, path, title or any text of a dream ever goes in them.
 */

import { botAgentOf } from '../../shared/agentModel';
import type {
  DreamingSettings,
  DreamJournalEntry,
  DreamResult,
} from '../../shared/dreams';
import type { TelemetryProps } from '../../shared/telemetry';
import type { DreamOutcome } from './DreamRunner';
import type { DreamMode } from './material';
import { TO_BRAIN } from './toBrain';

/** Sends one event; main passes the telemetry client's `event`. */
export type DreamEvent = (name: string, props: TelemetryProps) => void;

/** `dream.enabled`: the agent it dreams on and how many repos dream. */
export function enabledProps(
  s: DreamingSettings,
  model: string | null,
): TelemetryProps {
  return {
    agent: botAgentOf(model),
    repos: Object.values(s.repos).filter((r) => r.on).length,
  };
}

/** What a dream read, for `dream.run`: what it may change and how many of its tasks had merged code. */
export type RunMaterial = { mode: DreamMode; withCode: number };

/**
 * `dream.run`: the outcome as the journal words it (an interruption by the limit is `limit`), its duration, the
 * proposals it left, the ideas its own check removed, the mode and the tasks with code (a dream that read nothing:
 * `repo-only`, none). `entry` is the journal line the runner wrote for it, when
 * there is one (a dream that found no material writes none).
 */
export function runProps(
  out: DreamOutcome,
  entry: DreamJournalEntry | null,
  ms: number,
  material: RunMaterial = { mode: 'repo-only', withCode: 0 },
): TelemetryProps {
  const outcome =
    entry?.outcome ??
    (out.outcome === 'interrupted' && out.why === 'limit'
      ? 'limit'
      : out.outcome);
  return {
    outcome,
    ms: Math.max(0, Math.round(ms)),
    proposals:
      out.outcome === 'proposed'
        ? out.result.proposals.length
        : (entry?.proposals ?? 0),
    droppedByCheck:
      out.outcome === 'proposed'
        ? out.result.removedByCheck
        : (entry?.removedByCheck ?? 0),
    mode: material.mode,
    withCode: material.withCode,
  };
}

/** `dream.result`: the repo's side as counts, and the brain's proposals (all, and the ones not dropped). */
export function resultProps(
  r: DreamResult,
  kept: number,
  dropped: number,
  outcome: string,
): TelemetryProps {
  const brain = r.proposals.filter((p) => p.target === 'brain');
  return {
    kept,
    dropped,
    outcome,
    brainProposals: brain.length,
    brainKept: brain.filter((p) => !p.dropped).length,
  };
}

export type ToBrainOutcome = 'added' | 'busy' | 'gone' | 'failed' | 'secret';

/** The outcome of an Add to the brain that was refused, from the fixed phrase of its refusal. */
export function toBrainOutcome(message: string): ToBrainOutcome {
  if (message === TO_BRAIN.busy) return 'busy';
  if (message === TO_BRAIN.gone) return 'gone';
  if (message === TO_BRAIN.secret) return 'secret';
  return 'failed';
}

/** `dream.to_brain`: what Add to the brain did, as counts and one outcome. */
export function toBrainProps(
  outcome: ToBrainOutcome,
  n: { added: number; skipped: number; conflicts: number } = {
    added: 0,
    skipped: 0,
    conflicts: 0,
  },
): TelemetryProps {
  return { ...n, outcome };
}

/** Never lets telemetry fail a dream or a handler. */
export function sendSafely(
  event: DreamEvent | undefined,
  name: string,
  props: TelemetryProps,
): void {
  try {
    event?.(name, props);
  } catch {
    // telemetry must never break dreaming
  }
}
