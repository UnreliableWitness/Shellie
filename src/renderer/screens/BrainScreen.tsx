import { BrainToday } from '../components/brain/BrainToday';
import { refreshesWiki } from '../components/brain/sharing';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { TerminalDef } from '../../shared/types';
import {
  azureReady,
  brainTaskId,
  ontologyReady,
  picturesReady,
  projectReady,
  writeReady,
} from '../../shared/brain';
import { isFolderHome, sharedOnGithub } from '../../shared/brainShare';
import { plural } from '../../shared/text';
import { problemWords } from '../../shared/brainAzure';
import { api, tryInvoke } from '../api';
import { BrainAdd } from '../components/brain/BrainAdd';
import { BrainRead } from '../components/brain/BrainRead';
import { CopyField } from '../components/brain/CopyField';
import { BrainHome } from '../components/brain/home/BrainHome';
import { homeQuestions } from '../components/brain/home/homeWaiting';
import { usePageLinks } from '../components/brain/home/usePageLinks';
import { useKeeperWaiting } from '../components/brain/home/useKeeperWaiting';
import { ArrivedChip } from '../components/brain/history/ArrivedChip';
import { useBrainActivity } from '../components/brain/history/useBrainActivity';
import { ShareDialog } from '../components/brain/ShareDialog';
import {
  shareWaiting,
  useShareEndedUnseen,
} from '../components/brain/share/shareWait';
import { FolderStatus } from '../components/brain/FolderStatus';
import { sharedWarning } from '../components/brain/sharing';
import { SharedStatus } from '../components/brain/SharedStatus';
import {
  refreshWiki,
  trackBrain,
  trackSettleOpen,
} from '../components/brain/brainActions';
import { captureWaiting } from '../components/brain/composer/Activity';
import { activityRows } from '../components/brain/composer/activityRows';
import { useBrainPages } from '../components/brain/BrainWiki';
import { SettleView } from '../components/brain/settle/SettleView';
import { BrainSources } from '../components/brain/sources/BrainSources';
import type {
  SourceAction,
  SourceId,
} from '../components/brain/sources/sourcesModel';
import { useBrainConflicts } from '../components/brain/settle/useBrainConflicts';
import { BrainOntology } from '../components/brain/ontology/BrainOntology';
import { BrainProject } from '../components/brain/project/BrainProject';
import {
  ProjectOfferChip,
  useProjectOffer,
} from '../components/brain/project/ProjectOffer';
import { useOntologyMap } from '../components/brain/ontology/useOntologyMap';
import { useOntologyStatus } from '../components/brain/ontology/useOntologyStatus';
import { BrainDreams } from '../components/brain/dreams/BrainDreams';
import { BrainWays } from '../components/brain/ways/BrainWays';
import { proposalsWaiting } from '../components/dreams/dreamWords';
import { useDreams } from '../components/dreams/useDreams';
import {
  useLessons,
  useWays,
  useWaysWaiting,
} from '../components/brain/ways/useWays';
import { badgeCount } from '../components/brain/waiting';
import { PageHeader, PopupMenu } from '../components/ui';
import { Failed, Loading, Stale } from '../components/ui/LoadState';
import { TerminalView } from '../components/TerminalView';
import { useActiveBrains, useBrainState } from '../hooks/useBrains';
import { projectBrainOf } from '../../shared/brain';
import { local } from '../localStorage';
import { askFocusCommand } from '../components/ask';
import { useContributeCommands } from '../commands/registry';
import type { Command } from '../commands/types';
import { brainAskKey } from '../../shared/askProgress';
import { askOwner } from '../../shared/brainAsk';
import { useStore, type Screen } from '../store';

type View =
  | 'home'
  | 'project'
  | 'read'
  | 'add'
  | 'sources'
  | 'ontology'
  | 'dreams'
  | 'ways';
type Focus =
  | 'ask'
  | 'wiki'
  | 'drop'
  | 'explore'
  | 'sources'
  | 'ontology'
  | 'project'
  | 'dreams'
  | 'ways'
  | 'home';

