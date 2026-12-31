/**
 * One dream, end to end (spec sections 3 to 5): a hidden worktree on a new local `dream/<date>-<n>` branch, a propose
 * run and a check run of the brain's agent in it, the model rule after each, and Shellie's own commits of what passed. With the
 * repo's brain, a second worktree of the brain on a branch of the same name, whose `wiki/` the dream may change.
 * Runs unattended: every outcome but `proposed` removes what the dream made (never anything else).
 *
 * Session text (run output, the report), paths and git's own errors never go into a failure reason or the journal:
 * reasons are short fixed phrases.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  DreamEvidence,
  DreamJournalEntry,
  DreamProposal,
  DreamWay,
  DreamResult,
  DreamSighting,
} from '../../shared/dreams';
import { isBrainKind, linkNotes } from '../../shared/dreams';
import { slugify } from '../../shared/naming';
import { findSecrets } from '../secrets/findSecrets';
import type { Platform } from '../platform/Platform';
import { PageSettingsUnread } from '../services/effectiveConfig';
import { GitError, type GitClient } from '../services/GitClient';
import { GIT_TOUCHED, isOwnWorktree } from '../services/gitFiles';
import { changedLinks, removeLinks } from '../services/links';
import type { runWithInput } from '../agents/run';
import type { DreamStore } from './DreamStore';
import {
  addBrainWorktree,
  addedLines,
  brainCommitSubject,
  changedPaths,
  COMMIT_BODY,
  commitFiles,
  commitSubject,
  dreamDate,
  nextDreamId,
  removeDream,
  sameSnapshot,
  snapshot,
  unattendedConfig,
  brainGitConfig,
  writeChangesDiff,
  type DreamMade,
  openFolders,
  runIn,
} from './dreamGit';
import {
  dreamCall,
  DreamFailed,
  taskRef,
  type DreamCallDeps,
} from './dreamRun';
import {
  pickMaterial,
  readMaterialCode,
  sessionCount,
  writeMaterial,
  type DreamMode,
  type Material,
  type PickOptions,
  type TaskSessions,
} from './material';
import { filesAt, waysForRules, writeRuleWays, type RuleWay } from './ruleWays';
import type { TaskCode, TaskMerge } from './taskCode';
import { cleanQuote, commitWho, quoteWho } from './evidence';
import { checkPrompt, proposePrompt } from './prompts';
import {
  citesNote,
  conflictText,
  groupProposals,
  readReport,
  splitAllowed,
  type DreamReport,
} from './report';

const DREAM_RUN_TIMEOUT_MS = 30 * 60_000;
/** How often the day's limit is checked during a run. */
const LIMIT_CHECK_MS = 30_000;

/** The reasons a dream fails for (besides those of a run, `runReason`). */
const REASON = {
  sessions: 'The sessions could not be read',
  taken: 'A dream of that name already exists',
  worktree: 'git could not create the worktree',
  brainWorktree: 'git could not create the brain worktree',
  target: 'the target branch was not found',
  changes: 'git could not read the changes',
  brainChanges: 'git could not read the brain changes',
  undo: 'git could not undo a change',
  commit: 'git could not commit',
  remove: 'git could not remove the dream',
  report: 'The dream left no readable report',
  checkEdited: 'The check run changed files',
  saved: 'The dream could not be saved',
  other: 'Shellie could not finish the dream',
};

export type DreamOutcome =
  | { outcome: 'proposed'; result: DreamResult }
  /** `note`: what it says of links. */
  | { outcome: 'nothing'; note?: string }
  | { outcome: 'interrupted'; why: 'stopped' | 'limit' | 'suspend' }
  | { outcome: 'wrong-model'; answered: string[] }
  | { outcome: 'failed'; reason: string };

