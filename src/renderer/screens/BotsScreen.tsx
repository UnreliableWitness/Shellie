import { NEW_BOT } from '../../shared/bots';
import type { BotsView } from '../../shared/botView';
import { api } from '../api';
import { BotStateLine } from '../components/bots/BotBits';
import { BotBack, BotsLoading } from '../components/bots/BotsLoading';
import { BotTable, WEEK_COUNTS } from '../components/bots/BotTable';
import {
  canPause,
  hereLines,
  offHere,
  waitingForYou,
  weekTotal,
} from '../components/bots/botWords';
import { HowBotsRun } from '../components/bots/HowBotsRun';
import { ReadyToAdd } from '../components/bots/ReadyToAdd';
import { useBotActions } from '../components/bots/useBotActions';
import { useBotsState } from '../components/bots/useBots';
import {
  WaitingList,
  waitingCount,
  waitingItems,
} from '../components/bots/WaitingList';
import { HelpTip, PageHeader } from '../components/ui';
import { activeConnection, useStore } from '../store';

/** What a bot is, for a person who never saw one. */
const WHAT_A_BOT_IS =
  'A bot does one small job every time something happens in your project, like reviewing each new pull request. It runs on your computer while Shellie is open.';

/** The project has no brain this Shellie can use, so it has no bots: what is missing, and the way on. */
function NoBrain({
  view,
  busy,
  onNew,
  onStop,
}: {
  view: BotsView;
  busy: boolean;
  onNew: () => void;
  onStop: () => void;
}) {
  return (
    <section aria-label="No brain" className="card bots-none">
      <p>
        {view.brainOutdated
          ? 'Bots are kept in the project’s brain, and that needs a newer Shellie. Update Shellie to see them.'
          : 'Bots are kept in the project’s brain, so your colleagues have the same ones. This project has no brain yet.'}
      </p>
      {view.settings.enabled && (
        <p className="muted small">
          Bots are on, on this computer, but nothing runs until its brain is
          here.{' '}
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={onStop}
          >
            Stop running bots on this computer
          </button>
        </p>
      )}
      {!view.brainOutdated && (
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={onNew}>
            New brain
          </button>
        </div>
      )}
    </section>
  );
}

/** Bots, of the project the shell shows: a switch of project starts the page afresh, whatever was being done on it. */
export function BotsScreen() {
  const project = useStore((s) => activeConnection(s)?.id ?? null);
  return <ProjectBots key={project ?? ''} />;
}

/** What a bot is, how bots stand on this computer, what needs the person, and the project's bots. */
function ProjectBots() {
  const go = useStore((s) => s.go);
  const at = useStore((s) => (s.screen.kind === 'bots' ? s.screen : null));
  const { view, failed, retry, project } = useBotsState();
  const { act, run, busy, error } = useBotActions(project);
  const back = <BotBack to={{ kind: 'project' }} label="Overview" />;
  if (project === null || view === null)
    return (
      <BotsLoading
        noProject={project === null}
        title="Bots"
        failed={failed}
        retry={retry}
        before={back}
      />
    );
  const s = view.settings;
  const some = view.bots.length + view.broken.length > 0;
  const lines = hereLines(view);
  const week = weekTotal(view);
  const needs = waitingItems(project, view, waitingForYou(view));
  const asks = view.proposals.length + view.questions.length;
  return (
    <div className="page bots">
      <PageHeader
        inline
        title="Bots"
        before={back}
        commands={
          view.brain && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => go({ kind: 'bot-edit', botId: NEW_BOT })}
            >
              New bot
            </button>
          )
        }
      />
      <div className="page-body bots-body">
        <p>{WHAT_A_BOT_IS}</p>
        {error && (
          <p role="alert" className="text-red">
            {error}
          </p>
        )}
        {!view.brain && (
          <NoBrain
            view={view}
            busy={busy}
            onNew={() => act('new-brain')}
            onStop={() =>
              void run(() => api().invoke('bot:switchOff', project))
            }
          />
        )}
        {view.brain && lines.length > 0 && (
          <section aria-label="This computer" className="card bots-here">
            <div className="bots-here-lines">
              {lines.map((l) => (
                <BotStateLine
                  key={l.text}
                  line={l}
                  onAction={act}
                  busy={busy}
                  button
                />
              ))}
              {some && (week !== 'no runs' || !offHere(view)) && (
                <span className="muted small bots-here-week">
                  Last 7 days: {week}.{' '}
                  <HelpTip label="Last 7 days">{WEEK_COUNTS}</HelpTip>
                </span>
              )}
            </div>
            {some && canPause(view) && !s.paused && !view.teamPause && (
              <span className="bots-here-pause">
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    void run(() => api().invoke('bot:pause', project, true))
                  }
                >
                  Pause all
                </button>
                <HelpTip label="Pause all">
                  <p>
                    No bot of this project takes new work on this computer until
                    you choose Carry on. A run that is going ends first. Your
                    colleagues&rsquo; computers carry on.
                  </p>
                </HelpTip>
              </span>
            )}
          </section>
        )}

        {needs.length > 0 && (
          <section aria-label="Needs you" className="bots-section">
            <div className="home-band-head">
              <h2 className="home-band-title">Needs you</h2>
              <span className="muted small">
                {waitingCount(needs.length)}
                {asks > 0 &&
                  ' · any colleague may answer the Brain keeper, the first answer counts'}
              </span>
            </div>
            <WaitingList items={needs} onAction={act} busy={busy} />
          </section>
        )}

        {some && (
          <section aria-label="This project’s bots" className="bots-section">
            <h2 className="home-band-title">This project&rsquo;s bots</h2>
            <BotTable
              view={view}
              busy={busy}
              onOpen={(botId) => go({ kind: 'bot', botId })}
              onStop={() => act('stop')}
            />
            <p className="muted small">
              Runs and cost are the last 7 days on this computer.
            </p>
          </section>
        )}

        <ReadyToAdd
          project={project}
          view={view}
          onOpen={(botId) =>
            go(
              botId === NEW_BOT
                ? { kind: 'bot-edit', botId }
                : { kind: 'bot', botId },
            )
          }
        />

        {view.brain && <HowBotsRun project={project} view={view} at={at} />}
      </div>
    </div>
  );
}
