import { brainLimitOf } from '../../../../shared/brain';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
  type WheelEvent,
} from 'react';
import type {
  BrainConflictRow,
  BrainConflicts,
  BrainPageType,
  BrainView,
} from '../../../../shared/brain';
import { brainAskKey } from '../../../../shared/askProgress';
import { askOwner } from '../../../../shared/brainAsk';
import type { TerminalDef } from '../../../../shared/types';
import { useColorScheme } from '../../../colorScheme';
import { useStore } from '../../../store';
import { Failed } from '../../ui/LoadState';
import { BrainAsk } from '../BrainAsk';
import { trackBrain } from '../brainActions';
import type { BrainPages } from '../BrainWiki';
import { BrainHistory } from '../history/BrainHistory';
import { busy, wantsSearch } from '../keys';
import { newPathsSince } from '../newPaths';
import { skyLayout } from '../sky/skyLayout';
import { SkyView, type SkyControls, type SkyPick } from '../sky/SkyView';
import { useBrainSearch } from '../useBrainSearch';
import { useFileDrop } from '../useFileDrop';
import { badgeCount } from '../waiting';
import { ConnectCard } from './ConnectCard';
import { HomeAsk } from './HomeAsk';
import { HomeLegend } from './HomeLegend';
import { HomePanel } from './HomePanel';
import { homeResults } from './homeResults';
import { LinkQuestions } from './LinkQuestions';
import type { PageLinks } from './usePageLinks';
import { HomeSide, type HomeActivity } from './HomeSide';
import { homeWaiting, type HomeWait } from './homeWaiting';

/** The box lies over the sky's top: its middle is a little higher than Home's, and what is under the box stays free. */
const SKY_UP = -40;
/** The box's own height and where the sky's names may begin under it, as it is before it is measured. */
const BOX_HEIGHT = 96;
const BOX_GAP = 14;
/** Under this width the column goes under the sky, the box above it and the legend below. */
const NARROW = 860;
/** Under this width or height the box and the legend are smaller, to leave room for the sky between them. */
const TIGHT = { w: 1000, h: 620 };
/** One press of Closer. */
const ZOOM_STEP = 1.2;

/** The pages a conflict is about. */
const pagesInDoubt = ({ page, conflict }: BrainConflictRow): string[] =>
  conflict ? [conflict.claims.a.page, conflict.claims.b.page] : [page];

/** The size of an element, followed as it changes; the last one while it is not shown. */
function useSize(el: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    if (!el.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([{ contentRect }]) => {
      const w = Math.round(contentRect.width);
      const h = Math.round(contentRect.height);
      if (w > 0) setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    });
    observer.observe(el.current);
    return () => observer.disconnect();
  }, [el]);
  return size;
}

/**
 * Home: the brain as a sky with the project's parts in its middle, one box to find a page or ask, and beside it what
 * waits, what changed, and Add. A chosen star or part takes that column's place. Asking and "See everything" show the
 * answers and the history inside Home; the sky, what is typed and what is chosen stay as they were.
 */