export type DreamRunnerDeps = {
  git: GitClient;
  platform: Pick<Platform, 'opencodeCommand' | 'claudeCommand'>;
  /** What a Claude Code run used (`DreamCallDeps`). */
  onUsed?: DreamCallDeps['onUsed'];
  claudeBase?: string;
  /**
   * Runs a command with stdin. It MUST kill the process when `signal` aborts (`runWithInput` does; the production
   * helper is made to). The runner still waits at most `RUN_GRACE_MS` for a stopped run before removing its folders.
   */
  run: typeof runWithInput;
  store: DreamStore;
  dreamsDir: string;
  /** The repo's tasks with their sessions, and with the brain where they merged, as `o` picks the material. */
  sessionsOf: (repoId: string, o: PickOptions) => Promise<TaskSessions[]>;
  /** The commits, stat and diff of a merge (`readCode`), read for the picked tasks only. */
  readCode: (
    repoPath: string,
    config: string[],
    merge: TaskMerge,
  ) => Promise<TaskCode>;
  /** The models of every assistant message of the session and its child sessions. */
  sessionModels: (sessionId: string) => string[] | Promise<string[]>;
  /** Tokens of the OpenCode sessions of dreams between the two times (ms). */
  dreamTokens: (since: number, until: number) => number | Promise<number>;
  /** The repo's PR target branch (`main`), as its tasks branch from it. */
  baseBranch: (repo: DreamRepoArg) => Promise<string>;
  now: () => number;
  /** Polled every 30 s during a dream; true stops it with `why: 'limit'`. */
  overLimit: () => boolean | Promise<boolean>;
  /** The folders a dream of the repo may change as the settings say now; asked again when a run ends. */
  folders: (repoId: string) => string[];
  /**
   * The brain a dream of the repo may also change: null when the repo's brain tick is off, its project has no brain,
   * the brain is archived, or its skills are newer than this Shellie knows.
   */
  brainOf: (repoId: string) => { id: string; dir: string; name: string } | null;
  /** The ways a person pinned in the brain of the repo's project, whether or not a dream may change that brain. */
  pinnedWays: (repoId: string) => Promise<RuleWay[]>;
  /** How the repo's material is picked now (`pickMaterial`). */
  pickOptions: (repoId: string) => PickOptions;
};

type DreamRepoArg = { id: string; path: string; name: string };
/** `project` is the connection id of the repo's project: the dream's sessions carry it in their title. */
type DreamOptions = {
  model: string;
  folders: string[];
  signal: AbortSignal;
  project: string;
  /** A person asked for it now. */
  asked?: boolean;
  /** Told what the dream read, once picked (for its telemetry). */
  onMaterial?: (m: { mode: DreamMode; withCode: number }) => void;
};
type Running = {
  repoId: string;
  /** The connection id of the project the dream is for. */
  project: string;
  startedAt: number;
  /** A person started it: it may use all of the day's limit. */
  asked?: boolean;
  step: 'reading' | 'checking';
};
type Why = 'stopped' | 'limit' | 'suspend';

/** Ends a dream early with this outcome. */
class Ended extends Error {
  constructor(readonly outcome: DreamOutcome) {
    super(outcome.outcome);
  }
}

/** What one dream holds while it runs. */
type Dream = {
  repo: DreamRepoArg;
  project: string;
  model: string;
  folders: string[];
  material: Material;
  startedAt: number;
  stop: AbortController;
  id: string;
  branch: string;
  worktree: string;
  dataDir: string;
  /** What this dream made, and so may remove. */
  made: DreamMade;
  /** The brain the dream also changes; null without one. */
  brain: { id: string; dir: string; name: string } | null;
  /** The brain's worktree, once made. */
  brainWorktree: string;
  /** The first dream of the repo's brain, reading past work again (`brainSince`). */
  catchUp: boolean;
  sightings: DreamReport['sightings'];
  removedByCheck: number;
  /** What its Claude Code runs said they used. */
  tokens: number;
};

/** Runs `fn`; any failure but an ending becomes `reason`. */
async function step<T>(reason: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Ended || e instanceof DreamFailed) throw e;
    throw new DreamFailed(reason);
  }
}

export class DreamRunner {
  private current: Running | null = null;

  constructor(private readonly deps: DreamRunnerDeps) {}

  running(): Running | null {
    return this.current && { ...this.current };
  }

  /** Runs one dream for the repo. Never throws; cleans up on every outcome but 'proposed'. */
  async dream(repo: DreamRepoArg, o: DreamOptions): Promise<DreamOutcome> {
    // One at a time: a second call is refused, not a dream; it touches nothing.
    if (this.current)
      return { outcome: 'failed', reason: 'A dream is already running' };
    const startedAt = this.deps.now();
    this.current = {
      repoId: repo.id,
      project: o.project,
      startedAt,
      asked: o.asked,
      step: 'reading',
    };
    try {
      return await this.dreamOnce(repo, o, startedAt);
    } finally {
      this.current = null;
    }
  }

