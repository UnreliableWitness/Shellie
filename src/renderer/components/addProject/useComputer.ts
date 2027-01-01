import { useCallback, useEffect, useState } from 'react';
import {
  AGENT_LABELS,
  isAgentKind,
  type AgentId,
} from '../../../shared/agents';
import {
  agentStand,
  isProblem,
  summarize,
  type SetupCheckId,
  type SetupFix,
} from '../../../shared/setup';
import { chooseAgent } from '../../agentsPretick';
import { useSetup } from '../setup/useSetup';
import { useSetupFix } from '../setup/useSetupFix';

/** How often Git is looked for while its installer is open in a window of its own. */
export const GIT_LOOK_MS = 15_000;

/** Where one thing this computer lacks is: asked of the person, on its way, or ended badly. */
export type Lack =
  | 'looking'
  | 'ok'
  | 'missing'
  | 'queued'
  | 'running'
  | 'failed'
  | 'not-found'
  | 'handed-off';

export type AgentLack =
  | { is: 'looking' | 'ok' }
  /** None is here: the person chooses one. `id`: the one being installed, or whose install ended badly. */
  | { is: 'install'; at: Exclude<Lack, 'looking' | 'ok'>; id: AgentId | null }
  | { is: 'sign-in'; at: Exclude<Lack, 'looking' | 'ok'>; id: AgentId };

/**
 * What this computer lacks to work on a project, and the installs that are under way. One install runs at a time: an
 * agent chosen while Git installs follows after it.
 */
export function useComputer() {
  const { report, checking, failed, again } = useSetup({ run: true });
  const fix = useSetupFix(report);
  const { fixes, busy, run } = fix;
  const [wanted, setWanted] = useState<SetupCheckId | null>(null);
  const [chosen, setChosen] = useState<AgentId | null>(null);
  /** The person decides about the agent later. */
  const [later, setLater] = useState(false);

  const start = fix.start;
  const gone = report?.checks.find((c) => c.id === wanted)?.state === 'missing';
  useEffect(() => {
    if (!wanted || busy) return;
    const found = fixes.find((f) => f.checkId === wanted);
    // Just installed: its sign-in is the next fix, and the list with it is on its way.
    if (!found || (found.kind === 'install' && !gone)) return;
    setWanted(null);
    const [way] = found.ways;
    if (way) start([{ checkId: wanted, wayId: way.id }]);
  }, [wanted, busy, gone, fixes, start]);

  const check = (id: SetupCheckId) => report?.checks.find((c) => c.id === id);
  /** Where a line that is a problem stands, from the run that is about it. */
  const atOf = (id: SetupCheckId): Exclude<Lack, 'looking' | 'ok'> => {
    const about = run?.state?.checkId ?? run?.steps[0]?.checkId;
    if (run && about === id) {
      if (!run.state || run.state.running) return 'running';
      const { outcome } = run.state;
      if (
        outcome === 'failed' ||
        outcome === 'not-found' ||
        outcome === 'handed-off'
      )
        return outcome;
    }
    return wanted === id ? 'queued' : 'missing';
  };

  const summary = report && summarize(report);
  const lacks = summary?.kind === 'fix' ? summary.ids : [];
  const looking = !report && !failed;
  const git: Lack = looking
    ? 'looking'
    : lacks.includes('git')
      ? atOf('git')
      : 'ok';

  const agents = lacks.filter(isAgentKind);
  const out = agents.filter((id) => check(id)?.state === 'signed-out');
  const signIn =
    out.find((id) => id === chosen) ??
    out[0] ??
    // Just installed, and nobody can say whether it is signed in: it is asked once.
    (chosen && !later && agentStand(check(chosen)) === 'unsure'
      ? chosen
      : null);
  const agent: AgentLack = looking
    ? { is: 'looking' }
    : signIn
      ? { is: 'sign-in', at: atOf(signIn), id: signIn }
      : agents.length > 0
        ? {
            is: 'install',
            at: chosen ? atOf(chosen) : 'missing',
            id: chosen,
          }
        : { is: 'ok' };

  // Apple's installer and a company's page end elsewhere: coming back is the moment to look.
  const elsewhere = git === 'handed-off' || git === 'missing';
  useEffect(() => {
    if (!elsewhere) return;
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [elsewhere, again]);
  // Who watches Apple's installer beside this window never leaves it.
  useEffect(() => {
    if (git !== 'handed-off') return;
    const every = setInterval(again, GIT_LOOK_MS);
    return () => clearInterval(every);
  }, [git, again]);

  const fixOf = (id: SetupCheckId): SetupFix | undefined =>
    fixes.find((f) => f.checkId === id);
  return {
    report,
    checking,
    /** The check itself could not be done. */
    failed: failed && !report,
    again,
    git,
    agent,
    later,
    /** A name and email for commits are asked. */
    name: git === 'ok' && lacks.includes('git-identity'),
    fixOf,
    tries: fix.tries,
    /** Installs it, or signs in to it: now, or after what runs. */
    install: useCallback((id: SetupCheckId) => {
      setLater(false);
      setWanted(id);
    }, []),
    /** With this way of several. */
    installWith: (id: SetupCheckId, wayId: string) =>
      start([{ checkId: id, wayId }]),
    choose: (id: AgentId) => {
      setChosen(id);
      void chooseAgent(id).catch(() => undefined);
    },
    decideLater: () => setLater(true),
    stop: () => {
      setWanted(null);
      fix.stop();
    },
    unqueue: () => setWanted(null),
    /** The output of the run about this line is there to show. */
    shows: (id: SetupCheckId): boolean =>
      !!run?.started && run.state?.checkId === id,
    /** What of the needed is here, in words. */
    here: [
      'Git',
      ...(report?.checks ?? []).flatMap((c) =>
        isAgentKind(c.id) && !isProblem(c.state) && agentStand(c) !== 'unknown'
          ? [AGENT_LABELS[c.id]]
          : [],
      ),
    ],
  };
}
export type Computer = ReturnType<typeof useComputer>;
