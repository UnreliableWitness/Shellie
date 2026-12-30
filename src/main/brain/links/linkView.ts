/** What the brain's Home shows about connecting pages to the parts (`PageLinksView`). */
import type { PageLinksFile, PageLinksView } from '../../../shared/pageLinks';
import { pageTitle } from '../indexPage';
import type { BrainJobRunner } from '../jobs';
import { candidatesOf, linkOffer, readLinkPages } from './candidates';
import {
  linkJobInput,
  pendingLinkJobs,
  readRunning,
  runningHere,
} from './passes';
import { readPageLinks } from './record';

/** The view's `last`: the latest pass that ended, with what it did. */
function lastOf(f: PageLinksFile, running: boolean): PageLinksView['last'] {
  const ended = f.passes.filter((p) => p.ended !== 'running');
  const p = ended.at(-1);
  if (!p || p.ended === 'running') return null;
  const linked = new Set(p.linked.map((l) => l.page));
  const answered = new Set(f.answered);
  const unsure = new Set(
    f.unsure.filter((u) => p.pages.includes(u.page)).map((u) => u.page),
  );
  const other = p.pages.filter(
    (x) => answered.has(x) && !linked.has(x) && !unsure.has(x),
  ).length;
  return {
    id: p.id,
    linked: linked.size,
    other,
    // Pages with a question still open, linked or not: the card's "Look at them".
    unsure: unsure.size,
    ended: p.ended,
    canUndo:
      !p.undone && p.linked.length > 0 && !running && p === f.passes.at(-1),
    undone: p.undone,
  };
}

/**
 * The view of the brain's pages and record now. A pass of this computer's that a quit left running reads as stopped;
 * another computer's recent one as running there (`readRunning`).
 */
export async function linkView(
  d: {
    runner: Pick<BrainJobRunner, 'jobs'>;
    /** This computer's install id. */
    me: string;
    now: Date;
    /** The brain's skills can run a pass (`linkReady`). */
    ready: boolean;
  },
  brainId: string,
  dir: string,
): Promise<PageLinksView> {
  const [f, read] = await Promise.all([readPageLinks(dir), readLinkPages(dir)]);
  const jobs = d.runner.jobs(brainId);
  const { elsewhere } = readRunning(f, jobs, d.me, d.now);
  const pass = runningHere(f, d.me);
  let running: PageLinksView['running'] = null;
  if (pass) {
    const waiting = pendingLinkJobs(jobs, pass.id).reduce(
      (n, j) => n + (linkJobInput(j)?.pages.length ?? 0),
      0,
    );
    running = {
      done: Math.max(0, pass.pages.length - waiting),
      total: pass.pages.length,
    };
  }
  const title = (p: string) => {
    const r = read.pages.get(p);
    return r ? pageTitle(r.parsed) : null;
  };
  return {
    ready: d.ready,
    offer:
      running || elsewhere || pendingLinkJobs(jobs).length
        ? null
        : linkOffer(
            {
              repositories: read.repositories,
              candidates: candidatesOf(read, f),
            },
            f,
          ),
    running,
    runningElsewhere: elsewhere,
    last: lastOf(f, running !== null || elsewhere),
    unsure: f.unsure.flatMap((u) => {
      const t = title(u.page);
      const rt = title(u.repository);
      return t !== null && rt !== null
        ? [
            {
              page: u.page,
              title: t,
              repository: u.repository,
              repositoryTitle: rt,
              reason: u.reason,
            },
          ]
        : [];
    }),
    reasons: Object.fromEntries(
      Object.entries(f.reasons).map(([page, r]) => [
        page,
        Object.fromEntries(
          Object.entries(r).map(([repo, x]) => [repo, x.reason]),
        ),
      ]),
    ),
  };
}