  private async dreamOnce(
    repo: DreamRepoArg,
    o: DreamOptions,
    startedAt: number,
  ): Promise<DreamOutcome> {
    const d = this.deps;
    const m: Dream = {
      repo,
      project: o.project,
      model: o.model,
      folders: o.folders,
      material: { tasks: [], marks: {}, mode: 'repo-only', mergedMarks: {} },
      startedAt,
      stop: new AbortController(),
      id: `${dreamDate(startedAt)}-0`,
      branch: '',
      worktree: '',
      dataDir: '',
      made: { dir: null, worktree: null, branch: null, brain: null },
      brain: null,
      brainWorktree: '',
      catchUp: false,
      sightings: [],
      removedByCheck: 0,
      tokens: 0,
    };
    try {
      const o = d.pickOptions(repo.id);
      m.brain = o.brain ? d.brainOf(repo.id) : null;
      m.catchUp = m.brain !== null && o.catchUp;
      const pick = {
        merged: o.merged,
        brain: m.brain !== null,
        catchUp: m.catchUp,
        ...(o.max === undefined ? {} : { max: o.max }),
      };
      m.material = pickMaterial(
        await d.sessionsOf(repo.id, pick),
        d.store.repo(repo.id).covered,
        pick,
      );
    } catch {
      return this.settle(m, { outcome: 'failed', reason: REASON.sessions });
    }
    o.onMaterial?.({
      mode: m.material.mode,
      withCode: m.material.tasks.filter((t) => t.merge !== null).length,
    });
    if (m.material.tasks.length === 0) return { outcome: 'nothing' };

    const stop = m.stop;
    const onAbort = () =>
      stop.abort(o.signal.reason === 'suspend' ? 'suspend' : 'stopped');
    if (o.signal.aborted) onAbort();
    o.signal.addEventListener('abort', onAbort, { once: true });
    let looking = false;
    let ended = false;
    const look = async () => {
      if (looking) return;
      looking = true;
      try {
        if ((await d.overLimit()) && !ended) stop.abort('limit');
      } catch {
        // a failed usage read is checked again next time
      } finally {
        looking = false;
      }
    };
    const poll = setInterval(() => void look(), LIMIT_CHECK_MS);
    let outcome: DreamOutcome;
    try {
      outcome = await this.attempt(m);
    } catch (e) {
      outcome =
        e instanceof Ended
          ? e.outcome
          : {
              outcome: 'failed',
              reason: e instanceof DreamFailed ? e.reason : REASON.other,
            };
    } finally {
      ended = true;
      clearInterval(poll);
      o.signal.removeEventListener('abort', onAbort);
    }
    return this.settle(m, outcome);
  }

