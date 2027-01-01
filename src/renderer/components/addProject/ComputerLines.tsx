import { useState } from 'react';
import { AGENT_LABELS } from '../../../shared/agents';
import { SETUP_OWNER_ID, SETUP_TERMINAL_ID } from '../../../shared/setup';
import { andList } from '../../../shared/text';
import { api, tryInvoke } from '../../api';
import { useCopied } from '../../hooks/useCopied';
import { useStore } from '../../store';
import { IdentityForm } from '../setup/IdentityForm';
import { ManualWay } from '../setup/ManualWay';
import { OUTCOME_TEXT, REOPEN } from '../setup/setupWords';
import { TerminalView } from '../TerminalView';
import { StepRow } from './StepRow';
import type { AgentLack, Computer } from './useComputer';

const AGENT_DOES =
  'It does the work in a task. Claude Code, GitHub Copilot, Codex or OpenCode.';
const GIT_FOR_IT =
  'Can you install Git on my computer? I need it for my work: git-scm.com';
const agentForIt = (name: string, url: string | null) =>
  `Can you install ${name} on my computer? I need it for my work${url ? `: ${url.replace(/^https:\/\//, '')}` : '.'}`;

/** What an install or a sign-in writes: a sign-in may ask something there, an install only when somebody wants to see. */
function Output({ open: first }: { open: boolean }) {
  const [open, setOpen] = useState(first);
  return (
    <details
      className="set-up-output"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>Show what happens</summary>
      {open && (
        <div className="setup-terminal-view">
          <TerminalView
            terminalId={SETUP_TERMINAL_ID}
            taskId={SETUP_OWNER_ID}
            active
            exitBar={false}
          />
        </div>
      )}
    </details>
  );
}

function CopyMessage({ text, label }: { text: string; label: string }) {
  const { copied, copy } = useCopied();
  return (
    <button type="button" className="btn" onClick={() => void copy(text)}>
      {copied === null ? label : 'Copied'}
    </button>
  );
}

function OpenPage({
  url,
  label,
  main,
}: {
  url: string;
  label: string;
  main?: boolean;
}) {
  const notify = useStore((s) => s.notify);
  return (
    <button
      type="button"
      className={main ? 'btn btn-primary' : 'btn'}
      onClick={() =>
        void tryInvoke(() => api().invoke('shell:openExternal', url), notify)
      }
    >
      {label}
    </button>
  );
}

function CheckAgain({
  computer,
  main,
}: {
  computer: Computer;
  main?: boolean;
}) {
  return (
    <button
      type="button"
      className={main ? 'btn btn-primary' : 'btn'}
      disabled={computer.checking}
      onClick={computer.again}
    >
      {computer.checking ? 'Checking…' : 'Check again'}
    </button>
  );
}

/** Git as a line: to install, on its way, or waiting for its own installer. */
function GitLine({ computer }: { computer: Computer }) {
  const { git } = computer;
  const fix = computer.fixOf('git');
  const way = fix?.ways[0];
  if (git === 'running' || git === 'queued')
    return (
      <StepRow
        state="run"
        title="Installing Git"
        detail={`Usually a minute or two.${way?.id === 'winget' ? ' Windows may ask for permission.' : ''}`}
      >
        <button type="button" className="btn" onClick={computer.stop}>
          Stop
        </button>
      </StepRow>
    );
  const ended =
    git === 'handed-off' || git === 'not-found' ? OUTCOME_TEXT[git] : null;
  return (
    <StepRow
      state="ask"
      title="Git"
      detail={
        ended
          ? `${ended}${git === 'not-found' && (computer.tries.git ?? 0) >= 2 ? ` ${REOPEN}` : ''}`
          : 'Shellie needs it to download your repositories.'
      }
    >
      {ended ? (
        <CheckAgain computer={computer} main />
      ) : way ? (
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => computer.install('git')}
        >
          Install Git
        </button>
      ) : (
        fix && (
          <>
            {fix.manualUrl && (
              <OpenPage url={fix.manualUrl} label="Open download page ↗" main />
            )}
            <CheckAgain computer={computer} />
          </>
        )
      )}
    </StepRow>
  );
}

function GitFailed({ computer }: { computer: Computer }) {
  const url = computer.fixOf('git')?.manualUrl;
  return (
    <section className="card set-up-box set-up-ask" aria-label="Git">
      <div>
        <h2>The install did not finish</h2>
        <p className="muted">
          On a company computer, your IT department can install Git for you. It
          is free and widely used.
        </p>
      </div>
      <blockquote className="set-up-message">{GIT_FOR_IT}</blockquote>
      <div className="set-up-buttons">
        <CheckAgain computer={computer} main />
        <CopyMessage text={GIT_FOR_IT} label="Copy message" />
        {url && <OpenPage url={url} label="Install it myself ↗" />}
        <button
          type="button"
          className="btn"
          onClick={() => computer.install('git')}
        >
          Try again
        </button>
      </div>
      {computer.shows('git') && <Output open={false} />}
    </section>
  );
}

/** The coding agent as a line: to choose, in the queue or on its way. */
function AgentLine({
  computer,
  agent,
  main,
  onChoose,
}: {
  computer: Computer;
  agent: Extract<AgentLack, { is: 'install' }>;
  main: boolean;
  onChoose: () => void;
}) {
  if (agent.id && agent.at === 'queued')
    return (
      <StepRow state="wait" title={`${AGENT_LABELS[agent.id]} comes after Git`}>
        <button type="button" className="btn" onClick={onChoose}>
          Change
        </button>
      </StepRow>
    );
  if (agent.id && agent.at === 'running')
    return (
      <StepRow
        state="run"
        title={`Installing ${AGENT_LABELS[agent.id]}`}
        detail="Usually a minute or two."
      >
        <button type="button" className="btn" onClick={computer.stop}>
          Stop
        </button>
      </StepRow>
    );
  return (
    <StepRow state="ask" title="A coding agent" detail={AGENT_DOES}>
      <button
        type="button"
        className={main ? 'btn btn-primary' : 'btn'}
        onClick={onChoose}
      >
        Choose
      </button>
    </StepRow>
  );
}

function AgentFailed({
  computer,
  agent,
  onChoose,
}: {
  computer: Computer;
  agent: Extract<AgentLack, { is: 'install' }>;
  onChoose: () => void;
}) {
  const id = agent.id!;
  const name = AGENT_LABELS[id];
  const fix = computer.fixOf(id);
  const notFound = agent.at === 'not-found';
  return (
    <section className="card set-up-box set-up-ask" aria-label={name}>
      <div>
        <h2>
          {notFound
            ? `${name} is installed, but not found yet`
            : `${name} was not installed`}
        </h2>
        <p className="muted">
          {notFound
            ? (computer.tries[id] ?? 0) >= 2
              ? REOPEN
              : 'It can take a moment before this computer knows it.'
            : 'The install stopped. Nothing is broken, and you can simply try again.'}
        </p>
      </div>
      <div className="set-up-buttons">
        {notFound && <CheckAgain computer={computer} main />}
        <button
          type="button"
          className={notFound ? 'btn' : 'btn btn-primary'}
          onClick={() => computer.install(id)}
        >
          Try again
        </button>
        <button type="button" className="btn" onClick={onChoose}>
          Choose another agent
        </button>
        <button type="button" className="btn" onClick={computer.decideLater}>
          Later
        </button>
      </div>
      <details>
        <summary>Other ways</summary>
        <div className="set-up-buttons set-up-more">
          {fix?.ways.slice(1).map((w) => (
            <button
              key={w.id}
              type="button"
              className="btn"
              title={w.commandLine}
              onClick={() => computer.installWith(id, w.id)}
            >
              {w.label}
            </button>
          ))}
          <ManualWay
            url={fix?.manualUrl ?? null}
            commandLine={fix?.ways[0]?.commandLine ?? null}
          />
          <CopyMessage
            text={agentForIt(name, fix?.manualUrl ?? null)}
            label="Copy message for IT"
          />
        </div>
      </details>
      {computer.shows(id) && <Output open={false} />}
    </section>
  );
}

function SignIn({
  computer,
  agent,
  onChoose,
}: {
  computer: Computer;
  agent: Extract<AgentLack, { is: 'sign-in' }>;
  onChoose: () => void;
}) {
  const { id, at } = agent;
  const name = AGENT_LABELS[id];
  const running = at === 'running' || at === 'queued';
  const ended = at === 'failed' || at === 'not-found';
  return (
    <section className="card set-up-box set-up-ask" aria-label={name}>
      <div>
        <h2>{ended ? `${name} is not signed in yet` : `Sign in to ${name}`}</h2>
        <p className="muted" role="status">
          {running
            ? 'Waiting for your sign-in. It opens in your browser; if it asks something, answer it below.'
            : 'It is installed. Its sign-in opens in your browser, with your own account.'}
        </p>
      </div>
      <div className="set-up-buttons">
        {running ? (
          <button type="button" className="btn" onClick={computer.stop}>
            Stop
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => computer.install(id)}
            >
              {ended ? 'Try again' : 'Sign in'}
            </button>
            <button type="button" className="btn" onClick={onChoose}>
              Use another agent
            </button>
            <button
              type="button"
              className="btn"
              onClick={computer.decideLater}
            >
              Later
            </button>
          </>
        )}
      </div>
      {computer.shows(id) && <Output open />}
    </section>
  );
}

