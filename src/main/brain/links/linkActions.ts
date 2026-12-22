/**
 * What a person does with connecting pages to the parts: see the offer and the last pass, start a pass, stop it, take
 * it back (Undo), remove one link, and answer a question Shellie was unsure about. Each writes the pages and
 * `brain/page-links.json` and commits them as one, with a subject `parseJobSubject` never reads as a job.
 */
import { randomUUID } from 'node:crypto';
import {
  PAGE_LINKS_FILE,
  SAID_SO,
  type PageLinksView,
} from '../../../shared/pageLinks';
import { REPOSITORY_PAGE_PATH } from '../../../shared/shelliePages';
import type { GitClient } from '../../services/GitClient';
import {
  LINK_ANSWERED_MESSAGE,
  LINK_REMOVED_MESSAGE,
  LINKS_ASKED_MESSAGE,
  LINKS_TAKEN_BACK_MESSAGE,
} from '../brainCommits';
import { withBrainGit } from '../gitMutex';
import type { BrainJobRunner } from '../jobs';
import { commitPaths, putBytes, readOrNull } from '../ontology/hooks';
import { absPath } from '../paths';
import {
  BATCH,
  candidatesOf,
  isRepositoryPage,
  linkBatches,
  readLinkPages,
  type LinkPages,
} from './candidates';
import { addRepositories, removeRepository } from './frontMatter';
import {
  endPass,
  linkJobInput,
  pendingLinkJobs,
  readRunning,
  runningHere,
} from './passes';
import { readPageLinks, writePageLinks } from './record';
import { haikuEuros, linkView } from './linkView';

type Git = Pick<GitClient, 'run'>;
type Runner = Pick<BrainJobRunner, 'jobs' | 'enqueue' | 'stopJob'>;

export const ALREADY_RUNNING =
  'Shellie is already connecting your pages to the parts.';
export const NO_PARTS =
  'This brain has no parts yet: describe the project’s repositories on the Project view first.';
export const NOTHING_TO_ASK = 'Every page has been looked at already.';
export const RUNNING_ELSEWHERE =
  'Another computer is connecting this brain’s pages to the parts. Try again when it is done.';
export const UNREADABLE_PAGE =
  'Shellie cannot read this page’s front matter, so it cannot change its parts. Edit the page by hand.';

/** A page path the window gave, when it is one of the brain's pages; else null. */
const pageIn = (read: LinkPages, page: unknown): string | null =>
  typeof page === 'string' && read.pages.has(page) ? page : null;
/** A repository page path the window gave, when it is one in the form Shellie writes; else null. */
const repositoryIn = (repository: unknown): string | null =>
  typeof repository === 'string' && REPOSITORY_PAGE_PATH.test(repository)
    ? repository
    : null;

