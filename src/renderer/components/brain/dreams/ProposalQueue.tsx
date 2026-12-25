import { useEffect, useId, useRef, useState } from 'react';
import type { KeeperProposalView } from '../../../../shared/botView';
import type { Lesson } from '../../../../shared/lessons';
import { dreamThreadKey } from '../../../../shared/askProgress';
import { errorMessage } from '../../../../shared/errors';
import { plural } from '../../../../shared/text';
import { api } from '../../../api';
import { useBusyCall } from '../../../hooks/useBusyCall';
import { useStore } from '../../../store';
import { ProposalCard } from '../../bots/KeeperCards';
import { adjustingSentence, NO_DRAFT } from '../../dreams/DreamAsk';
import { ProposalDetail } from '../../dreams/ProposalDetail';
import { useProposalDiff } from '../../dreams/useProposalDiff';
import { useSendDream } from '../../dreams/useSendDream';
import { ConfirmBar } from '../../ui';
import { LessonCard } from './LessonCard';
import {
  byResult,
  isDecided,
  setKept,
  useKept,
  type DreamItem,
} from './dreamLook';

const NONE: Lesson[] = [];
/** Past the last proposal: what was decided, and sending it on. */
const END = ':end';

/**
 * Proposals of one kind, one at a time: what tasks taught and the Brain keeper's, each answered where it stands, then
 * those of the dreams.
 * What was kept of a dream goes on its way at the end, per repository, once a person decided about all of it.
 */
