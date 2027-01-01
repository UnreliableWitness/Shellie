import { addRepositoryScreen } from '../addRepository';
import { useEffect, useRef, useState } from 'react';
import { sizeOf } from '../../shared/botTags';
import { hasSprints } from '../../shared/trackers';
import type { HomeItem } from '../../shared/home';
import type { Connection } from '../../shared/types';
import { PageHeader, StepStrip, WorkItemTypeIcon } from '../components/ui';
import { Failed, Loading } from '../components/ui/LoadState';
import { ProjectMade } from '../components/addProject/ProjectMade';
import { firstTasks } from '../home/firstTask';
import { useUpNext } from '../home/useUpNext';
import { useHome } from '../hooks/useHome';
import { useOnboardingSteps } from '../hooks/useOnboardingSteps';
import { reposForConnection, startRepoFor, useStartTask } from '../startTask';
import { activeConnection, useStore } from '../store';
import { track } from '../telemetry';
import { useWorkItemTypes } from '../workItemTypes';

/** How the page was left; never which item. */
function left(outcome: 'suggested' | 'other' | 'later') {
  track('onboarding.firstTask', { outcome });
  track('onboarding.step', {
    step: 'first-task',
    outcome: outcome === 'later' ? 'skipped' : 'continued',
  });
}

/** What is known of how large an item is; null when nothing is. */
function sizeWords(item: HomeItem): string | null {
  const size = sizeOf(item.tags);
  if (size) return `size ${size.toUpperCase()}`;
  return item.originalEstimate ? `${item.originalEstimate} h` : null;
}

function Row({
  item,
  connectionId,
  main,
}: {
  item: HomeItem;
  connectionId: string;
  main: boolean;
}) {
  const repos = useStore((s) => s.repos);
  const connections = useStore((s) => s.connections);
  const repoId = startRepoFor(repos, connections, connectionId)?.id ?? null;
  // Several repositories share the project: New task asks which one.
  const { starting, start } = useStartTask(
    repoId,
    item,
    reposForConnection(repos, connectionId).length > 1,
  );
  const size = sizeWords(item);
  return (
    <li>
      <WorkItemTypeIcon type={item.type} connectionId={connectionId} />
      <span className="grow">
        {item.id} {item.title}
      </span>
      {size && <span className="muted small">{size}</span>}
      <button
        type="button"
        className={main ? 'btn btn-primary' : 'btn'}
        aria-label={`Start a task for ${item.type} ${item.id} ${item.title}`}
        disabled={!repoId || starting}
        onClick={() => {
          void start().then((led) => led && left('suggested'));
        }}
      >
        {starting ? 'Starting' : 'Start'}
      </button>
    </li>
  );
}

/** The person's small items of the project, read when the page opens: Home may hold an answer from before the project. */
function Suggestions({
  connection,
  fetching,
}: {
  connection: Connection;
  fetching: boolean;
}) {
  const { snapshot, refreshing, refresh, failed } = useHome();
  const go = useStore((s) => s.go);
  const hasRepo = useStore(
    (s) => reposForConnection(s.repos, connection.id).length > 0,
  );
  const loadTypes = useWorkItemTypes((s) => s.load);
  useEffect(() => loadTypes(connection.id), [connection.id, loadTypes]);
  useEffect(() => refresh(), [refresh]);
  // The first answer after the page opened; later ones change the list in place.
  const began = useRef(false);
  const [read, setRead] = useState(false);
  useEffect(() => {
    if (refreshing) began.current = true;
    else if (began.current) setRead(true);
  }, [refreshing]);
  const items = firstTasks(
    useUpNext(snapshot, Infinity).filter(
      (n) => n.connectionId === connection.id,
    ),
  );
  const part = snapshot?.connections.find(
    (c) => c.connectionId === connection.id,
  );
  const unread = failed || !part || part.status !== 'ok' || !!part.sprintsError;
  if (!read) return <Loading text="Reading your work items…" />;
  return (
    <>
      {!hasRepo &&
        (fetching ? (
          <p className="muted">
            Shellie is still fetching your project’s repositories. You can start
            once the first one is here.
          </p>
        ) : (
          <p className="row first-task-no-repo">
            <span>A task needs a repository. Add one first.</span>
            <button
              type="button"
              className="btn"
              onClick={() =>
                go(
                  addRepositoryScreen([connection], connection.id, {
                    from: 'get-started',
                    ...(connection.github && {
                      returnTo: useStore.getState().screen,
                    }),
                  }),
                )
              }
            >
              Add a repository
            </button>
          </p>
        ))}
      {items.length > 0 ? (
        <ul className="first-tasks" aria-label="Small work items">
          {items.map(({ item }, i) => (
            <Row
              key={`${item.project ?? ''}#${item.id}`}
              item={item}
              connectionId={connection.id}
              main={i === 0}
            />
          ))}
        </ul>
      ) : unread ? (
        <Failed
          what="Your work items could not be read."
          onRetry={refresh}
          busy={refreshing}
        />
      ) : (
        <p className="muted">
          {part.sprints.length > 0
            ? 'Nothing small of yours is still to do in this sprint.'
            : 'This project has no current sprint to pick from.'}
        </p>
      )}
    </>
  );
}

/**
 * The last setup step: a small work item of the person's own to start with, so the first task shows the whole round.
 * `connectionId`: the project setup was about; the active one without it.
 */
export function FirstTaskScreen({ connectionId }: { connectionId?: string }) {
  const go = useStore((s) => s.go);
  const connection = useStore(
    (s) =>
      s.connections.find((c) => c.id === connectionId) ?? activeConnection(s),
  );
  const { steps, fetching } = useOnboardingSteps(connection?.id);
  // No sprint to pick from: its open issues instead.
  if (connection?.github && !hasSprints(connection))
    return <ProjectMade connection={connection} joined />;
  return (
    <div className="page">
      <StepStrip current="first-task" steps={steps} />
      <PageHeader title="Your first task" />
      <div className="page-body add-repo">
        <p className="muted">
          {connection
            ? 'Pick something small. You see the whole round in it: start, work, finish.'
            : 'Give it a name, and your agents work on a branch of its own.'}
        </p>
        {connection && (
          <Suggestions
            key={connection.id}
            connection={connection}
            fetching={fetching}
          />
        )}
        <div className="add-repo-actions">
          <button
            type="button"
            className={connection ? 'btn' : 'btn btn-primary'}
            onClick={() => {
              left('other');
              go({
                kind: 'new-task',
                ...(connection && { connectionId: connection.id }),
              });
            }}
          >
            {connection ? 'Something else…' : 'New task…'}
          </button>
          <span className="grow" />
          <button
            type="button"
            className="link"
            onClick={() => {
              left('later');
              go({ kind: 'home' });
            }}
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
