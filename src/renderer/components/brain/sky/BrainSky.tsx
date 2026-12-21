import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import type { BrainJob } from '../../../../shared/brain';
import { plural } from '../../../../shared/text';
import { BrainPage } from '../BrainPage';
import type { BrainPages } from '../BrainWiki';
import { newPathsSince } from '../newPaths';
import { useBrainNav } from '../useBrainNav';
import { useColorScheme } from '../../../colorScheme';
import {
  SKY_TYPE_COLOR,
  SKY_TYPE_COLOR_LIGHT,
  skyFacts,
  skyLayout,
  skyMatches,
  type Star,
} from './skyLayout';
import { SkyView, type SkyControls, type SkyPick } from './SkyView';

/** The page panel's width, which the scene keeps its middle clear of. */
const PANEL_PX = 460;
/** Pages kept in the trail. */
const TRAIL = 7;

/** Whether a key went to a terminal, a field, or a menu or dialog laid over the view: there it is not ours. */
function typing(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      '.brain-terminal, input, textarea, select, [contenteditable="true"], [role="menu"], [role="dialog"]',
    ) !== null
  );
}

/** Whether a key press belongs to something the user is typing in, reading or operating. */
function busy(target: EventTarget | null, also = ''): boolean {
  if (typing(target)) return true;
  return (
    (target instanceof Element &&
      target.closest(`.brain-page-body${also}`) !== null) ||
    document.querySelector('.brain-lightbox') !== null
  );
}

function StarRow({ star, onOpen }: { star: Star; onOpen(path: string): void }) {
  // The dot sits on the panel, which follows the theme as the sky does.
  const palette =
    useColorScheme() === 'light' ? SKY_TYPE_COLOR_LIGHT : SKY_TYPE_COLOR;
  return (
    <li>
      <button
        type="button"
        className="sky-row"
        onClick={() => onOpen(star.path)}
      >
        <span
          className="sky-dot"
          style={{ background: palette[star.type] }}
          aria-hidden="true"
        />
        <span className="sky-row-title">{star.title}</span>
      </button>
    </li>
  );
}

/**
 * The Explore view: the brain as a sky to fly through (`SkyView`),
 * with the open page beside it, a search that lights the matching stars, and a trail of the pages visited. A
 * machine without WebGL gets the flat map with the same panel, search and trail.
 */
