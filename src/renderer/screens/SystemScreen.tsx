import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mapReady } from '../../shared/brain';
import { visibleFlows, type SystemMap } from '../../shared/systemMap';
import { api } from '../api';
import type { ScenePick, SceneView } from '../components/system/sceneTypes';
import { layoutLevel, routeFlows } from '../components/system/systemLayout';
import { SystemFlat } from '../components/system/SystemFlat';
import { SystemOutline } from '../components/system/SystemOutline';
import { SystemStrip } from '../components/system/SystemStrip';
import {
  envLabel,
  kindWords,
  nameIn,
  parts,
  toneOf,
} from '../components/system/systemWords';
import { useBrainChanged, useBrainState } from '../hooks/useBrains';
import { useStore } from '../store';
import { track, trackScreen } from '../telemetry';

type Action =
  | 'open-level'
  | 'out'
  | 'select'
  | 'environment'
  | 'list'
  | 'open-page'
  | 'open-source'
  | 'wrong'
  | 'update-map';

/**
 * A brain's system map: the parts of the system as the brain's component pages describe them, the big blocks
 * first, each one opened to show what it is made of, with the flows between them. Drawn from `brain:system`, which
 * reads the pages: opening it starts no agent, and it follows the brain as the brain changes.
 */
export function SystemScreen({ brainId }: { brainId: string }) {
  const { brain, reload: reloadBrain } = useBrainState(brainId);
  const go = useStore((s) => s.go);
  const openInBrain = useStore((s) => s.openInBrain);
  const setBrainDraft = useStore((s) => s.setBrainDraft);
  const [map, setMap] = useState<SystemMap | null>(null);
  const [failed, setFailed] = useState(false);
  const [level, setLevel] = useState<string | null>(null);
  const [picked, setPicked] = useState<ScenePick>(null);
  const [env, setEnv] = useState<string | null>(null);
  const [list, setList] = useState(false);

  const load = useCallback(() => {
    api()
      .invoke('brain:system', brainId)
      .then(
        (m) => {
          setMap(m);
          setFailed(false);
        },
        () => setFailed(true),
      );
  }, [brainId]);
  useEffect(load, [load]);
  useBrainChanged(brainId, load);
  useEffect(() => trackScreen('system'), []);

  const by = useMemo(
    () => new Map((map?.components ?? []).map((c) => [c.id, c])),
    [map],
  );
  // A level or an environment the brain no longer has: back to what it does have.
  const at = level && by.get(level)?.children.length ? level : null;
  const shownEnv = env && map?.environments.includes(env) ? env : null;
  const depth = at ? (by.get(at)?.depth ?? 0) + 1 : 0;
  const act = useCallback(
    (action: Action, d = depth) => track('system.action', { action, depth: d }),
    [depth],
  );

  /**
   * The flows of the level shown, and the parts from outside it that they reach: a flow that leaves an opened
   * block ends on the nearest thing beside the block or beside what the block is part of.
   */
  const { flows, outside } = useMemo(() => {
    if (!map) return { flows: [], outside: [] as string[] };
    const inside = new Set(
      map.components.filter((c) => c.parent === at).map((c) => c.id),
    );
    if (!at) return { flows: visibleFlows(map, inside), outside: [] };
    const above = new Set<string | null>([null]);
    const seen = new Set<string>();
    for (let id: string | null = at; id && !seen.has(id);) {
      seen.add(id);
      above.add(id);
      id = by.get(id)?.parent ?? null;
    }
    above.delete(at);
    const beside = map.components
      .filter((c) => above.has(c.parent) && !seen.has(c.id))
      .map((c) => c.id);
    const all = visibleFlows(map, new Set([...inside, ...beside])).filter(
      (f) => inside.has(f.from) || inside.has(f.to),
    );
    const reached = new Set(
      all.flatMap((f) => [f.from, f.to]).filter((id) => !inside.has(id)),
    );
    return { flows: all, outside: [...reached].sort() };
  }, [map, at, by]);
  const selected = picked?.kind === 'component' ? by.get(picked.id) : undefined;
  const flow =
    picked?.kind === 'flow' ? flows.find((f) => f.id === picked.id) : undefined;

  const view = useMemo((): SceneView => {
    if (!map) return { level: at, frame: null, boxes: [], routes: [] };
    const boxes = layoutLevel(map, at, flows, outside);
    const routes = routeFlows(boxes, flows);
    const block = at ? by.get(at) : undefined;
    const out = new Set(outside);
    return {
      level: at,
      frame: block ? `${block.title} · ${parts(block.children.length)}` : null,
      boxes: boxes.map((b) => {
        const c = by.get(b.id)!;
        const e = shownEnv ? c.environments[shownEnv] : undefined;
        return {
          ...b,
          title: c.title,
          subtitle: out.has(c.id)
            ? `outside ${block?.title ?? ''}`.trim()
            : (nameIn(c, shownEnv) ??
              (c.children.length
                ? `${kindWords(c.kind)} · ${parts(c.children.length)}`
                : kindWords(c.kind))),
          kind: c.kind,
          tone: toneOf(c.kind),
          outside: out.has(c.id),
          inferred: c.known === 'inferred',
          faded: !!e?.absent,
          selected: selected?.id === c.id,
        };
      }),
      routes: routes.map((r) => {
        const f = flows.find((x) => x.id === r.flowId)!;
        return {
          id: f.id,
          from: f.from,
          to: f.to,
          points: r.points,
          label: f.what ?? '',
          inferred: f.known === 'inferred',
          selected: flow?.id === f.id,
        };
      }),
    };
  }, [map, at, flows, outside, by, shownEnv, selected, flow]);

  const open = useCallback(
    (id: string) => {
      const c = by.get(id);
      if (!c?.children.length) return;
      setLevel(id);
      setPicked(null);
      act('open-level', c.depth + 1);
    },
    [by, act],
  );
  const out = (to: string | null) => {
    if (to === at) return;
    setLevel(to);
    setPicked(at ? { kind: 'component', id: at } : null);
    act('out', to ? (by.get(to)?.depth ?? 0) + 1 : 0);
  };
  const handlers = useMemo(
    () => ({
      onPick: (p: ScenePick) => {
        setPicked(p);
        if (p) act('select');
      },
      onOpen: open,
    }),
    [open, act],
  );
  // Escape leads one level out, wherever the focus is (not out of a field someone types in).
  const outRef = useRef<() => void>(() => {});
  outRef.current = () => {
    if (at) out(by.get(at)?.parent ?? null);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if ((e.target as Element | null)?.closest?.('input, textarea, select'))
        return;
      outRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // A pass over the project's repositories: queued, running or waiting for its turn.
  const mapping =
    brain?.jobs.some(
      (j) =>
        j.kind === 'map' &&
        (j.status === 'queued' ||
          j.status === 'running' ||
          j.status === 'paused'),
    ) ?? false;
  const [asked, setAsked] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const updateMap = () => {
    act('update-map');
    setAsked(true);
    setMapError(null);
    void api()
      .invoke('brain:map', brainId)
      .catch((e: unknown) =>
        setMapError(e instanceof Error ? e.message : String(e)),
      )
      .finally(() => {
        reloadBrain();
        setAsked(false);
      });
  };
  // What the last update had to say beyond its count: a repository it could not read, or why it failed.
  const lastMap = brain?.jobs.find((j) => j.kind === 'map');
  const said = mapError
    ? `The map was not updated: ${mapError}`
    : mapping || !lastMap
      ? null
      : lastMap.status === 'failed'
        ? `The map was not updated: ${lastMap.error ?? 'the run failed'}`
        : lastMap.status === 'done'
          ? // Shellie's own lines come after the agent's closing `mapped: <n>`.
            (lastMap.result ?? '')
              .split(/^mapped: \d+$/m)
              .slice(1)
              .join('\n')
              .split('\n')
              .filter((l) => l.trim())
              .join('. ') || null
          : null;
  const updateButton = (
    <>
      {said && (
        <span role="status" className="muted small system-said" title={said}>
          {said}
        </span>
      )}
      <button
        type="button"
        className="btn btn-sm"
        disabled={mapping || asked}
        title="Reads the project's repositories on this computer and adds what they show to the map"
        onClick={updateMap}
      >
        {mapping || asked
          ? 'Updating the map…'
          : brain && !mapReady(brain)
            ? 'Update skills and the map'
            : 'Update the map'}
      </button>
    </>
  );
  const toAdd = () => go({ kind: 'brain', brainId, focus: 'drop' });

  const trail: string[] = [];
  for (let id = at; id; id = by.get(id)?.parent ?? null) trail.unshift(id);
  const name = brain?.name ?? 'Brain';
  const empty = map !== null && map.components.length === 0;
  return (
    <div className="system-screen">
      <header className="system-head">
        <nav aria-label="Where you are" className="system-trail">
          <button
            type="button"
            className="system-crumb"
            onClick={() => out(null)}
          >
            {name}
          </button>
          {trail.map((id, i) => (
            <span key={id} className="system-crumb-step">
              <span aria-hidden="true" className="muted">
                ›
              </span>
              {i === trail.length - 1 ? (
                <span className="system-crumb is-here" aria-current="location">
                  {by.get(id)?.title}
                </span>
              ) : (
                <button
                  type="button"
                  className="system-crumb"
                  onClick={() => out(id)}
                >
                  {by.get(id)?.title}
                </button>
              )}
            </span>
          ))}
          <span className="muted system-head-what">System</span>
        </nav>
        <span className="grow" />
        {map && map.environments.length > 0 && (
          <>
            <span className="muted small" aria-hidden="true">
              Environment
            </span>
            <div className="system-envs" role="group" aria-label="Environment">
              {[null, ...map.environments].map((e) => (
                <button
                  key={e ?? 'all'}
                  type="button"
                  aria-pressed={shownEnv === e}
                  className={shownEnv === e ? 'is-on' : undefined}
                  onClick={() => {
                    setEnv(e);
                    act('environment');
                  }}
                >
                  {e ? envLabel(e) : 'All'}
                </button>
              ))}
            </div>
          </>
        )}
        {updateButton}
        {!empty && (
          <button
            type="button"
            className="btn btn-sm"
            aria-pressed={list}
            onClick={() => {
              setList(!list);
              act('list');
            }}
          >
            List
          </button>
        )}
      </header>
      {failed && !map && (
        <p className="system-note">
          The map could not be read.{' '}
          <button type="button" className="link" onClick={load}>
            Try again
          </button>
        </p>
      )}
      {empty && map.others > 0 && (
        <div className="system-note" role="note">
          <p>
            The {map.others} component {map.others === 1 ? 'page' : 'pages'} of
            this brain describe what is built (features, requirements, designs),
            not what runs. The map shows what runs: the apps, the databases, the
            queues, the outside systems, and what they send each other.
          </p>
          <p className="muted">
            Shellie can draw it from the project's repositories and from what
            the brain already says. What it works out by itself is marked as
            inferred.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            disabled={mapping || asked}
            onClick={updateMap}
          >
            {mapping || asked
              ? 'Drawing the system…'
              : brain && !mapReady(brain)
                ? 'Update skills and draw the system'
                : 'Draw the system'}
          </button>
        </div>
      )}
      {empty && map.others === 0 && (
        <div className="system-note">
          <p>
            This brain knows no parts of the system yet. Add an architecture
            note, a diagram or a design document, and the parts and how they
            connect appear here.
          </p>
          <button type="button" className="btn btn-primary" onClick={toAdd}>
            Add to the brain
          </button>
        </div>
      )}
      {map && !empty && (
        <>
          <div className="system-body">
            <SystemFlat view={view} handlers={handlers} />
            <p className="system-legend small">
              <span>
                <i className="system-legend-line" aria-hidden="true" /> stated
                by a source
              </span>
              <span>
                <i
                  className="system-legend-line is-inferred"
                  aria-hidden="true"
                />{' '}
                inferred
              </span>
              {shownEnv && <span>faded: not in this environment</span>}
              {map.others > 0 && (
                <span>
                  {map.others}{' '}
                  {map.others === 1 ? 'page describes' : 'pages describe'}{' '}
                  features, not parts of the system
                </span>
              )}
            </p>
            <div className={list ? 'system-list' : 'visually-hidden'}>
              <SystemOutline
                map={map}
                selected={selected?.id ?? null}
                onSelect={(id) => {
                  setLevel(by.get(id)?.parent ?? null);
                  setPicked({ kind: 'component', id });
                  act('select');
                }}
              />
            </div>
          </div>
          <SystemStrip
            map={map}
            component={selected ?? null}
            flow={flow ?? null}
            env={shownEnv}
            onInside={open}
            onOpenPage={(page) => {
              act('open-page');
              openInBrain(brainId, page);
            }}
            onOpenSource={(path) => {
              act('open-source');
              openInBrain(brainId, path);
            }}
            onWrong={(title) => {
              act('wrong');
              // Never over a draft that is there: the person is sent to it as it is.
              setBrainDraft(brainId, (d) =>
                d.text.trim() || d.title.trim() || d.files.length
                  ? d
                  : { ...d, text: `About ${title} (system map): ` },
              );
              toAdd();
            }}
          />
        </>
      )}
    </div>
  );
}
