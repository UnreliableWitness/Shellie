import type { Notice, NoticeGo } from '../shared/types';
import { AGENTS_SECTION } from '../shared/setup';
import { firstAgentAdded } from './components/agents/firstAgentAdded';
import { addsFromList } from './components/setup/useSetupFix';
import { useEffect } from 'react';
import { api } from './api';
import { areaOf } from './area';
import { setLook } from './look';
import { CommandPalette } from './components/CommandPalette';
import { Notices } from './components/Notices';
import { PlaceCommands } from './components/PlaceCommands';
import { TaskNav } from './components/TaskNav';
import { invalidateRepoConfig } from './hooks/useRepoConfig';
import { useAttention } from './hooks/useAttention';
import { useTimeFocus } from './hooks/useTimeFocus';
import { useShortcuts } from './hooks/useShortcuts';
import { NeedsProvider } from './home/useNeeds';
import { dreamAskEnded } from './dreamAskEnded';
import { dropSignInElsewhere } from './openAddProject';
import { followJoins } from './components/brain/join/joinRun';
import { useReadingFeed } from './hooks/useReadingFeed';
import { useAskThreads } from './hooks/useAskThreads';
import { GetStartedScreen } from './screens/GetStartedScreen';
import { Failed } from './components/ui/LoadState';
import { HomeScreen } from './screens/HomeScreen';
import { type Pages, usePages } from './pagesLoader';
import { useStore } from './store';
import { hasTerminals } from './taskList';
import { useWorkItemTypes } from './workItemTypes';

function Page({ pages, failed }: { pages: Pages | null; failed: boolean }) {
  const screen = useStore((s) => s.screen);
  if (screen.kind === 'home') return <HomeScreen />;
  if (screen.kind === 'get-started') return <GetStartedScreen />;
  // Only in the moment after the launch, before their chunk is there.
  if (!pages)
    return failed ? (
      <Failed
        what="Shellie could not load this page."
        onRetry={() => window.location.reload()}
      />
    ) : null;
  switch (screen.kind) {
    case 'brain-new':
      return (
        <pages.BrainNewScreen
          key={`${screen.from}/${screen.way ?? ''}/${screen.connectionId ?? ''}`}
          from={screen.from}
          way={screen.way}
          connectionId={screen.connectionId}
        />
      );
    case 'first-task':
      return <pages.FirstTaskScreen connectionId={screen.connectionId} />;
    case 'agents':
      return <pages.AgentsScreen />;
    case 'computer':
      return <pages.ComputerScreen />;
    case 'dreams':
      return <pages.DreamsScreen />;
    case 'dream':
      return (
        <pages.DreamScreen
          key={screen.repoId}
          repoId={screen.repoId}
          proposalId={screen.proposalId}
        />
      );
    case 'dream-setup':
      return <pages.DreamSetupScreen />;
    case 'bots':
      return <pages.BotsScreen />;
    case 'bot':
      return (
        <pages.BotScreen
          key={screen.botId}
          botId={screen.botId}
          tab={screen.tab}
        />
      );
    case 'bot-edit':
      return (
        <pages.BotEditScreen
          key={`${screen.botId}:${screen.at ?? ''}`}
          botId={screen.botId}
          at={screen.at}
        />
      );
    case 'bot-run':
      return (
        <pages.BotRunScreen
          key={`${screen.runId ?? ''}:${screen.repo ?? ''}#${screen.itemId ?? ''}`}
          runId={screen.runId}
          itemId={screen.itemId}
          repo={screen.repo}
        />
      );
    case 'bot-try':
      return (
        <pages.BotTryScreen
          key={`${screen.botId}:${screen.draft ? 'draft' : 'page'}`}
          botId={screen.botId}
          itemId={screen.itemId}
          repo={screen.repo}
          draft={screen.draft}
        />
      );
    case 'bot-team':
      return <pages.BotTeamWeekScreen />;
    case 'sprint':
      return <pages.SprintScreen />;
    case 'live':
      return <pages.LiveScreen />;
    case 'week':
      return <pages.WeekScreen />;
    case 'cost':
      return <pages.CostScreen tab={screen.tab} at={screen.at} />;
    case 'project':
      return <pages.ProjectScreen stage={screen.stage} />;
    case 'brain':
      return (
        <pages.BrainScreen
          key={`${screen.brainId}:${screen.focus ?? ''}:${screen.source ?? ''}`}
          brainId={screen.brainId}
          focus={screen.focus}
          source={screen.source}
          repoId={screen.repoId}
          share={screen.share}
          open={screen.open}
        />
      );
    case 'brain-join':
      return (
        <pages.BrainJoinScreen
          link={screen.link}
          folder={screen.folder}
          way={screen.way}
          via={screen.via}
          from={screen.from}
          back={screen.back}
        />
      );
    case 'task':
      return <pages.TaskScreen />;
    case 'new-task':
      return (
        <pages.NewTaskScreen
          key={`${screen.connectionId ?? ''}:${screen.repoId ?? ''}:${screen.workItem?.id ?? ''}:${screen.dream?.id ?? ''}:${screen.search ?? ''}:${screen.blank ?? ''}`}
          initial={screen}
        />
      );
    case 'setup':
      return <pages.SetupScreen taskId={screen.taskId} />;
    case 'finish':
      return <pages.FinishScreen key={screen.taskId} taskId={screen.taskId} />;
    case 'task-item':
      return (
        <pages.TaskItemScreen key={screen.taskId} taskId={screen.taskId} />
      );
    case 'add-repo':
      return (
        <pages.AddRepoScreen key={screen.folder ?? ''} folder={screen.folder} />
      );
    case 'connect':
      return <pages.ConnectScreen key={screen.connectionId ?? ''} />;
    case 'add-project':
      return <pages.AddProjectScreen />;
    case 'settings':
      return <pages.SettingsScreen />;
    case 'secrets':
      return (
        <pages.SecretsScreen key={screen.repoId ?? ''} repoId={screen.repoId} />
      );
    case 'secrets-import':
      return (
        <pages.SecretsImportScreen key={screen.repoId} repoId={screen.repoId} />
      );
  }
}

