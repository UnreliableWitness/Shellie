import { useEffect, useState } from 'react';
import {
  AGENT_LABELS,
  AGENT_PICK_ORDER,
  type AgentsDetected,
} from '../../shared/agents';
import { BRAIN_AGENT_LABELS, type BrainView } from '../../shared/brain';
import { summarize, type SetupReport } from '../../shared/setup';
import type { DefaultTerminals } from '../../shared/terminals';
import { api, saveSettings, tryInvoke } from '../api';
import { pretick } from '../agentsPretick';
import { defaultBrainAgent } from '../brainAgent';
import { ALL_HERE, fixText, unsureText } from '../components/setup/setupWords';
import { useSetup } from '../components/setup/useSetup';
import type { OnboardingStep } from '../components/ui/StepStrip';
import { useActiveBrains } from '../hooks/useBrains';
import { joinScreenOf, useTeamBrains } from '../hooks/useTeamBrains';
import { useFetching } from '../hooks/useFetching';
import { ONBOARDING_ORDER, stepsFrom } from '../onboardingState';
import { useStore } from '../store';
import { track } from '../telemetry';

// The art is picked later (tools/art/prompts.md); until the file exists there is no art box.
const ART = Object.values(
  import.meta.glob<string>('../../../assets/art/get-started.jpg', {
    eager: true,
    query: '?url',
    import: 'default',
  }),
)[0];

const list = (items: string[]) =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/** The tabs a new task opens, in a sentence. */
function tabsLine(tabs: DefaultTerminals): string {
  const open = [
    ...AGENT_PICK_ORDER.filter((id) => tabs[id]).map((id) => AGENT_LABELS[id]),
    ...(tabs.shell ? ['a shell'] : []),
  ];
  return `New tasks open ${open.length ? list(open) : 'no tabs'}.`;
}

/** Card 1's line: what this computer is missing, or that all is here and which tabs a new task opens. */
function computerLine(
  report: SetupReport | null,
  tabs: DefaultTerminals | undefined,
): string {
  if (!report)
    return 'See what Shellie needs on this computer and choose your coding agents.';
  const s = summarize(report);
  if (s.kind === 'fix') return fixText(report, s.ids);
  if (s.kind === 'unsure') return unsureText(report, s.ids);
  return tabs ? `${ALL_HERE} ${tabsLine(tabs)}` : ALL_HERE;
}

type BrainAction = 'open' | 'connect' | 'create';

/** What the brain card's button does: open the brains' settings, connect a project first, or create one. */
function brainAction(brains: BrainView[], needsProject: boolean): BrainAction {
  if (brains.length) return 'open';
  return needsProject ? 'connect' : 'create';
}

/** The brain card's line: the brains made, a missing project, or the agent a new brain would run on. */
function brainLine(
  brains: BrainView[],
  noTracker: boolean,
  needsProject: boolean,
  detected: AgentsDetected | null,
): string {
  if (brains.length)
    return `${list(brains.map((b) => `${b.name} on ${BRAIN_AGENT_LABELS[b.options.agent]}`))}.`;
  if (noTracker) return 'Needs a connected project.';
  const todo =
    'What your team knows about the project. Every task reads it, and every finished task adds to it.';
  if (needsProject) return `${todo} Connect a project first.`;
  if (!detected) return todo;
  const { agent, found } = defaultBrainAgent(detected);
  return found
    ? `${todo} Runs on ${BRAIN_AGENT_LABELS[agent]}.`
    : `${todo} Needs Claude Code or OpenCode.`;
}

/** Opens a step's page; Add folder… asks for the folder first, made brains open Settings › Project › Brains. */
function useStepActions(brains: BrainView[]) {
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const connections = useStore((s) => s.connections);
  return {
    agents: () => go({ kind: 'computer', from: 'get-started' }),
    connect: () => go({ kind: 'connect', from: 'get-started' }),
    repository: async () => {
      const folder = await tryInvoke(
        () => api().invoke('repos:pickFolder'),
        notify,
      );
      // With several projects the page finds the repository's own from its remote.
      const only = connections.length === 1 ? connections[0].id : undefined;
      if (folder)
        go({
          kind: 'add-repo',
          from: 'get-started',
          folder,
          ...(only && { connectionId: only }),
        });
    },
    brain: () => go({ kind: 'brain-new', from: 'get-started' }),
    'first-task': () => go({ kind: 'first-task' }),
    brainJoin: () =>
      go({ kind: 'brain-new', from: 'get-started', way: 'join' }),
    brainSettings: () =>
      go({
        kind: 'settings',
        scope: 'project',
        connectionId: brains[0]?.connectionId ?? connections[0]?.id,
        section: 'project-brains',
      }),
  } satisfies Record<
    OnboardingStep | 'brainSettings' | 'brainJoin',
    () => void
  >;
}