  private async attempt(m: Dream): Promise<DreamOutcome> {
    const d = this.deps;
    const { git } = d;
    const repoPath = m.repo.path;
    this.checkStop(m);

    // Settings that cannot be read are the reason as they are: never a dream from another branch.
    const target = await d.baseBranch(m.repo).catch((e: unknown) => {
      throw e instanceof PageSettingsUnread ? new DreamFailed(e.message) : e;
    });
    const fetched = await git
      .fetch(repoPath, `origin/${target}`, { unattended: true })
      .then(
        () => true,
        () => false,
      );
    const remoteRef = `refs/remotes/origin/${target}`;
    const baseSha = await step(REASON.target, async () => {
      const ref =
        fetched && (await git.commitExists(repoPath, remoteRef))
          ? remoteRef
          : (await git.branchExists(repoPath, target))
            ? `refs/heads/${target}`
            : remoteRef;
      const sha = await git.resolveBase(repoPath, {
        baseRef: ref,
        baseSha: ref,
      });
      if (!sha) throw new DreamFailed(REASON.target);
      return sha;
    });
    this.checkStop(m);
    // Before anything is made or asked of a model: a folder that is a link is a small file in the worktree.
    const { open, linked } = await step(REASON.target, () =>
      openFolders(
        runIn(
          git,
          repoPath,
          unattendedConfig(path.join(d.dreamsDir, '.no-hooks')),
        ),
        baseSha,
        m.folders,
      ),
    );
    if (m.material.mode !== 'brain-only' && open.length === 0)
      throw new DreamFailed(
        linkNotes({ linkedFolders: linked }).join(' ') || REASON.other,
      );
    m.folders = open;
    /** An end without a result still says what it met. */
    const nothing = (
      links: NonNullable<DreamResult['links']>,
    ): DreamOutcome => {
      const note = linkNotes({
        links,
        linkedFolders: m.material.mode === 'brain-only' ? [] : linked,
      }).join(' ');
      return { outcome: 'nothing', ...(note ? { note } : {}) };
    };

    const repoDir = path.join(d.dreamsDir, m.repo.id);
    // Nor an id the journal names: a stopped or discarded dream leaves no branch or folder, but keeps its line.
    const journaled = new Set(
      d.store
        .journal()
        .filter((e) => e.repoId === m.repo.id)
        .map((e) => e.dreamId),
    );
    m.id = await nextDreamId(
      git,
      repoPath,
      repoDir,
      m.startedAt,
      journaled,
      m.brain?.dir ?? null,
    );
    const dir = path.join(repoDir, m.id);
    m.branch = `dream/${m.id}`;
    // A folder or branch that is there already is not this dream's: it fails and leaves them alone.
    await fs.mkdir(repoDir, { recursive: true });
    await fs.mkdir(dir).catch(() => {
      throw new DreamFailed(REASON.taken);
    });
    m.made.dir = dir;
    const hooks = path.join(dir, 'hooks');
    await fs.mkdir(hooks);
    await fs.mkdir(path.join(dir, 'data'));
    const config = unattendedConfig(hooks);
    if (await git.branchExists(repoPath, m.branch))
      throw new DreamFailed(REASON.taken);
    const worktree = path.join(dir, 'wt');
    try {
      await git.worktreeAdd(repoPath, {
        branch: m.branch,
        path: worktree,
        baseRef: baseSha,
        config,
      });
    } catch (e) {
      // Not there a moment ago: unless git says it is someone else's now, a half-made branch is this dream's.
      const taken = e instanceof GitError && /already exists/i.test(e.stderr);
      if (!taken) m.made = { ...m.made, branch: m.branch, worktree };
      throw new DreamFailed(taken ? REASON.taken : REASON.worktree);
    }
    m.worktree = await fs.realpath(worktree);
    m.made = { ...m.made, branch: m.branch, worktree: m.worktree };
    m.dataDir = await fs.realpath(path.join(dir, 'data'));
    const brainBase = m.brain
      ? await this.addBrain(m, dir, brainGitConfig(config))
      : '';
    // Picked before the run: the pages the dream writes cite it; Shellie writes it on Add to the brain.
    const note = `sources/${dreamDate(m.startedAt)}-dream-${slugify(m.repo.name)}-${m.id}.md`;
    const brainPrompt = m.brain
      ? { dir: m.brainWorktree, note, name: m.brain.name }
      : null;
    // Only the picked tasks' code is read, with the dream's own empty hooks.
    await readMaterialCode(m.material, (merge) =>
      d.readCode(repoPath, config, merge),
    );
    await writeMaterial(m.dataDir, m.material, d.store.repo(m.repo.id));
    // A brain that cannot be read gives no ways: then no new rule is made this time.
    const ways =
      m.material.mode === 'brain-only'
        ? []
        : await waysForRules(git, {
            worktree: m.worktree,
            folders: m.folders,
            ways: await d.pinnedWays(m.repo.id).catch(() => []),
            state: d.store.repo(m.repo.id),
            config,
          });
    await writeRuleWays(m.dataDir, ways, new Date(m.startedAt).toISOString());
    const brainConfig = brainGitConfig(config);
    // The links its runs made, by worktree: removed before git looks at it.
    const made = new Map<string, Set<string>>();
    const changesOf = (worktree: string, reason: string, c = config) =>
      step(reason, async () => {
        const links = made.get(worktree) ?? new Set();
        for (const l of await removeLinks(worktree)) links.add(l);
        made.set(worktree, links);
        const paths = await changedPaths(git, worktree, c);
        return { paths, snap: await snapshot(worktree, paths) };
      });
    const changes = () => changesOf(m.worktree, REASON.changes);
    const brainChanges = () =>
      m.brain
        ? changesOf(m.brainWorktree, REASON.brainChanges, brainConfig)
        : Promise.resolve(null);
    const prompt = {
      dataDir: m.dataDir,
      folders: m.folders,
      mode: m.material.mode,
      brain: brainPrompt,
      ways: ways.length > 0,
    };

    await this.run(m, 'propose', proposePrompt(prompt));
    const proposed = await this.report(m);
    m.sightings = proposed.sightings;
    if (proposed.proposals.length === 0) return nothing([]);
    const before = await changes();
    const brainBefore = await brainChanges();
    // What the propose run changed, for the check run: the worktree already holds it, the sources as they were are
    // the diff's old side. In the data folder, outside the worktree, so the read-only comparison does not count it.
    await step(REASON.changes, () =>
      writeChangesDiff(git, m.worktree, {
        base: baseSha,
        file: path.join(m.dataDir, 'changes.diff'),
        index: path.join(dir, 'changes.index'),
        config,
        paths: before.paths,
      }),
    );
    // The same for the brain, against the brain as it was when the dream began.
    if (brainBefore)
      await step(REASON.brainChanges, () =>
        writeChangesDiff(git, m.brainWorktree, {
          base: brainBase,
          file: path.join(m.dataDir, 'brain-changes.diff'),
          index: path.join(dir, 'brain-changes.index'),
          config: brainConfig,
          paths: brainBefore.paths,
        }),
      );

    if (this.current) this.current.step = 'checking';
    await this.run(m, 'check', checkPrompt(prompt));
    const checked = await this.report(m);
    this.checkStop(m);
    const after = await changes();
    const brainAfter = await brainChanges();
    if (
      !sameSnapshot(before.snap, after.snap) ||
      (brainBefore &&
        brainAfter &&
        !sameSnapshot(brainBefore.snap, brainAfter.snap))
    )
      throw new DreamFailed(REASON.checkEdited);

    // Allowed at the start and still at the end: a folder the owner removed during the run is not kept. A dream for
    // the brain only changes no file of the repo.
    const now = new Set(d.folders(m.repo.id));
    // A link is never a dream's to move: put back wherever it is, with what was put in its place.
    const moved = await step(REASON.changes, () =>
      changedLinks(
        runIn(git, m.worktree, config),
        [...(made.get(m.worktree) ?? [])],
        baseSha,
        after.paths,
      ),
    );
    const brainMoved = await step(REASON.brainChanges, async () =>
      brainAfter
        ? changedLinks(
            runIn(git, m.brainWorktree, brainConfig),
            [...(made.get(m.brainWorktree) ?? [])],
            brainBase,
            brainAfter.paths,
          )
        : { links: [], paths: [] },
    );
    const links = [
      ...moved.links,
      ...brainMoved.links.map((l) => ({ ...l, brain: true })),
    ];
    const others = (paths: string[], links: { paths: string[] }) =>
      paths.filter((p) => !links.paths.includes(p));
    const { allowed, outside } = splitAllowed(
      others(after.paths, moved),
      m.material.mode === 'brain-only'
        ? []
        : m.folders.filter((f) => now.has(f)),
    );
    // In the brain only pages: Shellie alone writes its sources, index, log and settings.
    const brainSplit = splitAllowed(
      others(brainAfter?.paths ?? [], brainMoved),
      ['wiki'],
    );
    // Who said each quote, from the task's own turns, decided before the cap and the merge: a proposal without a
    // quote of the developer counts as failed, so it takes no place and joins no kept group.
    type Quoted = DreamReport['proposals'][number]['evidence'][number];
    // Each quote is looked up once: the search reads the task's whole transcript.
    const found = new Map<Quoted, DreamEvidence>();
    const evidence = (e: Quoted): DreamEvidence => {
      let v = found.get(e);
      if (!v) {
        const ref = taskRef(e.task, m.material.tasks);
        const t = m.material.tasks.find((x) => x.taskId === ref.taskId);
        // A commit is checked as a quote is: it must be one the task's code file lists.
        const commit = e.commit && t ? commitWho(e.commit, t) : null;
        const who = t ? quoteWho(e.quote, t.sessions) : 'unknown';
        // A developer's quote stays one, with the commit beside it; otherwise a verified commit stands for the item.
        v =
          commit && who !== 'you'
            ? { ...ref, date: e.date, quote: '', who: 'commit', commit }
            : {
                ...ref,
                date: e.date,
                // The words looked for: no digest label or quotation marks in what the screen shows.
                quote: cleanQuote(e.quote) || e.quote,
                who,
                ...(commit ? { commit } : {}),
              };
        found.set(e, v);
      }
      return v;
    };
    // A page that holds what looks like a secret is never committed to the brain: its proposals fail.
    const listed = new Set(
      checked.proposals
        .filter((p) => isBrainKind(p.kind))
        .flatMap((p) => p.files),
    );
    const secret = new Set<string>();
    for (const f of brainSplit.allowed)
      if (
        listed.has(f) &&
        findSecrets(
          await addedLines(git, m.brainWorktree, {
            base: brainBase,
            file: f,
            config: brainConfig,
          }),
        ).length > 0
      )
        secret.add(f);
    // So does a page that does not cite the dream note: every page a dream writes or changes names it in its sources.
    const uncited = new Set<string>();
    for (const f of brainSplit.allowed) {
      if (!listed.has(f) || !f.endsWith('.md')) continue;
      const text = await fs
        .readFile(path.join(m.brainWorktree, f), 'utf8')
        .catch(() => null);
      // A page the dream removed cites nothing.
      if (text !== null && !citesNote(f, text, note)) uncited.add(f);
    }
    // The way a rule was made from: one the dream was given, and that each file it adds names.
    const wayOf = (page: string | undefined): DreamWay | undefined => {
      const w = page && ways.find((x) => x.page === page);
      return w
        ? {
            page: w.page,
            title: w.title,
            ...(w.changed ? { changed: w.changed } : {}),
            ...(w.against ? { chosen: w.against.map((a) => a.rule) } : {}),
          }
        : undefined;
    };
    const changedFiles = new Set(allowed);
    const repoFiles = [
      ...new Set(
        checked.proposals
          .filter((p) => !isBrainKind(p.kind))
          .flatMap((p) => p.files)
          .filter((f) => changedFiles.has(f)),
      ),
    ];
    const had = await step(REASON.changes, () =>
      filesAt(git, m.worktree, baseSha, repoFiles, config),
    );
    const text = new Map<string, string>();
    for (const f of repoFiles)
      text.set(
        f,
        await fs.readFile(path.join(m.worktree, f), 'utf8').catch(() => ''),
      );
    /** Whether a proposal for the repo adds something the agents had not: then it rests on a way, not on a quote. */
    const isNew = (p: DreamReport['proposals'][number]): boolean =>
      p.kind.startsWith('new-') ||
      p.files.some((f) => changedFiles.has(f) && !had.has(f));
    const restsOnWay = (p: DreamReport['proposals'][number]): boolean => {
      const way = wayOf(p.way);
      return (
        way !== undefined &&
        p.files.some((f) => text.get(f)?.includes(way.page))
      );
    };
    // A new rule rests on a pinned way, a corrected one on that or a developer quote; a brain proposal on a quote or on a
    // merged commit, never on an agent's words.
    const heard: DreamReport = {
      ...checked,
      proposals: checked.proposals.map((p) => {
        const brain = isBrainKind(p.kind);
        const rests = p.evidence.some((e) => {
          const who = evidence(e).who;
          return who === 'you' || (brain && who === 'commit');
        });
        const stands = brain ? rests : restsOnWay(p) || (rests && !isNew(p));
        const leaks =
          (brain && p.files.some((f) => secret.has(f) || uncited.has(f))) ||
          (p.conflict !== undefined &&
            findSecrets(conflictText(p.conflict)).length > 0);
        return stands && !leaks ? p : { ...p, verdict: 'fail' };
      }),
    };
    const withEvidence = <G extends { evidence: Quoted[] }>(g: G) => ({
      ...g,
      evidence: g.evidence.map(evidence),
    });
    const grouped = groupProposals(heard, allowed, true, {
      target: 'repo',
    });
    const groups = grouped.groups.map(withEvidence);
    const brainGrouped = m.brain
      ? groupProposals(heard, brainSplit.allowed, true, { target: 'brain' })
      : null;
    const brainGroups = (brainGrouped?.groups ?? []).map(withEvidence);
    // A misshapen proposal the report left out counts as removed too.
    m.removedByCheck =
      grouped.removedByCheck +
      (brainGrouped?.removedByCheck ?? 0) +
      (checked.dropped ?? 0);
    await step(REASON.undo, () =>
      git.discardPaths(
        m.worktree,
        baseSha,
        [...moved.paths, ...outside, ...grouped.unlisted],
        config,
      ),
    );
    if (brainGrouped)
      await step(REASON.undo, () =>
        git.discardPaths(
          m.brainWorktree,
          brainBase,
          [
            ...brainMoved.paths,
            ...brainSplit.outside,
            ...brainGrouped.unlisted,
          ],
          brainConfig,
        ),
      );
    if (groups.length === 0 && brainGroups.length === 0) return nothing(links);

    const proposals: DreamProposal[] = [];
    for (const [i, g] of groups.entries()) {
      const commit = await step(REASON.commit, () =>
        commitFiles(git, m.worktree, {
          files: g.files,
          subject: commitSubject(g.title),
          // A fixed line: the model's reason stays on the result screen, never in a commit a pull request pushes.
          body: COMMIT_BODY,
          config,
        }),
      );
      proposals.push({
        id: `p${i + 1}`,
        kind: g.kind,
        title: g.title,
        why: g.why,
        evidence: g.evidence,
        files: g.files,
        commit,
        dropped: false,
        target: 'repo',
        ...(wayOf(g.way) ? { way: wayOf(g.way) } : {}),
      });
    }
    // Ids go on across the groups: p1… for the repo, then the brain's.
    for (const g of brainGroups) {
      const base = {
        id: `p${proposals.length + 1}`,
        kind: g.kind,
        title: g.title,
        why: g.why,
        evidence: g.evidence,
        dropped: false,
        target: 'brain' as const,
      };
      if (g.kind === 'conflict') {
        // Written by Shellie into the brain's conflicts on Add to the brain: no page, no commit.
        proposals.push({
          ...base,
          files: [],
          commit: '',
          conflict: g.conflict,
        });
        continue;
      }
      const commit = await step(REASON.commit, () =>
        commitFiles(git, m.brainWorktree, {
          files: g.files,
          subject: brainCommitSubject(g.title),
          body: COMMIT_BODY,
          config: brainConfig,
        }),
      );
      proposals.push({ ...base, files: g.files, commit });
    }
    // Nothing for the brain: its worktree and branch go now, the repo's side stays.
    if (m.made.brain && brainGroups.length === 0) {
      await removeDream(
        git,
        m.repo.path,
        { dir: null, worktree: null, branch: null, brain: m.made.brain },
        brainConfig,
      ).catch(() => undefined);
      m.made = { ...m.made, brain: null };
    }
    return {
      outcome: 'proposed',
      result: {
        id: m.id,
        repoId: m.repo.id,
        branch: m.branch,
        baseSha,
        worktreePath: m.worktree,
        dataDir: m.dataDir,
        at: new Date(d.now()).toISOString(),
        model: m.model,
        tokens: 0, // set when settled, for the whole run window
        sessions: sessionCount(m.material),
        proposals,
        reverted: outside,
        ...(brainSplit.outside.length > 0
          ? { brainReverted: brainSplit.outside }
          : {}),
        ...(links.length > 0 ? { links } : {}),
        ...(linked.length > 0 && m.material.mode !== 'brain-only'
          ? { linkedFolders: linked }
          : {}),
        removedByCheck: m.removedByCheck,
        brain:
          m.brain && brainGroups.length > 0
            ? {
                brainId: m.brain.id,
                brainName: m.brain.name,
                worktreePath: m.brainWorktree,
                branch: m.branch,
                baseSha: brainBase,
                note,
                done: null,
              }
            : null,
        repoDone: null,
      },
    };
  }

