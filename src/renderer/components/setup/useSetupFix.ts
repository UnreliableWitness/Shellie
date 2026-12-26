import { useCallback, useEffect, useRef, useState } from 'react';
import { isAgentKind } from '../../../shared/agents';
import {
  isProblem,
  type SetupCheckId,
  type SetupFix,
  type SetupFixState,
  type SetupReport,
  type SetupStep,
} from '../../../shared/setup';
import { api, tryInvoke } from '../../api';
import { useStore } from '../../store';

/** The run the panel shows. */
export type FixRun = {
  steps: (SetupStep & { commandLine: string | null })[];
  /** The runner's last word; null until it says anything. */
  state: SetupFixState | null;
  /** A step's process started: the terminal is shown, and stays (with every step's output) until the panel closes. */
  started: boolean;
};

/** The two lists that run fixes; Settings shows both at once, and only one of them shows a run. */
export type FixPlace = 'computer' | 'agents';
let startedIn: FixPlace = 'computer';
/** When the last run started from the agents' list ended; Infinity while it goes. */
let addingUntil = 0;
const mounted: Record<FixPlace, number> = { computer: 0, agents: 0 };

/** An agent is being added from the agents' own list: the person sees it appear there. */
export const addsFromList = () => Date.now() < addingUntil;

/**
 * A line with a fix: a problem, or an installed agent whose sign-in could not be checked (Copilot has no status
 * command), whose Sign in is offered under Other ways.
 */
const hasFix = (r: SetupReport) =>
  r.checks.some(
    (c) =>
      isProblem(c.state) ||
      (c.state === 'unknown' && c.detail !== null && isAgentKind(c.id)),
  );

/**
 * The fixes for a setup list and the run in its panel. The fixes are read when the list first has a report with
 * a fix (`hasFix`) and again on each `setup:changed`, but only once when a run ends for the changes during it (main
 * looks up each step's way itself). A run is followed through `setup:fixState`, also one started before this list
 * opened.
 */
export function useSetupFix(
  report: SetupReport | null,
  place: FixPlace = 'computer',
) {
  const notify = useStore((s) => s.notify);
  const [fixes, setFixes] = useState<SetupFix[]>([]);
  const [run, setRun] = useState<FixRun | null>(null);
  /** Not-found outcomes and Check agains that still found the line a problem, per line. */
  const [tries, setTries] = useState<Partial<Record<SetupCheckId, number>>>({});
  /** A Check again after a not-found: the line, and the report it was clicked on. */
  const [recheck, setRecheck] = useState<{
    checkId: SetupCheckId;
    since: string;
  } | null>(null);
  useEffect(() => {
    mounted[place] += 1;
    return () => {
      mounted[place] -= 1;
    };
  }, [place]);
  const live = useRef(true);
  const asked = useRef(false);
  /** A run is going (its last `setup:fixState`), and the newest report that changed during it. */
  const running = useRef(false);
  const missed = useRef<SetupReport | null>(null);
  const fixesRef = useRef(fixes);
  fixesRef.current = fixes;

  const read = useCallback((r: SetupReport) => {
    asked.current = true;
    if (!hasFix(r)) return setFixes([]);
    api()
      .invoke('setup:fixes')
      .then((f) => {
        if (live.current) setFixes(f);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    live.current = true;
    const offChanged = api().on('setup:changed', (r) => {
      if (running.current) missed.current = r;
      else read(r);
    });
    const offState = api().on('setup:fixState', (s) => {
      running.current = s.running;
      // Main says what it found just after the end.
      if (!s.running && addingUntil === Infinity)
        addingUntil = Date.now() + 5000;
      if (!s.running && missed.current) {
        read(missed.current);
        missed.current = null;
      }
      if (s.outcome === 'not-found' && s.checkId) {
        const id = s.checkId;
        setTries((t) => ({ ...t, [id]: (t[id] ?? 0) + 1 }));
      }
      setRun((cur) => {
        // A run started before this list opened: follow it.
        if (!cur)
          return s.running ? { steps: [], state: s, started: true } : null;
        const started = cur.started || s.running;
        // Nothing ran (every line was already fixed): nothing to show.
        if (!started && !s.running && s.outcome === 'ok') return null;
        return { ...cur, state: s, started };
      });
    });
    return () => {
      live.current = false;
      offChanged();
      offState();
    };
  }, [read]);

  // A run keeps going when its page is left: one still running, or its end, shows again when the page opens.
  useEffect(() => {
    api()
      .invoke('setup:fixStatus')
      .then((st) => {
        if (!live.current || !st) return;
        const { steps, ...state } = st;
        const { commandLine } = state;
        if (
          !state.running &&
          (state.outcome === 'ok' || state.outcome === null)
        )
          return;
        const at = state.step > 0 ? state.step - 1 : -1;
        setRun(
          (cur) =>
            cur ?? {
              steps: steps.map((s, i) => ({
                ...s,
                commandLine: i === at ? commandLine : null,
              })),
              state,
              // Only a step that found its way has a terminal to show.
              started: commandLine !== null,
            },
        );
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (report && !asked.current) read(report);
  }, [report, read]);

  // Check again after a not-found: still a problem counts as a second try.
  useEffect(() => {
    if (!recheck || !report || report.checkedAt === recheck.since) return;
    const line = report.checks.find((c) => c.id === recheck.checkId);
    if (line && isProblem(line.state)) {
      const id = recheck.checkId;
      setTries((t) => ({ ...t, [id]: (t[id] ?? 0) + 1 }));
    }
    setRecheck(null);
  }, [recheck, report]);

  const start = useCallback(
    (steps: SetupStep[]) => {
      const planned = steps.map((s) => ({
        ...s,
        commandLine:
          fixesRef.current
            .find((f) => f.checkId === s.checkId)
            ?.ways.find((w) => w.id === s.wayId)?.commandLine ?? null,
      }));
      startedIn = place;
      addingUntil = place === 'agents' ? Infinity : 0;
      setRun((cur) => ({
        steps: planned,
        state: null,
        started: cur?.started ?? false,
      }));
      void tryInvoke(() => api().invoke('setup:run', steps), notify).then(
        (def) => {
          // Refused (one already runs): drop a panel that never showed anything.
          if (!def) addingUntil = 0;
          if (!def && live.current)
            setRun((cur) => (cur && !cur.started && !cur.state ? null : cur));
        },
      );
    },
    [notify, place],
  );

  const stop = useCallback(
    () => void tryInvoke(() => api().invoke('setup:stop'), notify),
    [notify],
  );

  const checkAgain = useCallback(
    (checkId: SetupCheckId) => {
      if (report) setRecheck({ checkId, since: report.checkedAt });
    },
    [report],
  );

  const busy = run !== null && (run.state === null || run.state.running);

  return {
    fixes,
    // The list it was started in shows it, while that one is on the page.
    run: startedIn === place || mounted[startedIn] === 0 ? run : null,
    busy,
    tries,
    start,
    stop,
    checkAgain,
    close: () => {
      setRun(null);
      void api()
        .invoke('setup:fixClear')
        .catch(() => undefined);
    },
  };
}
