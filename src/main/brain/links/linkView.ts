/**
 * What the brain's Home shows about connecting pages to the parts (`PageLinksView`), and what a pass is about to cost
 * at Haiku's price.
 */
import type { PageLinksFile, PageLinksView } from '../../../shared/pageLinks';
import { priceRecord } from '../../ledger/price';
import { priceBook } from '../../pricing/priceBook';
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

/**
 * The model a link pass is priced at: Claude Code's `haiku`, the newest Haiku in Shellie's price table. The tokens are
 * nearly all input (the pages), so the estimate prices them all at the input price.
 */
export const LINK_PRICE_MODEL = 'claude-haiku-5-5';

/** About how many euros `tokens` of input cost on Haiku, from Shellie's price table; null without a price. */
export function haikuEuros(tokens: number): number | null {
  return (
    priceRecord(
      priceBook.rates(),
      LINK_PRICE_MODEL,
      false,
      {
        inputTokens: tokens,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWrite5mTokens: 0,
        cacheWrite1hTokens: 0,
      },
      // Each batch is far below a long-input tier: the price of one request, not of the whole pass in one.
      0,
    )?.costEur ?? null
  );
}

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
    euros: (tokens: number) => number | null;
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
            d.euros,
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