const LAST_OPENED = (brainId: string) => `brain-last-opened:${brainId}`;
const VIEW = (brainId: string) => `shellie.brain.view.${brainId}`;

/** When this brain was last opened (a convenience in localStorage), and marks now: read once per Brain screen mount. */
function useLastOpened(brainId: string): string | null {
  const [last] = useState<string | null>(() => {
    try {
      const storage = local();
      const prev = storage?.getItem(LAST_OPENED(brainId)) ?? null;
      storage?.setItem(LAST_OPENED(brainId), new Date().toISOString());
      return prev;
    } catch {
      return null;
    }
  });
  return last;
}

/** The views a route names; Ask and Explore had tabs of their own until 2026-12-21, and are Home's now. */
const FOCUS_VIEW: Record<Focus, View> = {
  ask: 'home',
  explore: 'home',
  home: 'home',
  wiki: 'read',
  drop: 'add',
  sources: 'sources',
  ontology: 'ontology',
  project: 'project',
  ways: 'ways',
  dreams: 'dreams',
};

/**
 * The view to open on: `focus` decides when it names one, else the one last chosen for this brain (Home, Read or
 * Add), else Home. A remembered view that is gone (Ask, Explore, History) opens Home too.
 */
function initialView(brainId: string, focus?: Focus): View {
  if (focus) return FOCUS_VIEW[focus];
  try {
    const last = local()?.getItem(VIEW(brainId));
    return last === 'read' || last === 'add' ? last : 'home';
  } catch {
    return 'home';
  }
}