  /**
   * The brain's worktree at `<dir>/brain` on the dream's branch, from the brain's HEAD; returns that commit. The brain's
   * lock is not held: the brain keeps working, and its own checkout is not touched.
   */
  private async addBrain(
    m: Dream,
    dir: string,
    config: string[],
  ): Promise<string> {
    const { git } = this.deps;
    const brain = m.brain!;
    if (await git.branchExists(brain.dir, m.branch))
      throw new DreamFailed(REASON.taken);
    m.made = {
      ...m.made,
      brain: { dir: brain.dir, worktree: null, branch: null },
    };
    const worktree = path.join(dir, 'brain');
    let base: string;
    try {
      base = await addBrainWorktree(git, brain.dir, {
        branch: m.branch,
        path: worktree,
        config,
      });
    } catch (e) {
      // As with the repo's worktree: a half-made branch is this dream's unless git says it is someone else's.
      const taken = e instanceof GitError && /already exists/i.test(e.stderr);
      if (!taken)
        m.made = {
          ...m.made,
          brain: { dir: brain.dir, worktree, branch: m.branch },
        };
      throw new DreamFailed(taken ? REASON.taken : REASON.brainWorktree);
    }
    m.brainWorktree = await fs.realpath(worktree);
    m.made = {
      ...m.made,
      brain: { dir: brain.dir, worktree: m.brainWorktree, branch: m.branch },
    };
    return base;
  }

