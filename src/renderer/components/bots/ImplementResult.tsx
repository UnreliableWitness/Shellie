import { useEffect, useState, type ReactNode } from 'react';
import { blocksOf, botModelLabel } from '../../../shared/bots';
import {
  COMMENT_ONLY,
  isAsking,
  wouldAsk,
  type NotBuilt,
} from '../../../shared/botImplement';
import { hasTag, IMPLEMENTER_MARKS } from '../../../shared/botTags';
import type {
  BotRunDetail,
  BotRunView,
  BotTeamRun,
} from '../../../shared/botView';
import { api } from '../../api';
import { compact, duration, eur } from '../../format';
import { useStore } from '../../store';
import { HelpTip, PageHeader } from '../ui';
import { BotAvatar } from './BotAvatar';
import { ItemId, Refused } from './BotBits';
import { BotComment } from './BotComment';
import { implementSaid, outcomeWords } from './botWords';
import { whenWords, type BotLine } from './botLine';
import { useBotActions } from './useBotActions';

type Shown = Pick<BotRunView, 'run' | 'askedBefore' | 'newer' | 'next'> & {
  /** The bot as it is now; left out where no practising run is shown. */
  bot?: BotRunView['bot'];
  /** The item says that nobody has to answer it any more; left out while that is not known. */
  answered?: boolean;
  /** Where the item is, once its tags were read: a build has it, it waits for one, or it is past both. */
  at?: 'building' | 'waiting' | 'past';
};

/** Whether a run is the Implementer's; one that failed or was given up has nothing of a check to tell by. */
export const isImplementRun = ({ run, bot }: BotRunView): boolean =>
  run.implement !== undefined || (bot ? bot.kind : run.botId) === 'implementer';

/** Why no build followed a practice check that came to clear. */
function notBuiltWords({ why, says }: NotBuilt): string {
  switch (why) {
    case 'ok':
      return 'It was not built: building on this computer needs your OK first.';
    case 'agent':
      return `It was not built. ${says ?? 'The bot has no agent that can build.'}`;
    case 'limit':
      return 'It was not built: the bot’s tokens for building were used up for that day.';
    case 'day':
      return 'It was not built: while the bot practises it builds one item a day on a computer, and that day had its one.';
    case 'turn':
      return 'It was not built: another build had its turn on this computer.';
    case 'other':
      return says
        ? `It was not built. ${says}`
        : 'It was not built, and Shellie does not know why.';
  }
}

/** What the check came to, in a sentence; null for questions that are not on the item. */
function why({ run, askedBefore, newer, answered, at }: Shown): string | null {
  switch (run.implement?.result) {
    case 'clear':
      if (at === 'building') return 'It is clear, and it is being built.';
      // A build that came of this check would have its own page here.
      if (run.implement.notBuilt)
        return `It is clear. ${notBuiltWords(run.implement.notBuilt)}`;
      if (run.shadow)
        return 'It is clear. This check was not followed by a build: while the bot practises it builds at most one item a day on a computer, right after its check.';
      if (run.outcome === 'tried')
        return 'It is clear. Nothing is built from a try.';
      return at === 'past'
        ? 'It was clear. The item does not wait for a build any more.'
        : 'It is clear, so it can be built: one item at a time, on a computer where somebody allowed the bot to build.';
    case 'feature':
      return 'This asks for something new. I only take bugs and small changes to what is already there.';
    case 'gave-up':
      return 'Asked three times without a clear answer.';
    case 'person':
      return run.implement.round > 0 || askedBefore
        ? 'Somebody answered that a person does this.'
        : 'A comment says that a person does this, or that it can be closed.';
    default:
      return wouldAsk(run)
        ? run.implement?.waits
          ? 'The item already has questions that wait for an answer, so these are not asked beside them.'
          : null
        : (newer ??
            (answered
              ? 'The item no longer waits for a reply.'
              : 'Waiting for a reply on the item. When someone answers, I read the whole item again.'));
  }
}

/** That nothing was posted, and why not; null where the page need not say it. */
function notPosted({ run, bot }: Shown): string | null {
  if (run.outcome !== 'tried')
    return run.implement?.result === 'feature' ? 'Nothing was posted.' : null;
  if (run.reason === COMMENT_ONLY) return COMMENT_ONLY;
  if (run.draft)
    return 'This was a try with a draft of the bot, so it cannot be posted.';
  // The run stays as it was; the bot may have gone live since.
  return run.shadow
    ? `The bot ${bot?.shadow ? 'is' : 'was'} practising, so nothing was posted.`
    : isPostable(run)
      ? 'This was a try, so nothing was posted.'
      : 'This was a try: there is nothing to post, and the item stays as it was.';
}