export function BrainSky({
  brainId,
  brainName,
  pages,
  since,
  active,
  jobs,
  skillsReady,
  onOpenInRead,
  loadScene,
}: {
  brainId: string;
  brainName: string;
  /** The brain's pages, sources, log and book, loaded once by the screen. */
  pages: BrainPages;
  since: string | null;
  /** Whether Explore is the view in front: the scene runs only then. */
  active: boolean;
  jobs?: BrainJob[];
  skillsReady?: boolean;
  /** Read the page (or the long read) in the Read view. */
  onOpenInRead(path: string): void;
  /** How the scene is made; a test gives one that draws nothing. */
  loadScene?: ComponentProps<typeof SkyView>['loadScene'];
}) {
  const { rows, sources, log, book, loaded } = pages;
  const nav = useBrainNav('sky');
  const scheme = useColorScheme();
  const [today] = useState(() => Date.now());
  const newPaths = useMemo(
    () => newPathsSince(log, rows, since),
    [log, rows, since],
  );
  const sky = useMemo(
    () => skyLayout(rows, book, newPaths, today),
    [rows, book, newPaths, today],
  );
  const facts = useMemo(() => skyFacts(sky), [sky]);
  const pickOf = useMemo(
    () =>
      new Map<string, SkyPick>([
        ...sky.stars.map(
          (s, index) => [s.path, { kind: 'star', index }] as const,
        ),
        ...sky.parts.map(
          (p, index) => [p.path, { kind: 'part', index }] as const,
        ),
      ]),
    [sky],
  );

  const [query, setQuery] = useState('');
  const found = useMemo(
    () => (query.trim() ? skyMatches(rows, sky, query) : null),
    [rows, sky, query],
  );
  const [candidate, setCandidate] = useState<number | null>(null);
  const [trail, setTrail] = useState<string[]>([]);
  const shown = nav.current?.path ?? null;
  const selected = shown === null ? null : (pickOf.get(shown) ?? null);

  const [scene, setScene] = useState<SkyControls | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);

  const open = useCallback(
    (path: string, anchor?: string) => {
      // Long reads and letters are read in the Read view; the sky holds the wiki's pages.
      if (path.startsWith('reads/')) return onOpenInRead(path);
      setQuery('');
      setCandidate(null);
      nav.open(path, anchor);
    },
    [nav, onOpenInRead],
  );
  const matchSet = useMemo(() => (found ? new Set(found) : null), [found]);
  // The camera follows what is open; a source leaves it where it is.
  const flown = useRef<string | null>(null);
  useEffect(() => {
    if (!scene || flown.current === shown) return;
    const before = flown.current;
    flown.current = shown;
    if (selected?.kind === 'star') scene.flyToStar(selected.index);
    // The parts are in the middle: they are seen from where the whole brain is.
    else if (selected || (shown === null && before !== null))
      scene.flyToOverview();
  }, [scene, shown, selected]);

  useEffect(() => {
    if (shown === null || !pickOf.has(shown)) return;
    setTrail((t) =>
      t[t.length - 1] === shown
        ? t
        : [...t.filter((p) => p !== shown), shown].slice(-TRAIL),
    );
  }, [shown, pickOf]);

  // The neighbour the keys point at belongs to the page it was picked from, and its number to its sky.
  useEffect(() => setCandidate(null), [shown, sky]);

  // A page that left the brain while it was open: back to the brain at a glance.
  useEffect(() => {
    if (
      loaded &&
      shown !== null &&
      !rows.some((r) => r.path === shown) &&
      !sources.some((s) => s.path === shown) &&
      shown.startsWith('wiki/')
    )
      nav.home();
  }, [loaded, shown, rows, sources, nav]);

  const search = (text: string) => {
    setQuery(text);
    if (!text.trim()) return;
    setCandidate(null);
    // A search looks at the whole brain.
    if (nav.current) nav.home();
    else scene?.flyToOverview();
  };

  const neighbours = useMemo(
    () =>
      selected === null
        ? []
        : [
            ...(selected.kind === 'star' ? sky.stars : sky.parts)[
              selected.index
            ].links,
          ].sort(
            (a, b) => sky.stars[b].links.length - sky.stars[a].links.length,
          ),
    [sky, selected],
  );
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      // A key something else already took (a menu closing on Escape) is not ours.
      if (e.altKey || e.defaultPrevented) return;
      const mod = e.metaKey || e.ctrlKey;
      if (
        (e.key === '/' && !mod && !busy(e.target)) ||
        (e.key.toLowerCase() === 'k' && mod && !e.shiftKey && !typing(e.target))
      ) {
        e.preventDefault();
        searchBox.current?.focus();
        return;
      }
      if (mod || busy(e.target)) return;
      if (e.key === 'Escape') {
        if (query) setQuery('');
        else if (nav.current) nav.home();
        setCandidate(null);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        if (!neighbours.length) return;
        e.preventDefault();
        const at = candidate === null ? -1 : neighbours.indexOf(candidate);
        const step = e.key === 'ArrowRight' ? 1 : at < 0 ? 0 : -1;
        setCandidate(
          neighbours[(at + step + neighbours.length) % neighbours.length],
        );
      } else if (
        e.key === 'Enter' &&
        candidate !== null &&
        !busy(e.target, ', button, a')
      ) {
        e.preventDefault();
        open(sky.stars[candidate].path);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active, query, nav, neighbours, candidate, open, sky]);

  const hidden = sky.total - (sky.apart?.ages.length ?? 0) - sky.stars.length;
  const byLinks = useMemo(
    () =>
      [...sky.stars]
        .sort((a, b) => b.links.length - a.links.length)
        .slice(0, 5),
    [sky],
  );
  const fresh = useMemo(
    () => sky.stars.filter((s) => s.isNew).slice(0, 5),
    [sky],
  );
  const pageOf = (pick: SkyPick) =>
    (pick.kind === 'star' ? sky.stars : sky.parts)[pick.index];
  const title = (path: string) => {
    const pick = pickOf.get(path);
    return pick ? pageOf(pick).title : path;
  };

  return (
    <div className="sky">
      <SkyView
        ref={setScene}
        sky={sky}
        selected={selected}
        matches={matchSet}
        candidate={candidate}
        active={active}
        loaded={loaded}
        onPick={(pick) => pick && open(pageOf(pick).path)}
        theme={scheme}
        room={{ right: PANEL_PX }}
        loadScene={loadScene}
      />
      <div className="sky-top">
        <label className="sky-search">
          <input
            ref={searchBox}
            type="search"
            aria-label="Find a page"
            placeholder="Find a page"
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && found?.length) {
                e.currentTarget.blur();
                open(sky.stars[found[0]].path);
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                if (query) setQuery('');
                else e.currentTarget.blur();
              }
            }}
          />
          {found && (
            <span className="sky-found small" role="status">
              {found.length} found
            </span>
          )}
        </label>
        {trail.length > 1 && (
          <nav className="sky-trail" aria-label="Trail">
            {trail.map((path) => (
              <button
                key={path}
                type="button"
                className="sky-trail-step"
                aria-current={path === shown ? 'true' : undefined}
                onClick={() => open(path)}
              >
                {title(path)}
              </button>
            ))}
          </nav>
        )}
      </div>
      <aside
        className="sky-panel"
        aria-label={nav.current ? 'Page' : 'The brain at a glance'}
      >
        {nav.current ? (
          <>
            <div className="sky-panel-page">
              <BrainPage
                brainId={brainId}
                path={nav.current.path}
                anchor={nav.current.anchor}
                rows={rows}
                sources={sources}
                canBack={nav.canBack}
                canForward={nav.canForward}
                onOpen={open}
                onBack={nav.back}
                onForward={nav.forward}
                jobs={jobs}
                skillsReady={skillsReady}
              />
            </div>
            <div className="sky-panel-foot">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onOpenInRead(nav.current!.path)}
              >
                Open in Read
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={nav.home}
              >
                Whole brain
              </button>
            </div>
          </>
        ) : (
          <div className="sky-glance">
            <div className="muted small">{brainName}</div>
            <h2>
              {plural(facts.pages, 'page')} in{' '}
              {plural(sky.clusters.length, 'cluster')}
            </h2>
            {hidden > 0 && (
              <p className="muted small">
                {plural(hidden, 'page')} with fewer links are not drawn.
              </p>
            )}
            <p className="muted">
              Each star is a page and each cluster a chapter, in the order of
              the book. Bigger is more linked, brighter is fresher. Click a star
              to fly to it and read it here.
            </p>
            <dl className="sky-facts">
              <dt>Links</dt>
              <dd>{facts.links}</dd>
              <dt>Changed in 14 days</dt>
              <dd>{facts.changed14}</dd>
              <dt>Untouched for 4 months</dt>
              <dd>{facts.untouched120}</dd>
            </dl>
            {fresh.length > 0 && (
              <>
                <h3 id="sky-new">New</h3>
                <ul aria-labelledby="sky-new">
                  {fresh.map((s) => (
                    <StarRow key={s.path} star={s} onOpen={open} />
                  ))}
                </ul>
              </>
            )}
            {byLinks.length > 0 && (
              <>
                <h3 id="sky-most">Most linked</h3>
                <ul aria-labelledby="sky-most">
                  {byLinks.map((s) => (
                    <StarRow key={s.path} star={s} onOpen={open} />
                  ))}
                </ul>
              </>
            )}
            <p className="muted small sky-keys">
              <kbd>/</kbd> find · <kbd>←</kbd> <kbd>→</kbd> pick a linked page ·{' '}
              <kbd>Enter</kbd> go · <kbd>Esc</kbd> back
            </p>
          </div>
        )}
      </aside>
    </div>
  );
}
