import {
  memo,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import type { BrainAgent } from '../../../../shared/brain';
import { plural } from '../../../../shared/text';
import type { WaysView } from '../../../../shared/ways';
import { api } from '../../../api';
import { HelpTip } from '../../ui/HelpTip';
import { Failed, Loading, Stale } from '../../ui/LoadState';
import { OlderSessions, TrainingStep, useTraining } from './Training';
import { useProposals } from './useProposals';
import { useWaysAct, type Ways } from './useWays';
import { WayList } from './WayList';
import { Beside } from './WayText';
import { givenLine, weekLine } from './wayWords';

/**
 * The Ways of working tab: what a way is, the three steps and whose turn it is, then the ways the brain knows as rows.
 * What waits for a look is asked on the Dreams tab. It stays mounted behind the other tabs: it renders only when what it shows
 * changes.
 */
export const BrainWays = memo(function BrainWays({
  brainId,
  ways,
  agent,
  shown,
  onUpdateSkills,
  onLook,
}: {
  brainId: string;
  ways: Ways;
  agent: BrainAgent;
  /** The tab is in front: only then are the sessions on this computer looked at. */
  shown: boolean;
  onUpdateSkills: () => void;
  /** To the Dreams tab, where they are looked at. */
  onLook: () => void;
}) {
  const { value: view, error, reload, reread } = ways;
  const proposals = useProposals(brainId, view, shown);
  const training = useTraining(brainId, view, shown, reread);
  // When the ways shown were read: a failed read again says from when.
  const [readAt, setReadAt] = useState(() => new Date());
  useEffect(() => {
    if (view && !error) setReadAt(new Date());
  }, [view, error]);
  const body = useRef<HTMLElement>(null);
  const toBody = useCallback(() => body.current?.focus(), []);

  if (!view)
    return error ? (
      <Failed what="The ways of working could not be read." onRetry={reload} />
    ) : (
      <Loading />
    );
  if (!view.ready)
    return (
      <div className="brain-ways-line">
        <p>Update this brain&apos;s skills to learn ways of working.</p>
        <button type="button" className="btn" onClick={onUpdateSkills}>
          Update skills
        </button>
      </div>
    );

  const { rows, toDo } = proposals;
  const waits = view.staged.length > 0;
  /** Nothing was learned and nothing waits: reading past sessions is the one thing to do. */
  const first = !waits && view.ways.length === 0;
  const { survey } = training;
  const readTurn =
    !waits &&
    view.training.state !== 'running' &&
    (survey ? survey.work > 0 && (first || survey.alreadyRead === 0) : first);
  return (
    <section
      ref={body}
      className="brain-ways"
      aria-label="Ways of working"
      tabIndex={-1}
    >
      {error && (
        <Stale what="the ways of working" at={readAt} onRetry={reload} />
      )}
      <div className="brain-ways-intro">
        <h2>Ways of working</h2>
        <p className="brain-ways-prose">
          A way is how a kind of work went well on this project: when it
          applies, and the steps. Shellie finds ways in your sessions,{' '}
          {view.byItself
            ? 'keeps those that change nothing of yours'
            : 'you decide which ones to keep'}
          , and agents get them as ideas for their next task.
        </p>
      </div>
      <div className="brain-ways-stages">
        <Stage
          name="1 · Shellie finds ways"
          turn={readTurn}
          heading={training.title}
        >
          <TrainingStep
            view={view}
            agent={agent}
            training={training}
            first={first}
          />
        </Stage>
        <Stage name="2 · You look" turn={rows.length > 0}>
          <Waiting
            rows={rows.length}
            toDo={toDo.length}
            byItself={view.byItself !== null}
            onLook={onLook}
          />
        </Stage>
        <Stage name="3 · Agents use them">
          <Given view={view} />
        </Stage>
      </div>
      {first && (
        <p>
          Shellie also learns from every task you finish with &quot;Learn from
          how I worked&quot; ticked.
        </p>
      )}
      {view.ways.length > 0 && (
        <WayList
          brainId={brainId}
          ways={view.ways}
          reread={reread}
          onDone={toBody}
        />
      )}
      {view.notWanted > 0 && (
        <LeftOut
          brainId={brainId}
          count={view.notWanted}
          reread={reread}
          onDone={toBody}
        />
      )}
      <OlderSessions training={training} first={first} />
    </section>
  );
});

/** One of the three steps, outlined when it is the person's turn. */
function Stage({
  name,
  turn = false,
  heading,
  children,
}: {
  name: string;
  turn?: boolean;
  heading?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      className={`brain-ways-stage${turn ? ' is-turn' : ''}`}
      aria-labelledby={id}
      aria-current={turn ? 'step' : undefined}
    >
      <h3 id={id} ref={heading} tabIndex={-1}>
        {turn ? `${name} · your turn` : name}
      </h3>
      {children}
    </section>
  );
}

/** The second step: how many proposals a person has still to look at. */
function Waiting({
  rows,
  toDo,
  byItself,
  onLook,
}: {
  rows: number;
  toDo: number;
  byItself: boolean;
  onLook: () => void;
}) {
  const line =
    toDo > 0
      ? `${plural(toDo, 'way waits', 'ways wait')} for your look`
      : rows > 0
        ? 'You looked at everything'
        : 'Nothing waits for you';
  return (
    <>
      <p className="brain-ways-fact">
        <span>{line}</span>
        {toDo > 0 && (
          <Beside>
            <HelpTip label={line}>
              <p>
                New ways, and changes to ways you have, that you did not keep or
                leave out yet. A way found in more than one task counts once. A
                change that you are asked about after another is not counted.
              </p>
            </HelpTip>
          </Beside>
        )}
      </p>
      <p className="muted small">
        {byItself
          ? 'Shellie keeps most ways by itself. You can take them back on the Dreams tab.'
          : 'Nothing goes into the brain without your yes.'}
      </p>
      {rows > 0 && (
        <div className="actions actions-start">
          <button type="button" className="btn btn-sm" onClick={onLook}>
            {rows === 1 ? 'Look at it in Dreams' : 'Look at them in Dreams'}
          </button>
        </div>
      )}
    </>
  );
}

/** The third step: how many ways agents get, of which lists, and what changed in the last week. */
function Given({ view }: { view: WaysView }) {
  const given = view.ways.filter(
    (w) => w.state !== 'removed' && w.state !== 'doubtful',
  ).length;
  const line = given
    ? `${plural(given, 'way is', 'ways are')} given to agents`
    : 'No ways are given to agents yet';
  const week = weekLine(view.week);
  return (
    <>
      <p className="brain-ways-fact">
        <span>{line}</span>
        <Beside>
          <HelpTip label={line}>
            <p>
              Your rules, the proven ways, those being tried, and the ones that
              work but are costly. Doubtful and removed ways are not given. An
              agent gets only the ways that fit its task.
            </p>
          </HelpTip>
        </Beside>
      </p>
      {given > 0 && <p className="muted small">{givenLine(view.ways)}</p>}
      {week ? (
        <p className="muted small">
          <span>{week}</span>
          <Beside>
            <HelpTip label={week}>
              <p>
                How many ways, in the last 7 days. Proven and doubtful follow
                how tasks ended. Feedback came back means a reviewer asked again
                for something a way already says.
              </p>
            </HelpTip>
          </Beside>
        </p>
      ) : (
        <p className="muted small">
          {given
            ? 'They get the ones that fit their task or its moment.'
            : 'They get the ones you keep.'}
        </p>
      )}
    </>
  );
}

/** For how many situations no way is proposed again, as the person left one out, and the way back. */
function LeftOut({
  brainId,
  count,
  reread,
  onDone,
}: {
  brainId: string;
  count: number;
  reread: () => Promise<void>;
  /** The line went with the button that was pressed, which had the keyboard. */
  onDone: () => void;
}) {
  const { busy, error, run } = useWaysAct(reread);
  const line = `${plural(count, 'situation')} you left out ${count === 1 ? 'is' : 'are'} not proposed again.`;
  // The button goes with the line: the keyboard goes to the view, unless it is somewhere else by then.
  const pressed = useRef(false);
  useEffect(
    () => () => {
      if (pressed.current && document.activeElement === document.body) onDone();
    },
    [onDone],
  );
  const forget = async () => {
    if (busy) return;
    pressed.current = true;
    pressed.current = await run('ways-forget', () =>
      api().invoke('brain:ways:forget', brainId),
    );
  };
  return (
    <div>
      <p className="muted small">
        <span>{line}</span>
        <HelpTip label={line}>
          <p>
            Shellie does not propose a way again for a situation whose way you
            left out, on this computer only. Finish, training and reviews follow
            this; the weekly look does not.
          </p>
        </HelpTip>{' '}
        <button
          type="button"
          className="link small"
          aria-disabled={busy !== null || undefined}
          onClick={() => void forget()}
        >
          {count === 1 ? 'Propose it again' : 'Propose them again'}
        </button>
      </p>
      {error && (
        <p className="brain-error small" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
