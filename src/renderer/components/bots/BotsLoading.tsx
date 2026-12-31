import { ChevronLeft16Regular } from '@fluentui/react-icons';
import type { ReactNode } from 'react';
import { NEW_BOT } from '../../../shared/bots';
import { PageHeader } from '../ui';
import { useStore, type Screen } from '../../store';

/** A bot's own page: its cockpit, or New bot for the bot being made. */
export const botPage = (botId: string, tab?: 'job' | 'may'): Screen =>
  botId === NEW_BOT
    ? { kind: 'bot-edit', botId }
    : { kind: 'bot', botId, ...(tab ? { tab } : {}) };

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
  return (
    <div className="page bots">
      <PageHeader inline title={p.title} before={p.before} />
      <div className="page-body">
        {p.noProject ? (
          <>
            <p>Bots belong to a project. Add a project first.</p>
            <div className="actions">
              <button
                type="button"
                className="btn"
                onClick={() =>
                  useStore.getState().go({
                    kind: 'add-project',
                    returnTo: useStore.getState().screen,
                  })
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
