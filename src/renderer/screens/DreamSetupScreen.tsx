import { amount } from '../components/cost/limitWords';
import { useEffect, useId, useRef, useState } from 'react';
import {
  canSwitchOn,
  confirmSentence,
  DREAMS_NOT_ON_CODEX,
  type DreamingSettings,
  type DreamView,
  widenings,
  widens,
} from '../../shared/dreams';
import { errorMessage } from '../../shared/errors';
import { botModelLabel } from '../../shared/agentModel';
import { api } from '../api';
import { IdleStep } from '../components/dreams/IdleStep';
import { RepoRow } from '../components/dreams/RepoRow';
import { ownRepos } from '../components/dreams/dreamWords';
import { useStore } from '../store';
import { newBrain } from '../newBrain';
import { useDreamsState } from '../components/dreams/useDreams';
import { DreamsLoading } from '../components/dreams/DreamsLoading';
import { HelpTip, PageHeader } from '../components/ui';

const CHANGED_ELSEWHERE =
  'The settings changed elsewhere. Your unconfirmed change was dropped.';

/** The text with its numbers (5 000 000) kept on one line. */
const unbroken = (text: string): string =>
  text.replace(/(\d) (?=\d)/g, '$1\u00a0');

/** The repos a dream would read, by name, for the sentence. */
const repoNames = (view: DreamView, s: DreamingSettings): string[] =>
  view.repos
    .filter((r) => s.repos[r.id]?.on && s.repos[r.id].folders.length > 0)
    .map((r) => r.name);

/** "Let Shellie dream": what it runs on, the two steps and the panel that says what is being switched on. */
export function DreamSetupScreen() {
  const { view, failed, retry, project } = useDreamsState();
  if (project === null)
    return (
      <DreamsLoading
        title="Let Shellie dream"
        message="Dreams belong to a project. Add a project first."
        failed
        retry={retry}
      />
    );
  if (view === null)
    return (
      <DreamsLoading
        title="Let Shellie dream"
        message="Dreams could not be loaded"
        failed={failed}
        retry={retry}
      />
    );
  // A new project is a new setup: nothing typed for one carries over to another.
  return <Setup key={project} view={view} project={project} />;
}

/**
 * Every control shows `shown`: the saved settings, or the held draft while a widening change waits for its
 * confirmation. Local state is only what is being typed and the tick box.
 */
