import { randomBytes } from 'node:crypto';
import { linesOf } from '../../../shared/botCustom';
import {
  answerState,
  COMMENT_ONLY,
  isAsking,
  isQuestion,
  MAX_ROUNDS,
  renderGaveUp,
  renderQuestions,
  saidGaveUp,
  type AnswerState,
  type ImplementResult,
  type NotBuilt,
} from '../../../shared/botImplement';
import { errorMessage } from '../../../shared/errors';
import {
  CHECK_MARKS,
  hasTag,
  IMPLEMENTER_MARKS,
  IMPLEMENTER_OPS,
  IMPLEMENTER_TAGS,
  riskOf,
  sizeOf,
  withCheck,
} from '../../../shared/botTags';
import type { BotWish } from '../../../shared/botStart';
import { botItemKey, jobKey, type BotItem } from '../../../shared/botTracker';
import { isSameUser } from '../../../shared/workItemStart';
import type { BotRun } from '../BotStore';
import { repoFolder, type RunFolder } from '../prepare';
import {
  ItemFailure,
  postTried,
  RepositoryUnread,
  runBot,
  SetupFailure,
  TargetGone,
  tryBot,
  type BotJob,
  type BotPath,
  type BotResult,
} from '../run/driver';
import { ITEM_FAILURES, itemLock, ownClaims, writeTags } from '../run/itemLock';
import type { Lock } from '../run/lock';
import { RECENT_ITEMS, type TriageDeps } from '../triage';
import {
  buildCleared,
  buildOf,
  handOver,
  lastCheck,
  type Builder,
} from './handOver';
import {
  contentOf,
  DONE_WITH,
  heardOf,
  lookBlocked,
  readTarget,
  type ImplementLookDeps,
  type ImplementTarget,
  type WorkRepository,
} from './look';
import { clearPrompt } from './prompts';
import { checkClearReport, isClearReport } from './report';

/**
 * The Implementer's check: whether an item is clear enough to build. Its run is the driver's (`run/driver.ts`):
 *
 *   claim    `implementer-checking` behind the item's revision (`run/itemLock.ts`)
 *   run      read-only agent in a folder with the item, its comments, the brain and the `work` repositories
 *   check    what it hands back, against what is there (`report.ts`)
 *   post     the item and its comments are read again first: one that somebody closed, started or took, or wrote on
 *            since the agent read it, is left as it is. Then the questions (or that it gave up), if any, and the tag
 *            that says what the check came to. A clear item goes to a build at once when one can start here: then the
 *            claim becomes the build's hold on it (`handOver.ts`)
 *
 * No question is posted beside one that is still open, nor a second "I gave up". So when a computer was lost between
 * the comment and the tags, the next run (with the agent) posts nothing twice: when it would ask again, it only
 * finishes the tags. When it finds the item clear, a feature or a person's, it says that with its tag, and the open
 * question stays on the item as a comment only.
 */
export type ImplementDeps = Omit<TriageDeps, 'prepare'> &
  ImplementLookDeps & {
    /** What builds a clear item; left out, it only gets its tag and waits. */
    builder?: Builder;
    /** As Triage's, with only these of the project's repositories in the folder: the `work` ones. */
    prepare: (
      o: Parameters<TriageDeps['prepare']>[0] & {
        repositories: WorkRepository[];
      },
    ) => ReturnType<TriageDeps['prepare']>;
  };

type Comments = { createdDate: string; text: string }[];
type Folder = RunFolder & {
  /** The comments the agent was given. */
  comments: Comments;
  /** The item as the agent was given it (`contentOf`). */
  content: string;
};
type Made = {
  implement: ImplementResult;
  /** Null when the check has nothing to say on the item. */
  comment: string | null;
  notes: string[];
};
/** `refused`: why a try cannot be posted on the item as it is now. */
type Target = ImplementTarget & { refused?: string | null };

const CHANGED = 'The item changed during the run, so nothing was posted';
const NOT_FREE =
  'The bot cannot take this item: it is gone or closed, somebody or another computer is working on it, or the bot is done with it';
const ONLY_TAGS = 'The comment was already there; only the tags were finished';

type KeptRun = Pick<
  BotRun,
  'itemId' | 'repo' | 'implement' | 'outcome' | 'shadow'
