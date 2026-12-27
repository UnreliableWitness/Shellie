import { useEffect, useId, useRef, type RefObject } from 'react';
import type { BotCreature } from '../../../shared/bots';
import type { TaskView } from '../../../shared/types';
import { useStore } from '../../store';
import { ConfirmBar } from '../ui';
import { ItemId, Refused } from './BotBits';
import { BotAvatar } from './BotAvatar';
import { ClearDetails } from './BuildPage';
import { BuildAside } from './BuildAside';
import {
  BuildOutcome,
  BuildResult,
  BuildTopButtons,
  BuildTopSays,
} from './BuildResult';
import { BuildSteps } from './BuildSteps';
import { Steered } from './PersonHasIt';
import {
  BUSY_WORDS,
  finishWaits,
  finishWaitsWords,
  isGoing,
  youHave,
} from './buildWords';
import {
  NO_BUILD,
  useBuildActs,
  type BuildActs,
  type useTaskBuild,
} from './useBuild';
import type { BuildView } from '../../../shared/buildView';

/** What the Implementer does in the task: the same steps and results as on the page of its run. */
export function BuildTab({
  task,
  of,
  acts,
  title,
}: {
  task: TaskView;
  of: ReturnType<typeof useTaskBuild>;
  /** The page's: the bar above every tab has them too, so that one question is open at a time. */
  acts: BuildActs;
  title: RefObject<HTMLHeadingElement | null>;
}) {
  // A page that could be read again takes the button away that had the focus.
  const isUnread = of.build === null;
  const wasUnread = useRef(false);
  useEffect(() => {
    if (
      wasUnread.current &&
      !isUnread &&
      document.activeElement === document.body
    )
      title.current?.focus();
    wasUnread.current = isUnread && of.failed;
  }, [isUnread, of.failed, title]);
  if (of.build === null || of.project === null)
    return (
      <div className="page-body build-body build-tab">
        {of.failed ? (
          <>
            <p className="muted">What the bot does here could not be read.</p>
            <div className="actions actions-start">
              <button type="button" className="btn" onClick={of.retry}>
                Try again
              </button>
            </div>
            {of.project !== null && of.id !== null && (
              <Unread task={task} project={of.project} id={of.id} />
            )}
          </>
        ) : (
          <p className="muted">Loading&hellip;</p>
        )}
      </div>
    );
  return (
    <Shown
      task={task}
      project={of.project}
      b={of.build}
      bot={of.bot}
      creature={of.creature}
      acts={acts}
      title={title}
    />
  );
}

/**
 * The ways out of a build that cannot be shown, as when its project is not in Shellie any more: the task is to be had
 * back all the same. Main refuses what is not possible.
 */
function Unread({
  task,
  project,
  id,
}: {
  task: TaskView;
  project: string;
  id: string;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const itemId = Number(task.workItem?.id ?? 0);
  const acts = useBuildActs(
    project,
    { ...NO_BUILD, id, canLetGo: true, item: { itemId } },
    () => title.current?.focus(),
  );
  return (
    <section aria-label="End the build" className="card bot-state">
      <div className="bot-line-words">
        <h2 ref={title} tabIndex={-1}>
          You can still have the task back
        </h2>
        <p>
          Keep the task gives you the task as it is now. Let it go removes the
          task if there is no work in it. When the project is not in Shellie any
          more, the work item stays as it is.
        </p>
        <div className="actions actions-start">
          <button
            type="button"
            className="btn"
            disabled={acts.busy !== null}
            onClick={() => acts.press('keep', 'card')}
          >
            {acts.busy === 'keep' ? BUSY_WORDS.keep : 'Keep the task'}
          </button>
          <button
            type="button"
            className="btn"
            disabled={acts.busy !== null || acts.asking !== null}
            onClick={() => acts.press('letGo', 'card')}
          >
            Let it go
          </button>
        </div>
        {acts.asking && (
          <ConfirmBar
            message={itemId ? `Let go of #${itemId}?` : 'Let go of the item?'}
            confirmLabel={
              acts.busy === 'letGo' ? BUSY_WORDS.letGo : 'Let it go'
            }
            busy={acts.busy !== null}
            onConfirm={acts.confirm}
            onCancel={acts.cancel}
          />
        )}
        <Refused why={acts.refused?.why ?? null} />
      </div>
    </section>
  );
}

/** What a build that a person has was stuck on: what they step in for. */
function StuckOn({ b }: { b: BuildView }) {
  if (!b.stuck) return null;
  return (
    <section aria-label="What it was stuck on" className="card bot-state">
      <div className="bot-line-words">
        <h2>What it was stuck on</h2>
        <p>{b.stuck.reason}</p>
        {b.stuck.question && (
          <p>
            <strong>{b.stuck.question}</strong>
          </p>
        )}
      </div>
    </section>
  );
}

function Shown({
  task,
  project,
  b,
  bot,
  creature,
  acts,
  title,
}: {
  task: TaskView;
  project: string;
  b: BuildView;
  bot: string;
  creature: BotCreature;
  acts: BuildActs;
  title: RefObject<HTMLHeadingElement | null>;
}) {
  const why = useId();
  const isYours = youHave(b);
  const waits = isGoing(b);
  const isWorking = waits && b.waits === null;
  const noFinish = finishWaits(undefined, b);
  return (
    <div className="page-body build-body build-tab bots">
      <div className="build-tab-head">
        <BotAvatar creature={creature} size={32} />
        <h1 ref={title} tabIndex={-1}>
          <ItemId id={b.item.itemId} repo={b.item.repo} /> {b.item.title}
        </h1>
        <div className="actions">
          <BuildTopButtons b={b} acts={acts} inTask />
          <button
            type="button"
            className="btn"
            disabled={noFinish}
            aria-describedby={noFinish ? why : undefined}
            onClick={() =>
              useStore.getState().go({ kind: 'finish', taskId: task.id })
            }
          >
            Finish
          </button>
        </div>
      </div>
      <BuildTopSays b={b} acts={acts} />
      {noFinish && (
        <p id={why}>
          {finishWaitsWords(bot, b)}{' '}
          {isYours
            ? b.tabNote
            : b.tidying && !b.waits?.yours
              ? 'Do not change anything in this folder now: the bot is tidying up and may put the folder back.'
              : 'What you change in this folder yourself, it finds and works around.'}
        </p>
      )}
      {/* The bar above the tabs says that a person has it, and has the buttons. */}
      {isYours ? (
        <StuckOn b={b} />
      ) : (
        !isWorking && <BuildOutcome project={project} b={b} acts={acts} />
      )}
      <BuildAside b={b} />
      <Steered b={b} />
      <BuildSteps
        project={project}
        b={b}
        clear={<ClearDetails b={b} />}
        isOpening={acts.busy === 'openPulls'}
        hasUse
      />
      {/* Until something was built the points are behind the first step. */}
      {(!waits || b.criteria.some((c) => c.built)) && <BuildResult b={b} />}
    </div>
  );
}