/** One brain: Home, Project, Read, Add, Sources, Ontology and Ways of working over its pages, and its terminal below. */
export function BrainScreen({
  brainId,
  focus,
  source,
  repoId,
  share = false,
  open,
}: {
  brainId: string;
  focus?: Focus;
  /** With `focus: 'sources'`: the source the Sources view selects on open. */
  source?: SourceId;
  /** With `focus: 'project'`: the repository whose card the Project view brings into view. */
  repoId?: string;
  /** Opens the guide that shares it with colleagues. */
  share?: boolean;
  /** A page, long read or letter the route asks the Read view to open; another `n` opens it again. */
  open?: { path: string; n: number };
}) {
  const {
    brain,
    failed: brainFailed,
    reload: reloadBrain,
  } = useBrainState(brainId);
  // When the brain shown was read: a failed read again says from when.
  const [brainAt, setBrainAt] = useState(() => new Date());
  useEffect(() => {
    if (brain && !brainFailed) setBrainAt(new Date());
  }, [brain, brainFailed]);
  const notify = useStore((s) => s.notify);
  const go = useStore((s) => s.go);
  const [view, setView] = useState<View>(() =>
    open ? 'read' : initialView(brainId, focus),
  );
  const [openRequest, setOpenRequest] = useState<{
    path: string;
    n: number;
  } | null>(open ? { path: open.path, n: 1 } : null);
  // The route asks again while the screen is up (a notice, clicked on this brain's page).
  const asked = useRef(open?.n);
  useEffect(() => {
    if (!open || asked.current === open.n) return;
    asked.current = open.n;
    setView('read');
    setOpenRequest((r) => ({ path: open.path, n: (r?.n ?? 0) + 1 }));
  }, [open]);
  const [terminal, setTerminal] = useState<TerminalDef | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [moreButton, setMoreButton] = useState<HTMLButtonElement | null>(null);
  const since = useLastOpened(brainId);
  const { conflicts } = useBrainConflicts(brainId);
  // The map is asked only while the Ontology view is shown; the status (no page read) for a brain whose skills follow
  // the ontology: the navigation marks a waiting proposal, Health lists what tagging was unsure about and Take back.
  const ontologyMap = useOntologyMap(brainId, view === 'ontology');
  // The page a Health finding sent the Ontology view to: it opens on the kind that page does not fit.
  const [ontologyPage, setOntologyPage] = useState<string | undefined>();
  // Once opened, the Ontology view stays (hidden) while other views are looked at: a text being edited there is
  // not lost by opening a page it names. Another brain starts closed.
  const [ontologyOpened, setOntologyOpened] = useState<string | null>(null);
  if (view === 'ontology' && ontologyOpened !== brainId)
    setOntologyOpened(brainId);
  // Like Ontology, the Project view stays (hidden) once opened, so a card being edited survives a look elsewhere.
  const [projectOpened, setProjectOpened] = useState<string | null>(null);
  if (view === 'project' && projectOpened !== brainId)
    setProjectOpened(brainId);
  // And Ways of working: the ticks of a look at what was learned, and words being changed. Read from the first time it
  // is opened, and only while it is in front: until then its tab asks for no more than how many wait.
  const [waysOpened, setWaysOpened] = useState<string | null>(null);
  if (view === 'ways' && waysOpened !== brainId) setWaysOpened(brainId);
  // The Dreams tab asks about the ways that wait, so it reads them too.
  const dreamsShown = view === 'dreams';
  const [dreamsOpened, setDreamsOpened] = useState<string | null>(null);
  if (dreamsShown && dreamsOpened !== brainId) setDreamsOpened(brainId);
  const waysShown = view === 'ways' || dreamsShown;
  const ways = useWays(
    brainId,
    !!brain &&
      (waysShown || waysOpened === brainId || dreamsOpened === brainId),
    waysShown,
  );
  const waysWaiting = useWaysWaiting(brainId, !!brain, ways.value, waysShown);
  const lessons = useLessons(brainId, !!brain);
  // Home stays too: what is typed there, the chosen page and the sky's camera are there on the way back.
  const [homeOpened, setHomeOpened] = useState(view === 'home');
  if (view === 'home' && !homeOpened) setHomeOpened(true);
  // Read is made the first time it is chosen, not beside Home on every opening of a brain; then it stays, so the
  // open page survives a look elsewhere. A page asked for (`openRequest`) chooses Read, so it is made with it.
  const [readOpened, setReadOpened] = useState(view === 'read');
  if (view === 'read' && !readOpened) setReadOpened(true);
  const pages = useBrainPages(brainId, view === 'read');
  /** Counts the times Mod+L asked for the cursor in Home's box. */
  const [homeAsk, setHomeAsk] = useState(0);
  /** Home's answers or history, as the route, Mod+L or the arrived chip asks; another `n` again. */
  const [homeShow, setHomeShow] = useState<{
    view: 'ask' | 'history';
    n: number;
  } | null>(() => (focus === 'ask' && !open ? { view: 'ask', n: 1 } : null));
  // Home is counted each time it shows, also when a route or the first open of a brain shows it.
  useEffect(() => {
    if (view === 'home') trackBrain('view-home');
  }, [view]);
  /** The files dropped on Home, for Add's composer. */
  const [handed, setHanded] = useState<{ files: File[]; n: number } | null>(
    null,
  );
  // The header's offer to describe the project: asked once per opening of this brain, only for a ready brain whose
  // connection is on this computer, and again after a save in the Project view.
  const connectionHere = useStore((s) =>
    s.connections.some((c) => c.id === brain?.connectionId),
  );
  const projectOffer = useProjectOffer(
    brainId,
    !!brain && projectReady(brain) && connectionHere,
  );
  // Asked here and not in Home: the Home tab counts the questions, also while another view is in front.
  const keeper = useKeeperWaiting(
    { id: brainId, connectionId: brain?.connectionId ?? '' },
    !!brain,
  );
  // Read here too: the Home tab counts the pages Shellie was unsure about, also while another view is in front. Only
  // for a brain with parts (repository pages): without them there is nothing to connect, ask or explain.
  const hasParts = pages.rows.some((r) => r.repository !== null);
  const links = usePageLinks(brainId, !!brain && hasParts);
  // Dreams belong to the project, and come to the one brain that is the project's.
  const all = useActiveBrains();
  const dreamProject =
    brain &&
    connectionHere &&
    projectBrainOf(all, brain.connectionId, brain.project)?.id === brain.id
      ? brain.connectionId
      : null;
  const dreams = useDreams(dreamProject ?? undefined);
  const ontologyStatus = useOntologyStatus(
    brainId,
    !!brain && ontologyReady(brain),
  );
  const ontologyChanged = () => {
    ontologyMap.reload();
    ontologyStatus.reload();
  };
  // The Settle view, shown in place of Add: at one conflict (target) or its list (null).
  const [settle, setSettle] = useState<{ target: string | null } | null>(null);
  /** Sources' panel shows the trouble of the Teams folder: it is not said twice. */
  const [teamsShown, setTeamsShown] = useState(false);
  /** Counts the times the scrub form was asked for from the brain's status. */
  const [scrubAsk, setScrubAsk] = useState(0);
  // Open again while a share is under way or its end was not seen, so leaving the page does not lose it.
  const [sharing, setSharing] = useState(() => shareWaiting(brainId));
  // Asked for by the route: only for a brain that is not shared, which is known once it is read.
  const [shareAsked, setShareAsked] = useState(share);
  if (shareAsked && brain) {
    setShareAsked(false);
    if (!brain.sharing) setSharing(true);
  }
  // Asked once: Back to this page does not open it again.
  useEffect(() => {
    const { screen, go } = useStore.getState();
    if (!share || screen.kind !== 'brain') return;
    const { share: _used, ...rest } = screen;
    go(rest);
  }, [share]);
  const shareEnded = useShareEndedUnseen(brainId);
  useEffect(() => {
    if (shareEnded) setSharing(true);
  }, [shareEnded]);
  // The join link of a shared brain, shown in a card to copy; null while closed.
  const [joinLink, setJoinLink] = useState<string | null>(null);
  // Home shows the history. In a shared brain the header says what colleagues brought, whatever view is in front.
  const activity = useBrainActivity(
    brainId,
    view === 'home' || brain?.sharing != null,
  );
  // The entries that were new when History was opened: they stay marked while it is looked at.
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const titles = useMemo(
    () => new Map(pages.rows.map((r) => [r.path, r.title])),
    [pages.rows],
  );
  // A shared brain pulls when its page opens.
  const isShared = brain?.sharing != null;
  useEffect(() => {
    if (isShared)
      api()
        .invoke('brain:syncNow', brainId)
        .catch(() => undefined);
  }, [brainId, isShared]);

  // Mod+L: on Home its own box (or the open answers' box); from another view Home's answers, with the cursor in
  // their box, as the route that asks for Ask.
  const askCommands = useMemo<Command[]>(
    () => [
      askFocusCommand(() => {
        if (view === 'home') return setHomeAsk((n) => n + 1);
        setSettle(null);
        setView('home');
        setHomeShow((s) => ({ view: 'ask', n: (s?.n ?? 0) + 1 }));
        useStore.getState().focusAsk(brainAskKey(askOwner(null, brainId)));
      }),
    ],
    [brainId, view],
  );
  useContributeCommands('brain-ask', askCommands);
  const connectionId = brain?.connectionId;
  const openBrainSettings = useCallback(() => {
    if (connectionId === undefined) return;
    go({
      kind: 'settings',
      scope: 'project',
      connectionId,
      section: 'project-brains',
    });
  }, [go, connectionId]);
  if (!brain)
    return (
      <div className="page">
        <PageHeader title="Brain" />
        <div className="page-body">
          {brainFailed ? (
            <Failed
              what="This brain could not be read."
              onRetry={reloadBrain}
            />
          ) : (
            <Loading text="Reading the brain…" />
          )}
        </div>
      </div>
    );

  /** The history is looked at: what was new in it stays marked while it is, and counts as seen. */
  const seeHistory = () => {
    setFresh(new Set(activity.unseen.map((e) => e.id)));
    activity.markSeen();
  };
  const takeBack = (commit: string) => {
    trackBrain('tidy-take-back');
    void tryInvoke(
      () => api().invoke('brain:tidyTakeBack', brain.id, commit),
      notify,
    );
  };
  const choose = (next: View) => {
    if (next === view) return;
    // Home is counted where it shows (above).
    if (next !== 'home') trackBrain(`view-${next}`);
    setView(next);
    // Sources, Ontology, Project, Dreams and Ways of working are never the remembered view.
    if (next !== 'home' && next !== 'read' && next !== 'add') return;
    try {
      local()?.setItem(VIEW(brain.id), next);
    } catch {
      // A convenience: the view is chosen again next time.
    }
  };
  /** Home's history, from the arrived chip and from Health. */
  const openHistory = () => {
    setSettle(null);
    choose('home');
    seeHistory();
    setHomeShow((s) => ({ view: 'history', n: (s?.n ?? 0) + 1 }));
  };
  const openPage = (path: string) => {
    choose('read');
    setOpenRequest((r) => ({ path, n: (r?.n ?? 0) + 1 }));
  };
  const closeTerminal = async (id: string) => {
    trackBrain('close-terminal');
    setTerminal(null);
    await tryInvoke(() => api().invoke('terminals:kill', id), notify);
  };
  const openSettle = (
    target: string | null,
    from: 'add' | 'health' | 'read' | 'sources' | 'home',
  ) => {
    trackSettleOpen(from);
    setSettle({ target });
    choose('add');
  };
  /** Health's scrub form, with the cursor in it. */
  const openScrub = () => {
    setSettle(null);
    choose('add');
    setScrubAsk((n) => n + 1);
  };
  /** Dreams and Bots show the active project: this brain's project is made the active one first. */
  const openForProject = (screen: Screen) => {
    const store = useStore.getState();
    if (store.connectionId !== brain.connectionId)
      store.setConnectionId(brain.connectionId);
    go(screen);
  };
  /** The Azure read of Refresh all: only when environments are chosen, Azure CLI is signed in and no read runs. */
  const readAzure = async () => {
    const status = await tryInvoke(
      () => api().invoke('brain:azure:status', brain.id, false),
      notify,
      'The Azure environments could not be read.',
    );
    if (
      !status ||
      status.config.environments.length === 0 ||
      status.az !== 'ok' ||
      status.reading !== null
    )
      return;
    const r = await tryInvoke(
      () => api().invoke('brain:azure:read', brain.id),
      notify,
      'The Azure read did not start.',
    );
    if (r && !r.ok && r.problem)
      notify(
        'error',
        `The Azure read did not get through: ${problemWords(r.problem)}.`,
      );
  };
  /** Refresh all: the wiki refresh, the sync with colleagues and the Azure read together; never an agent job. */
  const refreshAll = async () => {
    trackBrain('sources-refresh-all');
    const steps: Promise<unknown>[] = [];
    // An archived brain is not refreshed: neither its wiki nor Azure.
    if (refreshesWiki(brain) && !brain.archived)
      steps.push(refreshWiki(brain.id, notify));
    if (brain.sharing)
      steps.push(
        tryInvoke(() => api().invoke('brain:syncNow', brain.id), notify),
      );
    if (azureReady(brain) && !brain.archived) steps.push(readAzure());
    await Promise.allSettled(steps);
  };
  const sourceAction = async (
    action: SourceAction,
    row: SourceId,
    lost?: number,
  ) => {
    if (action === 'none') return;
    // counted by its own button
    if (action === 'scrub') return openScrub();
    trackBrain('sources-action', { step: action, source: row });
    switch (action) {
      case 'refresh-wiki':
        return refreshWiki(brain.id, notify);
      case 'accept-lost':
        return refreshWiki(brain.id, notify, lost);
      case 'capture': {
        // The button counts the brain's health; the list may have moved on since (captured meanwhile).
        const queued = await captureWaiting(
          brain.id,
          activityRows(
            brain.jobs,
            pages.sources,
            brain.health?.queuePaused ?? null,
            conflicts.answers,
          ),
          notify,
        );
        if (queued === 0) notify('info', 'Nothing waits to be captured now.');
        return;
      }
      case 'add-files':
        setSettle(null);
        return choose('add');
      case 'open-dreams':
        setSettle(null);
        return choose('dreams');
      case 'open-bots':
        return openForProject({ kind: 'bots' });
      case 'sync':
        await tryInvoke(() => api().invoke('brain:syncNow', brain.id), notify);
        return;
      case 'open-settle':
        return openSettle(null, 'sources');
      case 'update-skills':
      case 'open-settings':
        return openBrainSettings();
    }
  };
  const waiting =
    badgeCount(pages.sources, brain.jobs, conflicts.answers) +
    conflicts.open.length;
  // Marked the way Add marks what waits: a proposal to review (one that cannot be used is not one).
  const proposalWaits =
    ontologyReady(brain) && !!ontologyStatus.status?.proposalWaits;

  /** What dreaming concluded and a person decides about: what tasks taught, the ways, the Brain keeper's changes and the dreams' own. */
  const toLook =
    waysWaiting +
    lessons.length +
    keeper.proposals +
    (dreamProject !== null && dreams ? proposalsWaiting(dreams) : 0);
  const questions = homeQuestions({
    conflicts: conflicts.open,
    dreams: toLook,
    asked: keeper.questions,
    ontology: proposalWaits,
    links: links.view?.unsure.length ?? 0,
  });

  const tab = (to: View, label: ReactNode, name?: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={view === to}
      aria-label={name}
      className={view === to ? 'is-on' : undefined}
      onClick={() => {
        setSettle(null);
        choose(to);
      }}
    >
      {label}
    </button>
  );

  return (
    <div className="page brain-page">
      {/* The brain's own header: the name, its chips beside it or, when they do not fit, on a line of their own under
          it, and the tabs beside them or on a line of their own; Share and ⋯ at the right of the first line. */}
      <header className="pagehead pagehead-inline brain-head">
        <div className="pagehead-title">
          <div className="brain-head-main">
            <div className="brain-head-line">
              <h1>{brain.name}</h1>
              {/* Together: when they do not fit beside the name, they go under it as one line. */}
              <div className="brain-head-chips">
                {/* A brain named after its project (the default) does not say the name twice. */}
                {brain.project.trim().toLowerCase() !==
                  brain.name.trim().toLowerCase() && (
                  <span className="muted">{brain.project}</span>
                )}
                <SharedStatus brain={brain} />
                <BrainToday brain={brain} />
                <ArrivedChip unseen={activity.unseen} onOpen={openHistory} />
                {view !== 'project' && projectOffer.offer && (
                  <ProjectOfferChip onOpen={() => choose('project')} />
                )}
              </div>
            </div>
            <div className="brain-switch" role="tablist" aria-label="View">
              {tab(
                'home',
                <>
                  Home
                  {questions > 0 && (
                    <span className="brain-switch-badge">{questions}</span>
                  )}
                </>,
                questions > 0
                  ? `Home, ${plural(questions, 'question')}`
                  : 'Home',
              )}
              {tab('project', 'Project')}
              {tab('read', 'Read')}
              {tab(
                'add',
                <>
                  Add
                  {waiting > 0 && (
                    <span className="brain-switch-badge">{waiting}</span>
                  )}
                </>,
                waiting > 0 ? `Add, ${waiting} waiting` : 'Add',
              )}
              {tab('sources', 'Sources')}
              {tab(
                'ontology',
                <>
                  Ontology
                  {proposalWaits && (
                    <span className="brain-switch-badge">1</span>
                  )}
                </>,
                proposalWaits ? 'Ontology, a proposal waits' : 'Ontology',
              )}
              {tab(
                'dreams',
                <>
                  Dreams
                  {toLook > 0 && (
                    <span className="brain-switch-badge">{toLook}</span>
                  )}
                </>,
                toLook > 0 ? `Dreams, ${toLook} to look at` : 'Dreams',
              )}
              {tab('ways', 'Ways of working')}
            </div>
          </div>
          <div className="commandbar">
            {brain.sharing &&
            isFolderHome(brain.sharing) ? null : brain.sharing ? (
              <button
                type="button"
                className="btn btn-sm"
                aria-expanded={joinLink !== null}
                onClick={() =>
                  joinLink !== null
                    ? setJoinLink(null)
                    : void tryInvoke(
                        async () =>
                          setJoinLink(
                            await api().invoke('brain:joinLink', brain.id),
                          ),
                        notify,
                      )
                }
              >
                Join link
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm"
                aria-label="Share with colleagues"
                onClick={() => setSharing(true)}
              >
                Share<span className="brain-share-more"> with colleagues</span>
              </button>
            )}
            <button
              ref={setMoreButton}
              type="button"
              className="btn btn-sm"
              aria-label="More"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((o) => !o)}
            >
              ⋯
            </button>
            <PopupMenu
              label="More"
              anchor={moreButton}
              open={menuOpen}
              onClose={() => setMenuOpen(false)}
            >
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  void tryInvoke(
                    () => api().invoke('brain:openFolder', brain.id),
                    notify,
                  );
                }}
              >
                Open folder
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  openBrainSettings();
                }}
              >
                Brain settings
              </button>
            </PopupMenu>
          </div>
        </div>
      </header>
      {brainFailed && (
        <Stale what="the brain" at={brainAt} onRetry={reloadBrain} />
      )}
      {isFolderHome(brain.sharing) && (
        <FolderStatus
          brain={brain}
          elsewhere={teamsShown}
          onScrub={openScrub}
        />
      )}
      <div className="brain-body">
        {sharing && (
          <ShareDialog
            brain={brain}
            onClose={() => setSharing(false)}
            onSources={() => {
              setSharing(false);
              setSettle(null);
              choose('add');
            }}
          />
        )}
        {joinLink !== null && brain.sharing && (
          <section
            role="dialog"
            aria-label="Join link"
            className="brain-card brain-share"
          >
            <h2>Invite a colleague</h2>
            <p className="small">
              Send them this link. It opens Shellie and joins this brain.
            </p>
            <CopyField label="Join link" value={joinLink} />
            <p className="small muted">
              {brain.sharing.home === 'repo' || sharedOnGithub(brain.sharing)
                ? 'They need access to the repo. When the brain describes its project, the join sets the project up in Shellie too. If the link does not open Shellie, they paste it under Get started, "Join your team\'s project".'
                : 'They need access to the project in Azure DevOps. When the brain describes its project, the join sets the project up in Shellie too.'}
            </p>
            <div className="actions">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setJoinLink(null)}
              >
                Done
              </button>
            </div>
          </section>
        )}
        {homeOpened && (
          <div className="brain-view brain-view-home" hidden={view !== 'home'}>
            <BrainHome
              key={brain.id}
              brain={brain}
              pages={pages}
              conflicts={conflicts}
              ontologyWaits={proposalWaits}
              keeper={keeper}
              links={links}
              offersProject={projectOffer.offer}
              activity={activity}
              fresh={fresh}
              titles={titles}
              since={since}
              active={view === 'home'}
              askFocus={homeAsk}
              show={homeShow}
              onOpenPage={openPage}
              onRead={() => choose('read')}
              onProject={() => choose('project')}
              onOntology={() => choose('ontology')}
              onDreams={() => choose('dreams')}
              toLook={toLook}
              onBots={() => openForProject({ kind: 'bots' })}
              onSettle={(id) => openSettle(id, 'home')}
              onAdd={(files) => {
                setSettle(null);
                if (files) setHanded((h) => ({ files, n: (h?.n ?? 0) + 1 }));
                choose('add');
              }}
              onHistory={seeHistory}
              onTakeBack={takeBack}
              onTerminal={setTerminal}
              onUpdateSkills={openBrainSettings}
            />
          </div>
        )}
        {/* Once made, Read and Add stay mounted, so the open page and a half-filled form survive a switch. */}
        {readOpened && (
          <div className="brain-view brain-view-read" hidden={view !== 'read'}>
            <BrainRead
              brainId={brain.id}
              brainName={brain.name}
              pages={pages}
              since={since}
              openRequest={openRequest}
              active={view === 'read'}
              jobs={brain.jobs}
              skillsReady={picturesReady(brain)}
              canWrite={writeReady(brain)}
              sharedWarning={sharedWarning(brain.sharing)}
              conflicts={conflicts.open}
              onSettle={(id) => openSettle(id, 'read')}
              onHome={() => {
                setSettle(null);
                choose('home');
              }}
              onAdd={() => {
                setSettle(null);
                choose('add');
              }}
            />
          </div>
        )}
        {view === 'sources' && (
          <div className="brain-view brain-view-sources">
            <BrainSources
              brain={brain}
              lessonPages={pages.rows.filter((r) => r.type === 'lesson').length}
              conflicts={conflicts.open.length}
              active
              initial={source}
              onAction={sourceAction}
              onRefreshAll={refreshAll}
              onTeamsShown={setTeamsShown}
            />
          </div>
        )}
        {(view === 'ontology' || ontologyOpened === brain.id) && (
          <div
            className="brain-view brain-view-ontology"
            hidden={view !== 'ontology'}
          >
            <BrainOntology
              key={brain.id}
              brainId={brain.id}
              jobs={brain.jobs}
              templatesVersion={brain.templatesVersion}
              map={ontologyMap.map}
              failed={ontologyMap.failed}
              onRetry={ontologyMap.reload}
              onChanged={ontologyChanged}
              onOpenPage={openPage}
              onUpdateSkills={openBrainSettings}
              page={ontologyPage}
            />
          </div>
        )}
        {(view === 'project' || projectOpened === brain.id) && (
          <div
            className="brain-view brain-view-project"
            hidden={view !== 'project'}
          >
            <BrainProject
              key={brain.id}
              brainId={brain.id}
              connectionId={brain.connectionId}
              agent={brain.options.agent}
              templatesVersion={brain.templatesVersion}
              onOpenPage={openPage}
              onUpdateSkills={openBrainSettings}
              onView={projectOffer.follow}
              jobs={brain.jobs}
              hidden={view !== 'project'}
              showRepoId={repoId}
              pageRows={pages.rows}
            />
          </div>
        )}
        {(view === 'ways' || waysOpened === brain.id) && (
          <div className="brain-view brain-view-ways" hidden={view !== 'ways'}>
            <BrainWays
              key={brain.id}
              brainId={brain.id}
              ways={ways}
              agent={brain.options.agent}
              shown={view === 'ways'}
              onUpdateSkills={openBrainSettings}
              onLook={() => choose('dreams')}
            />
          </div>
        )}
        {(dreamsShown || dreamsOpened === brain.id) && (
          <div className="brain-view brain-view-ways" hidden={!dreamsShown}>
            <BrainDreams
              key={brain.id}
              brainId={brain.id}
              project={dreamProject}
              lessons={lessons}
              ways={ways}
              shown={dreamsShown}
            />
          </div>
        )}
        <div className="brain-view brain-view-add" hidden={view !== 'add'}>
          {settle && (
            <SettleView
              brain={brain}
              conflicts={conflicts}
              rows={pages.rows}
              target={settle.target}
              onTarget={(target) => setSettle({ target })}
              onBack={() => setSettle(null)}
              onOpenPage={openPage}
            />
          )}
          {/* Add stays mounted under the Settle view, so its draft and drop state survive. */}
          <div className="brain-view-add-body" hidden={settle !== null}>
            <BrainAdd
              brain={brain}
              pages={pages}
              onTerminal={setTerminal}
              onOpenPage={openPage}
              focusChoose={focus === 'drop'}
              conflicts={conflicts}
              onSettle={(id, from) => openSettle(id, from)}
              onHistory={openHistory}
              onOntology={(page) => {
                trackBrain('ontology-from-health');
                setOntologyPage(page);
                setSettle(null);
                choose('ontology');
              }}
              ontology={ontologyStatus.status}
              onOntologyChanged={ontologyStatus.reload}
              scrubAsk={scrubAsk}
              handed={handed}
            />
          </div>
        </div>
        {terminal && (
          <div className="brain-terminal">
            <div className="brain-terminal-bar">
              <span className="small muted">{terminal.label}</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void closeTerminal(terminal.id)}
              >
                Close
              </button>
            </div>
            <TerminalView
              key={terminal.id}
              terminalId={terminal.id}
              taskId={brainTaskId(brain.id)}
              active
              resumes
              autoStart
            />
          </div>
        )}
      </div>
    </div>
  );
}