>;
const keysOf = (runs: KeptRun[], which: (r: ImplementResult) => boolean) =>
  new Set(
    runs.filter((r) => r.implement && which(r.implement)).map((r) => jobKey(r)),
  );

/** The items this computer asked about, by key, from the runs it keeps. Only an Implementer's run has `implement`. */
export const postedHere = (runs: KeptRun[]): Set<string> =>
  keysOf(runs, (r) => r.asked);
/** Those of them that a person picked. */
export const pickedHere = (runs: KeptRun[]): Set<string> =>
  keysOf(runs, (r) => r.asked && r.picked === true);

/**
 * The items on which Try again must take nothing off, from the runs this computer keeps (newest first): those a person
 * picked, and those with a question that a person posted, for as long as it is the last thing said here. Without
 * `-asked` a practising bot would never read the reply, and that question is a promise to read it.
 */
export function heldHere(runs: KeptRun[]): Set<string> {
  const held = pickedHere(runs);
  const byHand = keysOf(
    runs.filter((r) => r.shadow === true),
    (r) => r.asked,
  );
  const told = new Set<string>();
  for (const r of runs) {
    if (!r.implement || r.outcome !== 'posted') continue;
    const key = jobKey(r);
    if (!told.has(key) && r.implement.asked && byHand.has(key)) held.add(key);
    told.add(key);
  }
  return held;
}

/** Somebody still has to answer, or is answering. */
const isOpen = (s: AnswerState) =>
  s.state === 'waiting' || s.state === 'settling';

/** Whether the comment of a try is on the item: posting it was cut short after that. */
function isPosted(run: BotRun, comments: Comments): boolean {
  if (!run.implement || run.comment === null) return false;
  if (run.implement.result === 'gave-up') return saidGaveUp(comments);
  // The question of its own round: an earlier one may have asked the very same.
  const there = comments.filter((c) => isQuestion(c.text))[
    run.implement.round - 1
  ];
  const lines = (text: string) => linesOf(text).join('\n');
  return there !== undefined && lines(there.text) === lines(run.comment);
}

/** What a check says on the item, by the questions that are there: which round it asks, or that it gives up. */
function worded(
  said: ImplementResult,
  there: AnswerState,
): Pick<Made, 'implement' | 'comment'> {
  if (outcomeOf(said) !== 'asked' && said.result !== 'gave-up')
    return { implement: said, comment: null };
  if (!isOpen(there) && there.rounds >= MAX_ROUNDS)
    return {
      implement: { ...said, result: 'gave-up', round: 0 },
      comment: renderGaveUp(),
    };
  const implement: ImplementResult = {
    ...said,
    result: said.result === 'too-big' ? 'too-big' : 'asked',
    // An open question is still that round's.
    round: there.rounds + (isOpen(there) ? 0 : 1),
  };
  return { implement, comment: renderQuestions(implement) };
}

/** What stands on the item once the check is done. */
const outcomeOf = (r: ImplementResult): Parameters<typeof withCheck>[1] =>
  r.result === 'clear' ? 'clear' : isAsking(r) ? 'asked' : 'failed';

/**
 * The bot's path through the driver, for one run. `picked`: a person picked the item. `trying` is the run of a try
 * that is being posted. `past`: the bot's own marks that do not keep it off the item. For a try a person starts these
 * are all of them, and for its post those that were there when it read the item: one that came since still counts.
 */