  /** Throws the interruption once the dream was stopped. */
  private checkStop(m: Dream): void {
    if (m.stop.signal.aborted)
      throw new Ended({
        outcome: 'interrupted',
        why: m.stop.signal.reason as Why,
      });
  }

  /** One agent run in the worktree, then the model rule. The check run may edit only the data folder. */
  private async run(
    m: Dream,
    what: 'propose' | 'check',
    prompt: string,
  ): Promise<void> {
    let others: string[];
    try {
      const onUsed: DreamCallDeps['onUsed'] = (project, used, done) => {
        if (done) m.tokens += used.tokens;
        this.deps.onUsed?.(project, used, done);
      };
      others = await dreamCall(
        { ...this.deps, onUsed },
        {
          model: m.model,
          what,
          project: m.project,
          worktree: m.worktree,
          dataDir: m.dataDir,
          readOnlyWorktree: what === 'check',
          ...(m.brain ? { brainWorktree: m.brainWorktree } : {}),
          prompt,
          timeoutMs: DREAM_RUN_TIMEOUT_MS,
          signal: m.stop.signal,
        },
      );
    } catch (e) {
      // Stopped: the interruption, whatever the run threw. `settle` looks at git's files itself (`removeDream`).
      this.checkStop(m);
      throw e;
    }
    // Before any git in the folders the run could write in.
    if (
      !(await isOwnWorktree(m.repo.path, m.worktree)) ||
      (m.brain && !(await isOwnWorktree(m.brain.dir, m.brainWorktree)))
    )
      throw new DreamFailed(GIT_TOUCHED);
    if (others.length)
      throw new Ended({ outcome: 'wrong-model', answered: others });
  }