export function ProposalQueue({
  title,
  brainId,
  project,
  lessons = NONE,
  keeper,
  items,
  onDone,
}: {
  title: string;
  brainId: string;
  /** Null: a brain that is not its project's, to which no keeper's proposal or dream comes. */
  project: string | null;
  lessons?: Lesson[];
  keeper: KeeperProposalView[];
  items: DreamItem[];
  /** A dream was sent on, and its button went with it: the keyboard needs a place. */
  onDone: () => void;
}) {
  const kept = useKept();
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const first = useRef(true);
  const [at, setAt] = useState<string | null>(null);
  /** Those that are answered where they stand. */
  const direct = [
    ...lessons.map((l) => `lesson:${l.id}`),
    ...keeper.map((p) => `keeper:${p.id}`),
  ];
  const keys = [...direct, ...items.map((i) => i.key)];
  const open = [
    ...direct,
    ...items.filter((i) => !isDecided(i, kept)).map((i) => i.key),
  ];
  // Where the person is while that is still there; else at the first they did not decide about, or at the end.
  const here =
    at !== null && (at === END || keys.includes(at)) ? at : (open[0] ?? END);
  const index = here === END ? keys.length : keys.indexOf(here);
  // The keyboard follows the person to the next proposal.
  useEffect(() => {
    // An answered card takes its button along: the keyboard would be nowhere.
    if (
      moved.current ||
      (!first.current && document.activeElement === document.body)
    )
      heading.current?.focus();
    moved.current = false;
    first.current = false;
  }, [here]);
  const go = (to: string | undefined) => {
    moved.current = true;
    setAt(to ?? END);
  };
  /** On to the next they did not decide about, after this one first. */
  const next = () => {
    const rest = open.filter((k) => k !== here);
    go(rest.find((k) => keys.indexOf(k) > index) ?? rest[0]);
  };
  if (keys.length === 0) return null;
  const lesson = lessons.find((l) => `lesson:${l.id}` === here);
  const p = keeper.find((k) => `keeper:${k.id}` === here);
  const item = items.find((i) => i.key === here);
  return (
    <section
      className="brain-card brain-ways-look brain-dream-look"
      aria-labelledby={id}
    >
      <div className="brain-ways-look-head">
        <h3 id={id} ref={heading} tabIndex={-1}>
          {title}
        </h3>
        {here !== END && (
          <>
            <span className="muted">{`Proposal ${index + 1} of ${keys.length}`}</span>
            <span className="brain-dream-steps">
              {index > 0 && (
                <button
                  type="button"
                  className="link"
                  onClick={() => go(keys[index - 1])}
                >
                  Back
                </button>
              )}
              <button
                type="button"
                className="link"
                onClick={() => go(keys[index + 1])}
              >
                {index + 1 < keys.length ? 'Later' : 'To the end'}
              </button>
            </span>
          </>
        )}
      </div>
      {lesson ? (
        <LessonCard key={lesson.id} brainId={brainId} lesson={lesson} />
      ) : p && project !== null ? (
        <ProposalCard key={p.id} project={project} p={p} />
      ) : item ? (
        <OneProposal
          key={item.proposal.id}
          item={item}
          kept={kept.has(item.key)}
          onDecided={next}
        />
      ) : (
        <>
          {direct.length > 0 && (
            <p>{`${plural(direct.length, 'proposal')} still ${direct.length === 1 ? 'waits' : 'wait'}.`}</p>
          )}
          {byResult(items).map((group) => (
            <SendOn
              key={`${group[0].result.repoId}/${group[0].result.id}`}
              items={group}
              kept={kept}
              onSent={onDone}
            />
          ))}
          <div className="brain-ways-choose">
            {open.length > 0 && (
              <button type="button" className="btn" onClick={() => go(open[0])}>
                Look at the rest
              </button>
            )}
            <button type="button" className="btn" onClick={() => go(keys[0])}>
              Look again
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/** A dream's proposal, with what a person can say to it. */
function OneProposal({
  item: { key, repoName, result, proposal },
  kept,
  onDecided,
}: {
  item: DreamItem;
  kept: boolean;
  onDecided: () => void;
}) {
  const go = useStore((s) => s.go);
  const { diff, shownAt, onShowAsk } = useProposalDiff(result, proposal);
  const draftKey = dreamThreadKey(result.repoId, proposal.id);
  const draft = useStore((s) => s.askDrafts[draftKey]) ?? NO_DRAFT;
  const setAskDraft = useStore((s) => s.setAskDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const adjusting = adjustingSentence(result);
  const drop = async (dropped: boolean) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api().invoke('dream:drop', result.repoId, proposal.id, dropped);
      setKept(key, false);
      if (dropped) onDecided();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const off = busy || adjusting !== null;
  return (
    <>
      <p className="muted small">
        {`Shellie dreamt this from ${plural(result.sessions, 'session')} in ${repoName}. `}
        <button
          type="button"
          className="link small"
          onClick={() =>
            go({
              kind: 'dream',
              repoId: result.repoId,
              proposalId: proposal.id,
            })
          }
        >
          See the whole dream
        </button>
      </p>
      {error && (
        <p role="alert" className="brain-error small">
          {error}
        </p>
      )}
      <ProposalDetail
        result={result}
        proposal={proposal}
        diff={diff}
        shownAsk={shownAt}
        onShowAsk={onShowAsk}
        done={false}
        draft={draft}
        onDraft={(update) => setAskDraft(draftKey, update)}
        actions={
          <div className="actions">
            {proposal.dropped || kept ? (
              <>
                <span className="muted">
                  {proposal.dropped ? 'You left this out.' : 'You keep this.'}
                </span>
                <button
                  type="button"
                  className="btn"
                  disabled={off}
                  onClick={() =>
                    proposal.dropped ? void drop(false) : setKept(key, false)
                  }
                >
                  Undo
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={off}
                  onClick={() => {
                    setKept(key, true);
                    onDecided();
                  }}
                >
                  Keep it
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={off}
                  onClick={() => void drop(true)}
                >
                  Leave it out
                </button>
              </>
            )}
          </div>
        }
      />
    </>
  );
}

/** What was kept of one dream for the brain, or for its repository, and the button that sends it there. */
function SendOn({
  items,
  kept,
  onSent,
}: {
  items: DreamItem[];
  kept: ReadonlySet<string>;
  onSent: () => void;
}) {
  const { result, repoName, proposal } = items[0];
  const forBrain = proposal.target === 'brain';
  const calls = useBusyCall();
  const { busy, error, call } = calls;
  const keeps = items.filter((i) => !i.proposal.dropped);
  const undecided = items.filter((i) => !isDecided(i, kept)).length;
  const { send, toBrain, leak, setLeak, target } = useSendDream({
    result,
    keptIds: keeps.map((i) => i.proposal.id).join(' '),
    calls,
    onSent,
  });
  const adjusting = adjustingSentence(result);
  // Nothing of the whole dream is kept: it is closed, and its ideas are remembered as left out.
  const nothing = result.proposals.every((p) => p.dropped);
  const pushOnly = target !== null && !target.available;
  const n = keeps.length;
  const label = nothing
    ? 'Close this dream'
    : forBrain
      ? n > 0
        ? `Put ${undecided > 0 ? 'them' : n} in the brain`
        : 'Close the brain part'
      : pushOnly
        ? 'Push the branch'
        : 'Create the pull request';
  const press = () =>
    nothing
      ? call('discard', () => api().invoke('dream:discard', result.repoId))
      : forBrain
        ? toBrain()
        : send(false);
  return (
    <div className="brain-dream-send">
      <p>
        <strong>{repoName}</strong>
        {`: ${n - undecided} kept, ${items.length - n} left out`}
        {undecided > 0 && `, ${undecided} still to look at`}
      </p>
      {leak && (
        <ConfirmBar
          message={leak}
          confirmLabel="Push anyway"
          onConfirm={() => void send(true)}
          onCancel={() => setLeak(null)}
        />
      )}
      {error && (
        <p role="alert" className="brain-error small">
          {error}
        </p>
      )}
      {adjusting && <p className="muted small">{adjusting}</p>}
      {/* The other side of the dream still waits: there is nothing to send from here, and nothing to close yet. */}
      {!forBrain && n === 0 && !nothing ? (
        <p className="muted small">Nothing goes to the repository.</p>
      ) : (
        <button
          type="button"
          className="btn btn-primary"
          disabled={
            undecided > 0 ||
            busy !== null ||
            adjusting !== null ||
            (!forBrain && !nothing && target === null)
          }
          onClick={() => void press()}
        >
          {label}
        </button>
      )}
    </div>
  );
}