export function BrainHome({
  brain,
  pages,
  conflicts,
  ontologyWaits,
  toLook,
  keeper,
  offersProject,
  links,
  activity,
  fresh,
  titles,
  since,
  active,
  askFocus,
  show,
  onOpenPage,
  onRead,
  onProject,
  onOntology,
  onDreams,
  onBots,
  onSettle,
  onAdd,
  onHistory,
  onTakeBack,
  onTerminal,
  onUpdateSkills,
  loadScene,
}: {
  brain: BrainView;
  /** Loaded once by the screen, like all that follows. */
  pages: BrainPages;
  conflicts: BrainConflicts;
  /** An ontology proposal waits. */
  ontologyWaits: boolean;
  /** What dreaming proposes, of every kind. */
  toLook: number;
  /** Changes and questions of the Brain keeper that nobody answered; the screen counts them for the Home tab too. */
  keeper: { proposals: number; questions: number };
  /** Shellie found parts of the project the brain does not describe. */
  offersProject: boolean;
  /** Connecting the pages to the parts; the screen reads it, as the Home tab counts its questions. */
  links: PageLinks;
  activity: HomeActivity;
  /** The history's entries that were new when it was opened, and the titles of its pages. */
  fresh: ReadonlySet<string>;
  titles: ReadonlyMap<string, string>;
  /** When the brain was last opened: newer pages pulse. */
  since: string | null;
  /** Whether Home is the view in front. */
  active: boolean;
  /** Another number asks for the cursor in the box (Mod+L). */
  askFocus: number;
  /** The answers (with the cursor in their box) or the history, as the route or a chip asks; another `n` again. */
  show?: { view: 'ask' | 'history'; n: number } | null;
  onOpenPage(path: string, anchor?: string): void;
  /** The pages as a book. */
  onRead(): void;
  onProject(): void;
  onOntology(): void;
  onDreams(): void;
  onBots(): void;
  /** At one conflict, or their list. */
  onSettle(id: string | null): void;
  /** Add, with the files that were dropped. */
  onAdd(files?: File[]): void;
  /** The whole history is being looked at. */
  onHistory(): void;
  onTakeBack(commit: string): void;
  onTerminal(def: TerminalDef): void;
  /** Opens where the brain's skills are updated. */
  onUpdateSkills(): void;
  /** How the scene is made; a test gives one that draws nothing. */
  loadScene?: ComponentProps<typeof SkyView>['loadScene'];
}) {
  const { rows, sources, log, book, loaded } = pages;
  const [inner, setInner] = useState<'sky' | 'ask' | 'history'>(
    show?.view ?? 'sky',
  );
  const [shown, setShown] = useState(show?.n);
  if (show && shown !== show.n) {
    setShown(show.n);
    setInner(show.view);
  }
  const front = active && inner === 'sky';
  const [askOpened, setAskOpened] = useState(false);
  if (inner === 'ask' && !askOpened) setAskOpened(true);
  const backButton = useRef<HTMLButtonElement>(null);
  // The column "See everything" was in is gone: the keyboard goes to the way back.
  useEffect(() => {
    if (inner === 'history') backButton.current?.focus();
  }, [inner]);

  const [today] = useState(() => Date.now());
  const newPaths = useMemo(
    () => newPathsSince(log, rows, since),
    [log, rows, since],
  );
  const sky = useMemo(
    () => skyLayout(rows, book, newPaths, today),
    [rows, book, newPaths, today],
  );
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
  const scheme = useColorScheme();
  const [scene, setScene] = useState<SkyControls | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const { h: bottomHeight } = useSize(bottom);
  const top = useRef<HTMLDivElement>(null);
  const topHeight = useSize(top).h || BOX_HEIGHT;
  const whole = useRef<HTMLDivElement>(null);
  const { w: width, h: height } = useSize(whole);
  const narrow = width > 0 && width < NARROW;
  const tight = width > 0 && (width < TIGHT.w || height < TIGHT.h);

  // By path: a change of the brain gives every star another number.
  const [chosen, setChosen] = useState<string | null>(null);
  const pick = chosen === null ? null : (pickOf.get(chosen) ?? null);
  const page =
    pick === null ? null : (rows.find((r) => r.path === chosen) ?? null);
  // A page that left the brain is not chosen again should it come back.
  if (chosen !== null && loaded && !page) setChosen(null);
  /** Where the keyboard was when the panel opened. */
  const back = useRef<Element | null>(null);

  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<BrainPageType | null>(null);
  const search = useBrainSearch(brain.id, query);
  const found = useMemo(
    () => homeResults(rows, sky, query, search.hits),
    [rows, sky, query, search.hits],
  );
  const ofKind = useMemo(
    () =>
      kind &&
      new Set(sky.stars.flatMap((s, i) => (s.type === kind ? [i] : []))),
    [sky, kind],
  );

  const box = useRef<HTMLInputElement>(null);
  /** Counts the times the cursor is wanted in the box; it can only go there once the sky is back. */
  const [wanted, setWanted] = useState(0);
  useEffect(() => {
    if (wanted > 0) box.current?.focus();
  }, [wanted]);
  const home = () => {
    setInner('sky');
    setWanted((n) => n + 1);
  };

  const owner = askOwner(null, brain.id);
  const asking = useStore(
    (s) =>
      s.brainAsksByTask[owner]?.some((e) => e.status === 'running') ?? false,
  );
  const hasEarlier = useStore(
    (s) =>
      (s.brainAsksByTask[owner]?.length ?? 0) > 0 ||
      s.brainAskEarlier.some((t) => t.brainId === brain.id),
  );
  const askBrain = useStore((s) => s.askBrain);
  const newBrainQuestion = useStore((s) => s.newBrainQuestion);
  const focusAsk = useStore((s) => s.focusAsk);
  const ask = () => {
    if (asking) return;
    // A question from Home is a new one; more about an answer is asked under that answer.
    newBrainQuestion(owner);
    void askBrain(owner, brain.id, query, 'typed');
    setQuery('');
    setInner('ask');
  };
  const askedFor = useRef(askFocus);
  useEffect(() => {
    if (askedFor.current === askFocus) return;
    askedFor.current = askFocus;
    if (inner === 'ask') focusAsk(brainAskKey(owner));
    else home();
  });

  const close = () => {
    setChosen(null);
    const was = back.current;
    back.current = null;
    if (was instanceof HTMLElement && was.isConnected)
      was.focus({ preventScroll: true });
  };
  const choose = (path: string, from: 'sky' | 'box' | 'link') => {
    const next = pickOf.get(path);
    setQuery('');
    setKind(null);
    // A source, or a page the sky has no room for.
    if (!next) return onOpenPage(path);
    trackBrain('home-choose', { what: next.kind, from });
    if (chosen === null) back.current = document.activeElement;
    setChosen(path);
  };

  useEffect(() => {
    if (!front) return;
    const onKey = (e: KeyboardEvent) => {
      if (wantsSearch(e)) {
        e.preventDefault();
        box.current?.focus();
      } else if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        chosen !== null &&
        !busy(e.target)
      )
        close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const { dropping, dropProps } = useFileDrop(onAdd);

  const [asked, setAsked] = useState(false);
  const side = useRef<HTMLElement>(null);
  /** Back from the questions: the keyboard goes to their row, or to the column's first heading. */
  const comingBack = useRef(false);
  useEffect(() => {
    if (asked || !comingBack.current) return;
    comingBack.current = false;
    const row = side.current?.querySelector<HTMLElement>('[data-wait="links"]');
    const heading = side.current?.querySelector<HTMLElement>('h2');
    if (row) row.focus();
    else if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
  }, [asked]);
  const waiting = homeWaiting({
    conflicts: conflicts.open,
    dreams: toLook,
    asked: keeper.questions,
    ontology: ontologyWaits,
    links: links.view?.unsure.length ?? 0,
    files: badgeCount(sources, brain.jobs, conflicts.answers),
    limit: brain.health?.queuePaused === 'cap',
  });
  const act = (row: HomeWait) => {
    trackBrain('home-waiting', { row: row.id });
    switch (row.action) {
      case 'settle':
        return onSettle(null);
      case 'bots':
        return onBots();
      case 'ontology':
        return onOntology();
      case 'dreams':
        return onDreams();
      case 'links':
        return setAsked(true);
      case 'add':
        return onAdd();
    }
  };
  const ringed = useMemo(() => {
    const doubt = new Set(conflicts.open.flatMap(pagesInDoubt));
    return new Set(sky.stars.flatMap((s, i) => (doubt.has(s.path) ? [i] : [])));
  }, [sky, conflicts.open]);
  const ringedParts = useMemo(() => {
    const doubt = new Set(conflicts.open.flatMap(pagesInDoubt));
    return new Set(sky.parts.flatMap((p, i) => (doubt.has(p.path) ? [i] : [])));
  }, [sky, conflicts.open]);
  const question =
    chosen !== null
      ? conflicts.open.find((c) => pagesInDoubt(c).includes(chosen))
      : undefined;

  const unread = pages.failed === true && rows.length === 0;
  const empty = loaded && !unread && sky.stars.length === 0;
  const reading = brain.jobs.some(
    (j) =>
      j.kind === 'capture' && (j.status === 'queued' || j.status === 'running'),
  );
  const undescribed =
    loaded &&
    sky.stars.length > 0 &&
    sky.parts.length === 0 &&
    (offersProject || !rows.some((r) => r.type === 'shellieProject'));
  // Where the column lies under the sky the page scrolls: the wheel is then the page's, and with Ctrl the sky's.
  const letScroll = (e: WheelEvent) => {
    if (narrow && !e.ctrlKey) e.stopPropagation();
  };

  return (
    <div
      ref={whole}
      className={`bhome${narrow ? ' is-narrow' : tight ? ' is-tight' : ''}`}
      {...dropProps}
    >
      <div className="bhome-inner" hidden={inner === 'sky'}>
        <div className="bhome-inner-bar">
          <button
            ref={backButton}
            type="button"
            className="btn btn-ghost"
            onClick={home}
          >
            <span aria-hidden="true">‹</span> Back to Home
          </button>
        </div>
        {/* Kept once opened, like the screen's views: a follow-up being typed survives a look at the sky. */}
        {askOpened && (
          <div className="bhome-answers" hidden={inner !== 'ask'}>
            <BrainAsk
              brain={brain}
              rows={rows}
              sources={sources}
              active={active && inner === 'ask'}
              onOpen={onOpenPage}
              onTerminal={onTerminal}
            />
          </div>
        )}
        {inner === 'history' && (
          <div className="bhome-history">
            <BrainHistory
              entries={activity.entries}
              failed={activity.failed}
              onRetry={activity.reload}
              fresh={fresh}
              titles={titles}
              shared={brain.sharing !== null}
              onOpenPage={onOpenPage}
              onTakeBack={onTakeBack}
            />
          </div>
        )}
      </div>
      <div className="bhome-main" hidden={inner !== 'sky'}>
        <section className="bhome-sky" aria-label="The brain">
          <div className="bhome-top" ref={top}>
            <HomeAsk
              name={brain.name}
              query={query}
              onQuery={(text) => {
                setQuery(text);
                setKind(null);
              }}
              found={found.results}
              pending={search.pending}
              failed={search.failed}
              asking={asking}
              hasEarlier={hasEarlier}
              boxRef={box}
              onChoose={(path) => choose(path, 'box')}
              onAsk={ask}
              onQuestions={() => setInner('ask')}
              onLeave={close}
            />
          </div>
          <div className="bhome-stage" onWheelCapture={letScroll}>
            {loaded && sky.stars.length + sky.parts.length > 0 && (
              <div className="bhome-scene">
                <SkyView
                  ref={setScene}
                  sky={sky}
                  selected={pick}
                  matches={found.matches ?? ofKind}
                  partMatches={found.partMatches ?? undefined}
                  ringed={ringed}
                  ringedParts={ringedParts}
                  active={front}
                  onPick={(p) =>
                    p
                      ? choose(
                          (p.kind === 'star' ? sky.stars : sky.parts)[p.index]
                            .path,
                          'sky',
                        )
                      : close()
                  }
                  onMore={onProject}
                  addParts={undescribed ? onProject : undefined}
                  theme={scheme}
                  offsetY={narrow ? 0 : SKY_UP}
                  room={
                    narrow
                      ? undefined
                      : { top: topHeight + BOX_GAP, bottom: bottomHeight + 24 }
                  }
                  loadScene={loadScene}
                />
              </div>
            )}
            {unread && (
              <div className="bhome-middle">
                <Failed
                  what="The pages could not be read."
                  onRetry={pages.reload}
                />
              </div>
            )}
            {empty && (
              <div
                className={`bhome-middle${sky.parts.length > 0 ? ' is-low' : ''}`}
              >
                {reading ? (
                  <p role="status">Shellie is reading what you added.</p>
                ) : (
                  <>
                    <p>
                      There is nothing in here yet. Give it a document, and
                      Shellie writes the first pages from it.
                    </p>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => onAdd()}
                    >
                      Add a first document
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          <div className="bhome-bottom" ref={bottom}>
            {sky.stars.length > 0 && (
              <>
                <HomeLegend
                  name={brain.name}
                  sky={sky}
                  kind={kind}
                  onKind={(next) => {
                    if (next) trackBrain('home-kind');
                    setKind(next);
                    setQuery('');
                    setChosen(null);
                  }}
                />
                <div className="bhome-buttons">
                  {/* The flat map has nothing to zoom. */}
                  {scene && (
                    <>
                      <button
                        type="button"
                        className="btn bhome-zoom"
                        aria-label="Closer"
                        onClick={() => scene.zoom(ZOOM_STEP)}
                      >
                        +
                      </button>
                      <button
                        type="button"
                        className="btn bhome-zoom"
                        aria-label="Further away"
                        onClick={() => scene.zoom(1 / ZOOM_STEP)}
                      >
                        −
                      </button>
                    </>
                  )}
                  <button type="button" className="btn" onClick={onRead}>
                    Read as a book
                  </button>
                </div>
              </>
            )}
          </div>
        </section>
        <aside ref={side} className="bhome-side" aria-label="Beside the brain">
          {pick && page ? (
            <HomePanel
              sky={sky}
              pick={pick}
              page={page}
              rows={rows}
              links={links}
              onAnswer={question ? () => onSettle(question.id) : null}
              onChoose={(path) => choose(path, 'link')}
              onOpen={() =>
                pick.kind === 'part' ? onProject() : onOpenPage(page.path)
              }
              onClose={close}
            />
          ) : asked ? (
            <LinkQuestions
              links={links}
              onBack={() => {
                comingBack.current = true;
                setAsked(false);
              }}
            />
          ) : (
            <HomeSide
              waiting={waiting}
              card={
                <ConnectCard
                  brainId={brain.id}
                  limit={brainLimitOf(brain.options)}
                  links={links}
                  onLook={() => setAsked(true)}
                  onUpdateSkills={onUpdateSkills}
                />
              }
              ringed={ringed.size + ringedParts.size > 0}
              activity={activity}
              onAct={act}
              onTakeBack={onTakeBack}
              onSeeAll={() => {
                trackBrain('home-history');
                onHistory();
                setInner('history');
              }}
              onAdd={() => onAdd()}
            />
          )}
        </aside>
      </div>
      {dropping && (
        <div className="bhome-drop" aria-hidden="true">
          Drop to add it to {brain.name}
        </div>
      )}
    </div>
  );
}
