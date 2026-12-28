import path from 'node:path';
import { isAuditKey } from '../../../shared/botAudit';
import type { BotFound } from '../../../shared/botTracker';
import type { BotStore } from '../BotStore';
import type { BotJob, BotResult } from '../run/driver';
import { AuditUnreadable } from './AuditStore';

/** One look for what the Security auditor is to do, and one run of it. */
export type AuditCalls = {
  look: (o: {
    project: string;
    /** A person asked: neither the date nor "nothing changed" holds. */
    byHand: boolean;
    /** Whether this run is left alone for now: it failed, or a person stopped it. */
    skip: (itemId: number) => boolean;
  }) => Promise<BotFound | null>;
  /** Why nothing would start by hand now; null when something would. It throws when the audit cannot be read. */
  whyNot: (o: {
    project: string;
    skip: (itemId: number) => boolean;
  }) => Promise<string | null>;
  run: (job: BotJob) => Promise<BotResult>;
};

const HOUR_MS = 3_600_000;
/** How long the auditor rests after so many failures in a row; the most first. */
const RESTS = [
  { after: 5, ms: 24 * HOUR_MS },
  { after: 2, ms: HOUR_MS },
];

type Failures = { count: number; at: number };
const NONE: Failures = { count: 0, at: -Infinity };
/** What stands with the bot: why it failed, or why a person's press started nothing. */
type Note = { id: string; reason: string; isFailure: boolean };

/** What went wrong, for the person: of a file that cannot be read also where it is. */
export const auditFailure = (e: unknown): string =>
  e instanceof AuditUnreadable
    ? `Its file with findings cannot be read, so it stopped. The file is audit.json in ${path.dirname(e.file)}.`
    : e instanceof Error
      ? e.message
      : String(e);

/**
 * What the scheduler keeps of the Security auditor alone, by project: who asked for it, when it was looked for, whose
 * turn it is, and what it failed on. Its failures are kept here and not with the project's, which would hold the other
 * bots, and in the end switch them off. Whether it may run is the scheduler's.
 */
export function auditTurns(d: {
  store: Pick<BotStore, 'runs'>;
  now: () => number;
  changed: () => void;
}) {
  /** The projects a person asked for, and when, oldest first. */
  const presses = new Map<string, number>();
  const lookedAt = new Map<string, number>();
  /** The projects to look at now, whatever the time and the rest say. */
  const now = new Set<string>();
  /** When it last ran, in this session: a run that found its part gone leaves no record. */
  const ranAt = new Map<string, number>();
  const notes = new Map<string, Note>();
  /** The failures in a row of its looks, and of its runs. */
  const failures = {
    look: new Map<string, Failures>(),
    run: new Map<string, Failures>(),
  };

  const setNote = (project: string, note: Note | null) => {
    const was = notes.get(project);
    if (was?.reason === note?.reason && was?.isFailure === note?.isFailure)
      return;
    if (note) notes.set(project, note);
    else notes.delete(project);
    d.changed();
  };
  const isResting = (project: string): boolean => {
    const looks = failures.look.get(project) ?? NONE;
    const runs = failures.run.get(project) ?? NONE;
    const rest = RESTS.find((r) => looks.count + runs.count >= r.after);
    return !!rest && d.now() - Math.max(looks.at, runs.at) < rest.ms;
  };
  const lastRanAt = (project: string) =>
    Math.max(
      ranAt.get(project) ?? 0,
      Date.parse(
        d.store.runs(project).find((r) => isAuditKey(r.itemId))?.startedAt ??
          '',
      ) || 0,
    );
  /** A look, or a run, ended well. A look says nothing of what runs fail on; a run had its look. */
  const worked = (project: string, by: 'look' | 'run'): void => {
    failures.look.delete(project);
    if (by === 'run') failures.run.delete(project);
    setNote(project, null);
  };

  return {
    press(project: string): void {
      if (!presses.has(project)) presses.set(project, d.now());
    },
    isPressed: (project: string) => presses.has(project),
    unpress: (project: string) => void presses.delete(project),
    /** A copy: they go while it is walked. */
    presses: () => [...presses],

    /** The projects in the order they get their turn: the one it ran in longest ago first. */
    inTurn: (projects: string[]) =>
      [...projects].sort((a, b) => lastRanAt(a) - lastRanAt(b)),
    /** A look fetches every repository, so it is not made every minute, and not at all while the auditor rests. */
    isLookDue: (project: string, everyMs: number) =>
      now.has(project) ||
      (d.now() - (lookedAt.get(project) ?? -Infinity) >= everyMs &&
        !isResting(project)),
    looked(project: string): void {
      lookedAt.set(project, d.now());
      now.delete(project);
    },
    lookNow: (project: string) => void now.add(project),
    ran: (project: string) => void ranAt.set(project, d.now()),

    /** Why it last failed, until something ends well, or what `say` said. */
    note: (project: string) => notes.get(project) ?? null,
    failed(
      project: string,
      id: string,
      by: 'look' | 'run',
      reason: string,
    ): void {
      const { count } = failures[by].get(project) ?? NONE;
      failures[by].set(project, { count: count + 1, at: d.now() });
      setNote(project, { id, reason, isFailure: true });
    },
    /** Says why a press came to nothing, until the next look. It is no failure. */
    say: (project: string, id: string, reason: string) =>
      setNote(project, { id, reason, isFailure: false }),
    worked,
    /** The auditor is not this computer's any more. */
    forget: (project: string) => worked(project, 'run'),
  };
}
