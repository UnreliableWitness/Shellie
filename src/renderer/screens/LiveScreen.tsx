import { useCallback, useEffect, useRef, useState } from 'react';
import type { LiveFacts } from '../../shared/liveView';
import { errorMessage } from '../../shared/errors';
import { LIVE } from '../../shared/liveView';
import { api } from '../api';
import { HelpTip } from '../components/ui';
import type { LiveEngine, LiveTold } from '../live/engine';
import { activeConnection, useStore } from '../store';

/** How often the open branches are asked, and the project itself. */
const BRANCHES_MS = 3000;
const FACTS_MS = 60_000;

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

  useEffect(() => {
    let isOver = false;
    const ends: (() => void)[] = [];
    const end = () => {
      isOver = true;
      engine.current = null;
      for (const e of ends.splice(0)) e();
    };
    let isNow = true;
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
              setTold(t);
            },
            text: (repoId, path, branch) =>
              api().invoke('live:text', id, repoId, path, branch),
            lost: () => {
              setState('lost');
              end();
            },
          },
          {
            calm: matchMedia('(prefers-reduced-motion: reduce)').matches,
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

      let stamp = '';
      const take = (facts: LiveFacts) => {
        setMissing(facts.missing);
        if (facts.stamp === stamp) return;
        made.setScene(sceneOf(facts));
        stamp = facts.stamp;
        setState('shown');
      };
      ends.push(
        every(FACTS_MS, async () => {
          try {
            const facts = await api().invoke('live:facts', id);
            if (!isOver) take(facts);
          } catch (e) {
            if (!isOver && !stamp) setState({ failed: errorMessage(e) });
          }
        }),
        every(BRANCHES_MS, async () => {
          // They are only shown at Now.
          if (!isNow) return;
          const branches = await api().invoke('live:branches', id);
          if (!isOver) made.setBranches(branches);
        }),
      );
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
          </>
        )}
      </header>
      {isShown && told && (
        <footer className="live-foot">
          {told.canFollow && (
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
