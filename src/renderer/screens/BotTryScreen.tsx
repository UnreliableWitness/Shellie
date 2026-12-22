import { FIX_UNTESTED, fixSaid, isBuildKey } from '../../shared/botFix';
import { FixBody } from '../components/bots/FixCards';
import { COMMENT_ONLY } from '../../shared/botImplement';
import { isPrKey, itemName } from '../../shared/botPr';
import { useEffect, useRef, useState } from 'react';
import { blocksOf, botModelLabel, NEW_BOT } from '../../shared/bots';
import type { BotPick, BotRunView, BotsView } from '../../shared/botView';
import { api } from '../api';
import { BotAvatar } from '../components/bots/BotAvatar';
import {
  BotStateLine,
  ItemId,
  PrFindings,
  RiskTags,
  WikiChangeCard,
} from '../components/bots/BotBits';
import { BotComment } from '../components/bots/BotComment';
import {
  ImplementFound,
  ImplementOutcome,
  isPostable,
  postWords,
  UsedTip,
} from '../components/bots/ImplementResult';
import { BotBack, BotsLoading, botPage } from '../components/bots/BotsLoading';
import { computerOf, nowLine } from '../components/bots/botWords';
import { botError, useBotActions } from '../components/bots/useBotActions';
import { useBotsState, useTrackerWords } from '../components/bots/useBots';
import { PageHeader } from '../components/ui';
import { compact, duration, eur, shortDate, plural } from '../format';
import { useStore } from '../store';

/** What a pick says under its title: what the bot's own marks say was done with the item. */
export function pickNote(p: BotPick, triage = true, merged = false): string {
  if (isPrKey(p.id) && merged)
    return p.state === 'triaged'
      ? `${p.type} · merged ${shortDate(p.changedAt)} · read · try it again without saving`
      : `${p.type} · merged ${shortDate(p.changedAt)} · not read`;
  if (isPrKey(p.id))
    switch (p.state) {
      case 'claimed':
        return 'a computer is reading it now';
      case 'triaged':
        return `${p.type} · this version was read · try it again without posting`;
      case 'left':
        return `${p.type} · left alone after three failures`;
      case 'new':
        return `${p.type} · by ${p.by ?? 'someone'} · not read`;
    }
  // A failed build is read, as its run's page says.
  if (isBuildKey(p.id))
    switch (p.state) {
      case 'claimed':
        return `${computerOf(p.by)} is reading it now`;
      case 'triaged':
        return `read on ${shortDate(p.changedAt)} · try it again without posting`;
      case 'left':
        return 'left alone after two failures';
      case 'new':
        return p.notTeam
          ? `${p.type} · not read · a real run would skip it: ${p.notTeamWhy ?? 'not by a member of the team'}`
          : `${p.type} · not read`;
    }
  const doing = triage ? 'triaging' : 'checking';
  const done = triage ? 'triaged' : 'checked';
  switch (p.state) {
    case 'claimed':
      return `${computerOf(p.by)} is ${doing} it now`;
    case 'triaged':
      return `${done} on ${shortDate(p.changedAt)}${triage && p.risk ? ` · rated ${p.risk} risk` : ''} · try it again without posting`;
    case 'left':
      return 'left alone after two failures';
    case 'new':
      return `${p.type} · not ${done}`;
  }
}

/**
 * The same for the Implementer. A try looks past what an earlier check came to, so an item it asked about or found
 * clear is picked like a new one, and of those only the type is said. The mark of a failed check is also on what it
 * left to a person. One it is done with it does not take.
 */
export const implementPickNote = (p: BotPick): string =>
  p.state === 'new'
    ? p.type
    : p.state === 'left'
      ? 'left to a person'
      : p.state === 'triaged'
        ? `checked on ${shortDate(p.changedAt)} · the bot is done with it`
        : pickNote(p, false);

