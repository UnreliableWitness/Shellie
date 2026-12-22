/**
 * "Connect your pages to the parts": the `link` job's hooks. The agent is given the brain's repository pages and a
 * batch of pages' text over stdin, has no tools at all (Claude Code) or every permission denied (OpenCode), and
 * answers with JSON. Shellie's own code checks each entry, writes `livesInRepository` into the pages and the reasons
 * into `brain/page-links.json`, and commits both as the batch's one commit. Modelled on the relate pass
 * (`project/relate.ts`): a run that changed a file is put back and refused, an answer holding a secret is refused.
 */
import type { BrainJob } from '../../../shared/brain';
import { PAGE_LINKS_FILE, type PageLinksFile } from '../../../shared/pageLinks';
import {
  BRAIN_CHANGED,
  NO_ANSWER,
  secretSentence,
} from '../../../shared/projectRelations';
import type { TelemetryProps } from '../../../shared/telemetry';
import type { GitClient } from '../../services/GitClient';
import {
  askOpencodePermission,
  opencodeConfigFiles,
  opencodeRulePatterns,
} from '../ask';
import { withBrainGit } from '../gitMutex';
import { pageTitle } from '../indexPage';
import type { BrainJobRunner, JobPrompt, JobRights } from '../jobs';
import { jobSubject } from '../brainCommits';
import {
  commitPaths,
  putBytes,
  readOrNull,
  restore,
  snapshot,
  touchedPaths,
  type Snapshot,
} from '../ontology/hooks';
import { absPath } from '../paths';
import { answerJson } from '../project/relate';
import { findSecrets } from '../secrets';
import { MAX_PAGE_CHARS, readLinkPages } from './candidates';
import { addRepositories } from './frontMatter';
import { linkAnswer } from './linkAnswer';
import { endPass, linkJobInput, pendingLinkJobs } from './passes';
import { readPageLinks, writePageLinks } from './record';

type Git = Pick<GitClient, 'run'>;
type Runner = Pick<BrainJobRunner, 'jobs' | 'stopJob'>;

const STASH = 'Shellie: what a refused link run wrote';
/**
 * What a run is checked for: the record and the batch's pages, the files Shellie is about to write. The agent has no
 * tools, so any change there during the run is someone else's and the answer would be written over it; a person's
 * change anywhere else in the brain leaves the batch alone ("You can go on working").
 */
const scopeOf = (pages: readonly string[]) => [PAGE_LINKS_FILE, ...pages];
/** Why a batch whose input cannot be read never runs. */
export const NO_BATCH = 'This batch’s pages could not be read; nothing ran.';

/** OpenCode's permission for a link run: nothing read, listed, searched, edited, run or fetched. */
export function linkOpencodePermission(
  own: Parameters<typeof askOpencodePermission>[0] = { edit: [], bash: [] },
) {
  return {
    ...askOpencodePermission(own),
    read: 'deny' as const,
    glob: 'deny' as const,
    grep: 'deny' as const,
    list: 'deny' as const,
    external_directory: 'deny' as const,
  };
}

/** The tree before a link run, the batch as the agent was given it, and the run's rights. */
type Before = {
  brain: Snapshot;
  pass: string;
  /** The batch's pages that were read, with the text below their front matter (the whole of it, for the quotes). */
  pages: Map<string, string>;
  repositories: Set<string>;
  rights: JobRights;
};

/** What a kept batch changed, for its commit and for telemetry. */
type Kept = {
  changed: string[];
  /** Pages linked to one or more repository pages. */
  linked: number;
  /** Questions asked. */
  unsure: number;
  /** Pages with neither. */
  other: number;
};

/**
 * Writes the kept links into the pages and the record. A page that is gone, or whose front matter Shellie can no
 * longer read, is left alone and not answered. Returns the pages changed and the counts.
 */
async function writeBatch(
  dir: string,
  b: Before,
  f: PageLinksFile,
  answer: NonNullable<ReturnType<typeof linkAnswer>>,
  at: string,
): Promise<Kept> {
  const pass = f.passes.find((p) => p.id === b.pass);
  const answered = new Set(f.answered);
  const changed: string[] = [];
  let linked = 0;
  let unsure = 0;
  let other = 0;
  for (const page of b.pages.keys()) {
    const before = (await readOrNull(absPath(dir, page)))?.toString('utf8');
    if (before === undefined || addRepositories(before, []) === null) continue;
    let text = before;
    const added: string[] = [];
    for (const l of answer.links.filter((x) => x.page === page)) {
      const next = addRepositories(text, [l.repository]);
      if (next === null || next === text) continue;
      text = next;
      added.push(l.repository);
      (f.reasons[page] ??= {})[l.repository] = {
        reason: l.reason,
        quote: l.quote,
        at,
        pass: b.pass,
      };
      pass?.linked.push({ page, repository: l.repository });
    }
    if (text !== before) {
      await putBytes(absPath(dir, page), Buffer.from(text));
      changed.push(page);
    }
    const asked = answer.unsure.filter(
      (u) =>
        u.page === page &&
        addRepositories(text, [u.repository]) !== text &&
        !f.unsure.some((x) => x.page === page && x.repository === u.repository),
    );
    f.unsure.push(...asked);
    unsure += asked.length;
    if (added.length) linked++;
    else if (!asked.length) other++;
    if (!answered.has(page)) {
      answered.add(page);
      f.answered.push(page);
    }
  }
  return { changed, linked, unsure, other };
}

