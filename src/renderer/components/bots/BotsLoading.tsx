import { ChevronLeft16Regular } from '@fluentui/react-icons';
import type { ReactNode } from 'react';
import { PageHeader } from '../ui';
import { BOTS_NOT_YET, botsAvailable } from '../../../shared/bots';
import { activeConnection, useStore, type Screen } from '../../store';

/** The way back from a bot page: to the Bots page, a bot, or the project. */
export function BotBack({ to, label }: { to: Screen; label: string }) {
  return (
    <button
      type="button"
      className="btn btn-subtle btn-sm"
      onClick={() => useStore.getState().go(to)}
    >
      <ChevronLeft16Regular aria-hidden="true" /> {label}
    </button>
  );
}

/** A bot page while its view loads, when it could not be loaded, or when no project is active. */
export function BotsLoading(p: {
  title: string;
  failed: boolean;
  retry: () => void;
  before?: ReactNode;
  /** No project is active: nothing will load, so say what is missing instead of "Loading". */
  noProject?: boolean;
}) {
  // A GitHub project has no bots yet: its bot pages say so instead of loading.
  const notYet = useStore((s) => {
    const c = activeConnection(s);
    return c !== null && !botsAvailable(c);
  });
  return (
    <div className="page">
      <PageHeader inline title={p.title} before={p.before} />
      <div className="page-body">
        {notYet && !p.noProject ? (
          <p>{BOTS_NOT_YET}</p>
        ) : p.noProject ? (
          <>
            <p>Bots belong to a project. Add a project first.</p>
            <div className="actions">
              <button
                type="button"
                className="btn"
                onClick={() =>
                  useStore.getState().go({ kind: 'connect', from: 'settings' })
                }
              >
                Add a project
              </button>
            </div>
          </>
        ) : p.failed ? (
          <>
            <p role="alert">The project&rsquo;s bots could not be read.</p>
            <div className="actions">
              <button type="button" className="btn" onClick={p.retry}>
                Try again
              </button>
            </div>
          </>
        ) : (
          <p className="muted">Loading&hellip;</p>
        )}
      </div>
    </div>
  );
}
