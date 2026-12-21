import path from 'node:path';
import { z } from 'zod';
import { BRAIN_JOB_REASONS } from '../../shared/brainJobReason';
import {
  BrainFindingSchema,
  CONFLICT_KINDS,
  conflictIdOf,
  conflictOf,
  SettleDecisionSchema,
  type BrainConflictRow,
  type BrainConflicts,
  type BrainFinding,
  type ConflictKind,
} from '../../shared/brain';
import { readJson, writeJsonAtomic } from '../fsRetry';
import type { GitClient } from '../services/GitClient';
import { withBrainGit } from './gitMutex';

const ConflictsFileSchema = z.object({
  version: z.literal(1),
  conflicts: z.record(
    z.string(),
    z.object({
      /** A conflict a dream raised: kept here, since a lint replaces `state.findings`. Lint's finding of the same id wins. */
      raised: z
        .object({
          finding: BrainFindingSchema,
          by: z.literal('dream'),
          at: z.string(),
        })
        .optional(),
      parked: z.object({ question: z.string(), at: z.string() }).optional(),
      /** Someone's reply, added as a source: the conflict is open again and its settle reads it. */
      answered: z
        .object({ path: z.string(), text: z.string(), at: z.string() })
        .optional(),
      settled: z
        .object({
          at: z.string(),
          status: z.enum(['pending', 'done', 'failed']),
          decision: SettleDecisionSchema,
          page: z.string().nullable(),
          /** Words for a Shellie that does not read `failure` (older ones); newer ones word `failure` themselves. */
          error: z.string().nullable(),
          /**
           * Why a failed settle failed: the kind and the agent, never a sentence, since colleagues read this file on
           * their own computers. `by` is the install that ran it: only there do the words say "this computer".
           */
          failure: z
            .object({
              reason: z.enum(BRAIN_JOB_REASONS),
              agent: z.enum(['claude', 'opencode']),
              failedIn: z.enum(['start', 'agent', 'output']).optional(),
              by: z.string().optional(),
            })
            .optional()
            .catch(undefined),
        })
        .optional(),
    }),
  ),
});
/** brain/conflicts.json: what the person did with each conflict (parked, or settled with the whole decision). Shellie's only. */
export type ConflictsFile = z.infer<typeof ConflictsFileSchema>;

export const EMPTY_CONFLICTS: ConflictsFile = { version: 1, conflicts: {} };

/** Settles shown in the list for this long. */
const SETTLED_DAYS = 30;

const CONFLICTS_FILE = 'brain/conflicts.json';
const fileOf = (dir: string) => path.join(dir, 'brain', 'conflicts.json');

/** The brain's conflicts file; missing or unreadable reads as empty (nothing parked or settled). */
export async function readConflicts(dir: string): Promise<ConflictsFile> {
  const r = ConflictsFileSchema.safeParse(await readJson(fileOf(dir)));
  return r.success ? r.data : EMPTY_CONFLICTS;
}

// One write at a time per brain folder: a park and a settle at once must both land.
const queues = new Map<string, Promise<unknown>>();

/** Changes the conflicts file atomically, one change at a time per brain folder. */
export function updateConflicts(
  dir: string,
  change: (f: ConflictsFile) => ConflictsFile,
): Promise<ConflictsFile> {
  const run = (queues.get(dir) ?? Promise.resolve()).then(async () => {
    const next = ConflictsFileSchema.parse(change(await readConflicts(dir)));
    await writeJsonAtomic(fileOf(dir), next);
    return next;
  });
  queues.set(
    dir,
    run.catch(() => undefined),
  );
  return run;
}

/**
 * Lint's contradictions and scope changes against what the person did: open ones (newest first), parked ones,
 * the settles of the last 30 days, and the answer sources of settles not done yet. A settled conflict stays hidden
 * unless lint marked it `reopens`.
 */
