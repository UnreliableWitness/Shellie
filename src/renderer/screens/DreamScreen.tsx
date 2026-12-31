import { askFocusCommand } from '../components/ask';
import { dreamThreadKey } from '../../shared/askProgress';
import { ChevronLeft16Regular } from '@fluentui/react-icons';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { DreamProposal, DreamResult } from '../../shared/dreams';
import { brainWaiting, isTaken, keptOn, linkNotes } from '../../shared/dreams';
import { errorMessage } from '../../shared/errors';

const ELLIPSIS = String.fromCharCode(0x2026);
import { api } from '../api';
import {
  checkLine,
  dreamTaskName,
  whenWords,
} from '../components/dreams/dreamWords';
import { ProposalDetail } from '../components/dreams/ProposalDetail';
import { useProposalDiff } from '../components/dreams/useProposalDiff';
import { useSendDream } from '../components/dreams/useSendDream';
import { ProposalGroup } from '../components/dreams/ProposalGroup';
import { spacedNumber } from '../../shared/text';
import { useDreamsState } from '../components/dreams/useDreams';
import { useBusyCall } from '../hooks/useBusyCall';
import {
  adjustingSentence,
  NO_DRAFT,
  type AskDraft,
} from '../components/dreams/DreamAsk';
import { DreamsLoading } from '../components/dreams/DreamsLoading';
import { ConfirmBar, PageHeader } from '../components/ui';
import { useContributeCommands } from '../commands/registry';
import type { Command } from '../commands/types';
import { plural } from '../format';
import { useStore } from '../store';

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
  const calls = useBusyCall();
  const { busy, error, setError, call } = calls;
  // A Drop or Undo asked for: its buttons stay off until the view main sends shows it (or the call fails).
  const [pendingDrop, setPendingDrop] = useState<{
    id: string;
    dropped: boolean;
  } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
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
  const { send, toBrain, leak, setLeak, target } = useSendDream({
    result,
    keptIds,
    calls,
    onSent: () => {
      // The brain's side still waits: the result stays, with this side's line.
      if (!brainOpen) go({ kind: 'dreams' });
    },
  });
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

  const { diff, shownAt, onShowAsk } = useProposalDiff(result, chosen);
  const chosenPid = chosen?.id ?? null;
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
    isTaken(result, p);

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
      {(result.brainReverted ?? []).length > 0 && (
        <p className="text-warn small dream-review-note">
          {`Changes in the brain outside its pages were removed: ${result.brainReverted?.join(', ')}`}
        </p>
      )}
      {linkNotes(result).map((line) => (
        <p key={line} className="text-warn small dream-review-note">
          {line}
        </p>
      ))}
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
          <ProposalDetail
            key={chosen.id}
            result={result}
            proposal={chosen}
            diff={diff}
            shownAsk={shownAt}
            onShowAsk={onShowAsk}
            done={isTaken(result, chosen)}
            actions={
              isTaken(result, chosen) ? null : chosen.dropped ? (
                <button
                  type="button"
                  className="btn"
                  disabled={dropping(chosen)}
                  onClick={() => void drop(chosen, false)}
                >
                  Undo
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  disabled={dropping(chosen)}
                  onClick={() => void drop(chosen, true)}
                >
                  Drop this proposal
                </button>
              )
            }
            draft={draft}
            onDraft={setDraft}
          />
        )}
      </div>
    </div>
  );
}
