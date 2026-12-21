/**
 * "Work out how these repositories relate": an agent pass a person asks for on the Project view. The agent only reads
 * (the brain, and the repositories' folders on this computer) and answers with its suggestions as JSON; Shellie's own
 * code checks them and writes `brain/project-relations.json`, committed at once with its own subject. A person then
 * uses or dismisses each card's suggestions. The agent has reading tools only. A run that changed what a job may write
 * in the brain is put back and its answer refused; in a repository folder (the person's own) a change during the pass is
 * only detected and refuses the answer, never put back: it may be the person's own work.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { BrainJob } from '../../../shared/brain';
import type { BrainRunView } from '../../../shared/brainRuns';
import { NEED_RANGE, NEED_TOOL } from '../../../shared/projectPages';
import {
  BRAIN_CHANGED,
  FOLDER_CHANGED,
  HIDDEN_CHARS,
  looksLikeCommand,
  MAX_REASON,
  MAX_SUMMARY,
  NO_ANSWER,
  RELATE_RUN_COUNT,
  RELATIONS_FILE,
  RelationsFileSchema,
  secretSentence,
  suggestsSomething,
  type RelationsFile,
  type RepositorySuggestion,
} from '../../../shared/projectRelations';
import type { ProjectView } from '../../../shared/projectView';
import type { TelemetryProps } from '../../../shared/telemetry';
import type { GitClient } from '../../services/GitClient';
import { mapLimit } from '../../async';
import { opencodeConfigFiles, opencodeRulePatterns } from '../ask';
import { withBrainGit } from '../gitMutex';
import type { JobRights } from '../jobs';
import {
  commitPaths,
  putBytes,
  restore,
  snapshot,
  touchedPaths,
  type Snapshot,
} from '../ontology/hooks';
import { absPath, JOB_OUTPUT } from '../paths';
import { findSecrets } from '../secrets';
import {
  RELATE_TOOLS,
  relateClaudeFlags,
  relateClaudeSettings,
  relateInput,
  relateOpencodePermission,
  unsafeText,
  type RelateInput,
} from './relateAgent';
import { suggestionsText } from './suggestions';

type Git = Pick<GitClient, 'run'>;

/** What the job's result says when the agent found nothing to suggest. */
export const NOTHING_SUGGESTED = 'The agent found nothing to suggest.';
const STASH = 'Shellie: what a refused relate run wrote';
/** What a relate run could write in the brain at all, as for other jobs: their output paths and the suggestions. */
const BRAIN_SCOPE = [...JOB_OUTPUT, RELATIONS_FILE];

/**
 * The pass's input from the Project view: every repository with facts (in the brain or proposed), by identity, with its
 * folder on this computer (null when it is not here, or its path cannot be handed to the agent) and its role now.
 */