/** The outcome of a run without a check to show: it failed, was stopped, or left the item as it was. */
function cameToNothing({ run, next }: Shown): { head: string; words?: string } {
  if (run.outcome === 'lost-claim' && run.reason) return { head: run.reason };
  const head = outcomeWords({ ...run, triage: false });
  if (run.outcome === 'running' || run.reason === COMMENT_ONLY) return { head };
  return {
    head,
    words:
      next === 'once-more'
        ? 'Nothing was posted. The item is tried once more, then left alone.'
        : next === 'left'
          ? 'Nothing was posted. It went wrong twice, so the item is left alone.'
          : 'Nothing was posted.',
  };
}

/** Whether the questions of the run are on the item. */
const hasAsked = (run: BotRunDetail): boolean =>
  isAsking(run.implement) && !wouldAsk(run);

function toneOf(run: BotRunDetail): BotLine['tone'] {
  if (!run.implement) return run.outcome === 'failed' ? 'bad' : 'calm';
  if (run.implement.result === 'clear') return 'on';
  if (wouldAsk(run)) return 'calm';
  return hasAsked(run) ? 'warn' : 'bad';
}

/** What came of the run, in words, before everything else; `children` is what can be done about it. */
export function ImplementOutcome({
  children,
  ...shown
}: Shown & { children?: ReactNode }) {
  const { run } = shown;
  const { head, words } = run.implement
    ? {
        head: implementSaid(run),
        words: [why(shown), notPosted(shown)].filter(Boolean).join(' '),
      }
    : cameToNothing(shown);
  return (
    <section aria-label="What came of it" className="card bot-state">
      <div className={`bot-line is-${toneOf(run)}`}>
        <span className="bot-dot" aria-hidden="true" />
        <div className="bot-line-words">
          <h2>{head}</h2>
          {words && <span>{words}</span>}
          {children}
        </div>
      </div>
    </section>
  );
}

/**
 * Whether what the run would say can go on the item. A draft's words are not the team's bot's, and nothing is asked
 * beside a question that is still open.
 */
export const isPostable = (run: BotRunDetail): boolean =>
  run.outcome === 'tried' &&
  !run.draft &&
  run.comment !== null &&
  !run.implement?.waits;

/** The words of the button that posts, and what follows from it. */
export const postWords = (run: BotRunDetail): { post: string; after: string } =>
  wouldAsk(run)
    ? {
        post: 'Post these questions',
        after:
          'They go on the item in your name. A reply is then looked at, also while the bot practises.',
      }
    : { post: 'Post this comment', after: 'It goes on the item in your name.' };

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section aria-label={title} className="bot-part">
    <span className="bot-rail-label">{title}</span>
    {children}
  </section>
);

/** What the check found: the comment with its questions, what done means and how the bot would do it. */
export function ImplementFound({ run }: { run: BotRunDetail }) {
  const said = run.implement;
  if (!said) return null;
  const ways = said.ways ?? [];
  return (
    <>
      {run.comment !== null && (
        <Part
          title={
            run.posted || run.reason === COMMENT_ONLY
              ? 'The comment, as your colleagues see it'
              : 'What it would have posted'
          }
        >
          <div className="card bot-comment-card">
            <BotComment text={run.comment} />
          </div>
        </Part>
      )}
      {said.criteria.length > 0 && (
        <Part title="What done means">
          <ul className="card bot-done">
            {said.criteria.map((c, i) => (
              <li key={i}>
                <span>{c.text}</span>
                <span className="muted small">{c.from}</span>
              </li>
            ))}
          </ul>
        </Part>
      )}
      {(said.approach || ways.length > 0) && (
        <Part title="How it would do it">
          <div className="card bot-failed">
            {said.approach && <span>{said.approach}</span>}
            {ways.length > 0 && (
              <span className="muted small">
                Works as: {ways.map((w) => w.when).join('; ')}
              </span>
            )}
          </div>
        </Part>
      )}
    </>
  );
}

