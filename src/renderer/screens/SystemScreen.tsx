import { useCallback, useEffect, useMemo, useState } from 'react';
import { systemReady } from '../../shared/brain';
import { visibleFlows, type SystemMap } from '../../shared/systemMap';
import { api } from '../api';
import { useColorScheme } from '../colorScheme';
import type { ScenePick, SceneView } from '../components/system/sceneTypes';
import { layoutLevel, routeFlows } from '../components/system/systemLayout';
import {
  SystemMapView,
  type SceneModule,
} from '../components/system/SystemMapView';
import { SystemOutline } from '../components/system/SystemOutline';
import { SystemStrip } from '../components/system/SystemStrip';
import {
  envLabel,
  kindWords,
  nameIn,
  parts,
  TONE_COLOR,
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
  | 'wrong';

/**
 * A brain's system map: the parts of the system as the brain's component pages describe them, the big blocks
 * first, each one opened to show what it is made of, with the flows between them. Drawn from `brain:system`, which
 * reads the pages: opening it starts no agent, and it follows the brain as the brain changes.
 */
export function SystemScreen({
  brainId,
  loadScene,
}: {
  brainId: string;
  loadScene?: () => Promise<SceneModule>;
}) {
  const { brain } = useBrainState(brainId);
  const go = useStore((s) => s.go);
  const openInBrain = useStore((s) => s.openInBrain);
  const setBrainDraft = useStore((s) => s.setBrainDraft);
  const scheme = useColorScheme();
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

  const flows = useMemo(() => {
    if (!map) return [];
    const visible = new Set(
      map.components.filter((c) => c.parent === at).map((c) => c.id),
    );
    return visibleFlows(map, visible);
  }, [map, at]);
  const selected = picked?.kind === 'component' ? by.get(picked.id) : undefined;
  const flow =
    picked?.kind === 'flow' ? flows.find((f) => f.id === picked.id) : undefined;

  const view = useMemo((): SceneView => {
    if (!map) return { level: at, boxes: [], routes: [] };
    const boxes = layoutLevel(map, at, flows);
    const routes = routeFlows(boxes, flows);
    return {
      level: at,
      boxes: boxes.map((b) => {
        const c = by.get(b.id)!;
        const e = shownEnv ? c.environments[shownEnv] : undefined;
        return {
          ...b,
          title: c.title,
          subtitle:
            nameIn(c, shownEnv) ??
            (c.children.length
              ? `${kindWords(c.kind)} · ${parts(c.children.length)}`
              : kindWords(c.kind)),
          color:
            TONE_COLOR[toneOf(c.kind)][scheme === 'light' ? 'light' : 'dark'],
          inferred: c.known === 'inferred',
          faded: !!e?.absent,
          selected: selected?.id === c.id,
          opens: c.children.length > 0,
        };
      }),
      routes: routes.map((r) => {
        const f = flows.find((x) => x.id === r.flowId)!;
        return {
          id: f.id,
          from: f.from,
          to: f.to,
          points: r.points,
          label: f.what,
          inferred: f.known === 'inferred',
          selected: flow?.id === f.id,
        };
      }),
    };
  }, [map, at, flows, by, shownEnv, scheme, selected, flow]);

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
  const toAdd = () => go({ kind: 'brain', brainId, focus: 'drop' });

  const trail: string[] = [];
  for (let id = at; id; id = by.get(id)?.parent ?? null) trail.unshift(id);
  const name = brain?.name ?? 'Brain';
  const empty = map !== null && map.components.length === 0;
  const bare =
    map !== null &&
    !empty &&
    map.flows.length === 0 &&
    map.components.every((c) => !c.kind && !c.parent);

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
        )}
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
      {empty && (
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
            <SystemMapView
              view={view}
              handlers={handlers}
              loadScene={loadScene}
            />
            {bare && (
              <p className="system-hint small">
                {brain && !systemReady(brain)
                  ? 'The brain names these parts but not yet how they connect: its skills are from before the system map. Update the skills in Settings › Project › Brains and new captures fill it in.'
                  : 'The brain names these parts but not yet how they connect. Add a note or a diagram that says what sends what to what, and the lines appear.'}
              </p>
            )}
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