/**
 * The nav and the current page; Focus hides the nav for a ready task. There is no header bar: a task's tab row is
 * the window's title bar, and a page gets an empty strip where the window controls need one (shell.css).
 */
export function Shell() {
  const inFocus = useStore(
    (s) =>
      s.focus &&
      s.screen.kind === 'task' &&
      s.tasks.find((t) => t.id === s.selectedTaskId)?.status === 'ready',
  );
  const navCollapsed = useStore((s) => s.navCollapsed);
  // A task with terminals shows its tab row at the top; every other page has nothing there.
  const taskBar = useStore((s) => {
    const task =
      s.screen.kind === 'task' &&
      s.tasks.find((t) => t.id === s.selectedTaskId);
    return !!task && hasTerminals(task);
  });
  // Every page but the two the app opens on comes in a chunk of its own, just after the first paint.
  const { pages, failed } = usePages(
    useStore(
      (s) => s.screen.kind !== 'home' && s.screen.kind !== 'get-started',
    ),
  );
  useShortcuts();
  const area = useStore((s) => areaOf(s.screen.kind));
  return (
    <div className={inFocus ? 'app in-focus' : 'app'}>
      <NeedsProvider>
        <div className="shell" data-area={area ?? undefined}>
          {(!inFocus || navCollapsed) && <TaskNav />}
          <main className="content">
            {!taskBar && <div className="titlestrip" />}
            <Page pages={pages} failed={failed} />
            {pages && <pages.TaskTerminals />}
          </main>
        </div>
      </NeedsProvider>
      <Notices />
      <CommandPalette />
      {/* The nav offers the palette its places; without the nav this does. */}
      {inFocus && !navCollapsed && <PlaceCommands />}
    </div>
  );
}