/** What the person is asked about this computer now; one at a time, but for Git and the agent, which go together. */
export type ComputerAsks =
  | 'lines'
  | 'git-failed'
  | 'agent-failed'
  | 'sign-in'
  | 'name'
  | null;
export function asksOf({ git, agent, later, name }: Computer): ComputerAsks {
  if (git === 'failed') return 'git-failed';
  if (git !== 'ok' && git !== 'looking') return 'lines';
  if (!later && agent.is === 'install')
    return agent.at === 'failed' || agent.at === 'not-found'
      ? 'agent-failed'
      : 'lines';
  if (!later && agent.is === 'sign-in') return 'sign-in';
  return name ? 'name' : null;
}

/**
 * What this computer lacks, with its fix: on top of Set up, and nothing when all is there. An agent the person decides
 * about later stays as a line.
 */
export function ComputerLines({
  computer,
  connectionId,
  onChoose,
}: {
  computer: Computer;
  connectionId: string;
  onChoose: () => void;
}) {
  const { git, agent, later } = computer;
  const asks = asksOf(computer);
  const gitLine = git !== 'ok' && git !== 'looking' && git !== 'failed';
  const agentLine =
    (agent.is === 'install' && asks !== 'agent-failed') ||
    (agent.is === 'sign-in' && later);
  return (
    <>
      {asks === 'git-failed' && <GitFailed computer={computer} />}
      {asks === 'agent-failed' && agent.is === 'install' && (
        <AgentFailed computer={computer} agent={agent} onChoose={onChoose} />
      )}
      {asks === 'sign-in' && agent.is === 'sign-in' && (
        <SignIn computer={computer} agent={agent} onChoose={onChoose} />
      )}
      {asks === 'name' && (
        <section className="card set-up-box set-up-ask" aria-label="Your name">
          <div>
            <h2>Which name and email go on your commits?</h2>
            <p className="muted">
              Taken from your GitHub account. Use your work email if your
              company asks for it.
            </p>
          </div>
          <IdentityForm connectionId={connectionId} main />
        </section>
      )}
      {(gitLine || agentLine) && (
        <ul
          className={`card set-up-list${asks === 'lines' ? ' set-up-ask' : ''}`}
          aria-label="What this computer lacks"
        >
          {gitLine && <GitLine computer={computer} />}
          {agentLine &&
            (agent.is === 'install' ? (
              <AgentLine
                computer={computer}
                agent={agent}
                main={!gitLine && !later && asks === 'lines'}
                onChoose={onChoose}
              />
            ) : (
              agent.is === 'sign-in' && (
                <StepRow
                  state="ask"
                  title={`${AGENT_LABELS[agent.id]} is not signed in`}
                  detail="A task asks for it when it starts."
                >
                  <button
                    type="button"
                    className="btn"
                    onClick={() => computer.install(agent.id)}
                  >
                    Sign in
                  </button>
                </StepRow>
              )
            ))}
        </ul>
      )}
    </>
  );
}

/** That this computer has what it needs, or is being looked at; the last line of what Shellie does. */
export function ComputerDone({ computer }: { computer: Computer }) {
  if (computer.failed)
    return (
      <StepRow
        state="wait"
        title="Shellie could not check this computer"
        detail="You can go on. A task says it when something is missing."
      >
        <CheckAgain computer={computer} />
      </StepRow>
    );
  if (computer.git === 'looking')
    return <StepRow state="run" title="Looking at this computer…" />;
  if (computer.git !== 'ok' || computer.agent.is !== 'ok' || computer.name)
    return null;
  return (
    <StepRow
      state="done"
      title="This computer has what it needs"
      detail={andList(computer.here)}
    />
  );
}