function clearPath(
  d: ImplementDeps,
  place: string,
  picked: boolean,
  {
    trying,
    past = [],
    mine,
    claim,
  }: {
    trying?: BotRun;
    past?: readonly string[];
    /** The marks of this computer's own claims, and the one this run writes (`BotJob.claim`). */
    mine?: readonly string[];
    claim?: string;
  } = {},
): BotPath<Target, Folder, Made> {
  const at = (item: BotItem) => ({ place, itemId: item.id, repo: item.repo });
  // Strict: a read that failed must never pass for "nothing was asked".
  const commentsOf = (item: BotItem) =>
    d.tracker.items.comments(botItemKey(place, item.repo, item.id), {
      strict: true,
    });

  /** A colleague was given the item since. The look's rules see that, but not for an item a person picked. */
  const isTaken = (assignedTo: string | null, said: ImplementResult) =>
    assignedTo !== null &&
    !isSameUser(assignedTo, said.given?.assignedTo ?? null) &&
    !isSameUser(assignedTo, d.me);

  // The mark is known here, so that this run can tell its claim from another computer's.
  const token = claim ?? d.claimToken?.() ?? randomBytes(3).toString('hex');
  const isMine = (tags: string[]) => IMPLEMENTER_OPS.claimIs(tags, token);
  const items = itemLock(
    { tracker: d.tracker, now: d.now, claimToken: () => token },
    place,
    IMPLEMENTER_OPS,
  );
  /** The item's revision with this run's claim on it: what the agent reads is at least as new. */
  let claimRev: number | undefined;
  const lock: Lock<Target> = {
    jitterMs: items.jitterMs,
    async claim({ item }, o) {
      const held = await items.claim(item, o);
      if (!held) return null;
      claimRev = held.record?.claimRev;
      if (d.builder) {
        // The lock guesses it when it could not read its claim back, and on GitHub a revision is no count.
        const now = await d.tracker.items
          .forBot(place, item.id, item.repo)
          .catch(() => null);
        if (now && isMine(now.tags)) claimRev = now.rev;
      }
      // The item lock leaves its claim on an item that changed since. Here a changed item is one a person may just
      // have closed or taken, and nobody would ever take the claim off that.
      const off = (change: (tags: string[]) => string[]) =>
        writeTags(d, at(item), (tags) =>
          isMine(tags) ? change(tags) : tags,
        ).then(
          () => undefined,
          // It is taken over when it is old enough.
          () => undefined,
        );
      return {
        record: held.record,
        release: () => off(IMPLEMENTER_OPS.withoutClaim),
        failed: (count) =>
          off(
            count >= ITEM_FAILURES
              ? (tags) => withCheck(tags, 'failed')
              : IMPLEMENTER_OPS.withoutClaim,
          ),
      };
    },
  };

  /** Why the questions of the try cannot go on the item as it is now; null when they can. */
  async function refusedFor(
    run: BotRun,
    item: BotItem,
    target: ImplementTarget | null,
  ): Promise<string | null> {
    const has = (tag: string) => hasTag(item.tags, tag) && !past.includes(tag);
    if (item.closedDate !== null) return 'The item was closed in the meantime';
    if (has(IMPLEMENTER_TAGS.done))
      return 'The item was finished in the meantime';
    if (has(IMPLEMENTER_MARKS.clear))
      return 'The item was found clear in the meantime';
    if (has(IMPLEMENTER_MARKS.working)) return 'The item is being built';
    if (has(IMPLEMENTER_TAGS.failed))
      return 'The item was left to a person in the meantime';
    if (!target) {
      if (has(IMPLEMENTER_TAGS.claim))
        return 'Another computer is checking the item now';
      return has(IMPLEMENTER_MARKS.asked)
        ? 'The item already has questions that wait for an answer'
        : 'Somebody is working on the item now';
    }
    if (run.implement && isTaken(target.assignedTo, run.implement))
      return 'Somebody is working on the item now';
    const comments = await commentsOf(item);
    // What an earlier press left halfway: posting again finishes it, also when it was answered since.
    if (isPosted(run, comments)) return null;
    const now = answerState(comments, d.now());
    // Zero for a run that gave up: it asked nothing after the last round.
    const round = run.implement?.round || MAX_ROUNDS + 1;
    if (!isOpen(now) && now.rounds >= round)
      return 'The item was asked about and answered in the meantime; try it again';
    return heardOf(comments) === run.implement?.given?.comments
      ? null
      : 'Somebody wrote on the item since; try it again';
  }

  return {
    async find(o) {
      const target = await readTarget(d, { ...o, asked: picked, past, mine });
      if (!trying) return target;
      const item =
        target?.item ??
        (await d.tracker.items.forBot(o.place, o.itemId, o.repo));
      if (!item) return null;
      return {
        ...(target ?? { item, assignedTo: null }),
        refused: await refusedFor(trying, item, target),
      };
    },
    gone: trying ? 'The work item is gone' : NOT_FREE,
    lock,
    about: ({ item }) => ({ title: item.title }),
    async prepare({ item }, job) {
      const read = await commentsOf(item);
      const [details, recent, repositories] = await Promise.all([
        d.tracker.items.details(botItemKey(place, item.repo, item.id)),
        d.tracker.items.recent(place, RECENT_ITEMS),
        d.workRepositories(),
      ]);
      // The agent gets the comments of this read, so what is said later is compared with these. It leaves them out
      // when it cannot get them, which only the strict read tells.
      const { comments } = details;
      if (read.length > 0 && comments.length === 0)
        throw new SetupFailure('The comments of the item could not be read');
      const names = repositories.map((r) => r.name);
      // Another repository of the project may be a public one, where anyone can write a title. On GitHub a `work`
      // repository is known by its place; items of Azure DevOps are in none.
      const known = [item.repo, ...repositories.map((r) => r.place)].map((r) =>
        r?.toLowerCase(),
      );
      const folder = await d.prepare({
        item: details,
        itemId: item.id,
        recent: recent.filter(
          (i) => i.repo === null || known.includes(i.repo.toLowerCase()),
        ),
        repositories,
        signal: job.signal,
      });
      // Without any code nothing can be found clear, and what the code would settle is asked: no fault of the item.
      if (folder.repos.length === 0)
        throw new RepositoryUnread(
          `${names.join(', ')} could not be read on this computer`,
        );
      // Of the project's repositories `lookBlocked` asked about the `work` ones and the item's own only: another one
      // could be a public one.
      const allowed = names.reduce<string[]>(
        (all, name) => [...all, repoFolder(name, all)],
        [],
      );
      if (folder.repos.some((r) => !allowed.includes(r)))
        throw new SetupFailure(
          'The run got a repository that is not one of the project’s to work in',
        );
      return { folder: { ...folder, comments, content: contentOf(details) } };
    },
    prompt: (folder, { item }, job) =>
      clearPrompt({
        job: job.bot.job,
        out: folder.out,
        repos: folder.repos,
        brain: folder.brain,
        round: answerState(folder.comments, d.now()).rounds,
        size: sizeOf(item.tags),
        risk: riskOf(item.tags),
        person: startOf(d, job) !== undefined,
      }),
    isReport: isClearReport,
    async decide(written, folder, { item, assignedTo }) {
      const report = checkClearReport(written, {
        itemId: item.id,
        hasPage: folder.hasPage,
        fileLines: folder.fileLines,
        hasItem: folder.hasItem,
        repos: folder.repos,
        pageTitle: folder.pageTitle,
        ways: folder.ways,
      });
      if ('failed' in report)
        throw new ItemFailure(`The bot handed back ${report.failed}`);
      const { verdict, dropped, ...said } = report;
      const there = answerState(folder.comments, d.now());
      const marks = past.filter((tag) => hasTag(item.tags, tag));
      return {
        ...worded(
          {
            ...said,
            result: verdict === 'unclear' ? 'asked' : verdict,
            round: 0,
            asked: false,
            ...(picked ? { picked: true as const } : {}),
            ...(isOpen(there) && marks.includes(IMPLEMENTER_MARKS.asked)
              ? { waits: true as const }
              : {}),
            given: {
              comments: heardOf(folder.comments),
              assignedTo,
              ...(marks.length > 0 ? { marks } : {}),
              // A run that posts puts the revision after its own tags here.
              ...(d.builder && verdict === 'clear'
                ? { rev: item.rev, content: folder.content }
                : {}),
            },
          },
          there,
        ),
        notes:
          dropped > 0
            ? [
                `Shellie left out ${dropped} ${dropped === 1 ? 'part' : 'parts'} that did not check out.`,
              ]
            : [],
      };
    },
    record: ({ implement, comment }) => ({ implement, comment }),
    async post({ item }, made, wrote, run) {
      // Asked again here: the run took minutes, and a person or another computer may have taken the item.
      const now = await readTarget(d, {
        ...at(item),
        asked: picked,
        claimed: true,
        past,
      });
      if (!now || !isMine(now.item.tags)) throw new TargetGone(CHANGED);
      if (picked && isTaken(now.assignedTo, made.implement))
        throw new TargetGone(CHANGED);
      // The last read before anything is written, whatever the check came to: a reply the agent never saw may
      // change all of it. The next look takes the item again; one with an open question once the writer is quiet.
      const comments = await commentsOf(item);
      const isThere = trying !== undefined && isPosted(trying, comments);
      if (!isThere && heardOf(comments) !== made.implement.given?.comments)
        throw new TargetGone(CHANGED);
      const state = answerState(comments, d.now());
      // The round as it is now: an answer may have become quiet while the agent read.
      let { implement, comment } = isThere
        ? made
        : worded(made.implement, state);
      const notes: string[] = [];
      if (isThere || (implement.result === 'gave-up' && saidGaveUp(comments))) {
        notes.push(ONLY_TAGS);
      } else if (comment !== null && isOpen(state)) {
        // The questions on the item are not the ones of this run: its comment is what says them.
        implement = { ...implement, questions: [] };
        comment = comments.findLast((c) => isQuestion(c.text))?.text ?? null;
        notes.push(ONLY_TAGS);
      } else if (comment !== null) {
        // Kept before it is said: when Shellie is gone right after, the item's tags and this run are still put right
        // (`settleStart`). What the bot found by itself is taken over instead.
        if (run?.job.wish !== undefined)
          await d.store.finish(run.job.project, run.id, { implement, comment });
        await d.tracker.items.addComment(
          botItemKey(place, item.repo, item.id),
          comment,
        );
        wrote();
      }
      const outcome = outcomeOf(implement);
      const posted = { implement, comment, reason: null };
      // A practising bot runs for real on the answer to a question of its own, and still builds nothing for real.
      const builder =
        outcome === 'clear' && run && !run.job.bot.shadow
          ? d.builder
          : undefined;
      if (builder && run) {
        // The agent read the item as it was then, and what is built must be what it says now.
        if (now.item.rev !== claimRev) throw new TargetGone(CHANGED);
        const { job } = run;
        const home = implement.repositories[0] ?? '';
        // No task can be set up there now, unless a person says to try.
        const rests =
          job.wish === undefined &&
          (await builder.rests?.(job.project, home)) === true;
        if (!rests && builder.free({ ...job, practising: false })) {
          const build = buildOf(d, now.item, {
            run: { id: run.id, implement, wish: job.wish ?? job.follows },
            job,
          });
          // Asked again when the write is: whatever changed since the claim, the agent did not see.
          const to = await handOver(
            { ...d, builder },
            place,
            build,
            (i) => i.rev === claimRev && isMine(i.tags),
          );
          if ('lost' in to) throw new TargetGone(to.lost);
          if ('build' in to) {
            wrote();
            return { record: posted, notes };
          }
        }
      }
      let from = 0;
      try {
        await writeTags(d, at(item), (tags, current) => {
          from = current.rev;
          return withCheck(tags, outcome);
        });
      } catch (e) {
        if (comment === null) throw e;
        throw new SetupFailure(COMMENT_ONLY, { cause: e });
      }
      const { given } = implement;
      if (builder && given) {
        // Only what is certain to be this write: on Azure DevOps each change is one revision.
        const after = await d.tracker.items
          .forBot(place, item.id, item.repo)
          .catch(() => null);
        if (after && from === claimRev && (d.github || after.rev === from + 1))
          implement = { ...implement, given: { ...given, rev: after.rev } };
      }
      return {
        record: {
          implement: { ...implement, asked: outcome === 'asked' },
          comment,
          // What an earlier press left halfway is done now.
          reason: null,
        },
        notes,
      };
    },
    tried: {
      made: (run) =>
        run.implement && run.comment !== null
          ? { implement: run.implement, comment: run.comment, notes: [] }
          : null,
      check: (target) => target.refused ?? null,
      lost: async () => 'The item changed just now; try again',
    },
  };
}

