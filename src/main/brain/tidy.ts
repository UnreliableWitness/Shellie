import path from 'node:path';
import { z } from 'zod';
import { findingKey, TIDY_KINDS, type BrainFinding } from '../../shared/brain';
import { readJson, writeJsonAtomic } from '../fsRetry';
import type { GitClient } from '../services/GitClient';
import { withBrainGit } from './gitMutex';

/** Tidy runs that may leave a finding standing before it is set aside (never sent to a tidy again). */
export const MAX_TIDY_ATTEMPTS = 2;
/** The findings one tidy job takes; the rest go in the next run. */
export const TIDY_BATCH = 25;

const TidyFileSchema = z.object({
  version: z.literal(1),
  /** By `findingKey`. */
  findings: z.record(
    z.string(),
    z.object({
      /** Tidy runs that had it in their input and left it standing. */
      attempts: z.number().int().nonnegative(),
      /** A person took its fix back: set aside at once. */
      takenBack: z.literal(true).optional(),
    }),
  ),
});
/**
 * brain/tidy.json: what the tidies could not fix and what a person took back, so no tidy runs on the same finding
 * again and again. Shellie's only. A finding leaves it when the finding itself is gone.
 */
export type TidyFile = z.infer<typeof TidyFileSchema>;

export const EMPTY_TIDY: TidyFile = { version: 1, findings: {} };
export const TIDY_FILE = 'brain/tidy.json';
const fileOf = (dir: string) => path.join(dir, 'brain', 'tidy.json');

/** The brain's tidy file; missing or unreadable reads as empty (nothing tried yet). */
export async function readTidy(dir: string): Promise<TidyFile> {
  const r = TidyFileSchema.safeParse(await readJson(fileOf(dir)));
  return r.success ? r.data : EMPTY_TIDY;
}

// One write at a time per brain folder.
const queues = new Map<string, Promise<unknown>>();

/** Changes the tidy file atomically, one change at a time per brain folder; a change that returns its input writes nothing. */
export function updateTidy(
  dir: string,
  change: (f: TidyFile) => TidyFile,
): Promise<TidyFile> {
  const run = (queues.get(dir) ?? Promise.resolve()).then(async () => {
    const before = await readTidy(dir);
    const changed = change(before);
    if (changed === before) return before;
    const next = TidyFileSchema.parse(changed);
    await writeJsonAtomic(fileOf(dir), next);
    return next;
  });
  queues.set(
    dir,
    run.catch(() => undefined),
  );
  return run;
}

const isSetAside = (rec: TidyFile['findings'][string] | undefined) =>
  !!rec && (rec.takenBack === true || rec.attempts >= MAX_TIDY_ATTEMPTS);

/**
 * A finding's page and detail go to the agent as the `/tidy` argument, and a page's own text is in them (a link
 * target, a header value, a file name). OpenCode's `--command` runs a backtick snippet in its argument and attaches
 * an `@path`, whatever the permissions: such a finding is never handed over, it is left as it is.
 */
const unsafe = (f: BrainFinding) => /[`@]/.test(`${f.page}\n${f.detail}`);

/**
 * The findings a tidy fixes, apart: those still to try, and those set aside (tried twice, taken back, or on a page of
 * `ways`: the ways of working, which no job may change).
 */
export function sortFindings(
  findings: BrainFinding[],
  file: TidyFile,
  ways: ReadonlySet<string> = new Set(),
): { fixable: BrainFinding[]; setAside: BrainFinding[] } {
  const fixable: BrainFinding[] = [];
  const setAside: BrainFinding[] = [];
  for (const f of findings) {
    if (!TIDY_KINDS.has(f.kind)) continue;
    (unsafe(f) || ways.has(f.page) || isSetAside(file.findings[findingKey(f)])
      ? setAside
      : fixable
    ).push(f);
  }
  return { fixable, setAside };
}

/** After a tidy that had `keys` in its input: one more attempt for each still in `standing`, the fixed ones forgotten. */
export function countAttempt(
  file: TidyFile,
  keys: string[],
  standing: ReadonlySet<string>,
): TidyFile {
  const findings = { ...file.findings };
  for (const k of keys) {
    if (standing.has(k))
      findings[k] = {
        ...findings[k],
        attempts: (findings[k]?.attempts ?? 0) + 1,
      };
    else delete findings[k];
  }
  return { version: 1, findings };
}

/** Without the findings that are gone; the same object when none is. */
export function prune(file: TidyFile, standing: ReadonlySet<string>): TidyFile {
  const kept = Object.entries(file.findings).filter(([k]) => standing.has(k));
  if (kept.length === Object.keys(file.findings).length) return file;
  return { version: 1, findings: Object.fromEntries(kept) };
}

/** A shared brain's merge: per finding the higher count, and a take back from either side. */
export function mergeTidy(ours: TidyFile, theirs: TidyFile): TidyFile {
  const findings: TidyFile['findings'] = { ...theirs.findings };
  for (const [k, o] of Object.entries(ours.findings)) {
    const t = findings[k];
    const takenBack = o.takenBack || t?.takenBack;
    findings[k] = {
      attempts: Math.max(o.attempts, t?.attempts ?? 0),
      ...(takenBack ? { takenBack: true as const } : {}),
    };
  }
  return { version: 1, findings };
}

/** Shellie's own commit of the tidy file: housekeeping, not shown in History. */
export const TIDY_RECORD_MESSAGE = 'Brain: tidy record';

/** Changes the tidy file and commits it alone, under the brain's git lock (a job's commit never sweeps it in as an outside edit). */
export function saveTidy(
  git: GitClient,
  dir: string,
  change: (f: TidyFile) => TidyFile,
): Promise<TidyFile> {
  return withBrainGit(dir, async () => {
    const next = await updateTidy(dir, change);
    // Nothing to add when the file was never written.
    await git.run(dir, ['add', '--', TIDY_FILE]).catch(() => undefined);
    const staged = await git
      .run(dir, ['diff', '--cached', '--quiet', '--', TIDY_FILE])
      .then(
        () => false,
        () => true,
      );
    if (staged)
      await git.run(dir, [
        'commit',
        '-q',
        '-m',
        TIDY_RECORD_MESSAGE,
        '--',
        TIDY_FILE,
      ]);
    return next;
  });
}