/** Try it on an item: see what the bot would say before it may say anything to the team (board 4). */
export function BotTryScreen({
  botId,
  itemId,
  repo,
  draft = false,
}: {
  botId: string;
  itemId?: number;
  /** The repository the item's number counts in (GitHub). */
  repo?: string;
  /** Try the bot's draft of this computer instead of its page. */
  draft?: boolean;
}) {
  const { view, failed, retry, project } = useBotsState();
  // Back to the bot, by its name once it is known.
  const backName =
    (botId === NEW_BOT
      ? view?.making?.draft?.text?.name
      : view?.bots.find((b) => b.bot.id === botId)?.bot.name) || 'Bot';
  const back = <BotBack to={botPage(botId)} label={backName} />;
  if (project === null || view === null)
    return (
      <BotsLoading
        noProject={project === null}
        title="Try a bot"
        failed={failed}
        retry={retry}
        before={back}
      />
    );
  // A bot that is being made is tried as it is drafted.
  const card =
    botId === NEW_BOT
      ? view.making?.draft?.text
        ? view.making
        : undefined
      : view.bots.find((b) => b.bot.id === botId);
  if (!card)
    return (
      <div className="page bots">
        <PageHeader inline title="Try a bot" before={back} />
        <div className="page-body">
          <p>
            {view.brain
              ? 'This bot is not in the project’s brain any more.'
              : view.brainOutdated
                ? 'The project’s brain needs a newer Shellie, so its bots cannot be shown here.'
                : 'The project has no brain any more, so it has no bots.'}
          </p>
        </div>
      </div>
    );
  return (
    <Try
      view={view}
      project={project}
      card={card}
      first={itemId === undefined ? null : { id: itemId, repo: repo ?? null }}
      back={back}
      draft={draft}
    />
  );
}

type Picked = { id: number; repo: string | null };
const pickedOf = (i: BotPick): Picked => ({ id: i.id, repo: i.repo ?? null });
const samePick = (p: Picked | null, i: BotPick): boolean =>
  p !== null && p.id === i.id && p.repo === (i.repo ?? null);

