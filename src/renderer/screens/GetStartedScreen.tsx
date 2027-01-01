import { useEffect, useState } from 'react';
import {
  AGENT_LABELS,
  AGENT_PICK_ORDER,
  CODEX_CLOSED_FROM,
  type AgentsDetected,
} from '../../shared/agents';
import { BRAIN_AGENT_LABELS, type BrainView } from '../../shared/brain';
import { summarize, type SetupReport } from '../../shared/setup';
import type { DefaultTerminals } from '../../shared/terminals';
import { andList } from '../../shared/text';
import { api, saveSettings, tryInvoke } from '../api';
import { pretick } from '../agentsPretick';
import { defaultBrainAgent } from '../brainAgent';
import { HowATaskGoes } from '../components/addProject/HowATaskGoes';
import { SetUpPage } from '../components/addProject/SetUpPage';
import { StartChoice } from '../components/addProject/StartChoice';
import { ALL_HERE, fixText, unsureText } from '../components/setup/setupWords';
import { useSetup } from '../components/setup/useSetup';
import type { OnboardingStep } from '../components/ui/StepStrip';
import { useActiveBrains } from '../hooks/useBrains';
import { joinScreenOf, useTeamBrains } from '../hooks/useTeamBrains';
import { useOnboardingSteps } from '../hooks/useOnboardingSteps';
import { ONBOARDING_ORDER } from '../onboardingState';
import { useStore } from '../store';
import { track } from '../telemetry';

/** The tabs a new task opens, in a sentence. */
function tabsLine(tabs: DefaultTerminals): string {
  const open = [
    ...AGENT_PICK_ORDER.filter((id) => tabs[id]).map((id) => AGENT_LABELS[id]),
    ...(tabs.shell ? ['a shell'] : []),
  ];
  return `New tasks open ${open.length ? andList(open) : 'no tabs'}.`;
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
    return `${andList(brains.map((b) => `${b.name} on ${BRAIN_AGENT_LABELS[b.options.agent]}`))}.`;
  if (noTracker) return 'Needs a connected project.';
  const todo =
    'What your team knows about the project. Every task reads it, and every finished task adds to it.';
  if (needsProject) return `${todo} Connect a project first.`;
  if (!detected) return todo;
  const { agent, found } = defaultBrainAgent(detected);
  return found
    ? `${todo} Runs on ${BRAIN_AGENT_LABELS[agent]}.`
    : `${todo} Needs Claude Code, OpenCode, or Codex ${CODEX_CLOSED_FROM} or later.`;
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
  const { steps, fetching } = useOnboardingSteps();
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
        ? `Connected to ${andList(connections.map((c) => `${c.name}/${c.project}`))}.`
        : steps.connect === 'done'
          ? 'No tracker: tasks start blank, on a branch.'
          : 'Shellie reads your sprint or board, moves the work item when a task starts and opens draft pull requests, on Azure DevOps or GitHub.',
    repository: repos.length ? (
      `Added ${andList(repos.map((r) => r.name))}.`
    ) : fetching ? (
      // Shellie fetches them as the project's brain says: nothing to propose, nothing written into them.
      'Shellie is fetching your project’s repositories into its own folder.'
    ) : (
      <>
        Pick a folder. Shellie reads its remote and stack and proposes how tasks
        in it start.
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

/** A new install: what Shellie is, and the one question setup starts with. */
function Welcome({ onSkip }: { onSkip: () => void }) {
  const [tour, setTour] = useState(false);
  // This computer is looked at meanwhile: what it lacks is known by the time the project is set up.
  useSetup({ run: true });
  if (tour)
    return (
      <HowATaskGoes
        onStart={() => setTour(false)}
        onBack={() => setTour(false)}
      />
    );
  return (
    <SetUpPage
      title="Welcome to Shellie"
      sub="Your agents write the code. Shellie runs the project, and its brain remembers what your team learns."
    >
      <div>
        <h2>Is your team already using Shellie?</h2>
        <p className="muted">
          Not sure? Ask a colleague, or sign in and let Shellie look.
        </p>
      </div>
      <StartChoice from="get-started" />
      <p className="muted">
        First{' '}
        <button type="button" className="link" onClick={() => setTour(true)}>
          see how a task goes
        </button>
        , or{' '}
        <button type="button" className="link" onClick={onSkip}>
          skip this for now
        </button>
        .
      </p>
    </SetUpPage>
  );
}

/** First run: the question a new install starts with; who is half way in the steps goes on with them. */
export function GetStartedScreen() {
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);

  const { steps } = useOnboardingSteps();
  const fresh =
    steps.connect === 'todo' &&
    steps.repository === 'todo' &&
    steps.brain === 'todo';

  useEffect(() => track('onboarding.shown'), []);

  const skip = async () => {
    if (await dismissOnboarding(notify)) go({ kind: 'home' });
  };

  if (fresh) return <Welcome onSkip={() => void skip()} />;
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
            Nothing here is required. Skip to My work and Shellie works with a
            shell alone; every step is in Settings later.{' '}
            <button type="button" className="link" onClick={() => void skip()}>
              Skip for now
            </button>
          </p>
        </div>
        <aside className="get-started-side">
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
