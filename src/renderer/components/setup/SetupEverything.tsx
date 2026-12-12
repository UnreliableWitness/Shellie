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

/** An agent install, to tick, and the sign-in that follows it. */
type AgentItem = Item & { checkId: AgentId; thenSignIn: SetupWay | null };

/** What Set up everything can run, in its order: git, node, the agent installs (to tick), the sign-ins. */
type Plan = {
  git: Item | null;
  node: Item | null;
  agents: AgentItem[];
  /** Agents installed but signed out, needed or named. */
  signIns: (Item & { checkId: AgentId })[];
  /** The agent installs ticked at first. */
  ticked: AgentId[];
};

const isAgent = (id: SetupCheckId): id is AgentId =>
  (AGENT_IDS as string[]).includes(id);

/**
 * The plan for a report and its fixes. Each step is its line's first way. Agents: those an invite names when
 * `agents` is given, else Claude Code only when no agent is installed. Sign-ins: one after each ticked install,
 * and the installed but signed-out agents that are needed or named.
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
  const installs = AGENT_IDS.flatMap((id): AgentItem[] => {
    const i = item(id, 'install');
    const f = fixes.find((x) => x.checkId === id && x.kind === 'install');
    return i ? [{ ...i, checkId: id, thenSignIn: f?.thenSignIn ?? null }] : [];
  });
  const noAgent = report.checks
    .filter((c) => isAgent(c.id))
    .every((c) => c.state === 'missing');
  const chosen: AgentId[] = agents ?? (noAgent ? ['claude'] : []);
  const signIns = AGENT_IDS.flatMap((id) => {
    const line = report.checks.find((c) => c.id === id);
    const named = line?.needed || chosen.includes(id);
    const i = line?.state === 'signed-out' && named && item(id, 'sign-in');
    return i ? [{ ...i, checkId: id }] : [];
  });
  return {
    git: item('git', 'install'),
    node: item('node', 'install'),
    agents: installs,
    signIns,
    ticked: installs.map((i) => i.checkId).filter((id) => chosen.includes(id)),
  };
}

/** The run with these agents ticked, in order: git, Node.js (only when a ticked agent installs with npm), the ticked
 * installs, then the sign-ins (each ticked install's, then the signed-out agents'). */
function chosenItems(
  plan: Plan,
  ticked: AgentId[],
): {
  pre: Item[];
  agents: AgentItem[];
  signIns: (Item & { checkId: AgentId })[];
} {
  const agents = plan.agents.filter((a) => ticked.includes(a.checkId));
  const node = agents.some((a) => a.way.id === 'npm') ? plan.node : null;
  const after = agents.flatMap((a) =>
    a.thenSignIn ? [{ checkId: a.checkId, way: a.thenSignIn }] : [],
  );
  return {
    pre: [plan.git, node].filter((i): i is Item => i !== null),
    agents,
    signIns: [...after, ...plan.signIns],
  };
}

const steps = (c: ReturnType<typeof chosenItems>): Item[] => [
  ...c.pre,
  ...c.agents,
  ...c.signIns,
];

/** Whether Set up everything shows: its list has two or more items at first, unticked agent installs counted. */
export const hasEverything = (plan: Plan): boolean => {
  const c = chosenItems(plan, plan.ticked);
  return c.pre.length + plan.agents.length + c.signIns.length >= 2;
};

/**
 * "Set up everything" (shown when its list has two or more items) and its confirmation: every command line in order,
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

  const chosen = chosenItems(plan, ticked);
  const items = steps(chosen);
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
        {chosen.pre.map((i) => (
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
        {chosen.signIns.map((i) => (
          <li key={`${i.checkId}-sign-in`}>
            {`Sign in to ${AGENT_LABELS[i.checkId]}: `}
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
