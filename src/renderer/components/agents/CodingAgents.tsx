import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  AGENT_IDS,
  AGENT_LABELS,
  AGENTS,
  type AgentId,
  isAgentKind,
} from '../../../shared/agents';
import {
  firstAgent,
  modelOf,
  roleOf,
  type TaskChoice,
  taskLine,
  withRole,
} from '../../../shared/agentRoles';
import type { RoomToday } from '../../../shared/roomToday';
import type { SetupCheck, SetupFix, SetupStep } from '../../../shared/setup';
import { stepLabel, taskModelName } from '../../../shared/taskOrder';
import { agentsCheckedPatch } from '../../agentsPretick';
import { api, saveSettings, tryInvoke } from '../../api';
import { useRoomToday } from '../../hooks/useRoomToday';
import { useStore } from '../../store';
import { useAgents } from '../models/ModelChoice';
import { type TaskModels, useTaskModels } from '../models/taskModels';
import { useLineFix } from '../setup/SetupList';
import { SetupTerminal } from '../setup/SetupTerminal';
import { useSetup } from '../setup/useSetup';
import { useSetupFix } from '../setup/useSetupFix';
import { Failed, Loading } from '../ui/LoadState';
import { AgentEdit, type ChangeTasks, words } from './AgentEdit';
import { useWorkers } from './useWorkers';

/** `unsure`: it is here, and nobody can say whether it is signed in. `unknown`: not even whether it is here. */
type Stand = 'ready' | 'unsure' | 'signed-out' | 'missing' | 'unknown';

function standOf(c: SetupCheck | undefined): Stand {
  if (!c || c.state === 'missing') return 'missing';
  if (c.state === 'ok') return 'ready';
  if (c.state === 'signed-out') return 'signed-out';
  return c.detail === null ? 'unknown' : 'unsure';
}

const STAND: Record<Stand, string> = {
  ready: 'Ready',
  unsure: 'On this computer, sign-in not checked',
  'signed-out': 'Not signed in',
  missing: 'Not on this computer',
  unknown: 'Could not check',
};
const isHere = (s: Stand) => s === 'ready' || s === 'unsure';

/** "New tasks go to Claude Code · Opus, then Codex". */
function TopLine({
  room,
  choice,
  stands,
}: {
  room: RoomToday | null;
  choice: TaskChoice;
  stands: Record<AgentId, Stand>;
}) {
  const go = useStore((s) => s.go);
  const line = taskLine(room, choice);
  const first = firstAgent(choice.defaultTerminals);
  const steps = line.length > 0 ? line : first ? [{ agent: first }] : [];
  const gone = steps[0] && stands[steps[0].agent] === 'missing';
  const share = room?.share === true && steps.length > 1;
  return (
    <div className="agents-line">
      {steps.length === 0 ? (
        <span>
          New tasks open no agent now. Choose one that{' '}
          <strong>goes first</strong>.
        </span>
      ) : (
        <>
          <span className="muted">
            {share
              ? 'New tasks go to the one with the most left:'
              : 'New tasks go to'}
          </span>
          <ol>
            {steps.map((s, i) => (
              <li key={i}>
                {i > 0 && !share && <span className="muted">then</span>}
                <i
                  className="agent-dot"
                  style={{ background: AGENTS[s.agent].color }}
                  aria-hidden="true"
                />
                {stepLabel(s)}
              </li>
            ))}
          </ol>
          {gone && (
            <span className="text-warn">
              {AGENTS[steps[0]!.agent].tab} is not on this computer. Choose
              another one that goes first.
            </span>
          )}
        </>
      )}
      <button
        type="button"
        className="link"
        onClick={() => go({ kind: 'cost', tab: 'order' })}
      >
        Who does the work
      </button>
    </div>
  );
}

/** One of the three steps to get an agent going. */
function Step({
  n,
  title,
  done,
  now,
  children,
}: {
  n: number;
  title: string;
  done: boolean;
  now: boolean;
  children: ReactNode;
}) {
  return (
    <li
      className={now ? 'agent-step is-now' : 'agent-step'}
      aria-current={now ? 'step' : undefined}
    >
      <span className="agent-step-title">
        <span
          className={done ? 'step-mark is-done' : 'step-mark'}
          aria-hidden="true"
        >
          {done ? '✓' : n}
        </span>
        <strong>{title}</strong>
        {done && <span className="visually-hidden">Done</span>}
      </span>
      {children}
    </li>
  );
}