  private report(m: Dream): Promise<DreamReport> {
    return step(REASON.report, () => readReport(m.dataDir));
  }

  /**
   * Stores what the outcome means, removes what is not kept, and writes the journal entry. Each store call stands on
   * its own, so one failing loses neither the others nor the journal entry; marks are stored last.
   */
  private async settle(m: Dream, outcome: DreamOutcome): Promise<DreamOutcome> {
    const d = this.deps;
    const { store } = d;
    const repoId = m.repo.id;
    const safe = (fn: () => Promise<unknown> | unknown) =>
      Promise.resolve()
        .then(fn)
        .then(
          () => true,
          () => false,
        );
    let { tokens } = m;
    await safe(async () => {
      tokens += await d.dreamTokens(m.startedAt, d.now());
    });
    const at = new Date(d.now()).toISOString();
    const sightings = (): DreamSighting[] =>
      m.sightings.map((s) => ({
        at,
        note: s.note,
        taskId: taskRef(s.task, m.material.tasks).taskId,
        quote: s.quote,
      }));

    if (outcome.outcome === 'proposed') {
      const { result } = outcome;
      result.tokens = tokens;
      if (!(await safe(() => store.setResult(repoId, result))))
        outcome = { outcome: 'failed', reason: REASON.saved };
    }
    if (outcome.outcome !== 'proposed') {
      const config = unattendedConfig(
        path.join(d.dreamsDir, m.repo.id, m.id, 'hooks'),
      );
      const failure = await removeDream(
        d.git,
        m.repo.path,
        m.made,
        config,
      ).catch((e: unknown) => e);
      if (failure && outcome.outcome === 'nothing')
        outcome = { outcome: 'failed', reason: REASON.remove };
    }
    if (outcome.outcome === 'proposed' || outcome.outcome === 'nothing') {
      const done = outcome.outcome;
      await safe(() => store.addSightings(repoId, sightings()));
      await safe(() => store.succeeded(repoId, done));
      await safe(() => store.markCovered(repoId, m.material.marks));
      if (Object.keys(m.material.mergedMarks).length > 0)
        await safe(() => store.markMerged(repoId, m.material.mergedMarks));
      // The catch-up is done once: the next dream of the brain reads only what is new.
      if (m.catchUp) await safe(() => store.setBrainSince(repoId, at));
      await safe(() => store.hitLimit(repoId, false));
    } else if (outcome.outcome === 'interrupted' && outcome.why === 'limit') {
      await safe(() => store.hitLimit(repoId, true));
    } else if (outcome.outcome === 'failed') {
      const { reason } = outcome;
      await safe(() => store.failed(repoId, reason));
    }
    const entry = this.entry(m, outcome, tokens, at);
    await safe(() => store.log(entry));
    return outcome;
  }

  private entry(
    m: Dream,
    o: DreamOutcome,
    tokens: number,
    at: string,
  ): DreamJournalEntry {
    const base = {
      dreamId: m.id,
      repoId: m.repo.id,
      // The journal outlives the repo: a removed repo's line still names it.
      repoName: m.repo.name,
      at,
      model: m.model,
      tokens,
      proposals: 0,
      removedByCheck: m.removedByCheck,
      closed: null,
    };
    switch (o.outcome) {
      case 'proposed':
        return {
          ...base,
          outcome: 'proposed',
          reason: null,
          proposals: o.result.proposals.length,
        };
      case 'nothing':
        return { ...base, outcome: 'nothing', reason: o.note ?? null };
      case 'interrupted':
        return {
          ...base,
          outcome: o.why === 'limit' ? 'limit' : 'interrupted',
          reason: o.why,
        };
      case 'wrong-model':
        return {
          ...base,
          outcome: 'wrong-model',
          reason: `answered by ${o.answered.join(', ')}`,
        };
      case 'failed':
        return { ...base, outcome: 'failed', reason: o.reason };
    }
  }
}