function Try({
  view,
  project,
  card,
  first,
  back,
  draft,
}: {
  view: BotsView;
  project: string;
  card: BotsView['bots'][number];
  first: Picked | null;
  back: React.ReactNode;
  draft: boolean;
}) {
  const go = useStore((s) => s.go);
  const words = useTrackerWords();
  const { run, busy, error, act } = useBotActions(project);
  const name = card.bot.name;
  const triage = card.bot.kind === 'triage';
  const implementer = card.bot.kind === 'implementer';
  const onPr = blocksOf(card.bot).starts === 'pull-request';
  const onBuild = blocksOf(card.bot).starts === 'failed-build';
  const onMerged = blocksOf(card.bot).starts === 'merged-pull-request';
  const thing = onBuild
    ? 'failed build'
    : onMerged
      ? 'merged pull request'
      : onPr
        ? 'pull request'
        : 'item';
  const aThing = onBuild
    ? 'a failed build'
    : onMerged
      ? 'a merged pull request'
      : onPr
        ? 'a pull request'
        : 'an item';
  const said = onBuild
    ? 'The fix it made'
    : onMerged
      ? 'What it would change in the wiki'
      : implementer
        ? 'What it found'
        : 'What it would post';
  const ready = card.agent.model !== null;

  const [query, setQuery] = useState(
    first ? `${first.repo ?? ''}#${first.id}` : '',
  );
  const [items, setItems] = useState<BotPick[] | null>(null);
  const [itemsFailed, setItemsFailed] = useState<string | null>(null);
  // A pick is its number and the repository the number counts in: `#3` of two GitHub repositories are two.
  const [picked, setPicked] = useState<Picked | null>(first);
  const asked = useRef(0);
  useEffect(() => {
    const n = ++asked.current;
    const t = setTimeout(
      () => {
        api()
          .invoke('bot:items', project, query, card.bot.id)
          .then(
            (list) => {
              if (n !== asked.current) return;
              setItems(list);
              setItemsFailed(null);
              setPicked((p) => {
                const still =
                  p &&
                  list.find(
                    (i) =>
                      i.id === p.id &&
                      (p.repo === null || (i.repo ?? null) === p.repo) &&
                      i.state !== 'claimed',
                  );
                const next = still || list.find((i) => i.state !== 'claimed');
                return next ? pickedOf(next) : null;
              });
            },
            (e: unknown) => {
              if (n !== asked.current) return;
              setItems([]);
              setItemsFailed(botError(e));
            },
          );
      },
      query === '' ? 0 : 250,
    );
    return () => clearTimeout(t);
  }, [project, query]);

  // The try this page shows: the one that ended last, as main remembers it.
  const tried = view.tried;
  const mine = view.running?.kind === 'try' ? view.running : null;
  const [shown, setShown] = useState<BotRunView | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const triedRun = tried?.runId ?? null;
  const triedFailed = !!tried?.reason;
  // Read again whenever the view is: posted or thrown away in another window shows here too.
  useEffect(() => {
    let live = true;
    setShown((s) => (s && s.run.id === triedRun ? s : null));
    if (triedRun === null || triedFailed) return;
    api()
      .invoke('bot:run', project, triedRun)
      .then(
        (r) => live && setShown(r),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [project, triedRun, triedFailed, view]);

  const start = (id: number, repo: string | null) => {
    setRefused(null);
    void run(() =>
      api().invoke(
        'bot:try',
        project,
        card.bot.id,
        id,
        draft || undefined,
        repo,
      ),
    );
  };
  const post = async () => {
    if (!shown) return;
    const id = shown.run.id;
    await run(async () => {
      const r = await api().invoke('bot:postTry', project, id);
      // With its comment on the item the run itself says what is missing.
      if (!r.ok && r.reason !== COMMENT_ONLY) return setRefused(r.reason);
      setRefused(null);
      setShown(await api().invoke('bot:run', project, id));
    });
  };
  const going = mine !== null || view.queuedTry !== null;
  const r = shown?.run ?? null;
  // In a small window the result shows below the list: bring it into view when a new one comes.
  const result = useRef<HTMLElement>(null);
  const resultId = r?.id ?? null;
  useEffect(() => {
    if (resultId === null) return;
    const el = result.current;
    if (el && el.getBoundingClientRect().top > window.innerHeight)
      el.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [resultId]);
  // A newer run of the item has it: what this one would ask may be answered.
  const canPost = r !== null && isPostable(r) && !shown?.newer;
  const took = r?.endedAt ? duration(r.startedAt, r.endedAt) : null;

  return (
    <div className="page bots">
      <PageHeader
        inline
        title={draft ? `Try your draft of ${name}` : `Try ${name} on ${aThing}`}
        before={
          <>
            {back}
            <BotAvatar creature={card.creature} size={40} />
          </>
        }
      />
      <div className="page-body bots-body">
        <p className="muted bot-intro">
          {draft
            ? `It runs on this computer with your draft of the job, not the team’s. Nothing reaches ${words.tracker}: what a draft says cannot be posted.`
            : `It runs on this computer with the job as it is in your brain now, changes you have not shared included. ${onBuild ? `Nothing reaches ${words.tracker} until you push the fix or open a pull request.` : `Nothing reaches ${words.tracker} unless you ${onMerged ? 'save' : 'post'} it.`}`}{' '}
          {!draft &&
            card.draft?.text &&
            'Your draft is not used. Try that from The job on its page. '}
          {card.agent.model !== null &&
            `It runs with ${botModelLabel(card.agent.model)}.`}
        </p>
        {!ready && (
          <p role="status" className="bot-need">
            A try needs an agent.{' '}
            <button
              type="button"
              className="link"
              onClick={() => go(botPage(card.bot.id))}
            >
              Choose one for {name || 'the bot'}
            </button>
          </p>
        )}
        <div className="bot-cols">
          <section className="bot-pick" aria-label={`Pick ${aThing}`}>
            <h2 className="home-band-title">Pick {aThing}</h2>
            <div className="card bot-pick-card">
              <label htmlFor="bot-find" className="visually-hidden">
                Find a{' '}
                {onBuild
                  ? 'failed build'
                  : onPr || onMerged
                    ? 'pull request'
                    : words.item}
              </label>
              <input
                id="bot-find"
                type="search"
                className="field"
                placeholder="Find by number or words"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {items === null ? (
                <p className="muted small bot-pick-note">Loading&hellip;</p>
              ) : itemsFailed ? (
                <p role="alert" className="small text-red bot-pick-note">
                  {words.tracker} could not be asked: {itemsFailed}
                </p>
              ) : items.length === 0 ? (
                <p className="muted small bot-pick-note">
                  {onBuild
                    ? 'No failed build of the last 30 days matches.'
                    : onMerged
                      ? 'No pull request merged in the last 60 days matches.'
                      : onPr
                        ? 'No open pull request matches.'
                        : `No ${words.item} matches.`}
                </p>
              ) : (
                <div
                  role="radiogroup"
                  aria-label={
                    onBuild
                      ? 'Failed builds'
                      : onPr || onMerged
                        ? 'Pull requests'
                        : `${words.Item}s`
                  }
                  className="bot-picks"
                >
                  {items.map((i) => (
                    <label
                      key={`${i.repo ?? ''}#${i.id}`}
                      className={`bot-pick-row${i.state === 'claimed' ? ' is-off' : ''}`}
                    >
                      <input
                        type="radio"
                        name="bot-item"
                        checked={samePick(picked, i)}
                        disabled={i.state === 'claimed' || going}
                        onChange={() => setPicked(pickedOf(i))}
                      />
                      <span className="bot-pick-words">
                        <span>
                          <ItemId id={i.id} repo={i.repo} /> {i.title}
                        </span>
                        <span className="muted small">
                          {implementer
                            ? implementPickNote(i)
                            : pickNote(i, triage, onMerged)}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
            <div className="actions">
              <button
                type="button"
                // Once a result is there, what to do with it is the main thing; another run is not.
                className={r ? 'btn' : 'btn btn-primary'}
                disabled={picked === null || !ready || going || busy}
                onClick={() => picked !== null && start(picked.id, picked.repo)}
              >
                {picked === null
                  ? `Run ${name}`
                  : `Run ${name} on ${itemName(picked.id, items?.find((i) => samePick(picked, i))?.title, picked.repo)}`}
              </button>
            </div>
            <p className="muted small">
              {onBuild
                ? 'A try makes a fix that waits for you like any other; the build keeps no mark.'
                : onPr || onMerged
                  ? 'A pull request it read before is a good test after you change the job.'
                  : implementer
                    ? 'You can pick any open item that nobody has started, triaged or not, also one it asked about, found clear or left to a person.'
                    : `An item that was ${triage ? 'triaged' : 'checked'} before is a good test after you change the job.`}{' '}
              A try counts against today&rsquo;s limit.
            </p>
          </section>

          <section className="bot-main" aria-label={said} ref={result}>
            <div className="home-band-head">
              <h2 className="home-band-title">{said}</h2>
              {r && !r.posted && !onBuild && (
                <span className="tag tag-muted">
                  {onMerged ? 'Nothing was saved' : 'Nothing was posted'}
                </span>
              )}
            </div>
            {error && (
              <p role="alert" className="text-red">
                {error}
              </p>
            )}
            {mine ? (
              <div className="card bot-waits">
                <BotStateLine
                  line={nowLine(view, null)}
                  onAction={act}
                  busy={busy}
                />
              </div>
            ) : view.queuedTry ? (
              <p role="status" className="muted">
                Starts when the run on{' '}
                {view.running
                  ? itemName(
                      view.running.itemId,
                      view.running.itemTitle,
                      view.running.repo,
                    )
                  : 'another item'}{' '}
                ends.
              </p>
            ) : r?.posted ? (
              <p role="status">
                {onMerged
                  ? 'Saved in the wiki.'
                  : `Posted to ${itemName(r.itemId, r.itemTitle, r.repo)}.`}{' '}
                {implementer
                  ? r.implement?.asked &&
                    'A reply on the item is looked at, also while the bot practises.'
                  : onMerged
                    ? `It counts as ${name}’s reading of ${itemName(r.itemId, null, r.repo)}: no other computer takes it.`
                    : onPr
                      ? `It counts as ${name}’s reading of this version: no other computer takes it.`
                      : `It counts as ${triage ? 'the item’s triage' : `${name}’s check of the item`}: the tags are on and no other computer takes it.`}{' '}
                {triedRun && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => go({ kind: 'bot-run', runId: triedRun })}
                  >
                    Read the run
                  </button>
                )}
              </p>
            ) : tried?.reason ? (
              <div className="card bot-failed" role="alert">
                <strong>
                  The try on{' '}
                  {itemName(
                    tried.itemId,
                    items?.find(
                      (i) =>
                        i.id === tried.itemId &&
                        (i.repo ?? null) === (tried.repo ?? null),
                    )?.title,
                    tried.repo,
                  )}{' '}
                  did not finish.
                </strong>
                <span>{tried.reason}</span>
              </div>
            ) : r?.fix ? (
              <>
                <div className="card keeper-card">
                  <strong>
                    {r.fix.commit ? (
                      <>
                        A fix for{' '}
                        <span className="keeper-page">{r.fix.step}</span>
                      </>
                    ) : (
                      fixSaid(r.fix)
                    )}
                  </strong>
                  <FixBody fix={r.fix} diff={r.fixDiff ?? ''} />
                </div>
                <p className="muted small bot-where">
                  {[
                    `on ${itemName(r.itemId, r.itemTitle, r.repo)}`,
                    botModelLabel(r.model),
                    r.tokens ? `${compact(r.tokens)} tokens` : null,
                    r.eur !== null ? eur(r.eur) : null,
                    took,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <div className="actions bot-try-actions">
                  {r.fix.commit && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => go({ kind: 'bots' })}
                    >
                      Go to the fix
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => start(r.itemId, r.repo ?? null)}
                  >
                    Run again
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => go(botPage(card.bot.id, 'job'))}
                  >
                    {r.draft ? 'Back to the draft' : 'Edit the job'}
                  </button>
                </div>
                <p className="muted small">
                  {r.fix.commit
                    ? `The fix waits for you on the Bots page: push it, open it as a pull request, or discard it. ${FIX_UNTESTED}`
                    : 'Nothing was changed.'}
                </p>
              </>
            ) : r?.wiki ? (
              <>
                <WikiChangeCard
                  change={r.wikiChange}
                  wikiName={r.wiki.wiki.name}
                  saved={null}
                />
                <p className="muted small bot-where">
                  {[
                    `on ${itemName(r.itemId, r.itemTitle, r.repo)}`,
                    botModelLabel(r.model),
                    r.tokens ? `${compact(r.tokens)} tokens` : null,
                    r.eur !== null ? eur(r.eur) : null,
                    took,
                    r.read.length > 0 ? `opened ${r.read.length}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {refused && (
                  <p role="alert" className="text-red">
                    {refused}
                  </p>
                )}
                <div className="actions bot-try-actions">
                  {!r.draft && r.wiki.change && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy}
                      onClick={() => void post()}
                    >
                      Save it in the wiki
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => start(r.itemId, r.repo ?? null)}
                  >
                    Run again
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => go(botPage(card.bot.id, 'job'))}
                  >
                    {r.draft ? 'Back to the draft' : 'Edit the job'}
                  </button>
                  <span className="grow" />
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={busy}
                    onClick={() =>
                      void run(() => api().invoke('bot:dropTry', project, r.id))
                    }
                  >
                    Discard
                  </button>
                </div>
                <p className="muted small">
                  {r.draft
                    ? 'This is what your draft would change. Save the draft for the team before the bot writes with it.'
                    : r.wiki.change
                      ? `Saving it here counts as ${name}’s reading of ${itemName(r.itemId, null, r.repo)}: no other computer takes it. The page is read again first; when it no longer has the passage, nothing is saved.`
                      : 'Nothing is saved, and the pull request keeps no mark.'}
                </p>
              </>
            ) : r ? (
              <>
                {r.implement ? (
                  <>
                    <ImplementOutcome
                      run={r}
                      askedBefore={shown?.askedBefore}
                      newer={shown?.newer}
                    />
                    <ImplementFound run={r} />
                  </>
                ) : (
                  <div className="card bot-comment-card">
                    {r.comment ? (
                      <BotComment text={r.comment} />
                    ) : (
                      <p className="muted">
                        {r.custom?.nothing
                          ? `It has nothing to say about this ${thing}.`
                          : r.custom
                            ? 'It writes no comment.'
                            : 'It wrote nothing.'}
                      </p>
                    )}
                    <div className="bot-comment-foot">
                      <span className="muted small">
                        {r.pr
                          ? r.pr.findings.length > 0
                            ? `And ${plural(r.pr.findings.length, 'comment')} on lines, below`
                            : 'No comments on lines'
                          : 'Tags it would add'}
                      </span>
                      {r.pr ? null : r.custom ? (
                        // The tags it chose; its own mark is how it never reads the item twice.
                        r.custom.tags.map((t) => (
                          <span key={t} className="tag tag-muted">
                            {t}
                          </span>
                        ))
                      ) : (
                        <>
                          <span className="tag tag-muted">triaged</span>
                          <RiskTags
                            size={r.report?.size ?? null}
                            risk={r.report?.risk ?? null}
                          />
                        </>
                      )}
                    </div>
                  </div>
                )}
                {r.pr && <PrFindings findings={r.pr.findings} />}
                <p className="muted small bot-where">
                  {[
                    `on ${itemName(r.itemId, r.itemTitle, r.repo)}`,
                    botModelLabel(r.model),
                    r.tokens ? `${compact(r.tokens)} tokens` : null,
                    r.eur !== null ? eur(r.eur) : null,
                    took,
                    r.read.length > 0 ? `opened ${r.read.length}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  {r.implement && (
                    <>
                      {' '}
                      <UsedTip />
                    </>
                  )}
                </p>
                {refused && (
                  <p role="alert" className="text-red">
                    {refused}
                  </p>
                )}
                <div className="actions bot-try-actions">
                  {(r.implement ? canPost : !r.draft) && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy || !r.comment}
                      onClick={() => void post()}
                    >
                      {r.implement
                        ? postWords(r).post
                        : `Post it to ${itemName(r.itemId, r.itemTitle, r.repo)}`}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => start(r.itemId, r.repo ?? null)}
                  >
                    Run again
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => go(botPage(card.bot.id, 'job'))}
                  >
                    {r.draft ? 'Back to the draft' : 'Edit the job'}
                  </button>
                  <span className="grow" />
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={busy}
                    onClick={() =>
                      void run(() => api().invoke('bot:dropTry', project, r.id))
                    }
                  >
                    Discard
                  </button>
                </div>
                <p className="muted small">
                  {r.draft
                    ? 'This is what your draft would say. Save the draft for the team before the bot posts with it.'
                    : r.implement
                      ? canPost
                        ? postWords(r).after
                        : shown?.newer
                      : onPr
                        ? `Posting it here counts as ${name}’s reading of this version of ${itemName(r.itemId, null, r.repo)}: no other computer takes it.`
                        : `Posting it here counts as ${triage ? 'the triage' : `${name}’s check`} of #${r.itemId}: the tags go on and no other computer takes the item.`}
                </p>
              </>
            ) : (
              <p className="muted">
                Pick {aThing} and run {name} on it.{' '}
                {onBuild
                  ? 'The fix it makes shows here.'
                  : onMerged
                    ? 'What it would change in the wiki shows here.'
                    : 'What it would say shows here.'}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