/** Install, sign in, say what it does. */
function AgentSteps({
  check,
  fix,
  busy,
  onRun,
}: {
  check: SetupCheck & { id: AgentId };
  fix: SetupFix | undefined;
  busy: boolean;
  onRun: (steps: SetupStep[]) => void;
}) {
  const here = check.state !== 'missing';
  const { action, below } = useLineFix(check, fix, busy, onRun);
  const way = (
    <>
      {action}
      {below}
    </>
  );
  return (
    <ol className="agent-steps">
      <Step n={1} title="Install" done={here} now={!here}>
        <p className="muted">
          {here
            ? 'It is on this computer.'
            : 'Shellie runs its maker’s own install. You see it happen here.'}
        </p>
        {!here && way}
      </Step>
      <Step n={2} title="Sign in" done={false} now={here}>
        <p className="muted">
          {check.id === 'opencode'
            ? 'Pick a provider and sign in, in OpenCode’s own window.'
            : 'With your own account, in the browser.'}
        </p>
        {here && way}
      </Step>
      <Step n={3} title="Say what it does" done={false} now={false}>
        <p className="muted">
          {AGENTS[check.id].briefed
            ? 'Go first, take over, or only when you pick it. And with which model.'
            : 'Open for new tasks, or only when you pick it.'}
        </p>
      </Step>
    </ol>
  );
}

const doesWords = (
  room: RoomToday | null,
  choice: TaskChoice,
  id: AgentId,
): string => {
  const line = taskLine(room, choice);
  const role = roleOf(line, choice.defaultTerminals, id);
  const model = modelOf(line, choice, id);
  const does =
    role === 'first'
      ? 'Goes first for tasks'
      : role === 'next'
        ? room?.share
          ? 'Shares the tasks'
          : 'Takes over for tasks'
        : 'Only when you pick it';
  return model ? `${does} · ${taskModelName(id, model)}` : does;
};