export function listConflicts(
  findings: BrainFinding[],
  file: ConflictsFile,
  now: Date,
  /** This install's id: a settle failure another install ran is worded as such. */
  here?: string,
): BrainConflicts {
  const open: BrainConflicts['open'] = [];
  const parked: BrainConflicts['parked'] = [];
  const seen = new Set<string>();
  // A raised conflict is one more finding, unless lint has a finding of the same id: that one wins.
  const inState = new Set(findings.map(conflictIdOf));
  const raised = Object.values(file.conflicts).flatMap((r) =>
    r.raised && !inState.has(conflictIdOf(r.raised.finding))
      ? [r.raised.finding]
      : [],
  );
  const byDream = new Set(raised);
  const byNewest = [...findings, ...raised].sort((a, b) =>
    b.at.localeCompare(a.at),
  );
  for (const f of byNewest) {
    if (!CONFLICT_KINDS.has(f.kind)) continue;
    const id = conflictIdOf(f);
    if (seen.has(id)) continue;
    seen.add(id);
    const conflict = conflictOf(f);
    const rec = file.conflicts[id];
    const row: BrainConflictRow = {
      id,
      kind: f.kind as ConflictKind,
      page: f.page,
      detail: f.detail,
      at: f.at,
      conflict,
      answer: rec?.answered
        ? { path: rec.answered.path, text: rec.answered.text }
        : null,
      ...(byDream.has(f) ? { by: 'dream' as const } : {}),
    };
    if (rec?.settled && !conflict?.reopens) continue;
    if (rec?.parked)
      parked.push({
        ...row,
        question: rec.parked.question,
        parkedAt: rec.parked.at,
      });
    else open.push(row);
  }
  const since = now.getTime() - SETTLED_DAYS * 86_400_000;
  const settledRecs = Object.entries(file.conflicts)
    .flatMap(([id, r]) => (r.settled ? [{ id, s: r.settled }] : []))
    .sort((a, b) => b.s.at.localeCompare(a.s.at));
  return {
    open,
    parked,
    settled: settledRecs
      // A settle not done yet stays listed however old, with its Retry.
      .filter(({ s }) => s.status !== 'done' || Date.parse(s.at) >= since)
      .map(({ id, s }) => ({
        id,
        question: s.decision.question,
        choice: s.decision.choice,
        text: s.decision.text,
        at: s.at,
        status: s.status,
        page: s.page,
        error: s.error,
        ...(s.failure
          ? {
              failure: {
                reason: s.failure.reason,
                agent: s.failure.agent,
                ...(s.failure.failedIn ? { failedIn: s.failure.failedIn } : {}),
                elsewhere:
                  !!s.failure.by && here !== undefined && s.failure.by !== here,
              },
            }
          : {}),
      })),
    answers: [
      ...Object.values(file.conflicts).flatMap((r) =>
        r.answered && !r.settled ? [r.answered.path] : [],
      ),
      ...settledRecs.flatMap(({ s }) =>
        s.status !== 'done' && s.decision.answer ? [s.decision.answer] : [],
      ),
    ],
  };
}

/**
 * The change that records the conflicts a dream raised: only findings of kind `contradiction` or `scope-change` with a
 * whole `conflict`; the others are left out.
 */
export const raised =
  (findings: BrainFinding[], at: string) =>
  (f: ConflictsFile): ConflictsFile => {
    const conflicts = { ...f.conflicts };
    for (const finding of findings) {
      if (!CONFLICT_KINDS.has(finding.kind) || !conflictOf(finding)) continue;
      const id = conflictIdOf(finding);
      conflicts[id] = {
        ...conflicts[id],
        raised: { finding, by: 'dream', at },
      };
    }
    return { ...f, conflicts };
  };

/** Records the conflicts a dream raised (kind `contradiction` or `scope-change`, each with its `conflict`), one commit. */
export async function raiseConflicts(
  git: GitClient,
  dir: string,
  findings: BrainFinding[],
  message: string,
): Promise<void> {
  await saveConflicts(
    git,
    dir,
    raised(findings, new Date().toISOString()),
    message,
  );
}

/** Changes the conflicts file and commits it alone, under the brain's git lock, as `message`. */
export function saveConflicts(
  git: GitClient,
  dir: string,
  change: (f: ConflictsFile) => ConflictsFile,
  message: string,
): Promise<ConflictsFile> {
  return withBrainGit(dir, async () => {
    const next = await updateConflicts(dir, change);
    await git.run(dir, ['add', '--', CONFLICTS_FILE]);
    // Nothing staged (the same record written again): no commit.
    const staged = await git
      .run(dir, ['diff', '--cached', '--quiet', '--', CONFLICTS_FILE])
      .then(
        () => false,
        () => true,
      );
    if (staged)
      await git.run(dir, ['commit', '-q', '-m', message, '--', CONFLICTS_FILE]);
    return next;
  });
}