/** The start by a person that a run on the item belongs to: also what follows from it, as a reply to its question. */
const startOf = (
  d: Pick<ImplementDeps, 'store'>,
  o: Pick<BotJob, 'project' | 'itemId' | 'repo' | 'wish'>,
): string | undefined =>
  o.wish ??
  d.store
    .runs(o.project)
    .find((r) => r.implement && r.wish !== undefined && jobKey(r) === jobKey(o))
    ?.wish;

/** Whether a person picked the item of this job on this computer, now or when its questions were posted. */
const isPicked = (
  d: Pick<ImplementDeps, 'store'>,
  o: Pick<BotJob, 'project' | 'itemId' | 'repo'>,
) => pickedHere(d.store.runs(o.project)).has(jobKey(o));

/**
 * The project changed between the look and the run. That is no failure: as one it would count towards switching off
 * every bot of the project, and the next look says why this one waits.
 */
const leftAlone = (reason: string): BotResult => ({
  outcome: 'lost-claim',
  reason,
  runId: null,
});

/** Checks an item the look found: a question goes on it, or the tag that says what the check came to. */
export async function clearItem(
  d: ImplementDeps,
  job: BotJob,
): Promise<BotResult> {
  const reason = await lookBlocked(d, job, { bot: job.bot });
  if (reason) return leftAlone(reason);
  // A person chose the item, whatever an earlier check came to.
  if (job.wish !== undefined)
    return runBot(
      d,
      clearPath(d, job.place, true, {
        past: CHECK_MARKS,
        mine: ownClaims(d.store, job),
        claim: job.claim,
      }),
      job,
    );
  if (!job.cleared) {
    const of = { ...job, follows: startOf(d, job) };
    const r = await runBot(d, clearPath(d, job.place, isPicked(d, job)), of);
    if (job.bot.shadow && r.outcome === 'posted' && r.runId !== null)
      await afterAnswer(d, of, r.runId);
    return r;
  }
  if (job.cleared.run !== null)
    return buildCleared(d, { job, runId: job.cleared.run, practising: false });
  // Checked again before its build: an earlier check found it clear.
  const picked =
    isPicked(d, job) ||
    lastCheck(d.store, job.project, jobKey(job))?.implement?.picked === true;
  const past = [IMPLEMENTER_MARKS.clear];
  return runBot(d, clearPath(d, job.place, picked, { past }), job);
}

