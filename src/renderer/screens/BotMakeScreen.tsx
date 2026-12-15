import { useRef } from 'react';
import { NEW_BOT } from '../../shared/bots';
import { api } from '../api';
import { BotAsk } from '../components/bots/BotAsk';
import { BotAvatar } from '../components/bots/BotAvatar';
import { BotBack, BotsLoading } from '../components/bots/BotsLoading';
import { tryLabel } from '../components/bots/botWords';
import { useBotActions } from '../components/bots/useBotActions';
import { useBotsState } from '../components/bots/useBots';
import { PageHeader } from '../components/ui';
import { useStore } from '../store';
import { BotMay } from './BotScreen';

/**
 * Make a bot by saying what it should do. The agent drafts all of it; until "Add to the crew" the bot is a draft on
 * this computer and nothing of it is in the brain.
 */
export function BotMakeScreen() {
  const go = useStore((s) => s.go);
  const { view, failed, retry, project } = useBotsState();
  const { run, busy, error } = useBotActions(project);
  const jobText = useRef<HTMLDivElement>(null);
  const back = <BotBack to={{ kind: 'bots' }} label="Bots" />;
  if (project === null || view === null)
    return (
      <BotsLoading
        noProject={project === null}
        title="Make a bot"
        failed={failed}
        retry={retry}
        before={back}
      />
    );
  const card = view.making;
  if (!card)
    return (
      <div className="page">
        <PageHeader inline title="Make a bot" before={back} />
        <div className="page-body">
          <p>
            {view.brainOutdated
              ? 'The project’s brain needs a newer Shellie, so no bot can be made here.'
              : 'A bot is a page in the project’s brain, and the project has none.'}
          </p>
        </div>
      </div>
    );
  const made = card.draft?.text ?? null;
  const asking = view.asking?.botId === NEW_BOT;
  const add = async () => {
    let id: string | null = null;
    const ok = await run(async () => {
      id = await api().invoke('bot:addMade', project);
    });
    if (ok && id) go({ kind: 'bot', botId: id });
  };
  return (
    <div className="page bots">
      <PageHeader
        inline
        title={made ? made.name : 'Make a bot'}
        before={
          <>
            {back}
            {made && <BotAvatar creature={card.creature} size={40} dim />}
          </>
        }
        after={
          made && <span className="tag tag-muted">Not in the crew yet</span>
        }
      />
      <div className="page-body">
        {error && (
          <p role="alert" className="text-red">
            {error}
          </p>
        )}
        {made ? (
          <div className="bot-cols">
            <article className="bot-job" aria-label="The job">
              <span className="bot-rail-label">
                The job, as it was drafted for you
              </span>
              <div className="bot-job-text" ref={jobText}>
                {made.job}
              </div>
              <div className="card bot-draft-bar" aria-label="Your new bot">
                <span>
                  Only you see this bot. It joins the crew when you add it, in
                  shadow: it posts nothing until someone says Go live. Every
                  colleague reads what it may do before it runs for them.
                </span>
                <div className="actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || asking}
                    onClick={() => void add()}
                  >
                    Add to the crew
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={asking}
                    onClick={() =>
                      go({ kind: 'bot-try', botId: NEW_BOT, draft: true })
                    }
                  >
                    {tryLabel(card.bot)}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || asking}
                    onClick={() =>
                      void run(() =>
                        api().invoke('bot:draftDrop', project, NEW_BOT),
                      )
                    }
                  >
                    Discard
                  </button>
                </div>
              </div>
              <BotAsk
                project={project}
                view={view}
                card={card}
                scope={jobText}
              />
            </article>
            <aside className="card bot-rail" aria-label="What it may do">
              <BotMay view={view} card={card} />
            </aside>
          </div>
        ) : (
          <div className="bot-make">
            <p>
              Say what the bot should do, in your own words. Shellie drafts its
              name, its job and what it may read and write. Nothing joins the
              crew until you add it.
            </p>
            <p className="muted small">
              A bot starts on a work item, a pull request or a failed build. It
              writes a comment, its own tags, or a fix that waits for you, and
              never changes fields or state.
            </p>
            <BotAsk
              project={project}
              view={view}
              card={card}
              scope={jobText}
              label="What should it do?"
              sendLabel="Draft it"
              examples={[
                'Find duplicates of open items',
                'Flag items without acceptance criteria',
                'Review pull requests for missing tests',
              ]}
            />
          </div>
        )}
      </div>
    </div>
  );
}
