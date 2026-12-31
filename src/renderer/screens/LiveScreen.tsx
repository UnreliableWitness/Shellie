import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RUNNING,
  type LivePulse,
  type LiveRunning,
} from '../../shared/liveRunning';
import type { LiveDesign, LiveRecipe } from '../../shared/liveSteps';
import type { LiveFacts } from '../../shared/liveView';
import { errorMessage } from '../../shared/errors';
import { LIVE } from '../../shared/liveView';
import { plural } from '../../shared/text';
import { api } from '../api';
import { reducedMotion } from '../colorScheme';
import { DesignBar } from '../components/live/DesignBar';
import { HelpTip } from '../components/ui';
import type { LiveEngine, LiveTold } from '../live/engine';
import { healthOf } from '../live/health';
import { stepsOf, withNames, withSteps } from '../live/steps';
import { hhmm } from '../format';
import { activeConnection, useStore } from '../store';
import { readLiveEnvironment, writeLiveEnvironment } from '../uiPrefs';

/** How often the open branches are asked, and the project itself. */
const BRANCHES_MS = 3000;
const FACTS_MS = 60_000;
/** While an agent designs it. */
const DESIGN_MS = 3000;

type State = 'reading' | 'shown' | 'no-gpu' | 'lost' | { failed: string };

const momentOf = (at: number) =>
  new Date(at * 1000)
    .toLocaleString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })
    .replaceAll(',', '');

/** `ask` now and every `ms` after its answer, while the window is on screen. */
function every(ms: number, ask: () => Promise<void>): () => void {
  let timer = 0;
  let isOver = false;
  let isBusy = false;
  const go = async () => {
    window.clearTimeout(timer);
    if (isOver || isBusy || document.hidden) return;
    isBusy = true;
    // One that failed is asked again; what is on screen stays.
    await ask().catch(() => undefined);
    isBusy = false;
    if (!isOver) timer = window.setTimeout(() => void go(), ms);
  };
  const seen = () => void go();
  document.addEventListener('visibilitychange', seen);
  void go();
  return () => {
    isOver = true;
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', seen);
  };
}

/**
 * The live view of the active project (`docs/superpowers/specs/2026-12-29-live-view-design.md`): its code, its work and
 * its bots, from the whole down to a line. Being tried: only "Live view", typed in full, opens it.
 */
export function LiveScreen() {
  const connection = useStore(activeConnection);
  if (!connection)
    return (
      <div className="page live">
        <p className="live-note">Add a project to see it live.</p>
      </div>
    );
  return (
    <LiveProject
      key={connection.id}
      id={connection.id}
      name={connection.project}
    />
  );
}

