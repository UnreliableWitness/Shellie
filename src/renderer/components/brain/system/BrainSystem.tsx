import { useEffect, useMemo, useRef, useState } from 'react';
import type { BrainPageRow } from '../../../../shared/brain';
import type {
  SystemEnvironment,
  SystemMap,
  SystemPart,
} from '../../../../shared/brainSystemMap';
import { local } from '../../../localStorage';
import { HelpTip } from '../../ui';
import { Failed, Loading, Stale } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import { KindIcon } from './KindIcon';
import { SystemDetails, type SystemSubject } from './SystemDetails';
import { lastSystemEnv, SYSTEM_ENV_KEY } from './runsOn';
import { kindCount, kindOf } from './systemKinds';
import {
  groupId,
  layoutMap,
  type Level,
  type MapArrow,
  type MapCard,
} from './systemLayout';

/** The map's width before the first measure (and in tests, where nothing is measured). */
const FALLBACK_WIDTH = 960;
const HELP =
  'Drawn from the files Shellie wrote when it last read Azure. Arrows are role assignments and addresses that were read; nothing is inferred.';
const LEGEND = [
  ['may', 'may use: a role read from Azure'],
  ['points-at', 'address points at'],
  ['frame', 'frame: runs in'],
  ['outside', 'dashed card: outside this group'],
] as const;

type State = {
  env: string;
  level: Level;
  /** A card or frame id. */
  selected: string | null;
  /** Types whose bundle is shown one card per resource. */
  expanded: ReadonlySet<string>;
};

const OVERVIEW: Level = { group: null, resource: null };

/** Where the view opens: on the asked resource, selected in its group; else the remembered environment, else the first. */
function initialState(
  map: SystemMap,
  brainId: string,
  resource: string | undefined,
): State {
  const empty = new Set<string>();
  for (const env of map.environments) {
    const r = resource && env.resources.find((x) => x.key === resource);
    if (r)
      return {
        env: env.slug,
        level: { group: r.group, resource: null },
        selected: r.key,
        expanded: empty,
      };
  }
  const last = lastSystemEnv(brainId);
  const env =
    map.environments.find((e) => e.slug === last) ?? map.environments[0];
  return { env: env.slug, level: OVERVIEW, selected: null, expanded: empty };
}

/** The level itself when it is still in `env`, else the nearest one above it that is (after a new read). */
function settleLevel(env: SystemEnvironment, level: Level): Level {
  if (level.group === null || !env.groups.includes(level.group))
    return OVERVIEW;
  if (
    level.resource !== null &&
    !env.resources.some(
      (r) => r.key === level.resource && r.group === level.group,
    )
  )
    return { group: level.group, resource: null };
  return level;
}

/** Where the focus goes after a level change: the level's heading, or a card when it is there. */
type FocusTarget = { card: string | null };

/** A label is this wide, centred on its arrow, and kept inside the map. */
const LABEL_W = 200;

/** A part by its card id, '<resource key>#<index>.<index>…'. */
function partOf(parts: SystemPart[], path: string): SystemPart | null {
  let list = parts;
  let found: SystemPart | null = null;
  for (const i of path.split('.')) {
    found = list[Number(i)] ?? null;
    if (!found) return null;
    list = found.parts;
  }
  return found;
}

function subjectOf(
  env: SystemEnvironment,
  level: Level,
  selected: string | null,
): SystemSubject {
  const byKey = (key: string) => env.resources.find((r) => r.key === key);
  if (selected !== null) {
    const group = env.groups.find((g) => groupId(g) === selected);
    if (group !== undefined) return { kind: 'group', name: group };
    const hash = selected.indexOf('#');
    if (hash >= 0) {
      const resource = byKey(selected.slice(0, hash));
      const part = resource && partOf(resource.parts, selected.slice(hash + 1));
      if (resource && part) return { kind: 'part', resource, part };
    }
    const resource = byKey(selected);
    if (resource) return { kind: 'resource', resource };
  }
  const shown = level.resource !== null ? byKey(level.resource) : undefined;
  if (shown) return { kind: 'resource', resource: shown };
  if (level.group !== null) return { kind: 'group', name: level.group };
  return { kind: 'environment' };
}

/** The map area's width, from the window. */
function useWidth() {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!box) return;
    const measure = () => setWidth(box.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [box]);
  return { ref: setBox, width: width > 0 ? width : FALLBACK_WIDTH };
}