/**
 * Checks an item and writes nothing: a practising run (`shadow`), or one a person started on any item, also one the
 * bot asked about or was done with.
 */
export async function tryClear(
  d: ImplementDeps,
  job: BotJob,
): Promise<BotResult> {
  // Nothing is built from a person's own try.
  const reason = await lookBlocked(
    d,
    job,
    job.shadow ? { bot: job.bot } : undefined,
  );
  if (reason)
    return job.shadow
      ? leftAlone(reason)
      : { outcome: 'failed', reason, runId: null };
  const own = !job.shadow || job.wish !== undefined;
  const picked = own || isPicked(d, job);
  const past = own ? CHECK_MARKS : [];
  const tried = await tryBot(d, clearPath(d, job.place, picked, { past }), job);
  // A practising bot goes on by itself; for a person's own try they say so. What stands in its way is no failure of
  // the check, which is done.
  if (job.shadow && tried.outcome === 'tried' && tried.runId !== null)
    await practise(d, job, tried.runId);
  return tried;
}

const ONLY_CHECKED =
  'While the bot practises it only checks an answer. The item can be built once the bot works for real.';

/**
 * A practising bot checked the answer to a question of its own for real. On an item a person started it on it then
 * practises the build, as it does right after a check; of any other it says that none follows.
 */
