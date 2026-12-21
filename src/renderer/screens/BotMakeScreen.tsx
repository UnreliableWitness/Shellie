import { useRef } from 'react';
import { draftProblems } from '../../shared/botMenu';
import { NEW_BOT, SHADOW_PER_DAY, newBotId, blocksOf } from '../../shared/bots';
import type { BotCard, BotsView } from '../../shared/botView';
import { api } from '../api';
import { AgentPicker } from '../components/bots/AgentPicker';
import { BotAsk } from '../components/bots/BotAsk';
import { BotAvatar } from '../components/bots/BotAvatar';
import { BotForm, useBotForm } from '../components/bots/BotForm';
import { BotMay } from '../components/bots/cockpit/MayTab';
import { BotBack, BotsLoading } from '../components/bots/BotsLoading';
import { limitWords, tryLabel } from '../components/bots/botWords';
import { useArrival } from '../components/bots/useArrival';
import { useBotActions } from '../components/bots/useBotActions';
import { useBotsState } from '../components/bots/useBots';
import { PageHeader } from '../components/ui';
import { useStore } from '../store';

/**
 * New bot: a form with everything a bot is made of (name, start, reads, writes, job, face), and a box to say it
 * in your own words and have the form filled in. Until "Add it, practising" the bot is a draft on this computer and
 * nothing of it is in the brain.
 */
export function BotMakeScreen() {
  const { view, failed, retry, project } = useBotsState();
  const back = <BotBack to={{ kind: 'bots' }} label="Bots" />;
  if (project === null || view === null)
    return (
      <BotsLoading
        noProject={project === null}
        title="New bot"
        failed={failed}
        retry={retry}
        before={back}
      />
    );
  const card = view.making;
  if (!card)
    return (
      <div className="page">
        <PageHeader inline title="New bot" before={back} />
        <div className="page-body">
          <p>
            {view.brainOutdated
              ? 'The project’s brain needs a newer Shellie, so no bot can be made here.'
              : 'A bot is a page in the project’s brain, and the project has none.'}
          </p>
        </div>
      </div>
    );
  return <Making project={project} view={view} card={card} />;
}

/** How a bot of this project runs on this computer, and what happens when a run goes wrong. */
function HowItRuns({ project, view }: { project: string; view: BotsView }) {
  const go = useStore((s) => s.go);
  return (
    <aside className="card bot-rail" aria-label="How it runs">
      <div className="bot-rail-head">How it runs</div>
      <div className="bot-rail-row">
        <AgentPicker
          project={project}
          view={view}
          botId={NEW_BOT}
          from="new-bot"
        />
        <span className="muted small">
          Your choice, for this computer only. All bots of {view.project}{' '}
          together have{' '}
          {view.usage.limit.kind === 'none'
            ? 'no limit for a day here'
            : `a limit of ${limitWords(view.usage.limit)} a day here`}
          .{' '}
          <button
            type="button"
            className="link"
            onClick={() => go({ kind: 'bots', panel: 'limit' })}
          >
            Change the limit
          </button>
        </span>
      </div>
      <div className="bot-rail-row">
        <span className="bot-rail-label">Starts by practising</span>
        <span>
          Once added it does the real work and shows the result only here. You
          read what it would have written, then let it go live for the team.
        </span>
        <span className="muted small">
          While it practises it runs at most {SHADOW_PER_DAY} times a day on a
          computer.
        </span>
      </div>
      <div className="bot-rail-row">
        <span className="bot-rail-label">When a run goes wrong</span>
        <span>
          Nothing is written. The run is listed on the bot&rsquo;s page with its
          log and the reason, and you can give it to the bot again from there.
        </span>
      </div>
      <div className="bot-rail-row">
        <span className="bot-rail-label">Every colleague allows it first</span>
        <span>
          A bot runs on a computer only after its owner read what it may do and
          allowed it. Change what it reads or writes later, and they are asked
          again.
        </span>
      </div>
    </aside>
  );
}