const TITLES: Record<OnboardingStep, string> = {
  agents: 'This computer',
  connect: 'Connect your project',
  repository: 'Add a repository',
  brain: 'A brain for your project',
  'first-task': 'Your first task',
};
const BUTTONS: Record<OnboardingStep, string> = {
  agents: 'Open',
  connect: 'Connect',
  repository: 'Add folder…',
  brain: 'Create brain…',
  'first-task': 'Choose…',
};

/** The step cards: all of them on the page, the unfinished ones (compact) in the Home band. */
export function StepCards({ band }: { band?: boolean }) {
  const settings = useStore((s) => s.settings);
  const connections = useStore((s) => s.connections);
  const repos = useStore((s) => s.repos);
  const brains = useActiveBrains();
  const fetching = useFetching();
  const tasks = useStore((s) => s.tasks);
  const steps = stepsFrom({
    settings,
    connections,
    repos,
    brains,
    tasks,
    fetching,
  });
  const actions = useStepActions(brains);
  const [detected, setDetected] = useState<AgentsDetected | null>(null);
  const setup = useSetup({ run: false });
  const agentsDone = steps.agents === 'done';
  const brainDoes = brainAction(brains, steps.brainNeedsProject);
  // Only a card that would offer to create a brain looks for the team's.
  const team = useTeamBrains(
    brainDoes === 'create' ? connections.map((c) => c.id) : [],
  )[0];
  const teamProject = connections.find(
    (c) => c.id === team?.connectionId,
  )?.project;
  const go = useStore((s) => s.go);

  // The cached detection: before the first step is done card 1 names the tabs it will tick; the brain's card its agent.
  useEffect(() => {
    if (band) return;
    let live = true;
    api()
      .invoke('agents:detect', false)
      .then((d) => {
        if (live) setDetected(d);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [band]);

  const text: Record<OnboardingStep, React.ReactNode> = {
    agents: computerLine(
      setup.report,
      agentsDone
        ? settings?.defaultTerminals
        : detected
          ? pretick(detected)
          : undefined,
    ),
    connect:
      steps.connect === 'done' && connections.length
        ? `Connected to ${list(connections.map((c) => `${c.name}/${c.project}`))}.`
        : steps.connect === 'done'
          ? 'No tracker: tasks start blank, on a branch.'
          : 'Shellie reads your sprint or board, moves the work item when a task starts and opens draft pull requests, on Azure DevOps or GitHub.',
    repository: repos.length ? (
      `Added ${list(repos.map((r) => r.name))}.`
    ) : fetching ? (
      // Shellie fetches them as the project's brain says: nothing to propose, nothing written into them.
      'Shellie is fetching your project’s repositories into its own folder.'
    ) : (
      <>
        Pick a folder. Shellie reads its remote and stack and proposes a{' '}
        <code className="chip-code">.shellie.yml</code>.
      </>
    ),
    'first-task':
      steps['first-task'] === 'done'
        ? 'You have started a task.'
        : 'Pick something small. You see the whole round in it.',
    brain: team
      ? `Your team has a brain for ${teamProject}.`
      : brainLine(
          brains,
          settings?.onboarding.tracker === 'none',
          steps.brainNeedsProject,
          detected,
        ),
  };
  const run = (k: OnboardingStep) =>
    k !== 'brain' || brainDoes === 'create'
      ? k === 'brain' && team
        ? go(joinScreenOf(team, 'get-started'))
        : actions[k]()
      : brainDoes === 'open'
        ? actions.brainSettings()
        : actions.connect();
  const label = (k: OnboardingStep) =>
    k === 'agents' && agentsDone
      ? 'Change'
      : k !== 'brain' || brainDoes === 'create'
        ? k === 'brain' && team
          ? 'Join'
          : BUTTONS[k]
        : brainDoes === 'open'
          ? 'Open'
          : 'Connect a project';

  const keys = ONBOARDING_ORDER.filter((k) => !band || steps[k] === 'todo');
  const card = (k: OnboardingStep) => {
    const current = steps.current === k;
    const done = steps[k] === 'done';
    return (
      <section
        key={k}
        aria-label={TITLES[k]}
        className={current ? 'step-card is-current' : 'step-card'}
      >
        {done ? (
          <span className="step-mark is-done" aria-label="Done">
            ✓
          </span>
        ) : (
          <span
            className={current ? 'step-mark is-current' : 'step-mark'}
            aria-hidden="true"
          >
            {ONBOARDING_ORDER.indexOf(k) + 1}
          </span>
        )}
        <div className="step-card-body">
          <h3>{TITLES[k]}</h3>
          {(!band || (k === 'brain' && team)) && (
            <p className="small muted">{text[k]}</p>
          )}
        </div>
        <div className="step-card-actions">
          <button
            type="button"
            className={current ? 'btn btn-primary' : 'btn'}
            onClick={() => void run(k)}
          >
            {label(k)}
          </button>
          {k === 'brain' && brainDoes === 'create' && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() =>
                team
                  ? go({
                      kind: 'brain-new',
                      from: 'get-started',
                      connectionId: team.connectionId,
                    })
                  : actions.brainJoin()
              }
            >
              {team ? 'Create a new one instead' : 'Join an existing brain…'}
            </button>
          )}
        </div>
      </section>
    );
  };

  // Two ways in, while neither was started: a colleague's project (a link) or a new one (today's steps).
  const twoWays =
    !band &&
    steps.connect === 'todo' &&
    steps.repository === 'todo' &&
    steps.brain === 'todo';
  if (twoWays) {
    const [first, ...rest] = keys;
    return (
      <div className="step-cards">
        {card(first)}
        <div className="step-ways">
          <section aria-label="Join your team's project" className="step-card">
            <div className="step-card-body">
              <h3>Join your team&apos;s project</h3>
              <p className="small muted">
                A colleague sends you a link. Shellie sets up the project and
                fetches its repositories.
              </p>
            </div>
            <div className="step-card-actions">
              <button
                type="button"
                className="btn"
                onClick={() => go({ kind: 'brain-join', from: 'get-started' })}
              >
                Join
              </button>
            </div>
          </section>
          <div
            className="step-way"
            role="group"
            aria-label="Start a new project"
          >
            <h3>Start a new project</h3>
            {rest.map(card)}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className={band ? 'step-cards in-band' : 'step-cards'}>
      {keys.map(card)}
    </div>
  );
}

/** Saves `dismissedAt`: the page stops opening at start and the Home band goes. */
export async function dismissOnboarding(
  notify: (level: 'error', message: string) => void,
): Promise<boolean> {
  const { repos, connections } = useStore.getState();
  const saved = await tryInvoke(
    () =>
      saveSettings((f) => ({
        onboarding: { ...f.onboarding, dismissedAt: new Date().toISOString() },
      })),
    notify,
  );
  if (!saved) return false;
  track('onboarding.dismissed', {
    repos: repos.length,
    connections: connections.length,
  });
  return true;
}

function Art() {
  const [failed, setFailed] = useState(false);
  // No art yet (or it would not load): no box. An empty frame with a small icon read as something missing.
  if (!ART || failed) return null;
  return (
    <div className="get-started-art">
      <img src={ART} alt="" onError={() => setFailed(true)} />
    </div>
  );
}

/** First run: what Shellie is, and the setup steps. */
export function GetStartedScreen() {
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);

  useEffect(() => track('onboarding.shown'), []);

  const skip = async () => {
    if (await dismissOnboarding(notify)) go({ kind: 'home' });
  };

  return (
    <div className="page">
      <div className="page-body get-started">
        <div className="get-started-main">
          <h1>Welcome to Shellie</h1>
          <p className="muted">
            Shellie runs your project. Its brain keeps what your team knows,
            each piece of work is a task, and every task teaches the brain.
          </p>
          <StepCards />
          <p className="small muted">
            Nothing here is required. Skip to Home and Shellie works with a
            shell alone; every step is in Settings later.{' '}
            <button type="button" className="link" onClick={() => void skip()}>
              Skip for now
            </button>
          </p>
        </div>
        <aside className="get-started-side">
          <Art />
          <div className="card get-started-gets">
            <h3>What you get</h3>
            <ul>
              <li>A brain for your project, which every agent reads</li>
              <li>
                Tasks from your sprint or board, with the coding agents you
                already have
              </li>
              <li>
                What each task took: your hours, the agents’ hours and the AI
                cost
              </li>
              <li>One list of what waits for you</li>
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