async function afterAnswer(
  d: ImplementDeps,
  job: BotJob,
  runId: string,
): Promise<void> {
  if (job.follows !== undefined) return practise(d, job, runId);
  const said = d.store.run(job.project, runId)?.implement;
  if (said?.result === 'clear')
    await d.store
      .finish(job.project, runId, {
        implement: { ...said, notBuilt: { why: 'other', says: ONLY_CHECKED } },
      })
      .catch(() => undefined);
}

/** Builds what a practising check found clear, or keeps on the check why not: its page is the only place that says it. */
async function practise(
  d: ImplementDeps,
  from: BotJob,
  runId: string,
): Promise<void> {
  const job = { ...from, wish: from.wish ?? from.follows };
  const said = d.store.run(job.project, runId)?.implement;
  if (said?.result !== 'clear' || !d.builder) return;
  const why = d.builder.whyNot?.({ ...job, practising: true }) ?? null;
  const notBuilt: NotBuilt | null =
    why ??
    (await buildCleared(d, { job, runId, practising: true }).then(
      (r) =>
        r.outcome === 'posted'
          ? null
          : { why: 'other', says: r.reason ?? null },
      (e: unknown) => ({ why: 'other' as const, says: errorMessage(e) }),
    ));
  if (notBuilt)
    await d.store
      .finish(job.project, runId, { implement: { ...said, notBuilt } })
      .catch(() => undefined);
}

/**
 * Whether a try is on the item, comment and tag, and only its record here does not say so: Shellie was gone right
 * after. Without the record a practising bot would never look at the answer.
 *
 * `-asked` may be there from an earlier round. Beside this run's question it is right all the same, whoever wrote it;
 * beside "I gave up" it says that the tags are still to be written. So does a mark the try looked past, unless it is
 * also the right one now.
 */