export function createLinkActions(d: {
  git: Git;
  runner: Runner;
  now?: () => Date;
  /** The euros of a pass's tokens (`haikuEuros`). */
  euros?: (tokens: number) => number | null;
  /** A new pass's id; tests give a fixed one. */
  newId?: () => string;
  /** What one batch holds at most (`BATCH`); tests give a smaller one. */
  batch?: { maxChars: number; maxPages: number };
  /** This computer's install id: a pass names the computer it runs on. */
  installId: () => Promise<string>;
}) {
  const now = d.now ?? (() => new Date());
  const euros = d.euros ?? haikuEuros;
  const newId = d.newId ?? (() => randomUUID());
  const batch = d.batch ?? BATCH;

  /** Changes one page with `edit`; the page as it was when it cannot be changed (null: its front matter cannot be read). */
  const editPage = async (
    dir: string,
    page: string,
    edit: (text: string) => string | null,
  ): Promise<'changed' | 'same' | 'unreadable'> => {
    const text = (await readOrNull(absPath(dir, page)))?.toString('utf8');
    if (text === undefined) return 'unreadable';
    const next = edit(text);
    if (next === null) return 'unreadable';
    if (next === text) return 'same';
    await putBytes(absPath(dir, page), Buffer.from(next));
    return 'changed';
  };

  return {
    /** What the brain's Home shows (`linkView`). */
    view: async (brainId: string, dir: string): Promise<PageLinksView> =>
      linkView(
        { runner: d.runner, euros, me: await d.installId(), now: now() },
        brainId,
        dir,
      ),

    /**
     * Starts a pass: refused while one waits or runs, or with nothing to ask. Writes the pass and queues one `link` job
     * per batch, its input only the pass and its pages.
     */
    async start(
      brainId: string,
      dir: string,
    ): Promise<{ pages: number; batches: number; repositories: number }> {
      return withBrainGit(dir, async () => {
        const jobs = d.runner.jobs(brainId);
        if (pendingLinkJobs(jobs).length) throw new Error(ALREADY_RUNNING);
        const [f, read, me] = await Promise.all([
          readPageLinks(dir),
          readLinkPages(dir),
          d.installId(),
        ]);
        if (readRunning(f, jobs, me, now()).elsewhere)
          throw new Error(RUNNING_ELSEWHERE);
        if (!read.repositories.length) throw new Error(NO_PARTS);
        const candidates = candidatesOf(read, f);
        if (!candidates.length) throw new Error(NOTHING_TO_ASK);
        const batches = linkBatches(candidates, batch);
        const id = newId();
        f.passes.push({
          id,
          at: now().toISOString(),
          repositories: read.repositories.map((r) => r.page),
          pages: candidates.map((c) => c.page),
          linked: [],
          ended: 'running',
          undone: false,
          computer: me,
        });
        await writePageLinks(dir, f);
        await commitPaths(d.git, dir, [PAGE_LINKS_FILE], LINKS_ASKED_MESSAGE);
        // Queued with the brain's git still held, so no other Start sees the pass without its jobs.
        for (const pages of batches)
          d.runner.enqueue(brainId, 'link', null, {
            input: JSON.stringify({ pass: id, pages }),
            byHand: true,
          });
        return {
          pages: candidates.length,
          batches: batches.length,
          repositories: read.repositories.length,
        };
      });
    },

    /**
     * Stops the pass: its queued batches leave the queue, the running one's run is ended (what it wrote is put back;
     * the batches before it stay). How far it got, in pages; null when no pass ran.
     */
    async stop(
      brainId: string,
      dir: string,
    ): Promise<{ done: number; total: number } | null> {
      const [f, me] = await Promise.all([readPageLinks(dir), d.installId()]);
      // Only this computer's pass: another computer's is stopped there.
      const pass = runningHere(f, me);
      if (!pass) return null;
      const jobs = pendingLinkJobs(d.runner.jobs(brainId), pass.id);
      const waiting = jobs.reduce(
        (n, j) => n + (linkJobInput(j)?.pages.length ?? 0),
        0,
      );
      // The waiting ones first: the running one may end the pass when it sees none after it.
      for (const j of [...jobs].sort(
        (a, b) =>
          Number(a.status === 'running') - Number(b.status === 'running'),
      ))
        d.runner.stopJob(brainId, j.id);
      // A pass with no job here (a quit ended it) is closed now.
      if (!jobs.length)
        await withBrainGit(dir, () => endPass(d.git, dir, pass.id, 'stopped'));
      return {
        done: Math.max(0, pass.pages.length - waiting),
        total: pass.pages.length,
      };
    },

    /**
     * Undo: takes out of its pages each value the pass added, and leaves everything else on them as it is now; its
     * reasons and open questions go, and its pages count as not asked yet. How many links were taken out; 0 when it was
     * taken back already.
     */
    async undo(brainId: string, dir: string, passId: string): Promise<number> {
      return withBrainGit(dir, async () => {
        const f = await readPageLinks(dir);
        const pass = f.passes.find((p) => p.id === passId);
        if (!pass) throw new Error('That pass is not in this brain any more.');
        readRunning(f, d.runner.jobs(brainId), await d.installId(), now());
        if (pass.ended === 'running')
          throw new Error(
            runningHere(f, await d.installId()) === pass
              ? 'Stop connecting the pages first.'
              : RUNNING_ELSEWHERE,
          );
        if (pass.undone) return 0;
        const changed: string[] = [];
        let taken = 0;
        for (const { page, repository } of pass.linked) {
          const r = await editPage(dir, page, (t) =>
            removeRepository(t, repository),
          );
          if (r === 'changed') {
            taken++;
            if (!changed.includes(page)) changed.push(page);
          }
          const reasons = f.reasons[page];
          if (reasons?.[repository]?.pass === passId) {
            delete reasons[repository];
            if (!Object.keys(reasons).length) delete f.reasons[page];
          }
        }
        pass.undone = true;
        // Its pages are asked about again by a later pass, and its open questions go with it.
        const pages = new Set(pass.pages);
        f.answered = f.answered.filter((p) => !pages.has(p));
        f.unsure = f.unsure.filter((u) => !pages.has(u.page));
        await writePageLinks(dir, f);
        await commitPaths(
          d.git,
          dir,
          [...changed, PAGE_LINKS_FILE],
          LINKS_TAKEN_BACK_MESSAGE,
        );
        return taken;
      });
    },

    /** Remove: one page's link to one repository page taken out, and remembered so no pass links them again. */
    async remove(
      _brainId: string,
      dir: string,
      page: string,
      repository: string,
    ): Promise<void> {
      await withBrainGit(dir, async () => {
        const read = await readLinkPages(dir);
        const p = pageIn(read, page);
        const repo = repositoryIn(repository);
        if (!p || !repo)
          throw new Error('That page or part is not in this brain.');
        if (
          (await editPage(dir, p, (t) => removeRepository(t, repo))) ===
          'unreadable'
        )
          throw new Error(UNREADABLE_PAGE);
        const f = await readPageLinks(dir);
        const removed = (f.removed[p] ??= []);
        if (!removed.includes(repo)) removed.push(repo);
        if (f.reasons[p]) {
          delete f.reasons[p][repo];
          if (!Object.keys(f.reasons[p]).length) delete f.reasons[p];
        }
        f.unsure = f.unsure.filter(
          (u) => !(u.page === p && u.repository === repo),
        );
        await writePageLinks(dir, f);
        await commitPaths(
          d.git,
          dir,
          [p, PAGE_LINKS_FILE],
          LINK_REMOVED_MESSAGE,
        );
      });
    },

    /** A person's answer to a question Shellie was unsure about: yes links the pair ("You said so"), no remembers it. */
    async answer(
      _brainId: string,
      dir: string,
      page: string,
      repository: string,
      yes: boolean,
    ): Promise<void> {
      await withBrainGit(dir, async () => {
        const f = await readPageLinks(dir);
        const asked = f.unsure.find(
          (u) => u.page === page && u.repository === repository,
        );
        if (!asked) throw new Error('This question was answered already.');
        const read = await readLinkPages(dir);
        const p = pageIn(read, page);
        const repo = repositoryIn(repository);
        const part = repo ? read.pages.get(repo) : undefined;
        if (!p || !repo || !part || !isRepositoryPage(part.parsed))
          throw new Error('That page or part is not in this brain.');
        const paths = [PAGE_LINKS_FILE];
        if (yes) {
          const r = await editPage(dir, p, (t) => addRepositories(t, [repo]));
          if (r === 'unreadable') throw new Error(UNREADABLE_PAGE);
          if (r === 'changed') paths.unshift(p);
          (f.reasons[p] ??= {})[repo] = {
            reason: SAID_SO,
            quote: null,
            at: now().toISOString(),
            pass: null,
          };
        } else {
          const removed = (f.removed[p] ??= []);
          if (!removed.includes(repo)) removed.push(repo);
        }
        f.unsure = f.unsure.filter((u) => u !== asked);
        await writePageLinks(dir, f);
        await commitPaths(d.git, dir, paths, LINK_ANSWERED_MESSAGE);
      });
    },
  };
}
