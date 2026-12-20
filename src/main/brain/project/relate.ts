/**
 * "Work out how these repositories relate": an agent pass a person asks for on the Project view. It reads the
 * repositories' folders on this computer and writes `brain/project-relations.json`, nothing else; a person then uses
 * or dismisses each card's suggestions. The hooks check the run, put back anything else it touched and refuse a file
 * that does not fit its form.
 */
import type { BrainJob } from '../../../shared/brain';
import type { ProjectView } from '../../../shared/projectView';
import {
  RELATE_RUN_COUNT,
  RELATIONS_FILE,
  RelationsFileSchema,
  suggestsSomething,
  type RelationsFile,
  type RepositorySuggestion,
} from '../../../shared/projectRelations';
import { remoteIdentity } from '../../../shared/remoteIdentity';
import type { BrainRunView } from '../../../shared/brainRuns';
import type { TelemetryProps } from '../../../shared/telemetry';
import type { GitClient } from '../../services/GitClient';
import { withBrainGit } from '../gitMutex';
import {
  commitPaths,
  putBytes,
  readOrNull,
  restore,
  snapshot,
  touchedPaths,
  type Snapshot,
} from '../ontology/hooks';
import { absPath, JOB_OUTPUT } from '../paths';
import { relateInput, unsafeText, type RelateInput } from './relateAgent';
import { suggestionsText } from './suggestions';

type Git = Pick<GitClient, 'run'>;

const LOG = 'log.md';
/** What a relate run may produce at all: a job's output paths and its file. */
const SCOPE = [...JOB_OUTPUT, RELATIONS_FILE];
/** What the job's result says when the agent found nothing to suggest. */
export const NOTHING_SUGGESTED = 'The agent found nothing to suggest.';

/**
 * The pass's input from the Project view: every repository with facts (in the brain or proposed), by identity, with its
 * folder on this computer (null when it is not here, or its path cannot be handed to the agent) and its role now.
 */
export function relateRepositories(
  view: ProjectView,
  folders: ReadonlyMap<string, string>,
): RelateInput {
  const out: RelateInput = [];
  const seen = new Set<string>();
  for (const r of view.repositories) {
    const identity = r.facts && remoteIdentity(r.facts.address);
    if (!identity || seen.has(identity) || unsafeText(identity)) continue;
    seen.add(identity);
    const folder = folders.get(identity) ?? null;
    out.push({
      repository: identity,
      folder: folder !== null && !unsafeText(folder) ? folder : null,
      role: r.facts?.role ?? null,
    });
  }
  return out;
}

/**
 * The agent's file as Shellie keeps it: only the repositories it was given (each once), no suggestion of its own about
 * a repository it could not read, no role for one that has a role, relations only to the other repositories given (each
 * once), and a line for each repository that was not read. `at` is Shellie's clock.
 */
export function cleanSuggestions(
  file: RelationsFile,
  input: RelateInput,
  at: string,
): RelationsFile {
  const given = new Map(input.map((r) => [r.repository, r]));
  const out = new Map<string, RepositorySuggestion>();
  for (const s of file.repositories) {
    const g = given.get(s.repository);
    if (!g || out.has(s.repository)) continue;
    const read = g.folder !== null;
    const seen = new Set<string>();
    out.set(s.repository, {
      repository: s.repository,
      read,
      role: read && g.role === null ? s.role : null,
      summary: read ? s.summary : null,
      needs: read ? s.needs : [],
      relations: s.relations.filter((x) => {
        const key = `${x.relation} ${x.repository}`;
        if (
          x.repository === s.repository ||
          !given.has(x.repository) ||
          seen.has(key)
        )
          return false;
        seen.add(key);
        return true;
      }),
    });
  }
  for (const g of input)
    if (g.folder === null && !out.has(g.repository))
      out.set(g.repository, {
        repository: g.repository,
        read: false,
        role: null,
        summary: null,
        needs: [],
        relations: [],
      });
  return {
    format: 1,
    at,
    repositories: input.flatMap((g) => {
      const s = out.get(g.repository);
      return s ? [s] : [];
    }),
  };
}

/** The first problem of a file that does not fit the form, in plain words. */
function formProblem(text: string): string | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return 'it is not JSON';
  }
  const r = RelationsFileSchema.safeParse(raw);
  if (r.success) return null;
  const issue = r.error.issues[0];
  const where = issue.path.length ? ` at ${issue.path.join('.')}` : '';
  return `${issue.message}${where}`;
}

/** What the last relate pass on this brain cost here, from its run with the ledger's figures; null when there is none. */
export function lastRelateCost(
  runs: readonly BrainRunView[],
): { tokens: number; costEur: number } | null {
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i];
    if (!r.counts[RELATE_RUN_COUNT] || !r.agent || r.outcome === 'waited')
      continue;
    // A run the ledger has nothing of yet says nothing about what a pass costs.
    if (r.tokens > 0 || r.costEur > 0)
      return { tokens: r.tokens, costEur: r.costEur };
  }
  return null;
}