/** The coding agents: what is on this computer, what each one does, and how to add or change one. */
export function CodingAgents() {
  const notify = useStore((s) => s.notify);
  const settings = useStore((s) => s.settings);
  const { report, checking, failed, again } = useSetup({ run: true });
  const fix = useSetupFix(report, 'agents');
  const read = useRoomToday();
  // A saved change asks again: the rows stay as they were until the answer.
  const last = useRef(read);
  if (read) last.current = read;
  const room = last.current;
  const { listed } = useAgents(report?.checkedAt);
  const models: TaskModels = useTaskModels(listed, report?.checkedAt);
  const workers = useWorkers();
  const [open, setOpen] = useState<AgentId | null>(null);

  // The first time, the agent that is there goes first by itself. Once only, also when nobody could look.
  const started = useRef(false);
  useEffect(() => {
    if (!settings || started.current) return;
    started.current = true;
    if (settings.onboarding.agentsCheckedAt !== null) return;
    void tryInvoke(async () => {
      const found = await api()
        .invoke('agents:detect', false)
        .catch(() => undefined);
      await saveSettings((fresh) => agentsCheckedPatch(fresh, found) ?? {});
    }, notify);
  }, [settings, notify]);

  const saving = useRef(false);
  const change: ChangeTasks = async (next) => {
    if (saving.current) return false;
    saving.current = true;
    const saved = await tryInvoke(
      () =>
        saveSettings((fresh) => {
          const { defaultTerminals, taskOrder, agentModels } = next(
            taskLine(room, fresh),
            fresh,
          );
          return { defaultTerminals, taskOrder, agentModels };
        }),
      notify,
      'The change was not saved.',
    );
    saving.current = false;
    return saved !== undefined;
  };

  const checks = report?.checks ?? [];
  const stands = Object.fromEntries(
    AGENT_IDS.map((id) => [id, standOf(checks.find((c) => c.id === id))]),
  ) as Record<AgentId, Stand>;

  // The first agent a person adds goes first: without it a new task would open nothing.
  const { run } = fix;
  const ended = run?.state && !run.state.running ? run.state : null;
  const added =
    run &&
    ended?.outcome === 'ok' &&
    ended.checkId &&
    isAgentKind(ended.checkId) &&
    isHere(stands[ended.checkId])
      ? ended.checkId
      : null;
  const first = settings && firstAgent(settings.defaultTerminals);
  const nobody = report !== null && (!first || stands[first] === 'missing');
  useEffect(() => {
    if (added && nobody) void change((l, c) => withRole(l, c, added, 'first'));
    // Once for each agent that was added.
  }, [added]);

  if (!settings || (!report && !failed))
    return <Loading text="Looking for the agents…" />;
  if (!report)
    return (
      <Failed
        what="Which agents are here could not be checked."
        onRetry={again}
        busy={checking}
      />
    );

  const runOf = run?.state?.checkId ?? run?.steps[0]?.checkId ?? null;
  const panel = run && (
    <SetupTerminal
      run={run}
      report={report}
      fixes={fix.fixes}
      tries={fix.tries}
      onStop={fix.stop}
      onClose={fix.close}
      onRun={fix.start}
      onCheckAgain={(id) => {
        fix.checkAgain(id);
        again();
      }}
    />
  );
  const row = (id: AgentId) => {
    const stand = stands[id];
    const here = isHere(stand);
    const isOpen = open === id;
    const check = checks.find((c) => c.id === id);
    const runs = id === 'claude' || id === 'opencode' ? workers[id] : null;
    const does = here
      ? doesWords(room, settings, id)
      : stand === 'signed-out'
        ? 'Sign in before it can do anything'
        : '';
    return (
      <li
        key={id}
        className={isOpen ? 'agent is-open' : 'agent'}
        aria-label={AGENT_LABELS[id]}
      >
        <div className="agent-head">
          <i
            className="agent-dot"
            style={here ? { background: AGENTS[id].color } : undefined}
            aria-hidden="true"
          />
          <div className="agent-name">
            <h3>{AGENT_LABELS[id]}</h3>
            <span
              className={
                stand === 'ready'
                  ? 'small text-green'
                  : stand === 'missing' || stand === 'unsure'
                    ? 'small muted'
                    : 'small text-warn'
              }
            >
              {STAND[stand]}
              {here && check?.detail && check.detail !== 'installed' && (
                <span className="muted"> · {check.detail}</span>
              )}
            </span>
          </div>
          <div className="agent-does">
            <div>{does}</div>
            {runs && runs.length > 0 && (
              <div className="small muted">Also: {words(runs)}</div>
            )}
          </div>
          {stand === 'unknown' ? (
            <button
              type="button"
              className="btn"
              disabled={checking}
              onClick={again}
            >
              Check again
            </button>
          ) : (
            <button
              type="button"
              className={
                stand === 'signed-out' && !isOpen ? 'btn btn-primary' : 'btn'
              }
              aria-expanded={isOpen}
              aria-label={`${isOpen ? 'Close' : here ? 'Change' : stand === 'missing' ? 'Add' : 'Sign in to'} ${AGENT_LABELS[id]}`}
              onClick={() => setOpen(isOpen ? null : id)}
            >
              {isOpen
                ? 'Close'
                : here
                  ? 'Change'
                  : stand === 'missing'
                    ? 'Add'
                    : 'Sign in'}
            </button>
          )}
        </div>
        {isOpen && !here && stand !== 'unknown' && (
          <AgentSteps
            check={{
              ...(check ?? { state: 'missing', detail: null, needed: false }),
              id,
            }}
            fix={fix.fixes.find((f) => f.checkId === id)}
            busy={fix.busy}
            onRun={fix.start}
          />
        )}
        {isOpen && here && (
          <AgentEdit
            id={id}
            room={room}
            choice={settings}
            models={models}
            workers={runs}
            onChange={change}
            busy={fix.busy}
            onSignIn={() =>
              fix.start([{ checkId: id, wayId: 'login', again: true }])
            }
            onClose={() => setOpen(null)}
          />
        )}
        {runOf === id && panel}
      </li>
    );
  };
  const mine = AGENT_IDS.filter((id) => stands[id] !== 'missing');
  const others = AGENT_IDS.filter((id) => stands[id] === 'missing');
  return (
    <div className="agents">
      <div className="agents-top">
        <TopLine room={room} choice={settings} stands={stands} />
        <button
          type="button"
          className="btn"
          disabled={checking}
          onClick={again}
        >
          {checking ? 'Checking…' : 'Check again'}
        </button>
      </div>
      {mine.length > 0 ? (
        <ul className="agents-list" aria-label="On this computer">
          {mine.map(row)}
        </ul>
      ) : (
        <p>
          No coding agent on this computer yet. Shellie works with a shell until
          you add one.
        </p>
      )}
      {others.length > 0 && (
        <section aria-label="Also works with">
          <h3 className="small muted agents-more">Also works with</h3>
          <ul className="agents-list is-quiet">{others.map(row)}</ul>
        </section>
      )}
      {run && (runOf === null || !isAgentKind(runOf)) && panel}
    </div>
  );
}
