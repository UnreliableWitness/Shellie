import { useEffect, useId, useRef, useState } from 'react';
import { AGENT_IDS, AGENT_LABELS, type AgentId } from '../../../shared/agents';
import {
  isProblem,
  type SetupCheckId,
  type SetupFix,
  type SetupReport,
  type SetupWay,
} from '../../../shared/setup';
import { EVERYTHING_TITLE, WINDOWS_ASKS } from './setupWords';
import type { FixStep } from './useSetupFix';

type Item = { checkId: SetupCheckId; way: SetupWay };

/** What Set up everything can run, in its order: git, node, the agent installs (to tick), the sign-ins. */
type Plan = {
  git: Item | null;
  node: Item | null;
  agents: (Item & { checkId: AgentId })[];
  signIns: Item[];
  /** The agent installs ticked at first. */
  ticked: AgentId[];
};

const isAgent = (id: SetupCheckId): id is AgentId =>
  (AGENT_IDS as string[]).includes(id);

/**
 * The plan for a report and its fixes. Each step is its line's first way. Agents: those an invite names when
 * `agents` is given, else Claude Code only when no agent is installed. Sign-ins: the signed-out agents that are
 * needed or named.
 */
export function everythingPlan(
  report: SetupReport,
  fixes: SetupFix[],
  agents?: AgentId[],
): Plan {
  const problem = (id: SetupCheckId) =>
    report.checks.some((c) => c.id === id && isProblem(c.state));
  const item = (id: SetupCheckId, kind: SetupFix['kind']): Item | null => {
    const f = fixes.find((x) => x.checkId === id && x.kind === kind);
    return f?.ways[0] && problem(id) ? { checkId: id, way: f.ways[0] } : null;
  };
  const installs = AGENT_IDS.flatMap((id) => {
    const i = item(id, 'install');
    return i ? [{ ...i, checkId: id }] : [];
  });
  const noAgent = report.checks
    .filter((c) => isAgent(c.id))
    .every((c) => c.state === 'missing');
  const chosen: AgentId[] = agents ?? (noAgent ? ['claude'] : []);
  const signIns = AGENT_IDS.flatMap((id) => {
    const line = report.checks.find((c) => c.id === id);
    const named = line?.needed || chosen.includes(id);
    const i = line?.state === 'signed-out' && named && item(id, 'sign-in');
    return i ? [i] : [];
  });
  return {
    git: item('git', 'install'),
    node: item('node', 'install'),
    agents: installs,
    signIns,
    ticked: installs.map((i) => i.checkId).filter((id) => chosen.includes(id)),
  };
}

/** The items a run takes with these agents ticked: Node only when a ticked agent installs with npm. */
function chosenItems(plan: Plan, ticked: AgentId[]): Item[] {
  const agents = plan.agents.filter((a) => ticked.includes(a.checkId));
  const node = agents.some((a) => a.way.id === 'npm') ? plan.node : null;
  return [plan.git, node, ...agents, ...plan.signIns].filter(
    (i): i is Item => i !== null,
  );
}

/** Whether Set up everything shows: two or more lines would run with the agents ticked at first. */
export const hasEverything = (plan: Plan): boolean =>
  chosenItems(plan, plan.ticked).length >= 2;

/**
 * "Set up everything" (shown when two or more lines would run) and its confirmation: every command line in order,
 * the agent installs as checkboxes, Run them and Cancel.
 */
export function SetupEverything({
  report,
  fixes,
  agents,
  disabled,
  onRun,
}: {
  report: SetupReport;
  fixes: SetupFix[];
  /** The agents an invite names: ticked instead of the default. */
  agents?: AgentId[];
  disabled: boolean;
  onRun: (steps: FixStep[]) => void;
}) {
  const id = useId();
  const plan = everythingPlan(report, fixes, agents);
  const [ticked, setTicked] = useState<AgentId[] | null>(null);
  const open = ticked !== null;
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) cancel.current?.focus();
  }, [open]);

  if (!open && !hasEverything(plan)) return null;

  if (!open)
    return (
      <div className="setup-everything">
        <button
          type="button"
          className="btn btn-primary"
          disabled={disabled}
          onClick={() => setTicked(plan.ticked)}
        >
          Set up everything
        </button>
      </div>
    );

  const items = chosenItems(plan, ticked);
  const shown = [
    plan.git,
    items.includes(plan.node as Item) ? plan.node : null,
  ].filter((i): i is Item => i !== null);
  const toggle = (agent: AgentId) =>
    setTicked((t) =>
      t?.includes(agent) ? t.filter((a) => a !== agent) : [...(t ?? []), agent],
    );
  const close = () => setTicked(null);

  return (
    <div
      role="dialog"
      aria-labelledby={id}
      className="setup-everything setup-everything-confirm"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
      }}
    >
      <p id={id} className="setup-everything-title">
        {EVERYTHING_TITLE}
      </p>
      <ol className="setup-everything-steps small">
        {shown.map((i) => (
          <li key={i.checkId}>
            <code>{i.way.commandLine}</code>
          </li>
        ))}
        {plan.agents.map((a) => (
          <li key={a.checkId}>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={ticked.includes(a.checkId)}
                onChange={() => toggle(a.checkId)}
              />
              <span>
                {`${AGENT_LABELS[a.checkId]}: `}
                <code>{a.way.commandLine}</code>
              </span>
            </label>
          </li>
        ))}
        {plan.signIns.map((i) => (
          <li key={`${i.checkId}-sign-in`}>
            <code>{i.way.commandLine}</code>
          </li>
        ))}
      </ol>
      {items.some((i) => i.way.id === 'winget') && (
        <p className="small muted">{WINDOWS_ASKS}</p>
      )}
      <div className="setup-everything-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={disabled || items.length === 0}
          onClick={() => {
            close();
            onRun(items.map((i) => ({ checkId: i.checkId, wayId: i.way.id })));
          }}
        >
          Run them
        </button>
        <button
          ref={cancel}
          type="button"
          className="btn btn-ghost"
          onClick={close}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