export const Rail = ({
  title,
  tip,
  children,
}: {
  title: string;
  tip?: ReactNode;
  children: ReactNode;
}) => (
  <section aria-label={title} className="card bot-rail">
    <div className="bot-rail-row">
      <span className="bot-rail-label">
        {title}
        {tip && <> {tip}</>}
      </span>
      {children}
    </div>
  </section>
);

type OnItem = Pick<BotTeamRun, 'tags' | 'closed'> | 'failed' | null;

/** The item as the tracker has it now, null while it loads; `stamp` changes when this page may have changed it. */
function useOnItem(project: string, run: BotRunDetail, stamp: string): OnItem {
  const { itemId } = run;
  const repo = run.repo ?? null;
  const [read, setRead] = useState<{ stamp: string; item: OnItem } | null>(
    null,
  );
  useEffect(() => {
    let live = true;
    const got = (item: OnItem) => live && setRead({ stamp, item });
    api()
      .invoke('bot:teamRun', project, itemId, repo)
      .then(got, () => got('failed'));
    return () => {
      live = false;
    };
  }, [project, itemId, repo, stamp]);
  // Tags from before a post would say that its question is answered.
  return read?.stamp === stamp ? read.item : null;
}

/** Whether a question that was asked waits no longer: another computer took the answer, or the item was closed. */
const isAnswered = (item: OnItem): boolean =>
  item !== null &&
  item !== 'failed' &&
  (item.closed === true || !hasTag(item.tags, IMPLEMENTER_MARKS.asked));

/** Where a clear item is by its tags: a build on this computer or another has it, or it waits for one. */
const whereIs = (item: OnItem): Shown['at'] =>
  item === null || item === 'failed'
    ? undefined
    : hasTag(item.tags, IMPLEMENTER_MARKS.working)
      ? 'building'
      : hasTag(item.tags, IMPLEMENTER_MARKS.clear) && !item.closed
        ? 'waiting'
        : 'past';

function ItemTags({ item }: { item: OnItem }) {
  const tags = item === null || item === 'failed' ? item : item.tags;
  return (
    <Rail title="On the item">
      {tags === null ? (
        <span className="muted small">Loading&hellip;</span>
      ) : tags === 'failed' ? (
        <span className="muted small">The tags could not be read.</span>
      ) : tags.length === 0 ? (
        <span className="muted small">No tags.</span>
      ) : (
        <span className="bot-tags">
          {tags.map((t) => (
            <span key={t} className="tag tag-muted">
              {t}
            </span>
          ))}
        </span>
      )}
    </Rail>
  );
}

/** What was done and when: at its end for a check that has one, at its start otherwise. */
function whenOf(run: BotRunDetail): string {
  if (run.outcome !== 'posted' && run.outcome !== 'tried')
    return `Started ${whenWords(run.startedAt)}`;
  const tried = run.shadow ? 'Practised' : 'Tried';
  const did = run.outcome === 'posted' ? 'Checked' : tried;
  return `${did} ${whenWords(run.endedAt ?? run.startedAt)}`;
}

/** Where Try again is offered; questions that can be posted have a button of their own. */
const canTryAgain = ({ run, newer }: BotRunView): boolean =>
  !newer &&
  !run.draft &&
  (run.outcome === 'failed' ||
    (run.implement !== undefined && !(wouldAsk(run) && isPostable(run))));

/** What the figures of a check are made of, on its page and where it is tried. */
export const UsedTip = () => (
  <HelpTip label="What this check used">
    <p>
      <strong>Tokens</strong> are everything the agent read and wrote in this
      check.
    </p>
    <p>
      <strong>Cost</strong> is those tokens at Shellie&rsquo;s own prices. It is
      left out when Shellie has no price for the model, or the run was cut off.
    </p>
    <p>
      Earlier and later checks of the same item are runs of their own and are
      not in it.
    </p>
  </HelpTip>
);

