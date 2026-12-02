import { askFocusCommand } from '../components/ask';
import { dreamThreadKey } from '../../shared/askProgress';
import { ChevronLeft16Regular } from '@fluentui/react-icons';
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  DreamDiffLine,
  DreamEvidence,
  DreamFileDiff,
  DreamFileTexts,
  DreamProposal,
  DreamResult,
} from '../../shared/dreams';
import { brainWaiting, keptOn } from '../../shared/dreams';
import { errorMessage } from '../../shared/errors';
import { LEAK_IN_BRANCH, LEAK_UNCHECKED } from '../../shared/secrets';

const ELLIPSIS = String.fromCharCode(0x2026);
import { api } from '../api';
import {
  checkLine,
  dreamTaskName,
  KIND_LABEL,
  shortDate,
  taken,
  whenWords,
} from '../components/dreams/dreamWords';
import { DreamConflictClaims } from '../components/dreams/DreamConflictClaims';
import { ProposalGroup } from '../components/dreams/ProposalGroup';
import { spacedNumber } from '../components/dreams/folders';
import { useDreamsState } from '../components/dreams/useDreams';
import { useBusyCall } from '../hooks/useBusyCall';
import {
  DreamAsk,
  adjustingSentence,
  NO_DRAFT,
  type AskDraft,
} from '../components/dreams/DreamAsk';
import { DreamsLoading } from '../components/dreams/DreamsLoading';
import { DiffView } from '../components/review/DiffView';
import { ConfirmBar, PageHeader } from '../components/ui';
import { useContributeCommands } from '../commands/registry';
import type { Command } from '../commands/types';
import { plural } from '../format';
import { useStore } from '../store';

const MINUS = String.fromCharCode(0x2212);

/** A quote's caption, by who Shellie found said it in the task's turns; a quote found nowhere says only where from. */
const WHO_CAPTION: Record<DreamEvidence['who'], string> = {
  you: 'You, in',
  agent: 'The agent, in',
  unknown: 'From',
  commit: 'Merged, in',
};

/**
 * One repo's dream result, for review (spec section 8): the proposals, each with where it comes from and what it
 * changes; drop some, ask for a change to one, send the rest as a pull request or discard the dream. Every count comes from the view main holds.
 */
export function DreamScreen({
  repoId,
  proposalId,
}: {
  repoId: string;
  /** The proposal to open on; the first that is kept otherwise. */
  proposalId?: string;
}) {
  const { view, failed, retry } = useDreamsState();
  const go = useStore((s) => s.go);
  const repo = view?.repos.find((r) => r.id === repoId) ?? null;
  const res = repo?.state.result ?? null;
  // Opened, discarded or never there: nothing to review here.
  const gone = view !== null && res === null;
  useEffect(() => {
    if (gone) go({ kind: 'dreams' });
  }, [gone, go]);
  if (view === null)
    return (
      <DreamsLoading
        title="Dream"
        message="The dream could not be loaded"
        failed={failed}
        retry={retry}
      />
    );
  if (!repo || !res) return null;
  return (
    <Review
      key={res.id}
      repoName={repo.name}
      result={res}
      proposalId={proposalId}
    />
  );
}

type DiffState = { files: DreamFileDiff[] } | { error: string };

