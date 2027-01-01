import { useEffect, useRef, useState } from 'react';
import { NO_CODEX_DREAMS, type DreamView } from '../../../shared/dreams';
import { errorMessage } from '../../../shared/errors';
import { api } from '../../api';
import {
  dreamTaskName,
  journalLine,
  modelWords,
  whoseModel,
  nowLine,
  openedResults,
  openResults,
  ownRepos,
  repoStateLine,
  untaken,
  waitLine,
  whenWords,
} from './dreamWords';
import { spacedNumber } from '../../../shared/text';
import { SwitchedOffNotice } from './SwitchedOffNotice';
import { UsageBar } from './UsageBar';
import { ConfirmBar, HelpTip } from '../ui';
import { plural } from '../../format';
import { newBrain } from '../../newBrain';
import { useStore } from '../../store';

const NOTE_MS = 10_000;

/**
 * What dreaming does for a project: whether it is on, what waits, the repositories and the journal. `results` off
 * leaves the results out: the brain's Dreams tab asks about them one by one. `brainless`: the project has no brain
 * here, so nothing dreams; what was dreamt before stays to be looked at.
 */
export function DreamsOverview({
  view,
  project,
  results = true,
  brainless = false,
}: {
  view: DreamView;
  project: string;
  results?: boolean;
  brainless?: boolean;
}) {
  const go = useStore((s) => s.go);
  const on = view.settings.enabled;
  const [confirmOff, setConfirmOff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = Date.now();
  // A repo removed since: the name stored with the journal line, else none.
  const nameOf = (id: string, stored?: string) =>
    view.repos.find((r) => r.id === id)?.name ?? stored ?? 'a removed repo';
  const waits = openResults(view).length + openedResults(view).length > 0;

  const switchOff = async () => {
    setConfirmOff(false);
    try {
      await api().invoke('dream:switchOff', project);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="dreams">
      <div className="dream-head">
        <span className={on ? 'pill-ok' : 'pill-soon'}>
          {on ? 'Dreaming is on' : 'Dreaming is off'}
        </span>
        {on && (
          <>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => go({ kind: 'dream-setup' })}
            >
              Change setup
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setConfirmOff(true)}
            >
              Switch off
            </button>
          </>
        )}
      </div>
      {confirmOff && (
        <ConfirmBar
          message="Switch off dreaming? A dream that is running is stopped."
          confirmLabel="Switch off"
          onConfirm={() => void switchOff()}
          onCancel={() => setConfirmOff(false)}
        />
      )}
      <SwitchedOffNotice view={view} />
      {view.brainNotice && (
        <p className="muted small">
          Dreams can now update the brain. Turn it on per repo.{' '}
          <button
            type="button"
            className="link"
            onClick={() => go({ kind: 'dream-setup' })}
          >
            Open the setup
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className="text-red">
          {error}
        </p>
      )}

      {(on || waits) && <Waiting view={view} now={now} results={results} />}
      {brainless ? (
        <section
          className="card dream-invite"
          aria-label="Dreaming needs a brain"
        >
          <h2>Dreaming needs a brain</h2>
          <p className="muted">
            What a dream concludes goes into the project&rsquo;s brain, so
            Shellie dreams only for a project that has one on this computer.
          </p>
          <div className="actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => go(newBrain(project))}
            >
              Make a brain
            </button>
          </div>
        </section>
      ) : on ? (
        <>
          <Strip view={view} now={now} />
          <Repos view={view} now={now} />
        </>
      ) : (
        <section className="card dream-invite" aria-label="Dreaming is off">
          <h2>Let Shellie dream</h2>
          <p className="muted">
            While you are away, Shellie reads what was said in a repo&rsquo;s
            agent sessions and proposes what the brain should know and better
            rules for its agents. You decide what is kept. Nothing dreams until
            you switch it on.
          </p>
          <div className="actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => go({ kind: 'dream-setup' })}
            >
              Set up dreaming
            </button>
          </div>
        </section>
      )}
      <section aria-label="Journal" className="dream-section">
        <h2>Journal</h2>
        {view.journal.length === 0 ? (
          <p className="muted">No dreams yet.</p>
        ) : (
          <div className="dream-list dream-journal">
            {view.journal.map((e) => (
              <div
                key={`${e.repoId}/${e.dreamId}/${e.at}`}
                className="dream-row"
              >
                <span className="muted small dream-when">
                  {whenWords(e.at, now)}
                </span>
                <strong className="dream-name">
                  {nameOf(e.repoId, e.repoName)}
                </strong>
                <span className="grow dream-clamp">{journalLine(e)}</span>
                {e.closed?.pr && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() =>
                      void api()
                        .invoke('links:open', e.closed!.pr!.url)
                        .catch(() => undefined)
                    }
                  >
                    Open pull request
                  </button>
                )}
                <span className="muted mono small">
                  {spacedNumber(e.tokens)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function Strip({ view, now }: { view: DreamView; now: number }) {
  const next = !view.running && view.next;
  return (
    <section aria-label="Status" className="dream-strip">
      <div className="dream-cell">
        <span className="muted small">Dreams with</span>
        {view.with?.held ? (
          // What to do about it stands under Now.
          <span>{NO_CODEX_DREAMS}</span>
        ) : (
          <>
            <span>{modelWords(view) || 'No model chosen'}</span>
            <span className="muted small">
              the brain&rsquo;s {whoseModel(view.with)}
            </span>
          </>
        )}
      </div>
      <div className="dream-cell">
        <span className="muted small">
          The brain today{' '}
          <HelpTip label="What counts here">
            Every token the brain&rsquo;s own runs and its projects&rsquo;
            dreams used today on this computer, text read again from the cache
            included, against the brain&rsquo;s daily limit. A dream starts by
            itself while at least half of the day is left, and stops when the
            limit is reached.
          </HelpTip>
        </span>
        <UsageBar view={view} />
      </div>
      <div className="dream-cell">
        <span className="muted small">Starts</span>
        <span>After {view.settings.idleMinutes} minutes idle</span>
        {/* Both rules are fixed in main (ready.ts), not settings. */}
        <span className="muted small">
          on mains power · never while an agent works
        </span>
      </div>
      <div className="dream-cell">
        <span className="muted small">Now</span>
        <span>{nowLine(view, now)}</span>
        {next && (
          <span className="muted small">
            next:{' '}
            {view.repos.find((r) => r.id === next.repoId)?.name ?? 'a repo'},{' '}
            {plural(next.newSessions, 'new session')}
          </span>
        )}
      </div>
    </section>
  );
}

function Waiting({
  view,
  now,
  results,
}: {
  view: DreamView;
  now: number;
  /** The results are listed here; else only the branches without a task, and nothing when there are none. */
  results: boolean;
}) {
  const go = useStore((s) => s.go);
  const rows = results ? openResults(view) : [];
  const opened = openedResults(view);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const leave = async (repoId: string) => {
    setLeaving(null);
    setError(null);
    try {
      await api().invoke('dream:leaveBranch', repoId);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const leavingRow = opened.find((r) => r.id === leaving);
  if (!results && opened.length === 0) return null;
  return (
    <section aria-label="Needs you" className="dream-section">
      <h2>Needs you</h2>
      {leavingRow?.state.opened && (
        <ConfirmBar
          message={`Forget this? The branch ${leavingRow.state.opened.branch} stays in the repo, but Shellie no longer offers to make a task from it.`}
          confirmLabel="Forget it"
          onConfirm={() => void leave(leavingRow.id)}
          onCancel={() => setLeaving(null)}
        />
      )}
      {error && (
        <p role="alert" className="text-red">
          {error}
        </p>
      )}
      {opened.length > 0 && (
        <div className="dream-list">
          {opened.map((r) => {
            const o = r.state.opened;
            if (!o) return null;
            return (
              <div key={`${r.id}/opened/${o.dreamId}`} className="dream-row">
                <span className="grow dream-clamp" id={`dream-name-o-${r.id}`}>
                  {r.name} · {plural(o.kept, 'kept proposal')} on{' '}
                  <span className="mono">{o.branch}</span>, no task yet
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  aria-describedby={`dream-name-o-${r.id}`}
                  onClick={() =>
                    go({
                      kind: 'new-task',
                      repoId: r.id,
                      dream: {
                        id: o.dreamId,
                        branch: o.branch,
                        name: dreamTaskName(
                          o.at,
                          r.id,
                          useStore.getState().tasks,
                        ),
                      },
                    })
                  }
                >
                  Make the task
                </button>
                <button
                  type="button"
                  className="btn"
                  aria-describedby={`dream-name-o-${r.id}`}
                  onClick={() => setLeaving(r.id)}
                >
                  Leave the branch
                </button>
              </div>
            );
          })}
        </div>
      )}
      {rows.length === 0 && opened.length === 0 && (
        <p className="muted">Nothing waits for you.</p>
      )}
      {rows.length > 0 && (
        <div className="dream-list">
          {rows.map((r) => {
            const res = r.state.result;
            if (!res) return null;
            // What a side already took (a pull request, pages added) no longer waits here.
            const waiting = untaken(res);
            const more = waiting.length - 1;
            return (
              <div key={`${r.id}/${res.id}`} className="dream-row">
                <strong className="dream-name" id={`dream-name-w-${r.id}`}>
                  {r.name}
                </strong>
                <span className="grow dream-clamp">
                  {waiting[0]?.title ?? 'No proposals'}
                  {more > 0 ? `, and ${more} more` : ''}
                </span>
                <span className="muted small">
                  from {plural(res.sessions, 'session')} ·{' '}
                  {whenWords(res.at, now)}
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  aria-describedby={`dream-name-w-${r.id}`}
                  onClick={() => go({ kind: 'dream', repoId: r.id })}
                >
                  Review
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function Repos({ view, now }: { view: DreamView; now: number }) {
  const go = useStore((s) => s.go);
  // Why a Dream now did not start, per repo, for a while.
  const [notes, setNotes] = useState<Record<string, string>>({});
  // One timer per repo: a new answer restarts it; all stop when the screen goes.
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const all = timers.current;
    return () => {
      for (const t of all.values()) clearTimeout(t);
      all.clear();
    };
  }, []);
  const note = (repoId: string, text: string) => {
    setNotes((n) => ({ ...n, [repoId]: text }));
    clearTimeout(timers.current.get(repoId));
    timers.current.set(
      repoId,
      setTimeout(() => {
        timers.current.delete(repoId);
        setNotes((n) => {
          const { [repoId]: _gone, ...rest } = n;
          return rest;
        });
      }, NOTE_MS),
    );
  };
  const dreamNow = async (repoId: string) => {
    try {
      const answer = await api().invoke('dream:now', repoId);
      if ('wait' in answer) note(repoId, waitLine(answer.wait, view.with));
    } catch (e) {
      note(repoId, errorMessage(e));
    }
  };
  return (
    <section aria-label="Repos" className="dream-section">
      <h2>Repos</h2>
      <div className="dream-list">
        {ownRepos(view).map((r) => {
          const rec = view.settings.repos[r.id];
          const isOn = rec?.on === true;
          return (
            <div key={r.id} className="dream-row">
              <strong className="dream-name" id={`dream-name-r-${r.id}`}>
                {r.name}
              </strong>
              <span className="dream-folders">
                <span className="muted small">
                  {isOn ? 'may change' : 'not dreaming'}
                </span>
                {isOn &&
                  rec.folders.map((f) => (
                    <code key={f} className="dream-folder">
                      {f}
                    </code>
                  ))}
              </span>
              <span className="muted small dream-state">
                {repoStateLine(r, view, now)}
              </span>
              {notes[r.id] && (
                <span role="status" className="small text-warn">
                  {notes[r.id]}
                </span>
              )}
              {isOn ? (
                <button
                  type="button"
                  className="btn"
                  aria-describedby={`dream-name-r-${r.id}`}
                  disabled={r.state.result !== null}
                  onClick={() => void dreamNow(r.id)}
                >
                  Dream now
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  aria-describedby={`dream-name-r-${r.id}`}
                  onClick={() => go({ kind: 'dream-setup' })}
                >
                  Add
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
