import { useEffect, useId, useState, type ReactNode } from 'react';
import type { AgentsDetected } from '../../shared/agents';
import {
  BOT_AGENT_LABELS,
  BOT_AGENTS,
  botAgentOf,
  botModelLabel,
  botModelName,
  botSeen,
  CLAUDE_BOT_MODELS,
  type BotAgent,
} from '../../shared/bots';
import type { BotSaved, BotsView } from '../../shared/botView';
import { api } from '../api';
import { defaultBrainAgent } from '../brainAgent';
import { BotAvatar } from '../components/bots/BotAvatar';
import { BotBack, BotsLoading } from '../components/bots/BotsLoading';
import { mayWords, trackerWords } from '../components/bots/botWords';
import { botError, useBotActions } from '../components/bots/useBotActions';
import { useBotsState } from '../components/bots/useBots';
import { LimitStep } from '../components/dreams/LimitStep';
import { parseTokens, spacedNumber } from '../components/dreams/folders';
import { PageHeader } from '../components/ui';
import { eur, plural } from '../format';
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

/**
 * This computer's limit for all projects' bots together, under the project's own: a setting of the computer, the
 * same on every project's setup.
 */
function ComputerLimit({ perDay }: { perDay: number }) {
  const [text, setText] = useState(spacedNumber(perDay));
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => setText(spacedNumber(perDay)), [perDay]);
  const commit = async () => {
    const n = parseTokens(text);
    if (n === null) {
      setProblem(
        'Use whole numbers, grouped by three digits if at all: 1 000 000.',
      );
      return;
    }
    setProblem(null);
    setText(spacedNumber(n));
    if (n === perDay || saving) return;
    setSaving(true);
    try {
      await api().invoke('bot:computerLimit', n);
    } catch (e) {
      setProblem(botError(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="dream-limits bot-computer-limit">
      <div className="dream-limit-row">
        <label htmlFor="bot-computer-limit" className="dream-limit-name">
          All projects
        </label>
        <input
          id="bot-computer-limit"
          className="field mono dream-number"
          aria-label="Tokens a day for all projects"
          inputMode="numeric"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void commit();
            }
          }}
        />
        <span className="muted small">
          tokens a day on this computer · every bot here stops for the day when
          it is reached
        </span>
      </div>
      {problem && (
        <p role="alert" className="small text-red">
          {problem}
        </p>
      )}
    </div>
  );
}