function Review({
  repoName,
  result,
  proposalId,
}: {
  repoName: string;
  result: DreamResult;
  proposalId?: string;
}) {
  const go = useStore((s) => s.go);
  const ids = useId();
  // The repo's side first, then the brain's: the order of the list.
  const proposals = useMemo(
    () => [
      ...result.proposals.filter((p) => p.target === 'repo'),
      ...result.proposals.filter((p) => p.target === 'brain'),
    ],
    [result.proposals],
  );
  const [chosenId, setChosenId] = useState(
    () =>
      (
        proposals.find((p) => p.id === proposalId) ??
        proposals.find((p) => !p.dropped) ??
        proposals[0]
      )?.id ?? null,
  );
  // A sign that an ask ended leads to its proposal, also when the page is already up.
  const opened = useRef(proposalId);
  useEffect(() => {
    if (!proposalId || opened.current === proposalId) return;
    opened.current = proposalId;
    if (proposals.some((p) => p.id === proposalId)) setChosenId(proposalId);
  }, [proposalId, proposals]);
  const chosen =
    proposals.find((p) => p.id === chosenId) ?? proposals[0] ?? null;
  // The call under way (`open` or `discard`), and what the last one failed with.
  const { busy, setBusy, error, setError, call } = useBusyCall();
  // A Drop or Undo asked for: its buttons stay off until the view main sends shows it (or the call fails).
  const [pendingDrop, setPendingDrop] = useState<{
    id: string;
    dropped: boolean;
  } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // What main refused the push for (a stored secret in the branch, or a branch it could not check), until answered.
  const [leak, setLeak] = useState<string | null>(null);
  // Whether Shellie can make a pull request for this repo; null until known.
  const [target, setTarget] = useState<{
    available: boolean;
    reason: string | null;
  } | null>(null);
  useEffect(() => {
    let live = true;
    void api()
      .invoke('dream:prTarget', result.repoId)
      .then(
        (t) => t,
        // Not known here: main decides when the button is pressed, and the notice says what it did.
        () => ({ available: true, reason: null }),
      )
      .then((t) => {
        if (live) setTarget(t);
      });
    return () => {
      live = false;
    };
  }, [result.repoId]);
  const kept = keptOn(result, 'repo').length;
  const repoProposals = proposals.filter((p) => p.target === 'repo');
  const brainProposals = proposals.filter((p) => p.target === 'brain');
  // The brain's proposals Add to the brain sends: the kept ones not added yet.
  const toAdd = brainWaiting(result).length;
  const brainName = result.brain?.brainName ?? null;
  // Nothing left to add (all dropped, or the rest added): the press only closes the brain's part, as main allows.
  const brainAction =
    toAdd === 0 ? 'Close the brain part' : `Add ${toAdd} to the brain`;
  // A side that waits keeps the result open when the other one is done.
  const brainOpen = result.brain !== null && !result.brain.done && toAdd > 0;
  // The secret prompt is about the proposals as they were checked: a Drop or Undo since asks the check again.
  const keptIds = proposals
    .filter((p) => !p.dropped)
    .map((p) => p.id)
    .join(' ');
  useEffect(() => setLeak(null), [keptIds]);
  const closing =
    busy === 'open' || busy === 'discard' || busy === 'pr' || busy === 'brain';
  useEffect(() => {
    if (
      pendingDrop &&
      proposals.find((p) => p.id === pendingDrop.id)?.dropped ===
        pendingDrop.dropped
    )
      setPendingDrop(null);
  }, [pendingDrop, proposals]);

  // Each proposal's changes, fetched once per commit and kept: a Drop, an Undo or a call under way re-renders none
  // of them, and an ask that changed the proposal (a new commit) fetches them again.
  const [diffs, setDiffs] = useState<Record<string, DiffState>>({});
  const asked = useRef(new Set<string>());
  // The key each proposal's changes are wanted under now: an answer for an older commit is kept, not shown.
  const wanted = useRef(new Map<string, string>());
  const chosenPid = chosen?.id ?? null;
  // A conflict has no files: its claims show instead.
  const diffKey =
    chosen && chosen.kind !== 'conflict'
      ? `${result.repoId}/${result.id}/${chosen.id}/${chosen.commit}`
      : null;
  useEffect(() => {
    if (!chosenPid || !diffKey) return;
    wanted.current.set(chosenPid, diffKey);
    if (asked.current.has(diffKey)) {
      // Fetched before (an Undo went back to this commit): it is the one to show again.
      setDiffs((d) =>
        d[diffKey] && d[`shown/${chosenPid}`] !== d[diffKey]
          ? { ...d, [`shown/${chosenPid}`]: d[diffKey] }
          : d,
      );
      return;
    }
    asked.current.add(diffKey);
    // Kept by its key whenever it comes, also once another proposal is chosen.
    void api()
      .invoke('dream:diff', result.repoId, chosenPid)
      .then(
        (files): DiffState => ({ files }),
        (e: unknown): DiffState => ({ error: errorMessage(e) }),
      )
      .then((state) =>
        setDiffs((d) => ({
          ...d,
          [diffKey]: state,
          // Until the new commit's changes are here the last ones stay on screen: nothing blinks.
          ...(wanted.current.get(chosenPid) === diffKey
            ? { [`shown/${chosenPid}`]: state }
            : {}),
        })),
      );
  }, [chosenPid, diffKey, result.repoId]);

  // The ask whose own change the pane shows, per proposal (its `at`); none shows the whole proposal.
  const [shownAsk, setShownAsk] = useState<Record<string, string>>({});
  const [askDiffs, setAskDiffs] = useState<Record<string, DiffState>>({});
  const askedAsks = useRef(new Set<string>());
  /** Counts up when a change that could not be read is asked for again. */
  const [askAgain, setAskAgain] = useState(0);
  // Only an ask that still stands can be shown: one taken back, or gone with a retry, shows the whole again.
  const shownAt =
    chosen && shownAsk[chosen.id]
      ? (chosen.adjustments?.find(
          (a) => a.at === shownAsk[chosen.id] && a.after && !a.undone,
        )?.at ?? null)
      : null;
  const askKey =
    chosen && shownAt
      ? `${result.repoId}/${result.id}/${chosen.id}/ask/${shownAt}`
      : null;
  useEffect(() => {
    if (!chosenPid || !askKey || !shownAt || askedAsks.current.has(askKey))
      return;
    askedAsks.current.add(askKey);
    void api()
      .invoke('dream:diff', result.repoId, chosenPid, shownAt)
      .then(
        (files): DiffState => ({ files }),
        (e: unknown): DiffState => ({ error: errorMessage(e) }),
      )
      .then((state) => {
        // One that could not be read is asked for again the next time it is wanted.
        if ('error' in state) askedAsks.current.delete(askKey);
        setAskDiffs((d) => ({ ...d, [askKey]: state }));
      });
  }, [chosenPid, askKey, shownAt, result.repoId, askAgain]);

  // What is being written in each proposal's box, kept while another proposal is read.
  // In the store, by the proposal's key: kept while another page shows, and where a waiting ask goes back to.
  const draftKey =
    chosenPid === null ? null : dreamThreadKey(result.repoId, chosenPid);
  const draft =
    useStore((s) => (draftKey ? s.askDrafts[draftKey] : undefined)) ?? NO_DRAFT;
  const setDraft = useCallback(
    (update: (d: AskDraft) => AskDraft) => {
      if (draftKey !== null) useStore.getState().setAskDraft(draftKey, update);
    },
    [draftKey],
  );
  // The ask being worked on (one per result): what it changes must not change under it.
  const adjusting = adjustingSentence(result);

  const drop = async (p: DreamProposal, dropped: boolean) => {
    setPendingDrop({ id: p.id, dropped });
    setError(null);
    try {
      await api().invoke('dream:drop', result.repoId, p.id, dropped);
    } catch (e) {
      setPendingDrop(null);
      setError(errorMessage(e));
    }
  };
  const dropping = (p: DreamProposal) =>
    closing ||
    adjusting !== null ||
    pendingDrop?.id === p.id ||
    taken(result, p);

  const openAsTask = () =>
    call('open', async () => {
      const { branch } = await api().invoke('dream:openAsTask', result.repoId);
      go({
        kind: 'new-task',
        repoId: result.repoId,
        dream: {
          id: result.id,
          branch,
          name: dreamTaskName(
            result.at,
            result.repoId,
            useStore.getState().tasks,
          ),
        },
      });
    });

  // The old way to change a proposal, kept in the palette: a task on the dream's branch.
  const openNow = useRef(openAsTask);
  useEffect(() => {
    openNow.current = openAsTask;
  });
  const canOpen =
    kept > 0 && result.repoDone === null && !closing && adjusting === null;
  const commands = useMemo<Command[]>(
    () => [
      ...(canOpen
        ? [
            {
              id: 'dream.openAsTask',
              title: 'Open this dream as a task',
              group: 'tasks' as const,
              run: () => void openNow.current(),
            },
          ]
        : []),
      ...(draftKey
        ? [askFocusCommand(() => useStore.getState().focusAsk(draftKey))]
        : []),
    ],
    [canOpen, draftKey],
  );
  useContributeCommands('dream', commands);

  /** Create pull request (or Push branch): the dream closes when it worked; a secret finding asks first. */
  const send = (pushAnyway: boolean) => {
    setLeak(null);
    setBusy('pr');
    setError(null);
    return api()
      .invoke('dream:pr', result.repoId, pushAnyway)
      .then(
        (sent) => {
          useStore
            .getState()
            .notify(
              'info',
              sent.kind === 'pr'
                ? `Pull request !${sent.id} created from the dream`
                : `Branch ${sent.branch} pushed`,
            );
          // The brain's side still waits: the result stays, with this side's line.
          if (!brainOpen) go({ kind: 'dreams' });
        },
        (e: unknown) => {
          const message = errorMessage(e);
          if (message.includes(LEAK_IN_BRANCH))
            setLeak(`${LEAK_IN_BRANCH}. Push anyway?`);
          else if (message.includes(LEAK_UNCHECKED))
            setLeak(`${LEAK_UNCHECKED}. Push anyway?`);
          else setError(message);
        },
      )
      .finally(() => setBusy((b) => (b === 'pr' ? null : b)));
  };

  /** Add to the brain: the kept brain proposals go in; one whose page changed since stays, marked. */
  const toBrain = () =>
    call('brain', async () => {
      const out = await api().invoke('dream:toBrain', result.repoId);
      const where = brainName ? `the ${brainName} brain` : 'the brain';
      useStore
        .getState()
        .notify(
          'info',
          out.added === 0 && out.skipped === 0
            ? `Nothing more goes to ${where}`
            : [
                ...(out.added > 0 ? [`${out.added} added to ${where}`] : []),
                ...(out.skipped > 0
                  ? [`${out.skipped} skipped: the page changed since`]
                  : []),
              ].join(' · '),
        );
    });

  const discard = () => {
    setConfirmDiscard(false);
    return call('discard', async () => {
      await api().invoke('dream:discard', result.repoId);
      go({ kind: 'dreams' });
    });
  };

  const rowId = (p: DreamProposal) => `${ids}-p-${p.id}`;
  /** Up and Down on a proposal's own button move between proposals. */
  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if (!(e.target as HTMLElement).classList.contains('dream-proposal-pick'))
      return;
    const i = proposals.findIndex((p) => p.id === chosen?.id);
    const next =
      proposals[
        Math.min(
          proposals.length - 1,
          Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)),
        )
      ];
    if (!next) return;
    e.preventDefault();
    setChosenId(next.id);
    document.getElementById(rowId(next))?.focus();
  };

  const check = checkLine(result.removedByCheck);
  const pushOnly = target !== null && !target.available;
  const sendLabel = pushOnly ? 'Push branch' : 'Create pull request';
  /** "Create pull request waits: a change to … is being made." */
  const waitsFor = (action: string) =>
    adjusting
      ? `${action} waits: ${adjusting.charAt(0).toLowerCase()}${adjusting.slice(1)}.`
      : null;
  const repoDone = result.repoDone;
  const repoDoneLine = !repoDone
    ? null
    : repoDone.as === 'pr'
      ? repoDone.pr
        ? `Pull request !${repoDone.pr.id} created`
        : 'Pull request created'
      : repoDone.as === 'pushed'
        ? `Branch ${repoDone.branch ?? result.branch} pushed`
        : repoDone.taskName
          ? `Opened as task “${repoDone.taskName}”`
          : 'Opened as a task';
  const group = {
    chosenId: chosen?.id ?? null,
    adjustingId: result.adjusting?.proposalId ?? null,
    rowId,
    onChoose: (p: DreamProposal) => setChosenId(p.id),
    onUndo: (p: DreamProposal) => void drop(p, false),
    undoOff: dropping,
    onListKey,
  };
  const parts =
    repoProposals.length === 0
      ? `the ${brainName ?? 'project’s'} brain’s pages`
      : brainProposals.length === 0
        ? 'this repo’s skills and rules'
        : `this repo’s skills and rules and to the ${brainName ?? 'project’s'} brain’s pages`;
  const then =
    brainProposals.length === 0
      ? pushOnly
        ? 'push the branch'
        : 'create a pull request'
      : repoProposals.length === 0
        ? 'add them to the brain'
        : 'send each group on its way';
  return (
    <div className="page dream-review">
      <PageHeader
        inline
        title={`What ${repoName}’s sessions taught`}
        before={
          <button
            type="button"
            className="btn btn-subtle btn-sm"
            onClick={() => useStore.getState().go({ kind: 'dreams' })}
          >
            <ChevronLeft16Regular aria-hidden="true" /> Dreams
          </button>
        }
        commands={
          <button
            type="button"
            className="btn"
            disabled={closing}
            onClick={() => setConfirmDiscard(true)}
          >
            Discard dream
          </button>
        }
      />
      <div className="dream-review-meta muted small">
        <span>{`Dreamt ${whenWords(result.at, Date.now())} from ${plural(result.sessions, 'session')}`}</span>
        <span className="mono">{result.model}</span>
        <span>{`${spacedNumber(result.tokens)} tokens`}</span>
        <span className="mono">{result.branch}</span>
      </div>
      <p className="dream-review-note">
        {`Shellie proposes these changes to ${parts}, from your past sessions. Drop what you don’t want, ask for a change where one is nearly right, then ${then}.`}
      </p>
      {pushOnly && repoProposals.length > 0 && !repoDone && (
        <p className="muted small dream-review-note">
          {`Shellie cannot make a pull request here: ${target?.reason ?? 'unknown reason'}. It pushes the branch instead.`}
        </p>
      )}
      {leak && (
        <ConfirmBar
          message={leak}
          confirmLabel="Push anyway"
          onConfirm={() => void send(true)}
          onCancel={() => setLeak(null)}
        />
      )}
      {confirmDiscard && (
        <ConfirmBar
          message="Discard this dream? Its branch and proposals are removed. The ideas are remembered so they are not proposed again without new evidence."
          confirmLabel="Discard"
          onConfirm={() => void discard()}
          onCancel={() => setConfirmDiscard(false)}
        />
      )}
      {error && (
        <p role="alert" className="text-red dream-review-note">
          {error}
        </p>
      )}
      {result.reverted.length > 0 && (
        <p className="text-warn small dream-review-note">
          {`Changes outside the allowed folders were removed: ${result.reverted.join(', ')}`}
        </p>
      )}
      <div className="dream-review-body">
        <nav aria-label="Proposal list" className="dream-review-list">
          {repoProposals.length > 0 && (
            <ProposalGroup
              {...group}
              title={`Skills and rules · ${kept} kept`}
              listLabel="Skill and rule proposals"
              proposals={repoProposals}
              done={repoDoneLine}
              waits={waitsFor(sendLabel)}
              actions={
                <>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={
                      kept === 0 ||
                      closing ||
                      target === null ||
                      adjusting !== null
                    }
                    title={adjusting ?? undefined}
                    onClick={() => void send(false)}
                  >
                    {busy === 'pr' ? `Sending${ELLIPSIS}` : sendLabel}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!canOpen}
                    title="Work on these proposals in a task, on the dream's branch"
                    onClick={() => void openAsTask()}
                  >
                    Open as a task
                  </button>
                </>
              }
            />
          )}
          {brainProposals.length > 0 && (
            <ProposalGroup
              {...group}
              title={`Brain · ${brainName === null ? '' : `${brainName} · `}${keptOn(result, 'brain').length} kept`}
              listLabel="Brain proposals"
              proposals={brainProposals}
              done={
                !result.brain?.done
                  ? null
                  : result.brain.done.added > 0
                    ? 'Added to the brain'
                    : 'Brain part closed'
              }
              waits={waitsFor(
                toAdd === 0 ? 'Close the brain part' : 'Add to the brain',
              )}
              actions={
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={closing || adjusting !== null}
                  title={adjusting ?? undefined}
                  onClick={() => void toBrain()}
                >
                  {busy === 'brain'
                    ? `${toAdd === 0 ? 'Closing' : 'Adding'}${ELLIPSIS}`
                    : brainAction}
                </button>
              }
            />
          )}
          {check && <p className="muted small">{check}</p>}
        </nav>
        {chosen && (
          <Detail
            key={chosen.id}
            result={result}
            proposal={chosen}
            diff={
              askKey
                ? (askDiffs[askKey] ?? null)
                : diffKey
                  ? (diffs[diffKey] ?? diffs[`shown/${chosen.id}`] ?? null)
                  : null
            }
            shownAsk={shownAt}
            onShowAsk={(at) => {
              // Asked for again after it could not be read: fetched again.
              if (at !== null && at === shownAt && askKey) {
                const was = askDiffs[askKey];
                if (was && 'error' in was) {
                  setAskDiffs(({ [askKey]: _gone, ...rest }) => rest);
                  setAskAgain((n) => n + 1);
                }
                return;
              }
              setShownAsk((s) => {
                const { [chosen.id]: _was, ...rest } = s;
                return at === null ? rest : { ...rest, [chosen.id]: at };
              });
            }}
            busy={dropping(chosen)}
            done={taken(result, chosen)}
            onDrop={(dropped) => void drop(chosen, dropped)}
            draft={draft}
            onDraft={setDraft}
          />
        )}
      </div>
    </div>
  );
}