/** One run of the Implementer: its outcome first, then what it found, with the item and the figures beside it. */
export function ImplementResult({
  project,
  view,
  back,
  open,
  log,
  feedback,
  onChanged,
}: {
  project: string;
  view: BotRunView;
  back: ReactNode;
  /** The button that opens the item in the tracker. */
  open: ReactNode;
  /** The parts every run page has. */
  log: ReactNode;
  feedback: ReactNode;
  onChanged: () => void;
}) {
  const { run, bot, newer } = view;
  const said = run.implement;
  const again = useBotActions(project);
  const post = useBotActions(project);
  const [refused, setRefused] = useState<string | null>(null);
  const [given, setGiven] = useState(false);
  // From the post until the page has the run as it is then: a second press would find nothing to post.
  const [posted, setPosted] = useState(false);
  const onItem = useOnItem(project, run, `${run.outcome}:${given}`);
  const repo = run.repo ?? null;
  const tryAgain = () =>
    void again.run(async () => {
      if (view.byTry) {
        await api().invoke(
          'bot:try',
          project,
          run.botId,
          run.itemId,
          undefined,
          repo,
        );
        // Where the try and what it comes to are shown.
        useStore.getState().go({
          kind: 'bot-try',
          botId: run.botId,
          itemId: run.itemId,
          ...(repo ? { repo } : {}),
        });
        return;
      }
      await api().invoke('bot:retry', project, run.itemId, run.botId, repo);
      setGiven(true);
    });
  const postIt = () =>
    void post.run(async () => {
      setRefused(null);
      const r = await api().invoke('bot:postTry', project, run.id);
      // With its comment on the item the run itself says what is missing, and can be posted again.
      if (!r.ok && r.reason !== COMMENT_ONLY) return setRefused(r.reason);
      setPosted(r.ok);
      onChanged();
    });
  const used = [
    run.tokens ? `${compact(run.tokens)} tokens` : null,
    run.eur !== null ? eur(run.eur) : null,
  ].filter(Boolean);
  const words = postWords(run);
  return (
    <div className="page bots">
      <PageHeader
        inline
        title={
          <>
            <ItemId id={run.itemId} repo={run.repo} /> {run.itemTitle}
          </>
        }
        before={
          <>
            {back}
            {bot && <BotAvatar creature={blocksOf(bot).creature} size={32} />}
          </>
        }
        commands={
          <>
            {canTryAgain(view) && (
              <button
                type="button"
                className="btn"
                disabled={again.busy || given}
                onClick={tryAgain}
              >
                {given ? 'Given to the bots again' : 'Try again'}
              </button>
            )}
            {open}
          </>
        }
      />
      <div className="page-body bots-body">
        {/* Questions that were asked say it where they would say that they wait. */}
        {newer && !hasAsked(run) && <p className="muted small">{newer}</p>}
        <Refused why={again.error} />
        <p className="muted small bot-where">
          {[
            `${whenOf(run)} on this computer`,
            botModelLabel(run.model),
            run.endedAt ? duration(run.startedAt, run.endedAt) : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <ImplementOutcome
          run={run}
          bot={bot}
          askedBefore={view.askedBefore}
          newer={newer}
          answered={isAnswered(onItem)}
          at={whereIs(onItem)}
          next={view.next}
        >
          {isPostable(run) && !newer && (
            <div className="actions actions-start">
              <button
                type="button"
                className="btn btn-primary"
                disabled={post.busy || posted}
                onClick={postIt}
              >
                {words.post}
              </button>
              <span className="muted small">{words.after}</span>
            </div>
          )}
          {said?.notBuilt?.why === 'ok' && bot && (
            <div className="actions actions-start">
              <button
                type="button"
                className="btn"
                onClick={() =>
                  useStore.getState().go({ kind: 'bot', botId: bot.id })
                }
              >
                Open the bot&rsquo;s page
              </button>
            </div>
          )}
          <Refused why={refused ?? post.error} />
        </ImplementOutcome>
        <div className="bot-cols">
          <div className="bot-main">
            <ImplementFound run={run} />
            {run.notes.map((n) => (
              <p key={n} className="muted small">
                {n}
              </p>
            ))}
            {/* Without a check to show, the log is what somebody comes for. */}
            {!said && log}
            {feedback}
          </div>
          <aside className="bot-side">
            <ItemTags item={onItem} />
            {said && said.repositories.length > 0 && (
              <Rail title="Where it would change">
                <span>{said.repositories.join(', ')}</span>
              </Rail>
            )}
            <Rail title="What this check used" tip={<UsedTip />}>
              <span>{used.length > 0 ? used.join(' · ') : 'Not known.'}</span>
              <span className="muted small">
                Tokens and cost of this check only. Building is not in it.
              </span>
            </Rail>
            {said && log}
          </aside>
        </div>
      </div>
    </div>
  );
}