/** "Let this computer run the project's bots": each colleague decides for their own computer (board 5). */
export function BotSetupScreen() {
  const { view, failed, retry, project } = useBotsState();
  const back = <BotBack to={{ kind: 'bots' }} label="Bots" />;
  if (project === null || view === null)
    return (
      <BotsLoading
        noProject={project === null}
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
  const words = trackerWords(view);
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
  // Which agents are on this computer: a missing one is named as such, as in a brain's settings.
  const [detected, setDetected] = useState<AgentsDetected | null>(null);
  useEffect(() => {
    let live = true;
    api()
      .invoke('agents:detect', false)
      .then(
        (a) => live && setDetected(a),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, []);
  const [pickedAgent, setPickedAgent] = useState<BotAgent | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  // Nothing chosen yet: the agent a new brain starts with.
  const agent: BotAgent =
    pickedAgent ??
    (s.model !== null
      ? botAgentOf(s.model)
      : defaultBrainAgent(detected).agent);
  // A pick or a saved model of the other agent is not this agent's.
  const ofAgent = (m: string | null) =>
    m !== null && botAgentOf(m) === agent ? m : null;
  const selected = ofAgent(picked) ?? ofAgent(s.model);
  const tested =
    selected !== null && selected === s.model && selected === s.testedModel;
  const models =
    agent === 'claude'
      ? CLAUDE_BOT_MODELS
      : listed && selected && !listed.includes(selected)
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
        setTest({ ok: true, text: `${botModelLabel(model)} answered.` });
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
  // A keeper has no try yet.
  const tryable = mine.find((b) => b.bot.kind !== 'keeper');
  const name = view.signedInAs ?? 'you';
  const ready = tested && view.brain !== null && mine.length > 0;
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
            <Step n={1} title="Agent and model" aside={tested && 'Tested'}>
              <div className="dream-model-row">
                <div className="dream-field">
                  <label htmlFor="bot-agent" className="muted small">
                    Agent
                  </label>
                  <select
                    id="bot-agent"
                    className="field"
                    value={agent}
                    disabled={testing}
                    onChange={(e) => {
                      setPickedAgent(e.target.value as BotAgent);
                      setTest(null);
                    }}
                  >
                    {BOT_AGENTS.map((a) => (
                      <option
                        key={a}
                        value={a}
                        // One that is not installed cannot be picked; the one in use stays shown.
                        disabled={
                          !!detected && !detected.agents[a].found && a !== agent
                        }
                      >
                        {BOT_AGENT_LABELS[a]}
                        {detected
                          ? detected.agents[a].found
                            ? ' (found)'
                            : ' (not found)'
                          : ''}
                      </option>
                    ))}
                  </select>
                </div>
                {models ? (
                  <div className="dream-field grow">
                    <label htmlFor="bot-model" className="muted small">
                      {agent === 'claude'
                        ? 'Model'
                        : 'Model, from OpenCode’s own list'}
                    </label>
                    <select
                      id="bot-model"
                      className={agent === 'claude' ? 'field' : 'field mono'}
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
                          {botModelName(m)}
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
                Every run is one call with this model, on your{' '}
                {BOT_AGENT_LABELS[agent]} licence.
                {tested &&
                  view.modelCost &&
                  ` Runs with this model cost about ${eur(view.modelCost.eur)} on this computer so far (${plural(view.modelCost.runs, 'run')}).`}
              </p>
            </Step>
            <Step n={2} title="Limit a day">
              <LimitStep
                limit={s.limit}
                euroLimitOffered={view.euroLimitOffered}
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
              <ComputerLimit perDay={view.computer.perDay} />
              <p className="muted small">
                Bots stop here for the day when either is reached. A try counts
                too. Dreaming keeps its own limit.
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
                <strong>{name}</strong> in {words.tracker}. The comment says it
                is from a bot, and which: &ldquo;Triage, by Shellie&rdquo;.
              </p>
              <p className="muted small">
                What a run costs is kept with the {words.item} it was for, and
                counts as that {words.item}&rsquo;s AI cost. If you connected a
                cost server, it is sent there like your own. A try is not
                billed.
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
                  <span>{mayWords(b.bot, words).reads}</span>
                  <span>{mayWords(b.bot, words).writes}</span>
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
                {view.off !== null && (
                  <p className="text-warn small">
                    Switched off on this computer: {view.off}
                  </p>
                )}
                <p className="muted small">
                  A bot a colleague adds later, or one that is given more to
                  write, waits for your tick before this computer runs it.
                </p>
                <div className="actions">
                  {view.off !== null && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy || view.brain === null}
                      onClick={async () => {
                        // The bots that were allowed before; one that is new or changed keeps waiting.
                        if (
                          await run(() =>
                            api().invoke('bot:switchOn', project, {}),
                          )
                        )
                          go({ kind: 'bots' });
                      }}
                    >
                      Switch on again
                    </button>
                  )}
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
                          api().invoke(
                            'bot:switchOn',
                            project,
                            // The bots as this page shows them: one that changes before the click keeps waiting.
                            Object.fromEntries(
                              mine.map((b) => [b.bot.id, botSeen(b.bot)]),
                            ),
                          ),
                        )
                      )
                        go({ kind: 'bots' });
                    }}
                  >
                    Switch on
                  </button>
                  {tryable && (
                    <button
                      type="button"
                      className="btn"
                      disabled={!tested}
                      onClick={() =>
                        go({ kind: 'bot-try', botId: tryable.bot.id })
                      }
                    >
                      Try {tryable.bot.name} first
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