function LiveProject({ id, name }: { id: string; name: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const engine = useRef<LiveEngine | null>(null);
  const [state, setState] = useState<State>('reading');
  const [told, setTold] = useState<LiveTold | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [running, setRunning] = useState<LiveRunning | null>(null);
  const [pulse, setPulse] = useState<LivePulse | null>(null);
  /** What people and bots did, instead of how it runs. */
  const [asksWork, setAsksWork] = useState(false);
  const [design, setDesign] = useState<LiveDesign | null>(null);
  const [showsMade, setShowsMade] = useState(true);
  const recipe = (showsMade ? design?.made : null) ?? design?.kept ?? null;
  const showRecipe = useRef<(r: LiveRecipe | null) => void>(() => undefined);
  const askDesign = useCallback(
    () =>
      api()
        .invoke('live:design', id)
        .then(setDesign)
        // Without it the view is there all the same.
        .catch(() => undefined),
    [id],
  );
  const hasRunning = running !== null;
  const isDesigning = Boolean(design?.work);
  useEffect(() => {
    if (!hasRunning) return;
    return every(isDesigning ? DESIGN_MS : FACTS_MS, askDesign);
  }, [hasRunning, isDesigning, askDesign]);
  const madeAt = design?.made?.at;
  // Another one is shown when it is there.
  useEffect(() => setShowsMade(true), [madeAt]);
  const recipeAt = recipe?.at ?? null;
  const shownRecipe = useRef(recipe);
  shownRecipe.current = recipe;
  useEffect(() => showRecipe.current(shownRecipe.current), [recipeAt, state]);
  const showWork = useRef<(on: boolean) => void>(() => undefined);
  /** Another environment: what is asked and shown is of that one at once. */
  const choose = useRef<(slug: string) => void>(() => undefined);

  useEffect(() => {
    let isOver = false;
    const ends: (() => void)[] = [];
    const end = () => {
      isOver = true;
      engine.current = null;
      for (const e of ends.splice(0)) e();
    };
    let isNow = true;
    /** Its figures are only asked while they are on the canvas. */
    let seesTraffic = true;
    /** Branches cost some git each, so they too are only asked while they are on the canvas. */
    let seesBranches = true;
    let branchesAt = 0;
    let branchesNow = () => undefined as void;
    let pulsedAt = 0;
    /** From now on, or from now again. */
    let pulseNow = () => undefined as void;
    const start = async () => {
      const [{ LiveEngine, NoWebGpu }, { sceneOf }] = await Promise.all([
        import('../live/engine'),
        import('../live/scene'),
      ]);
      if (isOver || !canvas.current || !over.current) return;
      const style = getComputedStyle(document.documentElement);
      let made: LiveEngine;
      try {
        made = await LiveEngine.create(
          canvas.current,
          over.current,
          {
            told: (t) => {
              isNow = t.at === null;
              const isBack = t.seesTraffic && isNow && !seesTraffic;
              seesTraffic = t.seesTraffic && isNow;
              const areBack = t.seesBranches && isNow && !seesBranches;
              seesBranches = t.seesBranches && isNow;
              setTold(t);
              if (areBack && Date.now() - branchesAt > BRANCHES_MS)
                branchesNow();
              if (isBack && Date.now() - pulsedAt > FACTS_MS) pulseNow();
            },
            text: (repoId, path, branch) =>
              api().invoke('live:text', id, repoId, path, branch),
            lost: () => {
              setState('lost');
              end();
            },
          },
          {
            calm: reducedMotion(),
            font: style.getPropertyValue('--font-ui').trim() || 'sans-serif',
            codeFont:
              style.getPropertyValue('--font-code').trim() || 'monospace',
          },
        );
      } catch (e) {
        if (!isOver)
          setState(
            e instanceof NoWebGpu ? 'no-gpu' : { failed: errorMessage(e) },
          );
        return;
      }
      if (isOver) return made.dispose();
      engine.current = made;
      ends.push(() => made.dispose());

      let stopPulse: (() => void) | null = null;
      let facts: LiveFacts | null = null;
      let runs: LiveRunning | null = null;
      let drawn = '';
      let slug = readLiveEnvironment(id);
      let hasWork = false;
      let steps: LiveRecipe | null = null;
      const draw = () => {
        const stamp =
          facts && JSON.stringify([facts.stamp, runs, hasWork, steps?.at]);
        if (!facts || !stamp || stamp === drawn) return;
        made.setScene(sceneOf(facts, runs, hasWork, steps));
        drawn = stamp;
        setState('shown');
      };
      /** False when the answer is of an environment that is not looked at any more. */
      const askRunning = async (): Promise<boolean> => {
        const asked = slug;
        const now = await api()
          .invoke('live:running', id, asked)
          // Without it the code is there all the same.
          .catch(() => runs);
        if (isOver || asked !== slug) return false;
        runs = now;
        setRunning(now);
        return true;
      };
      const askPulse = async () => {
        if (!runs?.asks || !isNow || !seesTraffic) return;
        const of = runs.slug;
        pulsedAt = Date.now();
        const now = await api().invoke('live:pulse', id, of);
        if (isOver || runs?.slug !== of) return;
        setPulse(now);
        made.setPulse(now?.problem === null ? now : null);
      };
      pulseNow = () => {
        stopPulse?.();
        stopPulse = every(FACTS_MS, askPulse);
      };
      showWork.current = (on) => {
        hasWork = on;
        setAsksWork(on);
        // Playing is of the work: what went on in what runs is not kept.
        made.seek(1);
        draw();
      };
      showRecipe.current = (r) => {
        steps = r;
        draw();
      };
      choose.current = (to) => {
        slug = to;
        writeLiveEnvironment(id, to);
        void askRunning().then((isIt) => {
          if (!isIt) return;
          setPulse(null);
          made.setPulse(null);
          draw();
          pulseNow();
        });
      };
      ends.push(
        every(FACTS_MS, async () => {
          try {
            const [read] = await Promise.all([
              api().invoke('live:facts', id, false, facts?.stamp ?? null),
              askRunning(),
            ]);
            if (isOver) return;
            // Null: what is here is still all there is.
            if (read) {
              facts = read;
              setMissing(read.missing);
            }
            draw();
            if (!stopPulse) pulseNow();
          } catch (e) {
            if (!isOver && !drawn) setState({ failed: errorMessage(e) });
          }
        }),
        () => stopPulse?.(),
        () => stopBranches?.(),
      );
      let stopBranches: (() => void) | null = null;
      let isAsking = false;
      branchesNow = () => {
        stopBranches?.();
        stopBranches = every(BRANCHES_MS, async () => {
          // They are only shown at Now.
          if (!seesBranches || isAsking) return;
          isAsking = true;
          branchesAt = Date.now();
          try {
            const branches = await api().invoke('live:branches', id);
            if (!isOver) made.setBranches(branches);
          } finally {
            isAsking = false;
          }
        });
      };
      branchesNow();
    };
    void start().catch((e) => {
      if (!isOver) setState({ failed: errorMessage(e) });
    });
    return end;
  }, [id]);

  const act = useCallback(
    (does: (e: LiveEngine) => void) => () => {
      if (engine.current) does(engine.current);
    },
    [],
  );
  const isShown = state === 'shown';
  /** What the figures of what runs are of, or why there are none. */
  const figures = !running
    ? null
    : !running.asks
      ? 'What is usual, as the brain knows it. What goes on now is not read here.'
      : pulse?.problem
        ? `What is usual, as the brain knows it. ${pulse.problem}`
        : pulse
          ? `Figures of ${hhmm(pulse.from * 1000)} to ${hhmm(pulse.to * 1000)}.`
          : 'Asking what goes on now…';
  const isAtNow = told?.at === null;
  const health = useMemo(() => {
    if (!running) return null;
    const now = pulse?.problem === null ? pulse : null;
    const named = withNames(running, recipe);
    const all = healthOf(named, now);
    return recipe ? withSteps(all, stepsOf(named, recipe), now) : all;
  }, [running, pulse, recipe]);
  const unsaid =
    running?.services.filter((s) => s.code.is === 'unknown').length ?? 0;
  const toAzure = () => {
    if (running)
      useStore.getState().go({
        kind: 'brain',
        brainId: running.brainId,
        focus: 'sources',
        source: 'azure',
      });
  };
  return (
    <div className="page live">
      <canvas
        ref={canvas}
        className="live-view"
        tabIndex={0}
        role="img"
        aria-label={`The code and the work of ${name}. The arrow keys move, plus and minus zoom, 0 shows all.`}
      />
      <canvas ref={over} className="live-names" aria-hidden="true" />
      <header className="live-head">
        <h1>
          {name}
          <HelpTip label="What is on it">
            {running && (
              <>
                <p>
                  Above is what runs in {running.name}: each service with its
                  requests, and the systems it uses. Come nearer to a service
                  for its routes, and nearer still for its code.
                </p>
                <p>
                  The lines of text under a service are the repository it is
                  made from. A repository beside them runs in no service that
                  the brain knows of, or nobody said so yet.
                </p>
                <p>
                  A line is a service that calls another, or uses a system. A
                  dot on it stands for a call, a red one for a call that failed;
                  of a very busy line not every call has one.
                </p>
                <p>
                  The figures are of {RUNNING.minutes} minutes that ended{' '}
                  {RUNNING.late} minutes ago, for Application Insights gets its
                  data late. They count the routes the brain has a name for, and
                  are not kept. “Usually” is a whole day, night included, over
                  the last week.
                </p>
                <p>Red is at least twice as many failures as usual.</p>
                {running.missing.map((m) => (
                  <p key={m}>{m}</p>
                ))}
              </>
            )}
            <p>
              Every block is code of the default branch, as last fetched. The
              figures count the last {LIVE.days} days.
            </p>
            <p>
              A pulse is a pull request opened, a change merged, a check that
              failed or a tag. Of failed checks the tracker only gives the
              newest of each pipeline and branch, and none that passed.
            </p>
            <p>
              What floats above is on a branch: green of a bot, blue of a
              person, amber when it waits. It is only there at Now: where a
              branch stood before is not kept.
            </p>
            {missing.map((m) => (
              <p key={m}>{m}</p>
            ))}
          </HelpTip>
        </h1>
        {isShown && told && (
          <>
            <p className={`live-status is-${told.tone}`}>{told.status}</p>
            {told.where && <p className="live-where">{told.where}</p>}
            {running && (
              <p className="live-runs">
                {running.environments.length > 1 ? (
                  <select
                    className="field"
                    aria-label="Environment"
                    value={running.slug}
                    onChange={(e) => choose.current(e.target.value)}
                  >
                    {running.environments.map((e) => (
                      <option key={e.slug} value={e.slug}>
                        {e.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span>{running.name}</span>
                )}
                <span>
                  {told.at === null
                    ? figures
                    : 'What is usual. What went on then is not kept.'}
                </span>
                {!running.asks && (
                  <button type="button" className="btn" onClick={toAzure}>
                    Read its traffic
                  </button>
                )}
                {unsaid > 0 && (
                  <>
                    <span>
                      Nobody said yet which code runs in{' '}
                      {plural(unsaid, 'service')}.
                    </span>
                    <button type="button" className="btn" onClick={toAzure}>
                      {told.codeOf
                        ? `Say where the code of ${told.codeOf} is`
                        : 'Say which code runs where'}
                    </button>
                  </>
                )}
              </p>
            )}
            {running && design && isAtNow && !asksWork && (
              <DesignBar
                id={id}
                design={design}
                showsMade={showsMade}
                onShow={setShowsMade}
                onChanged={() => void askDesign()}
              />
            )}
          </>
        )}
      </header>
      {isShown && health && isAtNow && told?.seesTraffic && !asksWork && (
        <aside className="live-finds" aria-label="What stands out">
          <h2>
            What stands out
            <HelpTip label="What stands out">
              <p>
                What fails or is slow now, what is silent, and where most of the
                traffic goes. Press one to go there.
              </p>
              <p>
                The higher a service floats, the more it is asked; the thicker a
                line, the more calls. A call that takes longer goes slower along
                it. Amber is slow: half a second or more, or twice what is
                usual. The busiest path starts at the service that is asked most
                and follows, each time, the call made most.
              </p>
            </HelpTip>
          </h2>
          {health.findings.length === 0 ? (
            <p>Nothing does.</p>
          ) : (
            <ul>
              {health.findings.map((f) => (
                <li key={`${f.title} ${f.key}`}>
                  <button
                    type="button"
                    className={`is-${f.tone}`}
                    onClick={act((e) => e.goTo(f.ends))}
                  >
                    <strong>{f.title}</strong>
                    <span>{f.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      )}
      {isShown && told && (
        <footer className="live-foot">
          {told.canFollow && (!running || asksWork) && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={act((e) => void e.follow())}
            >
              {told.following ? 'Following the bot' : 'Follow the bot'}
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={act((e) => e.showAll())}
          >
            Show all
          </button>
          {running && (
            <button
              type="button"
              className="btn"
              onClick={() => showWork.current(!asksWork)}
            >
              {asksWork ? 'Show what runs' : 'Show the work'}
            </button>
          )}
          {(!running || asksWork) && (
            <>
              <button
                type="button"
                className="btn"
                onClick={act((e) => e.play(!told.playing))}
              >
                {told.playing ? 'Pause' : `Play ${LIVE.days} days`}
              </button>
              <button
                type="button"
                className="btn"
                disabled={told.at === null}
                onClick={act((e) => e.seek(1))}
              >
                Now
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.0005}
                value={told.part}
                aria-label="Moment"
                aria-valuetext={told.at === null ? 'Now' : momentOf(told.at)}
                onChange={(e) => engine.current?.seek(Number(e.target.value))}
              />
              <span className="live-moment">
                {told.at === null ? 'Now' : momentOf(told.at)}
              </span>
            </>
          )}
        </footer>
      )}
      {!isShown && (
        <p className="live-note" role="status">
          {state === 'reading'
            ? 'Reading the project…'
            : state === 'no-gpu'
              ? 'This computer cannot draw the live view: its graphics card or driver has no WebGPU.'
              : state === 'lost'
                ? 'The graphics card stopped drawing. Open the live view again to go on.'
                : `The live view could not start. ${state.failed}`}
        </p>
      )}
    </div>
  );
}