/**
 * The brain's System view: what the Azure read wrote, drawn as a flat map of cards and arrows, one level at a time
 * (an environment's resource groups, a group's resources, a resource's parts), with a details strip below. Only
 * reads: it opens pages, files and Sources through its callbacks.
 */
export function BrainSystem({
  brainId,
  map,
  failed,
  onRetry,
  pages,
  resource,
  onOpenPage,
  onOpenSource,
  onOpenAzure,
}: {
  brainId: string;
  /** The map, loaded by the screen (`useSystemMap`); null while loading. */
  map: SystemMap | null;
  failed: boolean;
  onRetry: () => void;
  pages: BrainPageRow[];
  /** A resource key to open on, selected in its group. */
  resource: string | undefined;
  onOpenPage: (path: string) => void;
  onOpenSource: (path: string) => void;
  onOpenAzure: () => void;
}) {
  const [state, setState] = useState<State | null>(null);
  const { ref: mapRef, width } = useWidth();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  // Set with a change that removes the focused element; carried out once it has rendered.
  const focusNext = useRef<FocusTarget | null>(null);
  // When the map shown was read: a reload that fails says from when.
  const [mapAt, setMapAt] = useState(() => new Date());
  useEffect(() => {
    if (map) setMapAt(new Date());
  }, [map]);
  const titles = useMemo(
    () => new Map(pages.map((p) => [p.path, p.title])),
    [pages],
  );

  // Chosen once, when the map first arrives; again when the environment shown is no longer there.
  let current = state;
  if (
    map &&
    map.environments.length > 0 &&
    (!current || !map.environments.some((e) => e.slug === current?.env))
  ) {
    current = initialState(map, brainId, resource);
    setState(current);
  }
  const envSlug = current?.env;
  const env =
    (envSlug !== undefined &&
      map?.environments.find((e) => e.slug === envSlug)) ||
    null;
  // A new read may have dropped the group or resource shown.
  if (env && current) {
    const level = settleLevel(env, current.level);
    if (level !== current.level) {
      current = { ...current, level, selected: null, expanded: new Set() };
      setState(current);
    }
  }

  useEffect(() => {
    if (!env) return;
    try {
      local()?.setItem(SYSTEM_ENV_KEY(brainId), env.slug);
    } catch {
      // A convenience: the first environment opens next time.
    }
  }, [brainId, env]);

  // Escape goes one level back. On the document: the card that had the focus is gone once the level changes.
  const backRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      // Escape in a field, a dialog or a menu is theirs.
      if (
        t?.closest?.('input, textarea, select, [role="dialog"], [role="menu"]')
      )
        return;
      // An open help tip takes this Escape to close itself.
      if (document.querySelector('[role="tooltip"]')) return;
      backRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const layout = useMemo(
    () =>
      env && current
        ? layoutMap(
            env,
            current.level,
            current.selected,
            width,
            current.expanded,
          )
        : null,
    [env, current, width],
  );

  // A selected card a new read took away (or that is no longer drawn) is let go.
  if (
    layout &&
    current?.selected != null &&
    !layout.cards.some((c) => c.id === current?.selected) &&
    !layout.frames.some((f) => f.id === current?.selected)
  ) {
    current = { ...current, selected: null };
    setState(current);
  }

  useEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    const card =
      target.card === null
        ? undefined
        : [
            ...(canvasRef.current?.querySelectorAll<HTMLElement>(
              '[data-card]',
            ) ?? []),
          ].find((el) => el.dataset.card === target.card);
    (card ?? headingRef.current)?.focus();
  });

  if (!map)
    return failed ? (
      <Failed what="The System map could not be read." onRetry={onRetry} />
    ) : (
      <Loading />
    );
  if (map.environments.length === 0 || !env || !current || !layout)
    return (
      <div className="brain-system-empty">
        <p>Shellie has not read Azure for this brain yet.</p>
        <button type="button" className="link" onClick={onOpenAzure}>
          Set up in Sources
        </button>
      </div>
    );

  const { level, selected } = current;
  const byKey = (key: string) => env.resources.find((r) => r.key === key);
  const shownResource = level.resource !== null ? byKey(level.resource) : null;
  /** `focus`: the card to focus once the level is shown, null for its heading. */
  const toLevel = (next: Level, focus: string | null) => {
    focusNext.current = { card: focus };
    setState({ ...current, level: next, selected: null, expanded: new Set() });
  };
  const select = (id: string | null) => setState({ ...current, selected: id });
  const cardOf = (id: string) => layout.cards.find((c) => c.id === id);

  const goIn = (card: MapCard) => {
    if (!card.opens) return;
    trackBrain('system-look-inside');
    if (level.group === null) {
      const group = env.groups.find((g) => groupId(g) === card.id);
      if (group !== undefined) toLevel({ group, resource: null }, null);
    } else toLevel({ group: level.group, resource: card.id }, null);
  };
  /** One level up, the focus on the card just left. */
  const back = () => {
    if (level.resource !== null)
      toLevel({ group: level.group, resource: null }, level.resource);
    else if (level.group !== null) toLevel(OVERVIEW, groupId(level.group));
  };
  backRef.current = back;
  const pick = (card: MapCard) => {
    if (card.bundle) {
      const type = card.bundle.kind;
      const expanded = new Set(current.expanded);
      expanded.add(type);
      // The first of its resources, as they will be placed.
      const first = layoutMap(env, level, null, width, expanded).cards.find(
        (c) => c.kindKey === type && !c.outside,
      );
      focusNext.current = { card: first?.id ?? null };
      setState({ ...current, expanded, selected: null });
    } else if (selected === card.id && card.opens) goIn(card);
    else select(card.id);
  };

  const subject = subjectOf(env, level, selected);
  const selectedCard = selected !== null ? cardOf(selected) : undefined;
  const regroupType =
    subject.kind === 'resource' &&
    level.resource === null &&
    current.expanded.has(subject.resource.type) &&
    subject.resource.group === level.group
      ? subject.resource.type
      : null;

  const trail: { label: string; go: () => void }[] = [];
  if (level.group !== null) {
    const group = level.group;
    trail.push({
      label: env.name,
      go: () => toLevel(OVERVIEW, groupId(group)),
    });
    if (level.resource !== null) {
      const left = level.resource;
      trail.push({
        label: group,
        go: () => toLevel({ group, resource: null }, left),
      });
    }
  }
  const here = shownResource
    ? { name: shownResource.name, kind: kindOf(shownResource.type).label }
    : level.group !== null
      ? { name: level.group, kind: 'resource group' }
      : { name: env.name, kind: 'what Azure runs' };

  // The selected card's arrows last, so they lie on top.
  const arrows = [
    ...layout.arrows.filter((a) => !a.hot),
    ...layout.arrows.filter((a) => a.hot),
  ];
  const arrowClass = (a: MapArrow) =>
    [
      'brain-system-arrow',
      `is-${a.kind}`,
      a.hot ? 'is-hot' : selected !== null ? 'is-dim' : '',
    ]
      .filter(Boolean)
      .join(' ');
  const labels = layout.arrows.filter(
    (a) => a.label && (a.hot || a.kind === 'between-groups'),
  );

  return (
    <div className="brain-system">
      <div className="brain-system-head">
        <nav className="brain-system-trail" aria-label="Where you are">
          {trail.map((t, i) => (
            <span key={i} className="brain-system-trail-step">
              <button type="button" onClick={t.go}>
                {t.label}
              </button>
              <span aria-hidden="true">›</span>
            </span>
          ))}
          <h2 ref={headingRef} tabIndex={-1}>
            {here.name}
          </h2>
          <span className="brain-system-here-kind">{here.kind}</span>
        </nav>
        <HelpTip label="what the map shows">{HELP}</HelpTip>
        <span className="brain-system-spacer" />
        <span className="brain-system-env-label" aria-hidden="true">
          Environment
        </span>
        <div
          className="brain-system-envs"
          role="group"
          aria-label="Environment"
        >
          {map.environments.map((e) => (
            <button
              key={e.slug}
              type="button"
              aria-pressed={e.slug === env.slug}
              onClick={() =>
                e.slug !== env.slug &&
                setState({
                  env: e.slug,
                  level: OVERVIEW,
                  selected: null,
                  expanded: new Set(),
                })
              }
            >
              {e.name}
            </button>
          ))}
        </div>
      </div>

      {failed && <Stale what="the System map" at={mapAt} onRetry={onRetry} />}
      <div className="brain-system-map" ref={mapRef}>
        <div
          ref={canvasRef}
          className="brain-system-canvas"
          style={{ width: layout.width, height: layout.height }}
        >
          <svg
            className="brain-system-arrows"
            aria-hidden="true"
            width={layout.width}
            height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
          >
            {arrows.map((a) => (
              <path key={a.key} className={arrowClass(a)} d={a.d} />
            ))}
          </svg>
          {layout.frames.map((f, i) => {
            const id = f.id;
            return (
              <div key={id ?? `frame-${i}`}>
                <div
                  className={`brain-system-frame${id !== null && id === selected ? ' is-selected' : ''}`}
                  style={{ left: f.x, top: f.y, width: f.w, height: f.h }}
                />
                {id !== null ? (
                  <button
                    type="button"
                    className="brain-system-frame-label"
                    style={{ left: f.x + 12, top: f.y + 6 }}
                    aria-pressed={id === selected}
                    onClick={() => select(id)}
                  >
                    {f.label}
                  </button>
                ) : (
                  <span
                    className="brain-system-frame-label"
                    style={{ left: f.x + 12, top: f.y + 6 }}
                  >
                    {f.label}
                  </span>
                )}
              </div>
            );
          })}
          {layout.cards.map((c) => {
            const family = kindOf(c.kindKey);
            return (
              <button
                key={c.id}
                type="button"
                data-card={c.id}
                className={[
                  'brain-system-card',
                  `is-${family.family}`,
                  c.outside ? 'is-outside' : '',
                  c.bundle ? 'is-bundle' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{ left: c.x, top: c.y, width: c.w, height: c.h }}
                aria-pressed={c.bundle ? undefined : c.id === selected}
                aria-expanded={c.bundle ? false : undefined}
                onClick={() => pick(c)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && c.opens) {
                    e.preventDefault();
                    goIn(c);
                  }
                }}
              >
                <KindIcon
                  path={family.icon}
                  size={28}
                  className="brain-system-icon"
                />
                <span className="brain-system-card-text">
                  <b>{c.name}</b>{' '}
                  <span className="brain-system-card-sub">{c.sub}</span>
                </span>
              </button>
            );
          })}
          {labels.map((a) => (
            <div
              key={a.key}
              className={`brain-system-label${a.hot ? ' is-hot' : ''}`}
              style={{
                left: Math.max(
                  0,
                  Math.min(a.lx - LABEL_W / 2, layout.width - LABEL_W),
                ),
                top: a.ly - 9,
                width: LABEL_W,
              }}
            >
              <span>{a.label}</span>
            </div>
          ))}
        </div>
      </div>
      {shownResource && shownResource.moreNotListed.length > 0 && (
        <div className="brain-system-more muted small">
          {shownResource.moreNotListed.map((k) => (
            <p key={k}>
              More {kindCount(2, k).replace(/^2 /, '')} exist than are listed
              here.
            </p>
          ))}
        </div>
      )}

      {/* The legend and the read's state share one wrapping row, so the map keeps the height. */}
      <div className="brain-system-foot muted small">
        <div className="brain-system-legend">
          {LEGEND.map(([k, words]) => (
            <span key={k} className={`brain-system-legend-item is-${k}`}>
              {words}
            </span>
          ))}
        </div>
        <div className="brain-system-read">
          {env.readOn && <span>Read on {env.readOn}</span>}
          {env.notRefreshed && <span>Not refreshed on the last read</span>}
          {env.notReadable.length > 0 && (
            <span>Not readable: {env.notReadable.join(', ')}</span>
          )}
          {env.failed.length > 0 && (
            <span>Failed on the last read: {env.failed.join(', ')}</span>
          )}
          <button type="button" className="link" onClick={onOpenAzure}>
            Read now in Sources
          </button>
        </div>
      </div>

      <SystemDetails
        env={env}
        subject={subject}
        pagesByResource={map.pagesByResource}
        titles={titles}
        canLookInside={selectedCard?.opens === true}
        canBack={level.group !== null}
        onLookInside={() => selectedCard && goIn(selectedCard)}
        onBack={back}
        onRegroup={
          regroupType
            ? () => {
                const expanded = new Set(current.expanded);
                expanded.delete(regroupType);
                focusNext.current = { card: `bundle:${regroupType}` };
                setState({ ...current, expanded, selected: null });
              }
            : null
        }
        onOpenPage={(path) => {
          trackBrain('system-open-page');
          onOpenPage(path);
        }}
        onOpenSource={onOpenSource}
      />
    </div>
  );
}
