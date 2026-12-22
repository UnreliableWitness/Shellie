import { useEffect, useRef, useState } from 'react';
import {
  projectReady,
  type BrainAgent,
  type BrainJob,
  type BrainPageRow,
} from '../../../../shared/brain';
import { isUnderWay } from '../../../../shared/projectFetch';
import type {
  ProjectView,
  ProjectViewRepository,
} from '../../../../shared/projectView';
import { ConfirmBar } from '../../ui/ConfirmBar';
import { Failed, Loading, Stale } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import { lastPart } from '../guide/TeamsParts';
import { draftOf } from './partDraft';
import { PartForm } from './PartForm';
import { ProjectForm } from './ProjectForm';
import { RepositoryFetch } from './RepositoryFetch';
import { RepositorySettingsSection } from './RepositorySettingsSection';
import { KeptLocalFiles } from './KeptLocalFiles';
import { UseAnotherFolder } from './UseAnotherFolder';
import { ComputerTodos } from './ComputerTodos';
import { firstChoice, keptChoice } from './partChoice';
import { PartDetail, pagesAbout } from './PartDetail';
import { flagOf, flagWords } from './partFlag';
import { linksOf, type Link } from './partLinks';
import { mapOrder, PartMap, type MapPart } from './PartMap';
import { ROLE_PHRASE } from './partWords';
import { botsWaiting, ProjectGoodToKnow } from './ProjectGoodToKnow';
import { useProjectReport } from './useProjectReport';
import { fetchingCount } from './useProjectFetches';
import { useStore } from '../../../store';
import { isLeftOut } from './leftOut';
import { repositoryNames } from './repositoryNames';
import { SuggestButton, SuggestPass } from './SuggestPass';
import { notInBrain, SuggestionQuestions } from './SuggestionQuestions';
import {
  FIRST_TIME,
  PROJECT,
  targetsOf,
  useProjectEditor,
} from './useProjectEditor';
import { isFirstTime, ProjectFirstTime } from './ProjectFirstTime';

/**
 * The brain's Project screen. On top, what is left to set up on this computer (`ComputerTodos`). Then the map of the
 * project's parts in three columns (`PartMap`), each part a repository page: in the brain, found on this computer
 * ("Found on this computer", added with Add to the brain) or one whose page does not fit its form. Beside the map the
 * chosen part (`PartDetail`): read first, Change opens its form (`PartForm`) in the same place, and an unsaved form
 * is kept when another part is chosen. Shellie's suggestions are asked as yes/no questions, never laid in unasked. Under the map, "Good to know": work items, accounts and bots, whose form opens beside it.
 * Shellie's own code writes the pages; a part's commands run on a computer only once a person accepted them there.
 */