/**
 * The link job's hooks. `promptFor` reads the batch, notes the brain's tree and prepares the run's rights, and returns
 * the prompt (`/link <json>`). `commit` replaces the runner's commit: a run that changed a file is put back and
 * refused; an answer with a secret is refused; each entry is judged on its own; the pages and the record are written
 * and committed as one. `discard` puts back what a stopped or failed run wrote. `afterJob` ends the pass when a batch
 * stopped or failed (its queued batches are stopped too).
 */
export function createLinkHooks(d: {
  git: Git;
  brainDir: (brainId: string) => string;
  runner: () => Runner;
  /** The brain's record or pages changed (a batch was kept, a pass ended): main broadcasts `brain:changed`. */
  changed?: (brainId: string) => void;
  now?: () => Date;
  /** The OpenCode configs whose rule patterns a run's rules name (`opencodeConfigFiles`); tests give none. */
  opencodeConfigs?: (brainDir: string) => string[];
}) {
  const now = d.now ?? (() => new Date());
  const configs = d.opencodeConfigs ?? ((dir) => opencodeConfigFiles(dir));
  const before = new Map<string, Before>();
  const current = new Map<string, string>();
  // job id -> what its batch kept, for telemetry when it ends.
  const kept = new Map<string, TelemetryProps>();
  const changed = (brainId: string) => {
    try {
      d.changed?.(brainId);
    } catch (e) {
      console.error('[brain] links changed', e);
    }
  };

  /** Puts back what the run changed of what a job may write in the brain. True when it changed anything. */
  const putBack = async (b: Before): Promise<boolean> => {
    const touched = await touchedPaths(d.git, b.brain);
    if (touched.paths.length)
      await restore(d.git, b.brain, touched, new Set(), STASH);
    return touched.paths.length > 0;
  };

  const keep = async (job: BrainJob, b: Before, message: string) => {
    if (await putBack(b)) throw new Error(BRAIN_CHANGED);
    // The whole answer is checked first: nothing of an answer that holds a secret is read further, kept or shown.
    const inAnswer = findSecrets(job.result ?? '')[0];
    if (inAnswer) throw new Error(secretSentence(inAnswer.kind));
    const raw = answerJson(job.result);
    const dir = b.brain.dir;
    const f = await readPageLinks(dir);
    const answer =
      raw === null
        ? null
        : linkAnswer(raw, {
            pages: b.pages,
            repositories: b.repositories,
            removed: f.removed,
          });
    if (!answer) throw new Error(NO_ANSWER);
    const k = await writeBatch(dir, b, f, answer, now().toISOString());
    // The last batch ends the pass (one that was stopped meanwhile stays stopped).
    const pass = f.passes.find((p) => p.id === b.pass);
    if (
      pass?.ended === 'running' &&
      !pendingLinkJobs(d.runner().jobs(job.brainId), b.pass).some(
        (j) => j.id !== job.id,
      )
    )
      pass.ended = 'done';
    await writePageLinks(dir, f);
    await commitPaths(d.git, dir, [...k.changed, PAGE_LINKS_FILE], message);
    // The answer may quote what the agent read: it is not kept beyond the checked record.
    job.result = `Connected ${k.linked} ${k.linked === 1 ? 'page' : 'pages'} to the parts.`;
    kept.set(job.id, {
      action: 'batch',
      pages: b.pages.size,
      linked: k.linked,
      unsure: k.unsure,
      other: k.other,
      dropped: answer.dropped,
    });
  };

  /**
   * Ends the job's pass in the record after a batch stopped or failed, or closes it after a last batch that had nothing
   * to run; stops the pass's batches still queued. The record's write is queued before any of them stops, so theirs
   * (which find the pass ended) come after it.
   */
  const settle = (job: BrainJob) => {
    const input = linkJobInput(job);
    if (!input) return;
    let dir: string;
    try {
      dir = d.brainDir(job.brainId);
    } catch {
      return;
    }
    const runner = d.runner();
    const rest = pendingLinkJobs(runner.jobs(job.brainId), input.pass).filter(
      (j) => j.id !== job.id,
    );
    const ending = job.status === 'done' ? null : job.status;
    if (ending !== 'stopped' && ending !== 'failed' && rest.length) return;
    void withBrainGit(dir, async () => {
      if (ending === 'stopped' || ending === 'failed')
        return endPass(d.git, dir, input.pass, ending);
      // A last batch that did not commit (nothing of it could be read): the pass is done.
      const f = await readPageLinks(dir);
      const p = f.passes.find((x) => x.id === input.pass);
      if (!p || p.ended !== 'running') return false;
      p.ended = 'done';
      await writePageLinks(dir, f);
      await commitPaths(d.git, dir, [PAGE_LINKS_FILE], jobSubject(job));
      return true;
    })
      .then((did) => {
        if (did) changed(job.brainId);
      })
      .catch((e: unknown) => console.error('[brain] link pass record', e));
    if (ending === 'stopped' || ending === 'failed')
      for (const j of rest)
        if (j.status !== 'running') runner.stopJob(job.brainId, j.id);
  };

  return {
    /** Reads a link job's batch, notes the tree before its run and prepares its rights; returns the prompt. */
    promptFor: async (job: BrainJob): Promise<JobPrompt> => {
      if (job.kind !== 'link') return undefined;
      const input = linkJobInput(job);
      if (!input) throw new Error(NO_BATCH);
      const dir = d.brainDir(job.brainId);
      const own = await opencodeRulePatterns(configs(dir));
      const { brain, read } = await withBrainGit(dir, async () => ({
        brain: await snapshot(d.git, dir, [], scopeOf(input.pages)),
        read: await readLinkPages(dir),
      }));
      const pages = input.pages.flatMap((p) => {
        const r = read.pages.get(p);
        return r ? [{ page: p, title: pageTitle(r.parsed), body: r.body }] : [];
      });
      // Every page of the batch is gone: nothing to ask, nothing runs.
      if (!pages.length)
        return { skip: 'None of this batch’s pages is in the brain any more.' };
      before.set(job.id, {
        brain,
        pass: input.pass,
        pages: new Map(pages.map((p) => [p.page, p.body])),
        repositories: new Set(read.repositories.map((r) => r.page)),
        rights: {
          // No tools at all: the pages come over stdin, and the answer is JSON Shellie writes (checked with the real
          // CLI on 2026-12-22: `--tools ""` gives none, and the /link command still expands).
          claudeTools: '',
          claudeFlags: [],
          // Reading a page and naming what it is about: Haiku does that well and cheaply.
          claudeModel: 'haiku',
          opencodePermission: linkOpencodePermission(own),
        },
      });
      current.set(job.brainId, job.id);
      return `/link ${JSON.stringify({
        repositories: read.repositories,
        pages: pages.map((p) => ({
          page: p.page,
          title: p.title,
          text: p.body.slice(0, MAX_PAGE_CHARS),
        })),
      })}`;
    },

    /** The rights of a prepared link job: no tools. Undefined for any other job. */
    rights: (job: BrainJob): JobRights | undefined =>
      job.kind === 'link' ? before.get(job.id)?.rights : undefined,

    /** The link job's commit, with its checks; a throw fails the job (what the run changed was put back). */
    commit: (job: BrainJob, message: string): Promise<void> => {
      const b = before.get(job.id);
      if (!b) return Promise.reject(new Error('The batch was not prepared.'));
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
      }).then(() => changed(job.brainId));
    },

    /** Puts back what the brain's link run being executed changed (it was stopped or failed); nothing otherwise. */
    discard: async (brainId: string): Promise<void> => {
      const id = current.get(brainId);
      const b = id ? before.get(id) : undefined;
      if (!id || !b) return;
      before.delete(id);
      await withBrainGit(b.brain.dir, () => putBack(b));
    },

    /**
     * Forgets the job, and ends its pass when it stopped or failed; for a batch that was kept, what `brain.links` is
     * told (counts only), else null.
     */
    afterJob: (job: BrainJob): TelemetryProps | null => {
      if (job.kind !== 'link') return null;
      before.delete(job.id);
      if (current.get(job.brainId) === job.id) current.delete(job.brainId);
      const props = kept.get(job.id) ?? null;
      kept.delete(job.id);
      // A kept batch ended its pass in its own commit when it was the last.
      if (!props) settle(job);
      return job.status === 'done' ? props : null;
    },
  };
}
