import { useEffect, useId, useState, type ReactNode } from 'react';
import type { BotSaved, BotsView } from '../../shared/botView';
import { api } from '../api';
import { BotAvatar } from '../components/bots/BotAvatar';
import { BotBack, BotsLoading } from '../components/bots/BotsLoading';
import { botError, useBotActions } from '../components/bots/useBotActions';
import { useBotsState } from '../components/bots/useBots';
import { LimitStep } from '../components/dreams/LimitStep';
import { PageHeader } from '../components/ui';
import { useStore } from '../store';

function Step({
  n,
  title,
  aside,
  children,
}: {
  n: number;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="card dream-step" aria-labelledby={id}>
      <div className="dream-step-head">
        <span className="mono muted" aria-hidden="true">
          {n}
        </span>
        <h2 id={id} className="grow">
          {title}
        </h2>
        {aside && <span className="text-green dream-done">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** "Let this computer run the project's bots": each colleague decides for their own computer (board 5). */
export function BotSetupScreen() {
  const { view, failed, retry, project } = useBotsState();
  const back = <BotBack to={{ kind: 'bots' }} label="Bots" />;
  if (project === null || view === null)
    return (
      <BotsLoading
        title="Let this computer run the bots"
        failed={failed}
        retry={retry}
        before={back}
      />
    );
  return <Setup view={view} project={project} back={back} />;
}

function Setup({
  view,
  project,
  back,
}: {
  view: BotsView;
  project: string;
  back: ReactNode;
}) {
  const go = useStore((s) => s.go);
  const s = view.settings;
  const { run, busy, error } = useBotActions(project);
  const [ticked, setTicked] = useState(false);
  const [confirmNoLimit, setConfirmNoLimit] = useState(false);
  // OpenCode's own list: undefined while reading, null when it could not be read.
  const [listed, setListed] = useState<string[] | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    api()
      .invoke('agents:opencodeModels')
      .then(
        (m) => live && setListed(m),
        () => live && setListed(null),
      );
    return () => {
      live = false;
    };
  }, []);
  const [picked, setPicked] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const selected = picked ?? s.model;
  const tested = s.model !== null && s.testedModel === s.model;
  const models =
    listed && selected && !listed.includes(selected)
      ? [selected, ...listed]
      : listed;
  const testModel = async (model: string) => {
    if (testing) return;
    setPicked(model);
    setTesting(true);
    setTest(null);
    try {
      const r = await api().invoke('bot:test', project, model);
      if (r.ok) {
        setPicked(null);
        setTest({ ok: true, text: `${model} answered.` });
      } else setTest({ ok: false, text: r.message });
    } catch (e) {
      setTest({ ok: false, text: botError(e) });
    } finally {
      setTesting(false);
    }
  };
  const save = (next: Partial<BotSaved>) =>
    run(() =>
      api().invoke('bot:save', project, {
        limit: s.limit,
        when: s.when,
        mainsOnly: s.mainsOnly,
        ...next,
      }),
    );
  const mine = view.bots.filter((b) => b.state !== 'off-here');
  const name = view.signedInAs ?? 'you';
  const ready =
    tested && picked === null && view.brain !== null && mine.length > 0;
  const missing = !view.brain
    ? view.brainOutdated
      ? 'The project’s brain needs a newer Shellie.'
      : 'This project has no brain yet.'
    : mine.length === 0
      ? 'The project has no bots yet.'
      : !ready
        ? 'Test a model first (step 1).'
        : null;
  return (
    <div className="page bots">
      <PageHeader
        inline
        title={`Let this computer run ${view.project}’s bots`}
        before={back}
      />
      <div className="page-body dream-setup">
        <p className="muted dream-intro">
          The bots belong to the project. Whether your computer does their work,
          on your licence and in your name, is yours to decide. You can switch
          it off at any time; your colleagues&rsquo; computers carry on.
        </p>
        <div className="dream-setup-grid">
          <div className="dream-steps">
            <Step
              n={1}
              title="Model"
              aside={tested && picked === null && 'Tested'}
            >
              <div className="dream-model-row">
                <div className="dream-field">
                  <span className="muted small">Agent</span>
                  <span>OpenCode</span>
                </div>
                {models ? (
                  <div className="dream-field grow">
                    <label htmlFor="bot-model" className="muted small">
                      Model, from OpenCode&rsquo;s own list
                    </label>
                    <select
                      id="bot-model"
                      className="field mono"
                      value={selected ?? ''}
                      disabled={testing}
                      onChange={(e) => {
                        if (e.target.value) void testModel(e.target.value);
                      }}
                    >
                      {selected === null && (
                        <option value="">Choose a model</option>
                      )}
                      {models.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : models === undefined ? (
                  <p className="grow muted">
                    Reading OpenCode&rsquo;s models&hellip;
                  </p>
                ) : (
                  <p className="grow text-warn">OpenCode was not found</p>
                )}
                <button
                  type="button"
                  className="btn"
                  disabled={!selected || testing}
                  onClick={() => selected && void testModel(selected)}
                >
                  {testing ? 'Testing…' : tested ? 'Test again' : 'Test'}
                </button>
              </div>
              {test && !test.ok && (
                <p role="alert" className="small text-red">
                  Not tested: {test.text}
                </p>
              )}
              {test?.ok && (
                <p role="status" className="small text-green">
                  {test.text} Shellie checks after every run that no other model
                  took part, and switches bots off here if one ever does.
                </p>
              )}
              <p className="muted small">
                Every run is one call with this model, on your OpenCode licence.
              </p>
            </Step>
            <Step n={2} title="Limit a day">
              <LimitStep
                limit={s.limit}
                euroLimitOffered={false}
                model={s.model}
                stops="bots take no new item after it is reached"
                onLimit={(limit) => {
                  setConfirmNoLimit(false);
                  void save({ limit });
                }}
                onNoLimit={() => setConfirmNoLimit(true)}
              />
              {confirmNoLimit && (
                <div className="bot-confirm" role="group" aria-label="No limit">
                  <span>
                    Without a limit the bots take every new item, whatever it
                    costs.
                  </span>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => {
                      setConfirmNoLimit(false);
                      void save({ limit: { kind: 'none' } });
                    }}
                  >
                    No limit
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setConfirmNoLimit(false)}
                  >
                    Keep the limit
                  </button>
                </div>
              )}
              <p className="muted small">
                Bots stop here for the day when it is reached. A try counts too.
                Dreaming keeps its own limit.
              </p>
            </Step>
            <Step n={3} title="When">
              <div className="bot-radios" role="radiogroup" aria-label="When">
                <label className="checkbox">
                  <input
                    type="radio"
                    name="bot-when"
                    checked={s.when === 'agents-idle'}
                    onChange={() => void save({ when: 'agents-idle' })}
                  />
                  <span>
                    While Shellie is open and none of my agents is working
                    <span className="muted small bot-radio-note">
                      a bot never slows down your own work
                    </span>
                  </span>
                </label>
                <label className="checkbox">
                  <input
                    type="radio"
                    name="bot-when"
                    checked={s.when === 'open'}
                    onChange={() => void save({ when: 'open' })}
                  />
                  <span>
                    Whenever Shellie is open
                    <span className="muted small bot-radio-note">
                      also while your agents work
                    </span>
                  </span>
                </label>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={s.mainsOnly}
                    onChange={(e) => void save({ mainsOnly: e.target.checked })}
                  />
                  <span>Only on mains power</span>
                </label>
              </div>
            </Step>
            <Step n={4} title="In your name">
              <p>
                What a bot posts from this computer is posted as{' '}
                <strong>{name}</strong> in Azure DevOps. The comment says it is
                from a bot: &ldquo;Triage, by Shellie&rdquo;.
              </p>
              <p className="muted small">
                What a run costs is kept on this computer, with the work item it
                was for. It is not invoiced and not sent anywhere.
              </p>
            </Step>
          </div>

          <aside className="card dream-panel" aria-label="What you switch on">
            <h2 className="bot-panel-title">
              {s.enabled ? 'Bots run on this computer' : 'What you switch on'}
            </h2>
            {mine.map((b) => (
              <div key={b.bot.id} className="bot-panel-bot">
                <BotAvatar creature={b.creature} size={40} />
                <div className="bot-panel-words">
                  <strong>{b.bot.name}</strong>
                  <span>
                    May read the brain, the repositories and work items.
                  </span>
                  <span>
                    May write one comment and three tags on a new work item.
                  </span>
                  <button
                    type="button"
                    className="link"
                    onClick={() => go({ kind: 'bot', botId: b.bot.id })}
                  >
                    Read its job
                  </button>
                </div>
              </div>
            ))}
            {error && (
              <p role="alert" className="small text-red">
                {error}
              </p>
            )}
            {s.enabled ? (
              <>
                {!view.brain && <p className="text-warn small">{missing}</p>}
                <p className="muted small">
                  A bot a colleague adds later, or one that is given more to
                  write, waits for your tick before this computer runs it.
                </p>
                <div className="actions">
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      void run(() => api().invoke('bot:switchOff', project))
                    }
                  >
                    Switch off on this computer
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="muted small">
                  A bot a colleague adds later, or one that is given more to
                  write, waits here for your tick before this computer runs it.
                </p>
                <label className="checkbox dream-tick">
                  <input
                    type="checkbox"
                    checked={ticked}
                    onChange={(e) => setTicked(e.target.checked)}
                  />
                  <span>I have read what these bots may do in my name.</span>
                </label>
                {missing && <p className="muted small">{missing}</p>}
                <div className="actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!ready || !ticked || busy}
                    onClick={async () => {
                      if (
                        await run(() =>
                          api().invoke('bot:switchOn', project, true),
                        )
                      )
                        go({ kind: 'bots' });
                    }}
                  >
                    Switch on
                  </button>
                  {mine[0] && (
                    <button
                      type="button"
                      className="btn"
                      disabled={!tested}
                      onClick={() =>
                        go({ kind: 'bot-try', botId: mine[0].bot.id })
                      }
                    >
                      Try {mine[0].bot.name} first
                    </button>
                  )}
                </div>
              </>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