function Making({
  project,
  view,
  card,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
}) {
  const go = useStore((s) => s.go);
  const { run, busy, error } = useBotActions(project);
  const form = useBotForm(project, card);
  const jobText = useRef<HTMLDivElement>(null);
  const [added, setAdded] = useArrival(
    view,
    (botId) => go({ kind: 'bot', botId }),
    () => go({ kind: 'bots' }),
  );
  const back = <BotBack to={{ kind: 'bots' }} label="Bots" />;
  const text = form.text;
  const blocks = text.blocks ?? blocksOf(card.bot);
  const asking = view.asking?.botId === NEW_BOT;
  const drafted = card.draft?.text != null;
  const asked = (card.draft?.asks.length ?? 0) > 0;
  // The id it would get from its name as typed: its marks are named after it.
  const asId = newBotId(text.name.trim() || 'bot', [
    ...view.bots.map((b) => b.bot.id),
    ...view.broken.map((b) => b.id),
  ]);
  const problems = draftProblems(
    text,
    asId,
    view.bots.map((b) => b.bot.name),
  );
  const ready = problems.length === 0;
  const modelReady = card.agent.model !== null;
  // The bot as the form has it now: what it may do is said from that, as the colleagues will read it.
  const shown: BotCard = {
    ...card,
    asId,
    bot: { ...card.bot, name: text.name, job: text.job, blocks },
    creature: blocks.creature,
  };
  const add = async () => {
    let id: string | null = null;
    const ok = await run(async () => {
      await form.flush();
      id = await api().invoke('bot:addMade', project);
    });
    if (ok && id) setAdded(id);
  };
  // The draft is gone and the bot is not in the view yet: an empty form would say that nothing was added.
  if (added !== null)
    return (
      <div className="page bots">
        <PageHeader inline title="New bot" before={back} />
        <div className="page-body">
          <p role="status">Adding your bot&hellip;</p>
        </div>
      </div>
    );
  const name = text.name.trim();
  return (
    <div className="page bots">
      <PageHeader
        inline
        title={name === '' ? 'New bot' : name}
        before={
          <>
            {back}
            <BotAvatar creature={blocks.creature} size={40} dim />
          </>
        }
        after={<span className="tag tag-muted">Not added yet</span>}
      />
      <div className="page-body">
        {(error ?? form.error) && (
          <p role="alert" className="text-red">
            {error ?? form.error}
          </p>
        )}
        <div className="bot-cols">
          <article className="bot-job" aria-label="New bot">
            <section className="card bot-form-ask" aria-label="Say it">
              <span className="bot-form-title">
                {drafted
                  ? 'Ask for a change in your own words'
                  : 'Say what it should do, and Shellie fills in this page'}
              </span>
              <span className="muted small">
                {modelReady
                  ? 'Or fill in the page yourself. Everything a bot can be made of is on it: an ask for something else is answered with what a bot cannot do.'
                  : 'Asking needs an agent: choose one under “How it runs”. The page below needs none.'}
              </span>
              <BotAsk
                project={project}
                view={view}
                card={card}
                scope={jobText}
                label={drafted ? undefined : 'What should it do?'}
                sendLabel={drafted ? undefined : 'Draft it'}
                examples={
                  drafted
                    ? []
                    : [
                        'Find duplicates of open items',
                        'Flag items without acceptance criteria',
                        'Review pull requests for missing tests',
                      ]
                }
              />
            </section>
            <BotForm
              text={text}
              onChange={form.change}
              problems={problems}
              disabled={asking}
              facesTaken={view.bots.map((b) => b.creature)}
              jobRef={jobText}
            />
            <div className="card bot-draft-bar" aria-label="Your new bot">
              {ready ? (
                <span>
                  Only you see this bot. When you add it, the whole team has it
                  and it starts by practising: it posts nothing until someone
                  lets it go live. Every colleague reads what it may do before
                  it runs for them.
                </span>
              ) : (
                <div role="status" aria-label="Still to do">
                  <span>Before you can add it:</span>
                  <ul className="bot-form-todo">
                    {problems.map((p) => (
                      <li key={p.why}>{p.why}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || asking || !ready}
                  onClick={() => void add()}
                >
                  Add it, practising
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy || asking || !ready || !modelReady}
                  title={
                    modelReady
                      ? undefined
                      : 'A try needs an agent: choose one under “How it runs”'
                  }
                  onClick={() =>
                    void run(async () => {
                      await form.flush();
                      go({ kind: 'bot-try', botId: NEW_BOT, draft: true });
                    })
                  }
                >
                  {tryLabel({ kind: 'custom', blocks })}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy || asking || (!drafted && !asked)}
                  onClick={() =>
                    void run(async () => {
                      await form.flush();
                      await api().invoke('bot:draftDrop', project, NEW_BOT);
                    })
                  }
                >
                  Start over
                </button>
              </div>
            </div>
          </article>
          <div className="bot-side">
            <aside className="card bot-rail" aria-label="What it may do">
              <div className="bot-rail-head">What it may do</div>
              <BotMay view={view} card={shown} />
            </aside>
            <HowItRuns project={project} view={view} />
          </div>
        </div>
      </div>
    </div>
  );
}