function Setup({ view, project }: { view: DreamView; project: string }) {
  const go = useStore((st) => st.go);
  const [saved, setSaved] = useState<DreamingSettings>(view.settings);
  const savedRef = useRef(saved);
  savedRef.current = saved;
  // A widening change made while dreaming is on, waiting for the sentence and the tick.
  const [held, setHeld] = useState<DreamingSettings | null>(null);
  // Opening the setup is what the "Dreams can now update the brain" line waits for.
  const [noticed] = useState(view.brainNotice);
  useEffect(() => {
    if (view.brainNotice)
      void api()
        .invoke('dream:brainNoticeSeen')
        .catch(() => undefined);
  }, [view.brainNotice]);
  const [droppedNote, setDroppedNote] = useState<string | null>(null);

  // Settings that changed under us (not our own save, which `saved` already has) replace the saved ones and
  // drop a held draft that was based on the old state.
  const viewJson = JSON.stringify(view.settings);
  const seen = useRef(viewJson);
  useEffect(() => {
    if (seen.current === viewJson) return;
    seen.current = viewJson;
    if (JSON.stringify(savedRef.current) === viewJson) return;
    setSaved(view.settings);
    setHeld((h) => {
      if (h) setDroppedNote(CHANGED_ELSEWHERE);
      return null;
    });
  }, [viewJson, view.settings]);

  const shown = held ?? saved;
  const on = saved.enabled;
  const brainOf = (id: string) => view.brains[id] ?? null;
  // A brain tick confirmed for another brain, or for none (older settings), is off in main until confirmed again: it
  // waits here as a change does, with the line naming the brain.
  const stale = on && widens(saved, saved, brainOf);
  const savedJson = JSON.stringify(saved);
  useEffect(() => {
    if (stale) setHeld((h) => h ?? saved);
    // Held again only when the saved settings or the brains change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stale, savedJson]);
  /** The saved settings with every tick that waits for its confirmation turned off: undoing turns them off. */
  const withoutStale = (): DreamingSettings => ({
    ...saved,
    repos: Object.fromEntries(
      Object.entries(saved.repos).map(([id, r]) => [
        id,
        widens(saved, { ...saved, repos: { [id]: r } }, brainOf)
          ? { ...r, brain: false }
          : r,
      ]),
    ),
  });

  const [error, setError] = useState<string | null>(null);
  const [ticked, setTicked] = useState(false);
  const [busy, setBusy] = useState(false);
  const panelHeading = useRef<HTMLHeadingElement>(null);

  const repoName = (id: string) =>
    view.repos.find((r) => r.id === id)?.name ?? id;
  const names = repoNames(view, shown);
  const by = view.with;
  /** What is still missing before dreaming can be switched on; null when nothing is. */
  const missing =
    by === null
      ? 'This project has no brain here: make one first.'
      : by.held
        ? DREAMS_NOT_ON_CODEX
        : by.model === null
          ? "Choose a model in the brain's settings."
          : canSwitchOn(shown) !== null
            ? 'Tick a repo that has a folder a dream may change.'
            : null;
  const brainNames = [
    ...new Set(
      view.repos
        .filter(
          (r) =>
            shown.repos[r.id]?.on &&
            shown.repos[r.id].folders.length > 0 &&
            shown.repos[r.id].brain,
        )
        .flatMap((r) => view.brains[r.id]?.name ?? []),
    ),
  ];
  const sentence =
    missing === null && by ? confirmSentence(by, names, brainNames) : null;
  const isHeld = held !== null;
  // The tick is for one sentence in one state and one draft: any other is read again.
  const heldJson = JSON.stringify(held);
  useEffect(() => setTicked(false), [sentence, on, heldJson]);
  useEffect(() => {
    if (isHeld) panelHeading.current?.focus();
  }, [isHeld]);

  const run = async <T,>(call: () => Promise<T>): Promise<T | undefined> => {
    setError(null);
    try {
      return await call();
    } catch (e) {
      setError(errorMessage(e));
      return undefined;
    }
  };

  /** A change: saved at once unless dreaming is on and it widens, then it waits for the owner's tick. */
  const change = async (next: DreamingSettings) => {
    setDroppedNote(null);
    if (on && widens(saved, next, brainOf)) {
      setError(null);
      setHeld(next);
      return;
    }
    const result = await run(() =>
      api().invoke('dream:save', project, next, false),
    );
    if (result) {
      setSaved(result);
      setHeld(null);
    }
  };

  const confirmChange = async () => {
    if (!held) return;
    setBusy(true);
    const result = await run(() =>
      api().invoke('dream:save', project, held, true),
    );
    setBusy(false);
    if (result) {
      setSaved(result);
      setHeld(null);
      setTicked(false);
    }
  };

  const switchOn = async () => {
    setBusy(true);
    const result = await run(() =>
      api().invoke('dream:switchOn', project, true),
    );
    setBusy(false);
    if (result) {
      setSaved(result);
      setTicked(false);
    }
  };

  return (
    <div className="page">
      <PageHeader title="Let Shellie dream" />
      <div className="page-body dream-setup">
        <p className="muted dream-intro">
          While you are away, Shellie reads what was said in a repo&rsquo;s
          agent sessions and proposes what the brain should know and better
          rules for its agents. You decide what is kept. Nothing dreams until
          you switch it on here.
        </p>
        {noticed && (
          <p className="muted small" role="status">
            Dreams can now update the brain. Turn it on per repo.
          </p>
        )}
        <div className="dream-setup-grid">
          <div className="dream-steps">
            <section className="card dream-step" aria-label="What it runs on">
              <div className="dream-step-head">
                <h2 className="grow">What it runs on</h2>
              </div>
              {by ? (
                <>
                  <p>
                    {`The ${by.brainName} brain's agent, model and daily limit: ${by.model ? botModelLabel(by.model) : by.held ? 'no model that dreams can use' : 'no model chosen'}, ${amount(by.limit.kind, by.limit.perDay)} a day.`}{' '}
                    <HelpTip label="What the limit holds">
                      Every token the brain&rsquo;s own runs and its
                      projects&rsquo; dreams use on this computer in one day,
                      text read again from the cache included. A dream starts by
                      itself while at least half of the day is left, and stops
                      when the limit is reached.
                    </HelpTip>
                  </p>
                  <p className="muted small">
                    The agent has no shell and no internet, and writes only in
                    the folders of a dream.
                  </p>
                </>
              ) : (
                <p className="muted">
                  This project has no brain here. What a dream concludes goes
                  into the brain, so make one first.
                </p>
              )}
              <div className="actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    go(
                      by
                        ? {
                            kind: 'settings',
                            scope: 'project',
                            connectionId: project,
                            section: 'project-brains',
                          }
                        : newBrain(project),
                    )
                  }
                >
                  {by ? 'Change them in the brain’s settings' : 'Make a brain'}
                </button>
              </div>
            </section>

            <Step title="When it dreams">
              <IdleStep
                minutes={shown.idleMinutes}
                onMinutes={(idleMinutes) =>
                  void change({ ...shown, idleMinutes })
                }
              />
            </Step>

            <Step title="Which repos, and what a dream may change">
              {ownRepos(view).length === 0 && (
                <p className="muted">
                  No repos in this project yet. Add one, or link one to this
                  project, first.
                </p>
              )}
              {ownRepos(view).map((r) => (
                <RepoRow
                  key={r.id}
                  repo={r}
                  settings={shown}
                  brainOf={view.brains[r.id] ?? null}
                  onChange={(rec) =>
                    void change({
                      ...shown,
                      repos: { ...shown.repos, [r.id]: rec },
                    })
                  }
                />
              ))}
              <p className="muted small">
                A dream works on its own branch in its own folder. It never
                touches your checkout, never pushes, and anything it changes
                outside these folders is removed.
              </p>
            </Step>
          </div>

          <aside
            className="card dream-panel"
            aria-label="What you are switching on"
          >
            <h2 ref={panelHeading} tabIndex={-1}>
              {isHeld
                ? 'Confirm the change'
                : on
                  ? 'Dreaming is on'
                  : 'What you are switching on'}
            </h2>
            {droppedNote && <p role="status">{droppedNote}</p>}
            {sentence ? (
              <p className="dream-sentence">{unbroken(sentence)}</p>
            ) : (
              <p className="muted">Not ready to switch on yet. {missing}</p>
            )}
            {held && (
              <ul className="dream-adds" aria-label="What this change adds">
                {widenings(saved, held, repoName, brainOf).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
            {(isHeld || !on) && (
              <>
                <label className="dream-tick">
                  <input
                    type="checkbox"
                    checked={ticked}
                    disabled={missing !== null}
                    onChange={(e) => setTicked(e.target.checked)}
                  />
                  <span>I have read this and want dreaming on.</span>
                </label>
                {isHeld ? (
                  <div className="actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!ticked || missing !== null || busy}
                      onClick={() => void confirmChange()}
                    >
                      Confirm the change
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => {
                        setHeld(null);
                        setError(null);
                        if (stale) void change(withoutStale());
                      }}
                    >
                      Undo
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!ticked || missing !== null || busy}
                    onClick={() => void switchOn()}
                  >
                    Switch on dreaming
                  </button>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="small text-red">
                {error}
              </p>
            )}
            <p className="muted small">
              Later, adding a repo or a folder shows this sentence again. An
              update of Shellie never switches dreaming on.
            </p>
          </aside>
        </div>
      </div>
    </div>
  );
}

function Step({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <section className="card dream-step" aria-labelledby={id}>
      <div className="dream-step-head">
        <h2 id={id} className="grow">
          {title}
        </h2>
      </div>
      {children}
    </section>
  );
}