async function isFinished(
  d: ImplementDeps,
  place: string,
  run: BotRun,
): Promise<boolean> {
  if (
    run.outcome !== 'tried' ||
    run.draft ||
    !run.implement ||
    run.comment === null
  )
    return false;
  const asks = outcomeOf(run.implement) === 'asked';
  const right = asks ? [...DONE_WITH, IMPLEMENTER_MARKS.asked] : DONE_WITH;
  const own = asks ? IMPLEMENTER_MARKS.asked : IMPLEMENTER_TAGS.failed;
  const old = (run.implement.given?.marks ?? []).filter((tag) => tag !== own);
  const repo = run.repo ?? null;
  const item = await d.tracker.items.forBot(place, run.itemId, repo);
  if (!item || !right.some((tag) => hasTag(item.tags, tag))) return false;
  if (old.some((tag) => hasTag(item.tags, tag))) return false;
  const comments = await d.tracker.items.comments(
    botItemKey(place, repo, run.itemId),
    { strict: true },
  );
  return isPosted(run, comments);
}

/**
 * Puts right what a start by a person left when Shellie was gone, or the tracker did not answer, after its question
 * was on the item: the tags, this computer's claim, and the run, without which the reply would never be read. It
 * throws when the tracker cannot be asked; without such a question it does nothing.
 */
export async function settleStart(
  d: Pick<ImplementDeps, 'store' | 'tracker'>,
  o: { project: string; place: string; wish: BotWish },
): Promise<void> {
  const { project, place, wish } = o;
  const run = d.store
    .runs(project)
    .find(
      (r) =>
        r.wish === wish.id &&
        (r.outcome === 'stopped' || r.outcome === 'failed') &&
        r.comment !== null,
    );
  if (!run?.implement) return;
  const { itemId, repo } = wish;
  const comments = await d.tracker.items.comments(
    botItemKey(place, repo, itemId),
    { strict: true },
  );
  if (!isPosted(run, comments)) {
    // Never said, so it is no check to show or to go by.
    await d.store.finish(project, run.id, {
      implement: undefined,
      comment: null,
    });
    return;
  }
  const mine = ownClaims(d.store, { project, itemId, repo, claim: wish.claim });
  const outcome = outcomeOf(run.implement);
  const before = run.implement.given?.marks ?? [];
  await writeTags(d, { place, itemId, repo }, (tags) => {
    const isMine = mine.some((t) => IMPLEMENTER_OPS.claimIs(tags, t));
    // Another computer goes on with it and finds the question; or it came to something else since.
    if (hasTag(tags, IMPLEMENTER_TAGS.claim) && !isMine) return tags;
    return DONE_WITH.some((t) => hasTag(tags, t) && !before.includes(t))
      ? IMPLEMENTER_OPS.withoutClaim(tags)
      : withCheck(tags, outcome);
  });
  await d.store.finish(project, run.id, {
    outcome: 'posted',
    posted: true,
    reason: null,
    implement: { ...run.implement, asked: outcome === 'asked' },
  });
}

/** Posts the questions of a try: from then on their answer is looked at as that of any other question. */
export async function postClearTry(
  d: ImplementDeps,
  o: { project: string; place: string; runId: string },
): ReturnType<typeof postTried> {
  const run = d.store.run(o.project, o.runId) ?? undefined;
  if (run && (await isFinished(d, o.place, run))) {
    await d.store.finish(o.project, run.id, {
      outcome: 'posted',
      posted: true,
      reason: null,
      implement: run.implement && {
        ...run.implement,
        asked: outcomeOf(run.implement) === 'asked',
      },
    });
    await d.store.clearItem(o.project, {
      itemId: run.itemId,
      repo: run.repo ?? null,
    });
    return { ok: true };
  }
  // Asked again: a repository may have become public since the try, and the questions speak of its code.
  const reason =
    run && (await lookBlocked(d, { place: o.place, repo: run.repo ?? null }));
  if (reason) return { ok: false, reason };
  const picked = run?.implement?.picked === true;
  const past = run?.implement?.given?.marks;
  const posted = await postTried(
    d,
    clearPath(d, o.place, picked, { trying: run, past }),
    o,
  );
  // Kept, so that its page does not go on saying that nothing was posted.
  if (!posted.ok && posted.reason === COMMENT_ONLY)
    await d.store.finish(o.project, o.runId, { reason: COMMENT_ONLY });
  return posted;
}
