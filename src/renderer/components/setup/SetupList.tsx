import { useEffect, type ReactNode } from 'react';
import { type AgentId, isAgentKind } from '../../../shared/agents';
import {
  AGENTS_SECTION,
  isProblem,
  summarize,
  type SetupCheck,
  type SetupFix,
  type SetupReport,
  type SetupStep,
} from '../../../shared/setup';
import { useStore } from '../../store';
import { connectionSection } from '../GitAuthNotice';
import { githubUrl, openLink } from '../connect/LinkedText';
import { Loading } from '../ui/LoadState';
import { IdentityForm } from './IdentityForm';
import { ManualWay } from './ManualWay';
import {
  everythingPlan,
  hasEverything,
  SetupEverything,
} from './SetupEverything';
import { SetupTerminal } from './SetupTerminal';
import {
  agentsLine,
  ALL_HERE,
  FIX_LABEL,
  fixText,
  NO_WAY,
  setupLine,
  unsureText,
} from './setupWords';
import { useSetupFix } from './useSetupFix';

/** The list's head line: what to fix, what could not be checked (Check again sits beside it), or that everything needed is here. */
function summaryText(report: SetupReport): string {
  const s = summarize(report);
  if (s.kind === 'fix') return fixText(report, s.ids);
  if (s.kind === 'unsure') return unsureText(report, s.ids);
  if (s.kind === 'ok') return ALL_HERE;
  const n = s.ids.length;
  return `${ALL_HERE} ${n} optional ${n === 1 ? 'one is' : 'ones are'} not set up.`;
}

/**
 * A line's fix in two parts: the button beside the state (Install, Sign in, Update token) and what goes under the
 * line's text (the identity form, Other ways, or the download page when no way can run here).
 */
export function useLineFix(
  check: SetupCheck,
  fix: SetupFix | undefined,
  busy: boolean,
  onRun: (steps: SetupStep[]) => void,
): { action: ReactNode; below: ReactNode } {
  const go = useStore((s) => s.go);
  const hintUrl = githubUrl(check.hint?.url);
  const hint = check.hint && (
    <div className="setup-line-fix small">
      <span>{check.hint.text}</span>
      {hintUrl && (
        <a
          href={hintUrl}
          className="link"
          onClick={(e) => openLink(e, hintUrl)}
        >
          Authorise on GitHub &#8599;
        </a>
      )}
    </div>
  );
  // Single sign-on is fixed on GitHub's page, not with a new token.
  if (!fix || check.hint?.kind === 'sso') return { action: null, below: hint };
  const problem = isProblem(check.state);
  const [first, ...rest] = fix.ways;
  const run = (wayId: string) => onRun([{ checkId: check.id, wayId }]);
  if (fix.kind === 'identity')
    return { action: null, below: problem ? <IdentityForm /> : null };
  if (fix.kind === 'token')
    return {
      below: hint,
      action: problem ? (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() =>
            go({
              kind: 'settings',
              section: connectionSection(check.id.slice(4)),
            })
          }
        >
          {FIX_LABEL.token}
        </button>
      ) : null,
    };
  // An installed agent whose sign-in is unknown may be signed in already: its sign-in stays under Other ways.
  const others = problem ? rest : fix.ways;
  const action =
    problem && first ? (
      <button
        type="button"
        className="btn btn-sm"
        disabled={busy}
        onClick={() => run(first.id)}
      >
        {FIX_LABEL[fix.kind]}
      </button>
    ) : null;
  const below =
    problem && !first && fix.manualUrl ? (
      <div className="setup-line-fix small">
        <span className="muted">{NO_WAY}</span>
        <ManualWay url={fix.manualUrl} commandLine={null} />
      </div>
    ) : others.length > 0 ? (
      <details className="setup-other-ways small">
        <summary>Other ways</summary>
        <div className="setup-line-fix">
          {others.map((w) => (
            <button
              key={w.id}
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={busy}
              title={w.commandLine}
              onClick={() => run(w.id)}
            >
              {w.label}
            </button>
          ))}
          {problem && (
            <ManualWay
              url={fix.manualUrl}
              commandLine={first?.commandLine ?? null}
            />
          )}
        </div>
      </details>
    ) : null;
  return { action, below };
}

function Line({
  check,
  fix,
  busy,
  onRun,
}: {
  check: SetupCheck;
  fix: SetupFix | undefined;
  busy: boolean;
  onRun: (steps: SetupStep[]) => void;
}) {
  const { title, state, why } = setupLine(check);
  const { action, below } = useLineFix(check, fix, busy, onRun);
  // Only a needed line that fails is marked as a problem; an optional one stays quiet.
  const problem = check.needed && isProblem(check.state);
  const mark =
    check.state === 'ok' ? (
      <span className="setup-mark is-ok">✓</span>
    ) : problem ? (
      <span className="setup-mark is-problem">!</span>
    ) : (
      <span className="setup-mark" />
    );
  return (
    <li
      aria-label={title}
      className={problem ? 'setup-line is-problem' : 'setup-line'}
    >
      <span aria-hidden="true">{mark}</span>
      <div className="setup-line-body">
        <div className="setup-line-title">{title}</div>
        <div className="small muted">{why}</div>
        {below}
      </div>
      <span className="setup-line-state small">{state}</span>
      {action}
    </li>
  );
}

