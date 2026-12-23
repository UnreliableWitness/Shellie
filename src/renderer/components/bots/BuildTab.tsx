import { useId, useRef } from 'react';
import type { BotCreature } from '../../../shared/bots';
import type { TaskView } from '../../../shared/types';
import { useStore } from '../../store';
import { ItemId } from './BotBits';
import { BotAvatar } from './BotAvatar';
import { ClearDetails } from './BuildPage';
import {
  BuildOutcome,
  BuildResult,
  BuildTopButtons,
  BuildTopSays,
} from './BuildResult';
import { BuildSteps } from './BuildSteps';
import { finishWaitsWords, isGoing } from './buildWords';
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
          {finishWaitsWords(bot, b)} What you change in this folder yourself, it
          finds and works around.
        </p>
      )}
      {!isWorking && <BuildOutcome b={b} acts={acts} />}
      <BuildSteps project={project} b={b} clear={<ClearDetails b={b} />} />
      {/* Until something was built the points are behind the first step. */}
      {(!waits || b.criteria.some((c) => c.built)) && <BuildResult b={b} />}
    </div>
  );
}