function Detail({
  result,
  proposal: p,
  diff,
  busy,
  done,
  onDrop,
  draft,
  onDraft,
  shownAsk,
  onShowAsk,
}: {
  result: DreamResult;
  proposal: DreamProposal;
  /** The ask whose own change `diff` is; null when it is the whole proposal's. */
  shownAsk: string | null;
  onShowAsk: (at: string | null) => void;
  diff: DiffState | null;
  busy: boolean;
  /** Sent with its side, or added to the brain: it can no longer be dropped or changed. */
  done: boolean;
  onDrop: (dropped: boolean) => void;
  draft: AskDraft;
  onDraft: (update: (d: AskDraft) => AskDraft) => void;
}) {
  const tasks = useStore((s) => s.tasks);
  const openTask = useStore((s) => s.openTask);
  const id = useId();
  const pane = useRef<HTMLElement>(null);
  return (
    <section
      ref={pane}
      aria-labelledby={`${id}-title`}
      className="dream-detail"
    >
      <div className="dream-detail-head">
        <div className="dream-detail-claim">
          <span className="muted small">{KIND_LABEL[p.kind]}</span>
          <h2 id={`${id}-title`}>{p.title}</h2>
          <p className="dream-detail-why">{p.why}</p>
          {p.skipped && !done && (
            <p className="text-warn small">
              The page changed since; ask for a change or drop it
            </p>
          )}
        </div>
        {done ? null : p.dropped ? (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => onDrop(false)}
          >
            Undo
          </button>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => onDrop(true)}
          >
            Drop this proposal
          </button>
        )}
      </div>
      {p.evidence.length > 0 && (
        <section aria-labelledby={`${id}-ev`} className="dream-detail-part">
          <h3 id={`${id}-ev`}>Where it comes from</h3>
          <div className="dream-quotes">
            {[
              ...p.evidence.filter((e) => e.who !== 'unknown'),
              ...p.evidence.filter((e) => e.who === 'unknown'),
            ].map((e, i) => (
              <figure key={i} className="dream-quote">
                {e.who !== 'commit' && (
                  <blockquote>{`“${e.quote}”`}</blockquote>
                )}
                {e.commit && (
                  <p className="dream-commit">{`Commit ${e.commit.sha.slice(0, 7)} · ${e.commit.subject}`}</p>
                )}
                <figcaption className="muted small">
                  <span>{WHO_CAPTION[e.who]}</span>
                  {tasks.some((t) => t.id === e.taskId) ? (
                    <button
                      type="button"
                      className="link"
                      onClick={() => openTask(e.taskId)}
                    >
                      {e.label}
                    </button>
                  ) : (
                    <span>{e.label}</span>
                  )}
                  <span>{shortDate(e.date)}</span>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}
      {p.conflict ? (
        <DreamConflictClaims conflict={p.conflict} />
      ) : (
        <section aria-labelledby={`${id}-ch`} className="dream-detail-part">
          <div className="dream-detail-part-head">
            <h3 id={`${id}-ch`}>
              {shownAsk ? 'What this ask changed' : 'What it changes'}
            </h3>
            {shownAsk && (
              <div role="group" aria-label="Showing" className="dream-showing">
                <span className="muted small">Showing</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-pressed={false}
                  onClick={() => onShowAsk(null)}
                >
                  The whole proposal
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-pressed={true}
                >
                  This ask
                </button>
              </div>
            )}
          </div>
          <Changes
            repoId={result.repoId}
            dreamId={result.id}
            proposalId={p.id}
            commit={p.commit}
            diff={diff}
            whole={shownAsk === null}
          />
        </section>
      )}
      {/* A conflict has no page to change (main refuses an ask about it), and one that is done cannot change. */}
      {!done && p.kind !== 'conflict' && (
        <DreamAsk
          result={result}
          proposal={p}
          draft={draft}
          onDraft={onDraft}
          scope={pane}
          shownAsk={shownAsk}
          onShowAsk={onShowAsk}
        />
      )}
    </section>
  );
}

/** A proposal's files as git gave them; memoised, so a re-render of the screen leaves the lines alone. */
const Changes = memo(function Changes({
  repoId,
  dreamId,
  proposalId,
  commit,
  diff,
  whole,
}: {
  repoId: string;
  dreamId: string;
  proposalId: string;
  /** The files are the whole proposal's (the full diff reads those), not one ask's own change. */
  whole: boolean;
  /** The proposal's commit: a file open in the full diff is read again when an ask changed it. */
  commit: string;
  diff: DiffState | null;
}) {
  const [full, setFull] = useState<{
    path: string;
    texts: DreamFileTexts | null;
    error: string | null;
  } | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const fullPath = full?.path ?? null;
  useEffect(() => {
    if (fullPath === null) return;
    back.current?.focus();
    let live = true;
    api()
      .invoke('dream:file', repoId, proposalId, fullPath)
      .then(
        (texts) => live && setFull({ path: fullPath, texts, error: null }),
        (e: unknown) =>
          live &&
          setFull({ path: fullPath, texts: null, error: errorMessage(e) }),
      );
    return () => {
      live = false;
    };
  }, [fullPath, repoId, proposalId, commit]);
  const open = useCallback(
    (path: string) => setFull({ path, texts: null, error: null }),
    [],
  );

  if (!diff) return <p className="muted">Loading the changes&hellip;</p>;
  if ('error' in diff)
    return (
      <p role="alert" className="text-red">
        {diff.error}
      </p>
    );
  if (diff.files.length === 0)
    return <p className="muted">No files changed.</p>;
  if (full) {
    const t = full.texts;
    return (
      <div className="dream-file">
        <div className="dream-file-head">
          <span className="mono small dream-file-path">{full.path}</span>
          <button
            ref={back}
            type="button"
            className="btn btn-sm"
            onClick={() => setFull(null)}
          >
            Back to the changes
          </button>
        </div>
        {full.error ? (
          <p role="alert" className="text-red dream-file-note">
            {full.error}
          </p>
        ) : !t ? (
          <p className="muted small dream-file-note">Loading&hellip;</p>
        ) : 'binary' in t ? (
          <p className="muted small dream-file-note">
            Binary file: no lines to show.
          </p>
        ) : 'tooLarge' in t ? (
          <p className="muted small dream-file-note">Too large to show here.</p>
        ) : (
          <div className="dream-fulldiff">
            <DiffView
              uriKey={`dream/${repoId}/${dreamId}/${proposalId}/${commit}/${full.path}`}
              before={t.before}
              after={t.after}
              // A new file has nothing on the left: inline shows it over the full width.
              sideBySide={t.before !== ''}
              ignoreWhitespace={false}
              hideUnchanged={false}
            />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="dream-files">
      {diff.files.map((f) => (
        <FileChange key={f.path} file={f} onOpen={whole ? open : undefined} />
      ))}
    </div>
  );
});

const SIGN: Record<DreamDiffLine['kind'], string> = {
  context: ' ',
  add: '+',
  del: '-',
  note: '',
};

/** One file: its path, git's counts and git's lines, as main sent them. */
const FileChange = memo(function FileChange({
  file: f,
  onOpen,
}: {
  file: DreamFileDiff;
  /** Opens the file in the full diff; absent where there is none to open (one ask's own change). */
  onOpen?: (path: string) => void;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="dream-file">
      <div className="dream-file-head">
        <span id={id} className="mono small dream-file-path">
          {f.path}
        </span>
        <span className="mono small text-green">{`+${f.added}`}</span>
        <span className="mono small text-red">{`${MINUS}${f.removed}`}</span>
        {!f.binary && onOpen && (
          <button
            type="button"
            className="btn btn-sm"
            aria-describedby={id}
            onClick={() => onOpen(f.path)}
          >
            Open in full diff
          </button>
        )}
      </div>
      {f.binary ? (
        <p className="muted small dream-file-note">
          Binary file: no lines to show.
        </p>
      ) : f.tooLarge ? (
        <p className="muted small dream-file-note">Too large to show here.</p>
      ) : (
        <div className="dream-diff">
          {f.hunks.map((h, k) => (
            <div key={k} className="dream-hunk">
              <div className="dream-line is-head">{h.header}</div>
              {h.lines.map((l, n) => (
                <div key={n} className={`dream-line is-${l.kind}`}>
                  <span className="dream-line-no">
                    {l.newNo ?? l.oldNo ?? ''}
                  </span>
                  <span className="dream-line-sign">{SIGN[l.kind]}</span>
                  <span className="dream-line-text">{l.text}</span>
                </div>
              ))}
            </div>
          ))}
          {f.truncated && (
            <p className="muted small dream-file-note">
              Showing the first 400 lines of this change. Open in full diff for
              the rest.
            </p>
          )}
        </div>
      )}
    </div>
  );
});