/** Where the coding agents are added and changed. */
export const AGENTS_IN_SETTINGS = {
  kind: 'settings',
  section: AGENTS_SECTION,
} as const;

/** The agents as one line: which are ready. Each is added, signed in and changed in its own list. */
function AgentsLine({
  checks,
  onOpen,
}: {
  checks: SetupCheck[];
  onOpen: () => void;
}) {
  const { state, problem, ready } = agentsLine(checks);
  return (
    <li
      aria-label="Coding agents"
      className={problem ? 'setup-line is-problem' : 'setup-line'}
    >
      <span aria-hidden="true">
        {ready ? (
          <span className="setup-mark is-ok">✓</span>
        ) : (
          <span className={problem ? 'setup-mark is-problem' : 'setup-mark'}>
            {problem ? '!' : ''}
          </span>
        )}
      </span>
      <div className="setup-line-body">
        <div className="setup-line-title">Coding agents</div>
        <div className="small muted">
          They do the work in a task. One you are signed in to is enough.
        </div>
      </div>
      <span className="setup-line-state small">{state}</span>
      <button type="button" className="btn btn-sm" onClick={onOpen}>
        {ready ? 'Change' : 'Add one'}
      </button>
    </li>
  );
}

type FixProps = {
  fixes: SetupFix[];
  busy: boolean;
  onRun: (steps: SetupStep[]) => void;
};

function Group({
  name,
  checks,
  fixes,
  busy,
  onRun,
  after,
}: {
  name: string;
  checks: SetupCheck[];
  /** One more line, at the end. */
  after?: ReactNode;
} & FixProps) {
  if (checks.length === 0 && !after) return null;
  return (
    <section aria-label={name} className="setup-group">
      <h3 className="setup-group-title small muted">{name}</h3>
      <ul className="setup-lines">
        {checks.map((c) => (
          <Line
            key={c.id}
            check={c}
            fix={fixes.find((f) => f.checkId === c.id)}
            busy={busy}
            onRun={onRun}
          />
        ))}
        {after}
      </ul>
    </section>
  );
}

/**
 * What this computer has and lacks, grouped Needed and Optional, with Check again at the top. Each problem line
 * offers its fix; Set up everything runs several in one go; fixes run in the panel under the list.
 */
export function SetupList({
  report,
  checking,
  onAgain,
  agents,
  onSetUpEverything,
  onAgents,
}: {
  report: SetupReport | null;
  checking: boolean;
  onAgain: () => void;
  /** The agents an invite names, for Set up everything. */
  agents?: AgentId[];
  /** Whether Set up everything shows: the page's own primary button steps back while it does. */
  onSetUpEverything?: (shown: boolean) => void;
  /** Opens the list of coding agents; absent: Settings'. */
  onAgents?: () => void;
}) {
  const go = useStore((s) => s.go);
  const fix = useSetupFix(report);
  const agentChecks = report?.checks.filter((c) => isAgentKind(c.id)) ?? [];
  const others = report?.checks.filter((c) => !isAgentKind(c.id)) ?? [];
  const everything =
    report !== null && hasEverything(everythingPlan(report, fix.fixes, agents));
  useEffect(() => {
    onSetUpEverything?.(everything);
  }, [everything, onSetUpEverything]);
  const groupProps = { fixes: fix.fixes, busy: fix.busy, onRun: fix.start };
  return (
    <div className="setup-list">
      <div className="setup-head">
        <span className="small">{report ? summaryText(report) : null}</span>
        <button
          type="button"
          className="btn"
          disabled={checking}
          onClick={onAgain}
        >
          {checking ? 'Checking…' : 'Check again'}
        </button>
      </div>
      {report ? (
        <>
          <SetupEverything
            report={report}
            fixes={fix.fixes}
            agents={agents}
            disabled={fix.busy}
            onRun={fix.start}
          />
          <Group
            name="Needed"
            checks={others.filter((c) => c.needed)}
            after={
              agentChecks.length > 0 && (
                <AgentsLine
                  checks={agentChecks}
                  onOpen={onAgents ?? (() => go(AGENTS_IN_SETTINGS))}
                />
              )
            }
            {...groupProps}
          />
          <Group
            name="Optional"
            checks={others.filter((c) => !c.needed)}
            {...groupProps}
          />
        </>
      ) : (
        <Loading text="Looking at this computer…" />
      )}
      {fix.run && (
        <SetupTerminal
          run={fix.run}
          report={report}
          fixes={fix.fixes}
          tries={fix.tries}
          onStop={fix.stop}
          onClose={fix.close}
          onRun={fix.start}
          onCheckAgain={(id) => {
            fix.checkAgain(id);
            onAgain();
          }}
        />
      )}
    </div>
  );
}