export function BrainProject({
  brainId,
  templatesVersion,
  onOpenPage,
  onUpdateSkills,
  onView,
  jobs = [],
  connectionId = null,
  agent = 'claude',
  hidden = false,
  showRepoId,
  part,
  pageRows,
}: {
  brainId: string;
  /** The agent the brain's jobs run on: the line before the pass says when it cannot run here. */
  agent?: BrainAgent;
  /** The brain's connection: its project's repositories are fetched through it. Null: Fetch is not offered. */
  connectionId?: string | null;
  templatesVersion: number;
  onOpenPage: (path: string) => void;
  onUpdateSkills: () => void;
  /** Each view read, so the header's offer follows it (after a save too) without a read of its own. */
  onView?: (view: ProjectView) => void;
  /** The brain's jobs: a pass that works out how the repositories relate shows as under way. */
  jobs?: BrainJob[];
  /**
   * The view is kept mounted but not shown (another view of the brain is open): the suggestions are read once when it
   * shows again, and the cards keep what they showed; the view itself is still read, for the header's offer.
   */
  hidden?: boolean;
  /** The repository (Settings › Repository) chosen and brought into view once, when the view opens. */
  showRepoId?: string;
  /** The part (its page path) chosen when it is there: Home's "See how it fits in". */
  part?: string;
  /** The brain's pages, when the screen has them: the chosen part lists the pages about it. */
  pageRows?: BrainPageRow[];
}) {
  const ready = projectReady({ templatesVersion });
  const editor = useProjectEditor({
    brainId,
    connectionId,
    ready,
    hidden,
    jobs,
    onView,
  });
  const {
    view,
    failed,
    reload,
    at,
    edits,
    projectEdit,
    busy,
    problems,
    notes,
    leftOut,
    fetches,
    shownOnce,
    relate,
    leave,
    loadAgainFor,
  } = editor;
  const [showLeftOut, setShowLeftOut] = useState(false);
  // "Add only the project, or set it up part by part": the every-day screen for this brain, in memory until the screen
  // is mounted again. A save that succeeds ends the first time by itself (something is in the brain then); a refused
  // one keeps the every-day screen and the form that holds the edit.
  const [everyDayFor, setEveryDayFor] = useState<string | null>(null);
  const repos = useStore((s) => s.repos);
  const tasks = useStore((s) => s.tasks);
  const go = useStore((s) => s.go);
  const { report } = useProjectReport(shownOnce ? connectionId : null, brainId);
  // The part chosen (its page path); null until the map has parts. What shows beside the map: that part, or the
  // project's form (Change these).
  const [chosen, setChosen] = useState<string | null>(part ?? null);
  const [pane, setPane] = useState<'part' | 'project'>('part');
  // The parts chosen once: their detail stays mounted, hidden, so what it holds is kept.
  const [visited, setVisited] = useState<ReadonlySet<string>>(new Set());
  // The parts whose form was opened with Change.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const order = useRef<string[]>([]);
  // Add a part or Start a task asked while something is not saved: where its question shows, its words and the way
  // out. Leave goes; Stay keeps everything as it is.
  const [leaving, setLeaving] = useState<{
    at: string;
    text: string;
    go: () => void;
  } | null>(null);
  useEffect(() => {
    if (part) {
      setChosen(part);
      setPane('part');
    }
  }, [part]);

  const names = view ? repositoryNames(view.repositories) : new Map();
  const repositories = (view?.repositories ?? []).map((r) => ({
    ...r,
    name: names.get(r.path) ?? r.name,
  }));
  const original = new Map(view?.repositories.map((r) => [r.path, r]) ?? []);
  // Proposed repositories left out fold away; a page in the brain left out here stays, with Download after all.
  const onMap = repositories.filter(
    (r) => !(r.state === 'proposed' && isLeftOut(r, leftOut) && !showLeftOut),
  );
  const flagOfPart = (r: ProjectViewRepository) => {
    const questions = editor.questionsFor(r).length;
    const fetch = r.identity ? fetches[r.identity] : undefined;
    const flag = flagOf({
      broken: r.state === 'broken' || r.problems.length > 0,
      unsaved: !!edits[r.path],
      downloading: !!fetch && isUnderWay(fetch),
      // Left out here is the person's choice, not something missing.
      missing:
        r.state === 'there' && r.here === 'not-here' && !isLeftOut(r, leftOut),
      questions: questions > 0,
      leftOut: isLeftOut(r, leftOut),
      found: r.state === 'proposed',
    });
    return flag && flagWords(flag, questions);
  };
  const mapParts: MapPart[] = onMap.map((r) => ({
    path: r.path,
    name: r.name,
    line:
      r.summary.trim() ||
      (r.facts?.role ? ROLE_PHRASE[r.facts.role].we : '') ||
      'Nothing written down yet.',
    role: r.facts?.role ?? null,
    flag: flagOfPart(r),
  }));
  const shownRaw = onMap.map((r) => original.get(r.path)!);
  const links: Link[] = onMap.flatMap((r) => linksOf(shownRaw, r.path).outs);
  const now = mapOrder(mapParts, links);
  const asked =
    part ??
    (showRepoId
      ? repositories.find((r) => r.repoId === showRepoId)?.path
      : undefined);
  const flagged = new Set(mapParts.filter((p) => p.flag).map((p) => p.path));
  const choice = !view
    ? chosen
    : chosen && now.includes(chosen)
      ? chosen
      : chosen && order.current.includes(chosen)
        ? keptChoice(chosen, order.current, now)
        : firstChoice(now, flagged, chosen ?? asked);
  if (view && choice !== chosen) setChosen(choice);
  if (choice && !visited.has(choice)) setVisited((v) => new Set(v).add(choice));
  useEffect(() => {
    if (view) order.current = now;
  });

  // Opened for one repository (Settings › Repository): its part, once.
  const root = useRef<HTMLDivElement>(null);
  // The project's form closed with its Close or Cancel: the focus goes back to Change these.
  const backToChangeThese = useRef(false);
  useEffect(() => {
    if (!backToChangeThese.current || pane !== 'part') return;
    backToChangeThese.current = false;
    root.current
      ?.querySelector<HTMLElement>('button[data-change-these]')
      ?.focus();
  });
  const cardShown = useRef(false);
  useEffect(() => {
    if (!view || !showRepoId || cardShown.current) return;
    const card = [
      ...(root.current?.querySelectorAll<HTMLElement>('[data-repo-id]') ?? []),
    ].find((c) => c.dataset.repoId === showRepoId);
    if (!card) return;
    cardShown.current = true;
    card.scrollIntoView?.({ block: 'start' });
  }, [view, showRepoId]);

  if (!ready || view?.ready === false)
    return (
      <div className="brain-project-empty">
        <p>This brain’s skills are older than this view needs.</p>
        <p className="muted small">
          Update skills brings the project and repository pages that ship with
          Shellie.
        </p>
        <button type="button" className="btn" onClick={onUpdateSkills}>
          Update skills
        </button>
      </div>
    );
  if (!view)
    return failed ? (
      <Failed what="The project could not be read." onRetry={reload} />
    ) : (
      <Loading />
    );

  const addPart = () => {
    trackBrain('project-add-part');
    go({
      kind: 'add-repo',
      from: 'settings',
      ...(connectionId ? { connectionId } : {}),
      returnTo: { kind: 'brain', brainId, focus: 'project' },
    });
  };
  /** What is not saved, as the question before leaving says it; null when nothing is. */
  const unsavedWords = (firstTimeChanged = false): string | null => {
    const parts = Object.keys(edits);
    const count = parts.length + (projectEdit ? 1 : 0);
    if (firstTimeChanged || count > 1)
      return 'Your changes are not saved. Leave them?';
    if (count === 0) return null;
    const who =
      parts.length === 1
        ? (repositories.find((r) => r.path === parts[0])?.name ?? parts[0])
        : (view.project.facts?.name ?? 'The project');
    return `${who} has a change that is not saved. Leave it?`;
  };
  /** Runs `then` at once, or asks first (under the button at `at`) when something is not saved. */
  const leaveThen = (
    at: string,
    then: () => void,
    firstTimeChanged = false,
  ) => {
    const text = unsavedWords(firstTimeChanged);
    if (!text) then();
    else setLeaving({ at, text, go: then });
  };
  const askAt = (at: string) =>
    leaving?.at === at && (
      <ConfirmBar
        message={leaving.text}
        confirmLabel="Leave"
        cancelLabel="Stay"
        onConfirm={() => {
          setLeaving(null);
          leaving.go();
        }}
        onCancel={() => setLeaving(null)}
      />
    );

  // Nothing of the project in the brain yet: what Shellie found, ticked, and one save for all of it.
  if (isFirstTime(view) && everyDayFor !== brainId)
    return (
      <div className="brain-project" ref={root}>
        {failed && <Stale what="the project" at={at} onRetry={reload} />}
        <ComputerTodos
          connectionId={shownOnce ? connectionId : null}
          brainId={brainId}
          fetches={fetches}
          onLeaveOut={(id) => editor.leaveById(id, true)}
        />
        <ProjectFirstTime
          view={view}
          repositories={repositories}
          leftOut={leftOut}
          busy={busy !== null}
          error={problems[FIRST_TIME] ?? null}
          onSave={editor.saveAll}
          onAddRepository={(changed) => leaveThen('add', addPart, changed)}
          addAsk={askAt('add')}
          onPartByPart={() => {
            trackBrain('project-first-time-skip');
            setEveryDayFor(brainId);
          }}
        />
      </div>
    );

  const open = (path: string) => {
    trackBrain('project-open-page');
    onOpenPage(path);
  };
  const targets = targetsOf(view);
  const failure = relate.failure;
  const project = view.project;
  // A relation can name only a repository whose page Shellie reads.
  const inBrain = repositories.filter((r) => r.state === 'there');
  const outHere = repositories.filter(
    (r) => r.state === 'proposed' && isLeftOut(r, leftOut),
  );
  const nameOf = (path: string) =>
    repositories.find((r) => r.path === path)?.name ?? path;
  const pick = (path: string) => {
    setChosen(path);
    setPane('part');
  };

  /**
   * A part's download, for a page that fits its form: Download when it is not here; "Let Shellie keep it" for the
   * person's own repository with no open task (main checks again, and refuses a folder that is Shellie's already).
   */
  const fetchFor = (
    r: ProjectViewRepository,
    name: string,
    leftOutHere: boolean,
  ) => {
    const identity = r.identity;
    if (!connectionId || r.state !== 'there' || !identity) return undefined;
    const own = r.repoId ? repos.find((x) => x.id === r.repoId) : undefined;
    const openTask = tasks.some(
      (t) => t.repoId === own?.id && t.status !== 'done',
    );
    const keepable = !!own && !own.managed && !own.removing && !openTask;
    return (
      <RepositoryFetch
        name={name}
        download
        identity={identity}
        connectionId={connectionId}
        state={fetches[identity]}
        notHere={r.here === 'not-here'}
        keepRepoId={keepable ? own.id : undefined}
        kept={
          own?.keptFrom ? { repoId: own.id, folder: own.keptFrom } : undefined
        }
        leftOut={leftOutHere}
        onLeaveOut={(out) => leave(r, out)}
        keepHeld={
          own && !own.managed && !own.removing && openTask
            ? 'This part is in a folder of your own. Shellie can keep its own copy once its open task is finished.'
            : undefined
        }
      />
    );
  };

  /** What Shellie's suggestions leave unasked about a part: whether it was read, and parts not in the brain yet. */
  const unasked = (raw: ProjectViewRepository) => {
    const s = relate.suggestionOf(raw);
    return {
      notRead: !!s && !s.read,
      notInBrain: s
        ? notInBrain(s, targets, (id) => {
            const o = repositories.find((x) => x.identity === id);
            return o ? o.name : null;
          })
        : [],
    };
  };

  /** The form of a part, in the place of its detail while the person changes it. */
  const formFor = (r: (typeof repositories)[number], close?: () => void) => {
    const raw = original.get(r.path)!;
    const edit = edits[r.path];
    const draft = edit?.draft ?? draftOf(r);
    if (!draft) return null;
    return (
      <PartForm
        part={r}
        draft={draft}
        edited={!!edit}
        others={inBrain
          .filter((o) => o.path !== r.path)
          .map((o) => ({ name: o.name, path: o.path }))}
        hiddenOthers={repositories.some(
          (o) => o.path !== r.path && o.state === 'proposed',
        )}
        nameOf={nameOf}
        busy={busy !== null}
        error={problems[r.path] ?? null}
        note={notes[r.path] ?? null}
        questions={editor.questionsFor(raw)}
        {...unasked(raw)}
        onAnswer={(q, yes) => editor.answer(raw, q, yes)}
        onNoToAll={() => editor.noToAll(raw)}
        onEdit={(next) => editor.editPart(raw, next)}
        onUndo={() => editor.undoPart(r.path)}
        onSave={() => editor.savePart(raw, r.name)}
        onClose={close}
        leftOut={r.state === 'proposed' ? isLeftOut(r, leftOut) : undefined}
        onLeaveOut={(o) => leave(raw, o)}
        onOpenPage={() => open(r.path)}
        onLoadAgain={loadAgainFor(r.path)}
      />
    );
  };

  const detailFor = (r: (typeof repositories)[number]) => {
    const raw = original.get(r.path)!;
    const fits = r.state !== 'broken' && !!r.facts;
    const editing =
      fits && (opened.has(r.path) || !!edits[r.path] || r.state === 'proposed');
    const here = !!r.repoId && r.here !== 'not-here';
    // Any part of the project that is on this computer: New task takes any repository.
    const startable = r.state === 'there' && here && !!r.repoId;
    const asks = editor.questionsFor(raw).length;
    const flag = flagOfPart(raw);
    return (
      <PartDetail
        key={r.path}
        part={r}
        chosen={pane === 'part' && r.path === choice}
        // The questions box under it shows the questions: their count is not said twice.
        flag={
          fits && !editing && asks > 0 && flag === flagWords('questions', asks)
            ? null
            : flag
        }
        form={editing ? (close) => formFor(r, close) : null}
        questions={
          fits && !editing
            ? (openForm) => {
                const qs = editor.questionsFor(raw);
                return (
                  <SuggestionQuestions
                    questions={qs}
                    busy={busy !== null}
                    {...unasked(raw)}
                    onAnswer={(q, yes) => {
                      if (yes) {
                        // Opened as Change opens it: a save keeps it open.
                        openForm();
                        setOpened((o) => new Set(o).add(r.path));
                      }
                      editor.answer(raw, q, yes);
                    }}
                    onNoToAll={() => editor.noToAll(raw)}
                  />
                );
              }
            : undefined
        }
        onClose={
          editing && r.state !== 'proposed'
            ? () =>
                setOpened((o) => {
                  const next = new Set(o);
                  next.delete(r.path);
                  return next;
                })
            : undefined
        }
        links={linksOf(shownRaw, r.path)}
        nameOf={nameOf}
        pages={pageRows && pagesAbout(pageRows, r.path)}
        actions={
          <>
            {fetchFor(raw, r.name, isLeftOut(r, leftOut))}
            {r.repoId && here && (
              <>
                <UseAnotherFolder repoId={r.repoId} name={r.name} />
                <KeptLocalFiles
                  repoId={r.repoId}
                  name={r.name}
                  hidden={hidden}
                />
              </>
            )}
            {!editing && r.state === 'proposed' && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => leave(raw, !isLeftOut(r, leftOut))}
              >
                {isLeftOut(r, leftOut) ? 'Propose again' : 'Leave out'}
              </button>
            )}
          </>
        }
        settings={
          connectionId && r.state === 'there' && r.repoId && here ? (
            <RepositorySettingsSection
              connectionId={connectionId}
              brainId={brainId}
              repoId={r.repoId}
              name={r.name}
              hidden={hidden}
            />
          ) : undefined
        }
        onChange={
          fits ? () => setOpened((o) => new Set(o).add(r.path)) : undefined
        }
        onPick={pick}
        onOpenPage={open}
        onOpenOwnPage={() => open(r.path)}
        onStartTask={
          startable
            ? () =>
                leaveThen(`start:${r.path}`, () => {
                  trackBrain('project-start-task');
                  go({
                    kind: 'new-task',
                    repoId: r.repoId,
                    ...(connectionId ? { connectionId } : {}),
                  });
                })
            : undefined
        }
        startAsk={askAt(`start:${r.path}`)}
      />
    );
  };

  const count = mapParts.length;
  const projectName = project.facts?.name ?? 'this project';

  return (
    <div className="brain-project" ref={root}>
      {failed && <Stale what="the project" at={at} onRetry={reload} />}
      <ComputerTodos
        connectionId={shownOnce ? connectionId : null}
        brainId={brainId}
        fetches={fetches}
        onLeaveOut={(id) => editor.leaveById(id, true)}
      />

      <div className="brain-project-head">
        <div className="brain-project-head-words">
          <h2>What {projectName} is made of</h2>
          <p className="muted">
            {count === 0
              ? ''
              : count === 1
                ? '1 part. '
                : `${count} parts that work together. `}
            Each part is a repository: a folder of code with its own history.
            {count > 0 && ' Click one to see what it does.'}
          </p>
        </div>
        <div className="actions actions-start">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => leaveThen('add', addPart)}
          >
            Add a part
          </button>
          {repositories.some((r) => r.facts) && (
            <SuggestButton
              running={relate.running}
              asking={relate.asking}
              onAsk={relate.ask}
            />
          )}
        </div>
      </div>
      {askAt('add')}

      {fetchingCount(fetches) > 0 && (
        <p className="brain-project-note muted small" role="status">
          {fetchingCount(fetches) === 1
            ? 'Downloading 1 part'
            : `Downloading ${fetchingCount(fetches)} parts`}
        </p>
      )}

      {repositories.some((r) => r.facts) && (
        <SuggestPass
          status={relate.status}
          running={relate.running}
          error={
            relate.error ??
            (failure && 'refusal' in failure ? failure.refusal : null)
          }
          failed={
            !relate.error && failure && 'job' in failure ? failure.job : null
          }
          agent={agent}
          connectionId={connectionId}
          // Only parts on the map: a part left out has no card to choose.
          waiting={relate.waiting.filter((w) =>
            onMap.some((m) => m.path === w.path),
          )}
          // The focus goes to the part's card on the map, which scrolls into view.
          onPick={(path) => {
            pick(path);
            const card = root.current?.querySelector<HTMLElement>(
              `.part-map [data-path="${CSS.escape(path)}"]`,
            );
            card?.focus();
            card?.scrollIntoView?.({ block: 'nearest' });
          }}
          onDismissAll={() => relate.dismiss('all')}
        />
      )}

      <div className="brain-project-split">
        <section
          className="brain-project-map"
          aria-label="How the parts fit together"
        >
          {repositories.length === 0 && view.notProposed.length === 0 && (
            <p className="muted small">
              No parts yet. Add a part and Shellie proposes it here.
            </p>
          )}
          {count > 0 && (
            <PartMap
              parts={mapParts}
              links={links}
              chosen={pane === 'part' ? choice : null}
              onPick={pick}
            />
          )}
          {outHere.length > 0 && (
            <p className="brain-project-note muted small">
              {outHere.length === 1
                ? '1 part left out.'
                : `${outHere.length} parts left out.`}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-expanded={showLeftOut}
                onClick={() => setShowLeftOut((v) => !v)}
              >
                {showLeftOut ? 'Hide' : 'Show'}
              </button>
            </p>
          )}
        </section>
        <div className="brain-project-chosen">
          {repositories
            .filter(
              (r) =>
                visited.has(r.path) && onMap.some((m) => m.path === r.path),
            )
            .map(detailFor)}
          {pane === 'project' && (
            <div className="part-detail">
              <ProjectForm
                project={project}
                bots={view.bots}
                draft={projectEdit?.draft ?? project.facts}
                edited={!!projectEdit}
                busy={busy !== null}
                note={notes[PROJECT] ?? null}
                error={problems[PROJECT] ?? null}
                onEdit={editor.editProject}
                onUndo={editor.undoProject}
                onSave={editor.saveProject}
                onOpenPage={() => open(project.path)}
                onLoadAgain={loadAgainFor(PROJECT)}
                onClose={() => {
                  backToChangeThese.current = true;
                  setPane('part');
                }}
              />
            </div>
          )}
        </div>
      </div>

      <ProjectGoodToKnow
        project={project}
        bots={view.bots}
        edited={!!projectEdit}
        connectionId={connectionId}
        botsWait={botsWaiting(report?.lines)}
        onChange={() => setPane('project')}
      />

      {view.notProposed.length > 0 && (
        <section className="brain-project-card" aria-label="Not proposed">
          <h3>Not proposed</h3>
          <p className="muted small">
            These folders of the project could not be proposed.
          </p>
          <ul className="brain-project-not small">
            {view.notProposed.map((n) => (
              <li key={n.folder}>
                <span>{lastPart(n.folder)}</span>
                <span className="muted">{n.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