/**
 * The relate job's hooks. `promptFor` reads the job's input and notes the tree before the run (the prompt stays the
 * runner's); `commit` replaces the runner's commit: a run that changed anything but its file (and a log line) is
 * refused and what it touched put back; a file that does not fit its form is refused and removed; else the file,
 * cleaned, is committed with the log. `discard` puts back what a stopped or failed run wrote.
 */
export function createRelateHooks(d: {
  git: Git;
  brainDir: (brainId: string) => string;
  now?: () => Date;
}) {
  const now = d.now ?? (() => new Date());
  const before = new Map<string, { s: Snapshot; input: RelateInput }>();
  const current = new Map<string, string>();
  // job id -> what its kept file holds, for telemetry when it ends.
  const kept = new Map<string, TelemetryProps>();

  const STASH = 'Shellie: what a refused relate run wrote';

  const check = async (job: BrainJob, s: Snapshot, input: RelateInput) => {
    const touched = await touchedPaths(d.git, s);
    const off = touched.paths.find((p) => p !== RELATIONS_FILE && p !== LOG);
    if (off) {
      await restore(d.git, s, touched, new Set(), STASH);
      throw new Error(
        `The pass changed ${off}, which it may not; nothing it wrote was kept.`,
      );
    }
    const file = absPath(s.dir, RELATIONS_FILE);
    const text = (await readOrNull(file))?.toString('utf8') ?? null;
    const problem =
      text === null
        ? 'The agent wrote no suggestions; nothing was kept.'
        : touched.paths.includes(RELATIONS_FILE)
          ? (() => {
              const p = formProblem(text);
              return p
                ? `The agent's suggestions do not fit their form (${p}); nothing was kept.`
                : null;
            })()
          : 'The agent wrote no new suggestions; nothing was kept.';
    if (problem) {
      // The file is purely the agent's output: put back with no copy kept.
      await restore(d.git, s, touched, new Set([RELATIONS_FILE]), STASH);
      throw new Error(problem);
    }
    const clean = cleanSuggestions(
      RelationsFileSchema.parse(JSON.parse(text as string)),
      input,
      now().toISOString(),
    );
    const useful = clean.repositories.filter(suggestsSomething);
    if (useful.length)
      await putBytes(file, Buffer.from(suggestionsText(clean)));
    else {
      // Nothing to show: an older pass's file goes too, as this pass replaces it.
      await putBytes(file, null);
      job.result = `${job.result ?? ''}\n\n${NOTHING_SUGGESTED}`.trim();
    }
    kept.set(job.id, {
      action: 'suggested',
      repositories: input.length,
      read: input.filter((r) => r.folder !== null).length,
      suggested: useful.length,
    });
  };

  return {
    /** Reads a relate job's input and notes the tree before its run; undefined keeps the runner's prompt. */
    promptFor: async (job: BrainJob): Promise<undefined> => {
      if (job.kind !== 'relate') return undefined;
      const input = relateInput(job);
      const dir = d.brainDir(job.brainId);
      const s = await withBrainGit(dir, () => snapshot(d.git, dir, [], SCOPE));
      before.set(job.id, { s, input });
      current.set(job.brainId, job.id);
      return undefined;
    },

    /** The relate job's commit, with its checks; a throw fails the job (what it touched was put back). */
    commit: (job: BrainJob, message: string): Promise<void> => {
      const b = before.get(job.id);
      if (!b) return Promise.reject(new Error('The pass was not prepared.'));
      return withBrainGit(b.s.dir, async () => {
        try {
          await check(job, b.s, b.input);
          await commitPaths(d.git, b.s.dir, [RELATIONS_FILE, LOG], message);
        } finally {
          before.delete(job.id);
        }
      });
    },

    /** Puts back what the brain's relate run being executed wrote (it was stopped or failed); nothing otherwise. */
    discard: async (brainId: string): Promise<void> => {
      const id = current.get(brainId);
      const b = id ? before.get(id) : undefined;
      if (!id || !b) return;
      before.delete(id);
      await withBrainGit(b.s.dir, async () =>
        restore(d.git, b.s, await touchedPaths(d.git, b.s), new Set(), STASH),
      );
    },

    /** Forgets the job; for a relate job that was kept, what `brain.project` is told (counts only), else null. */
    afterJob: (job: BrainJob): TelemetryProps | null => {
      if (job.kind !== 'relate') return null;
      before.delete(job.id);
      if (current.get(job.brainId) === job.id) current.delete(job.brainId);
      const props = kept.get(job.id) ?? null;
      kept.delete(job.id);
      return job.status === 'done' ? props : null;
    },
  };
}