export function relateRepositories(
  view: ProjectView,
  folders: ReadonlyMap<string, string>,
  /** Identities the person left out of the brain on this computer: never read, never suggested for. */
  leftOut: ReadonlySet<string> = new Set(),
): RelateInput {
  const out: RelateInput = [];
  const seen = new Set<string>();
  for (const r of view.repositories) {
    const { identity } = r;
    if (!identity || seen.has(identity) || unsafeText(identity)) continue;
    // A proposal left out is not read; a page in the brain is, whatever this computer chose before it was saved.
    if (r.state === 'proposed' && leftOut.has(identity)) continue;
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

/** The JSON object the answer ends with: its last ```json block, else the whole answer; null when neither parses. */
export function answerJson(result: string | null): unknown {
  const text = (result ?? '').trim();
  const blocks = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)\n```/g)];
  for (const candidate of [blocks.at(-1)?.[1], text]) {
    if (candidate === undefined) continue;
    try {
      return JSON.parse(candidate) as unknown;
    } catch {
      // Try the next.
    }
  }
  return null;
}

/** A string as one line of plain text: hidden characters out, whitespace runs one space, at most `max` characters. */
const plain = (v: unknown, max: number): unknown =>
  typeof v === 'string'
    ? v
        .replace(new RegExp(HIDDEN_CHARS.source, 'gu'), ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
    : v;
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
const list = (v: unknown, max: number): unknown[] =>
  Array.isArray(v) ? v.slice(0, max) : [];
/** `{value, reason}` with both made plain; anything else as it is (the schema judges it). */
const choice = (v: unknown, max: number): unknown => {
  const o = obj(v);
  return o
    ? { value: plain(o.value, max), reason: plain(o.reason, MAX_REASON) }
    : v;
};

/**
 * The agent's answer made safe to judge: only the form's known keys (a key the agent made up is left out, never
 * judged or named); every text one plain line, capped in length; lists capped in count; a need that is not a tool
 * name and a version range (or reads like a command) left out. The schema then judges the shape.
 */
export function plainAnswer(raw: unknown): unknown {
  const top = obj(raw);
  if (!top) return raw;
  return {
    format: top.format,
    repositories: list(top.repositories, 100).map((r) => {
      const e = obj(r);
      if (!e) return r;
      return {
        repository: e.repository,
        read: e.read,
        role: choice(e.role ?? null, 20),
        summary: choice(e.summary ?? null, MAX_SUMMARY),
        needs: list(e.needs, 20)
          .map((n) => {
            const o = obj(n);
            return o
              ? {
                  tool: plain(o.tool, 40),
                  range: plain(o.range, 40),
                  reason: plain(o.reason, MAX_REASON),
                }
              : n;
          })
          .filter((n) => {
            const o = obj(n);
            return (
              !!o &&
              typeof o.tool === 'string' &&
              typeof o.range === 'string' &&
              NEED_TOOL.test(o.tool) &&
              NEED_RANGE.test(o.range) &&
              !looksLikeCommand(o.range)
            );
          }),
        relations: list(e.relations, 40).map((x) => {
          const o = obj(x);
          return o
            ? {
                relation: o.relation,
                repository: o.repository,
                reason: plain(o.reason, MAX_REASON),
              }
            : x;
        }),
      };
    }),
  };
}

/** Every text of the suggestions a person reads: reasons, lines, needs. */
const textsOf = (f: RelationsFile): string[] =>
  f.repositories.flatMap((r) => [
    ...(r.role ? [r.role.reason] : []),
    ...(r.summary ? [r.summary.value, r.summary.reason] : []),
    ...r.needs.flatMap((n) => [n.tool, n.range, n.reason]),
    ...r.relations.map((x) => x.reason),
  ]);

/** The kind of secret the suggestions hold (`findSecrets`), never the value; null when they hold none. */
export function secretIn(f: RelationsFile): string | null {
  for (const t of textsOf(f)) {
    const hit = findSecrets(t)[0];
    if (hit) return hit.kind;
  }
  return null;
}

/** Where a repository folder's git settings file is, found through git (a linked worktree's `.git` is a file); null when git cannot say. */
async function configPathOf(git: Git, dir: string): Promise<string | null> {
  try {
    const rel = (
      await git.run(dir, [
        '--no-optional-locks',
        'rev-parse',
        '--git-path',
        'config',
      ])
    ).trim();
    return path.resolve(dir, rel);
  } catch {
    return null;
  }
}

/**
 * A repository folder's fingerprint: git's status of its tracked files (porcelain v2, submodules included) and a hash
 * of git's settings file at `config` (`configPathOf`, found once before the pass). No file's content is read, nothing
 * is written (`--no-optional-locks`), and it never throws: a part that cannot be read is a constant marker.
 */
async function fingerprint(
  git: Git,
  dir: string,
  config: string | null,
): Promise<string> {
  const h = createHash('sha256');
  const part = async (label: string, read: () => Promise<string>) => {
    let v: string;
    try {
      v = await read();
    } catch {
      v = '\0unreadable';
    }
    h.update(`\0${label}\0`).update(v);
  };
  await part('status', () =>
    git.run(dir, [
      '--no-optional-locks',
      'status',
      '--porcelain=v2',
      '--untracked-files=no',
      '--ignore-submodules=none',
    ]),
  );
  await part('config', async () => {
    if (config === null) throw new Error('no settings file');
    const bytes = await fs.readFile(config);
    return createHash('sha256').update(bytes).digest('hex');
  });
  return h.digest('hex');
}

/** How many repository folders are fingerprinted at once: each is a git process, and Windows starts them slowly. */
const FINGERPRINTS_AT_ONCE = 8;

/** A repository folder before the pass: its fingerprint and where its git settings file is. */
type FolderState = { dir: string; print: string; config: string | null };

/** The tree before a relate run: the brain's (what a job may write) and each folder it was given. */
type Before = {
  brain: Snapshot;
  folders: FolderState[];
  input: RelateInput;
  rights: JobRights;
};

/**
 * The relate job's hooks. `promptFor` reads the job's input, notes the brain's whole tree and each repository folder's
 * state, and prepares the run's rights (`rights`: reading only); the prompt stays the runner's. `commit` replaces the
 * runner's commit: a run that changed any file is put back and refused; the answer's JSON is made plain, judged by the
 * form, refused when it holds a secret, cleaned, and written and committed by Shellie. `discard` puts back what a stopped
 * or failed run wrote.
 */
export function createRelateHooks(d: {
  git: Git;
  brainDir: (brainId: string) => string;
  now?: () => Date;
  /** The OpenCode configs whose rule patterns a run's rules name (`opencodeConfigFiles`); tests give none. */
  opencodeConfigs?: (brainDir: string) => string[];
}) {
  const now = d.now ?? (() => new Date());
  const configs = d.opencodeConfigs ?? ((dir) => opencodeConfigFiles(dir));
  const before = new Map<string, Before>();
  const current = new Map<string, string>();
  // job id -> what its kept file holds, for telemetry when it ends.
  const kept = new Map<string, TelemetryProps>();

  /**
   * Puts back what the run changed of what a job may write in the brain (as the other jobs' guards do: a person's
   * change elsewhere, or a git setting Shellie's sync wrote meanwhile, is left alone). True when it changed anything.
   */
  const putBack = async (b: Before): Promise<boolean> => {
    const touched = await touchedPaths(d.git, b.brain);
    if (touched.paths.length)
      await restore(d.git, b.brain, touched, new Set(), STASH);
    return touched.paths.length > 0;
  };

  /** Whether any repository folder changed during the pass: detected only, never put back. */
  const folderChanged = async (b: Before): Promise<boolean> => {
    let changed = false;
    // Several at once; once one differs, no other is read.
    await mapLimit(b.folders, FINGERPRINTS_AT_ONCE, async (f) => {
      if (changed) return;
      if ((await fingerprint(d.git, f.dir, f.config)) !== f.print)
        changed = true;
    });
    return changed;
  };

  const keep = async (job: BrainJob, b: Before, message: string) => {
    if (await putBack(b)) throw new Error(BRAIN_CHANGED);
    if (await folderChanged(b)) throw new Error(FOLDER_CHANGED);
    // The whole answer is checked first: nothing of an answer that holds a secret is read further, kept or shown.
    const inAnswer = findSecrets(job.result ?? '')[0];
    if (inAnswer) throw new Error(secretSentence(inAnswer.kind));
    const raw = answerJson(job.result);
    if (raw === null) throw new Error(NO_ANSWER);
    const parsed = RelationsFileSchema.safeParse({
      ...(plainAnswer(raw) as object),
      // The pass is named by Shellie's clock, never the agent's.
      at: now().toISOString(),
    });
    // Never the schema's message or a key path: they may repeat what the agent wrote.
    if (!parsed.success) throw new Error(NO_ANSWER);
    const clean = cleanSuggestions(parsed.data, b.input, parsed.data.at);
    const secret = secretIn(clean);
    if (secret) throw new Error(secretSentence(secret));
    const file = absPath(b.brain.dir, RELATIONS_FILE);
    const useful = clean.repositories.filter(suggestsSomething);
    if (useful.length)
      await putBytes(file, Buffer.from(suggestionsText(clean)));
    else {
      // Nothing to show: an older pass's file goes too, as this pass replaces it.
      await putBytes(file, null);
      job.result = NOTHING_SUGGESTED;
    }
    await commitPaths(d.git, b.brain.dir, [RELATIONS_FILE], message);
    // The answer may quote what the agent read: it is not kept beyond the checked file.
    if (useful.length)
      job.result = `Suggestions for ${useful.length} ${useful.length === 1 ? 'repository' : 'repositories'}.`;
    kept.set(job.id, {
      action: 'suggested',
      repositories: b.input.length,
      read: b.input.filter((r) => r.folder !== null).length,
      suggested: useful.length,
    });
  };

  return {
    /** Reads a relate job's input, notes the trees before its run and prepares its rights; undefined keeps the prompt. */
    promptFor: async (job: BrainJob): Promise<undefined> => {
      if (job.kind !== 'relate') return undefined;
      const input = relateInput(job);
      const dir = d.brainDir(job.brainId);
      const own = await opencodeRulePatterns(configs(dir));
      const brain = await withBrainGit(dir, () =>
        snapshot(d.git, dir, [], BRAIN_SCOPE),
      );
      const folders: FolderState[] = await mapLimit(
        input.flatMap((r) => (r.folder ? [r.folder] : [])),
        FINGERPRINTS_AT_ONCE,
        async (dir) => {
          const config = await configPathOf(d.git, dir);
          return { dir, config, print: await fingerprint(d.git, dir, config) };
        },
      );
      before.set(job.id, {
        brain,
        folders,
        input,
        rights: {
          claudeTools: RELATE_TOOLS,
          claudeFlags: relateClaudeFlags(input),
          claudeSettings: relateClaudeSettings(input),
          // The owner's call (2026-12-21): the pass reads files and sums them up, Haiku does that well and cheaply.
          claudeModel: 'haiku',
          opencodePermission: relateOpencodePermission(input, own),
        },
      });
      current.set(job.brainId, job.id);
      return undefined;
    },

    /** The rights of a prepared relate job: reading only. Undefined for any other job. */
    rights: (job: BrainJob): JobRights | undefined =>
      job.kind === 'relate' ? before.get(job.id)?.rights : undefined,

    /** The relate job's commit, with its checks; a throw fails the job (what the run changed was put back). */
    commit: (job: BrainJob, message: string): Promise<void> => {
      const b = before.get(job.id);
      if (!b) return Promise.reject(new Error('The pass was not prepared.'));
      return withBrainGit(b.brain.dir, async () => {
        try {
          await keep(job, b, message);
        } catch (e) {
          // A refused answer may quote what the agent read: it is not kept.
          job.result = null;
          throw e;
        } finally {
          before.delete(job.id);
        }
      });
    },

    /** Puts back what the brain's relate run being executed changed (it was stopped or failed); nothing otherwise. */
    discard: async (brainId: string): Promise<void> => {
      const id = current.get(brainId);
      const b = id ? before.get(id) : undefined;
      if (!id || !b) return;
      before.delete(id);
      await withBrainGit(b.brain.dir, () => putBack(b));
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
