import { useId, useRef } from 'react';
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
import { BUSY_WORDS, finishWaitsWords, isGoing } from './buildWords';
import { useBuildActs, type useTaskBuild } from './useBuild';
import type { BuildView } from '../../../shared/buildView';

/** What the Implementer does in the task: the same steps and results as on the page of its run. */
export function BuildTab({
  task,
  of,
}: {
  task: TaskView;
  of: ReturnType<typeof useTaskBuild>;
}) {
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
    { id, state: 'waiting', waits: null, canLetGo: true, item: { itemId } },
    title,
  );
  return (
    <section aria-label="End the build" className="card bot-state">
      <div className="bot-line-words">
        <h2 ref={title} tabIndex={-1}>
          You can still have the task back
        </h2>
        <p>
          Take over gives you the task as it is now. Let it go removes the task
          if there is no work in it. When the project is not in Shellie any
          more, the work item stays as it is.
        </p>
        <div className="actions actions-start">
          <button
            type="button"
            className="btn"
            disabled={acts.busy !== null}
            onClick={() => acts.press('takeOver', 'card')}
          >
            {acts.busy === 'takeOver' ? BUSY_WORDS.takeOver : 'Take over'}
          </button>
          <button
            type="button"
            className="btn"
            disabled={acts.busy !== null || acts.asking}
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
            onConfirm={acts.confirmLetGo}
            onCancel={acts.cancelLetGo}
          />
        )}
        <Refused why={acts.refused?.why ?? null} />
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
}: {
  task: TaskView;
  project: string;
  b: BuildView;
  bot: string;
  creature: BotCreature;
}) {
  // The state's card is not there while the bot simply works, so the title takes the focus.
  const title = useRef<HTMLHeadingElement>(null);
  const acts = useBuildActs(project, b, title);
  const why = useId();
  const waits = isGoing(b);
  const isWorking = waits && b.waits === null;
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
            disabled={waits}
            aria-describedby={waits ? why : undefined}
            onClick={() =>
              useStore.getState().go({ kind: 'finish', taskId: task.id })
            }
          >
            Finish
          </button>
        </div>
      </div>
      <BuildTopSays b={b} acts={acts} />
      {waits && (
        <p id={why}>
          {finishWaitsWords(bot, b)}{' '}
          {b.tidying && !b.waits?.yours
            ? 'Do not change anything in this folder now: the bot is tidying up and may put the folder back.'
            : 'What you change in this folder yourself, it finds and works around.'}
        </p>
      )}
      {!isWorking && <BuildOutcome b={b} acts={acts} />}
      <BuildAside b={b} />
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
