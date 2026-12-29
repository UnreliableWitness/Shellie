import { useEffect } from 'react';
import type { LineStage } from '../../shared/line';
import { PageHeader } from '../components/ui';
import { statusText } from '../connectionStatus';
import { useHome } from '../hooks/useHome';
import { chipState } from '../homeView';
import { activeConnection, useStore } from '../store';
import { BotsBand } from './project/BotsBand';
import { BrainsBand } from './project/BrainsBand';
import { ProjectFacts } from './project/ProjectFacts';
import { LineBand } from './project/LineBand';
import { ReposBand } from './project/ReposBand';
import { IssuesBand, SprintBand } from './project/SprintBand';
import { hasSprints } from '../../shared/trackers';

const host = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/**
 * The active project's Home (the Overview until 2026-12-29): its line of work, sprint, brains, bots and repositories at a glance, with the ways there. It defines
 * nothing: what the project is stands in its brain, what is different on this computer in Settings.
 */
export function ProjectScreen({ stage }: { stage?: LineStage }) {
  const connection = useStore(activeConnection);
  const go = useStore((s) => s.go);
  // Chosen once, when the page opens: not again for another project, nor on the way back.
  useEffect(() => {
    if (stage) go({ kind: 'project' });
  }, [stage, go]);
  const { snapshot } = useHome();
  if (!connection)
    return (
      <div className="page project">
        <PageHeader title="Home" />
        <div className="project-empty">
          <p>Add a project in Settings</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => go({ kind: 'settings' })}
          >
            Settings
          </button>
        </div>
      </div>
    );
  const id = connection.id;
  const home = snapshot?.connections.find((c) => c.connectionId === id);
  const health = chipState(home, connection);
  return (
    <div className="page project">
      <PageHeader
        title="Home"
        after={
          <span className={`small project-status is-${health}`}>
            {connection.project} · {connection.name} ·{' '}
            {host(connection.organizationUrl)} · {statusText(connection).text}
          </span>
        }
        inline
        commands={
          <>
            <button
              type="button"
              className="btn"
              onClick={() =>
                go({ kind: 'settings', scope: 'project', connectionId: id })
              }
            >
              Project settings
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => go({ kind: 'new-task', connectionId: id })}
            >
              New task
            </button>
          </>
        }
      />
      <div className="home-bands">
        <ProjectFacts connection={connection} />
        <LineBand key={id} connection={connection} stage={stage} />
        {/* The work, wide; what the project knows and runs on, narrow. Under 1000 px one column. */}
        <div className="project-cols">
          <div className="project-col">
            {hasSprints(connection) ? (
              <SprintBand connection={connection} home={home} />
            ) : (
              <IssuesBand connection={connection} home={home} />
            )}
          </div>
          <div className="project-col">
            <BrainsBand connection={connection} />
            <BotsBand connection={connection} />
            <ReposBand connection={connection} />
          </div>
        </div>
      </div>
    </div>
  );
}