/**
 * A notice from main's target as its button. What main reports this way also stands on the page it leads to (the
 * setup page, the Done page, Settings), so the notice leaves by itself instead of staying over a page's buttons.
 */
function noticeAction(go: NoticeGo | undefined): Notice['action'] {
  if (!go) return undefined;
  const st = () => useStore.getState();
  switch (go.kind) {
    case 'setup':
      return {
        label: 'Open setup',
        fades: true,
        key: `setup:${go.taskId}`,
        run: () => st().go({ kind: 'setup', taskId: go.taskId }),
      };
    case 'task':
      return {
        label: 'Open the task',
        fades: true,
        key: `task:${go.taskId}`,
        run: () => st().openTask(go.taskId),
      };
    case 'settings':
      return {
        label: 'Open Settings',
        fades: true,
        run: () =>
          st().go(
            go.section
              ? { kind: 'settings', section: go.section }
              : { kind: 'settings' },
          ),
      };
  }
}

export function App() {
  const load = useStore((s) => s.load);
  const setTasks = useStore((s) => s.setTasks);
  const setBotWork = useStore((s) => s.setBotWork);
  const setOnItems = useStore((s) => s.setOnItems);
  const setRepos = useStore((s) => s.setRepos);
  const setConnections = useStore((s) => s.setConnections);
  const notify = useStore((s) => s.notify);
  const go = useStore((s) => s.go);
  const look = useStore((s) => s.settings?.look);
  useEffect(() => {
    if (look) setLook(look);
  }, [look]);
  useTimeFocus();
  useAttention();
  useReadingFeed();
  useAskThreads();
  useEffect(followJoins, []);
  useEffect(dropSignInElsewhere, []);

  useEffect(() => {
    void load().catch((e: Error) => notify('error', e.message));
    const offs = [
      api().on('tasks:changed', setTasks),
      api().on('bot:work', setBotWork),
      api().on('bot:onItems', setOnItems),
      api().on('repos:changed', (repos) => {
        invalidateRepoConfig();
        setRepos(repos);
      }),
      api().on('connections:changed', (connections) => {
        const types = useWorkItemTypes.getState();
        types.prune(connections.map((c) => c.id));
        // Back to ok, or a new token saved (main sets 'unknown'): load the types again at once.
        const before = useStore.getState().connections;
        for (const c of connections) {
          const was = before.find((b) => b.id === c.id)?.status;
          if (was !== c.status && (c.status === 'ok' || c.status === 'unknown'))
            types.forget(c.id);
        }
        setConnections(connections);
      }),
      api().on('notice', (n) => {
        if (
          n.go?.kind === 'settings' &&
          n.go.section === AGENTS_SECTION &&
          addsFromList()
        )
          return;
        notify(n.level, n.message, noticeAction(n.go));
      }),
      api().on('setup:fixState', (st) => void firstAgentAdded(st)),
      api().on('ask:progress', ({ key, ...p }) =>
        useStore.getState().setAskProgress(key, p),
      ),
      api().on('ask:ended', (e) => dreamAskEnded(e)),
    ];
    // Back in front: a thread that was on screen all along is seen.
    const onFocus = () => useStore.getState().windowFocused();
    window.addEventListener('focus', onFocus);
    offs.push(() => window.removeEventListener('focus', onFocus));
    return () => offs.forEach((off) => off());
  }, [
    load,
    setTasks,
    setBotWork,
    setOnItems,
    setRepos,
    setConnections,
    notify,
  ]);

  // A shellie://join link: live from main, or the one that arrived before this window listened (a cold start).
  useEffect(() => {
    const off = api().on('brain:openJoin', ({ link }) =>
      go({ kind: 'brain-join', link }),
    );
    api()
      .invoke('brain:pendingJoin')
      .then(
        (link) => link && go({ kind: 'brain-join', link }),
        () => undefined,
      );
    return off;
  }, [go]);

  return <Shell />;
}
