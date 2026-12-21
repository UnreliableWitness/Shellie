import type { Notice, NoticeGo } from '../shared/types';
import { useEffect } from 'react';
import { api } from './api';
import { CommandPalette } from './components/CommandPalette';
import { Notices } from './components/Notices';
import { PlaceCommands } from './components/PlaceCommands';
import { TaskNav } from './components/TaskNav';
import { invalidateRepoConfig } from './hooks/useRepoConfig';
import { useAttention } from './hooks/useAttention';
import { useTimeFocus } from './hooks/useTimeFocus';
import { useShortcuts } from './hooks/useShortcuts';
import { AddRepoScreen } from './screens/AddRepoScreen';
import { AgentsScreen } from './screens/AgentsScreen';
import { dreamAskEnded } from './dreamAskEnded';
import { DreamScreen } from './screens/DreamScreen';
import { DreamsScreen } from './screens/DreamsScreen';
import { DreamSetupScreen } from './screens/DreamSetupScreen';
import { BrainNewScreen } from './screens/BrainNewScreen';
import { followJoins } from './components/brain/join/joinRun';
import { BrainJoinScreen } from './screens/BrainJoinScreen';
import { BrainScreen } from './screens/BrainScreen';
import { useReadingFeed } from './hooks/useReadingFeed';
import { useAskThreads } from './hooks/useAskThreads';
import { ConnectScreen } from './screens/ConnectScreen';
import { FinishScreen } from './screens/FinishScreen';
import { GetStartedScreen } from './screens/GetStartedScreen';
import { NewTaskScreen } from './screens/NewTaskScreen';
import { SecretsImportScreen } from './screens/SecretsImportScreen';
import { SecretsScreen } from './screens/SecretsScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { BotRunScreen } from './screens/BotRunScreen';
import { BotMakeScreen } from './screens/BotMakeScreen';
import { BotScreen } from './screens/BotScreen';
import { NEW_BOT } from '../shared/bots';
import { BotSetupScreen } from './screens/BotSetupScreen';
import { BotTeamWeekScreen } from './screens/BotTeamWeekScreen';
import { BotsScreen } from './screens/BotsScreen';
import { BotTryScreen } from './screens/BotTryScreen';
import { ComputerScreen } from './screens/ComputerScreen';
import { HomeScreen } from './screens/HomeScreen';
import { ProjectScreen } from './screens/ProjectScreen';
import { SetupScreen } from './screens/SetupScreen';
import { SprintScreen } from './screens/SprintScreen';
import { hasTerminals, TaskScreen, TaskTerminals } from './screens/TaskScreen';
import { WeekScreen } from './screens/WeekScreen';
import { CostScreen } from './screens/CostScreen';
import { useStore } from './store';
import { useWorkItemTypes } from './workItemTypes';

function Page() {
  const screen = useStore((s) => s.screen);
  switch (screen.kind) {
    case 'home':
      return <HomeScreen />;
    case 'brain-new':
      return (
        <BrainNewScreen
          key={`${screen.way ?? ''}/${screen.connectionId ?? ''}`}
          way={screen.way}
          connectionId={screen.connectionId}
        />
      );
    case 'get-started':
      return <GetStartedScreen />;
    case 'agents':
      return <AgentsScreen />;
    case 'computer':
      return <ComputerScreen />;
    case 'dreams':
      return <DreamsScreen />;
    case 'dream':
      return (
        <DreamScreen
          key={screen.repoId}
          repoId={screen.repoId}
          proposalId={screen.proposalId}
        />
      );
    case 'dream-setup':
      return <DreamSetupScreen />;
    case 'bots':
      return <BotsScreen />;
    case 'bot':
      return screen.botId === NEW_BOT ? (
        <BotMakeScreen />
      ) : (
        <BotScreen key={screen.botId} botId={screen.botId} />
      );
    case 'bot-run':
      return (
        <BotRunScreen
          key={`${screen.runId ?? ''}:${screen.repo ?? ''}#${screen.itemId ?? ''}`}
          runId={screen.runId}
          itemId={screen.itemId}
          repo={screen.repo}
        />
      );
    case 'bot-try':
      return (
        <BotTryScreen
          key={`${screen.botId}:${screen.draft ? 'draft' : 'page'}`}
          botId={screen.botId}
          itemId={screen.itemId}
          draft={screen.draft}
        />
      );
    case 'bot-setup':
      return <BotSetupScreen />;
    case 'bot-team':
      return <BotTeamWeekScreen />;
    case 'sprint':
      return <SprintScreen />;
    case 'week':
      return <WeekScreen />;
    case 'cost':
      return <CostScreen />;
    case 'project':
      return <ProjectScreen />;
    case 'brain':
      return (
        <BrainScreen
          key={`${screen.brainId}:${screen.focus ?? ''}:${screen.source ?? ''}`}
          brainId={screen.brainId}
          focus={screen.focus}
          source={screen.source}
          repoId={screen.repoId}
          open={screen.open}
        />
      );
    case 'brain-join':
      return (
        <BrainJoinScreen
          link={screen.link}
          folder={screen.folder}
          way={screen.way}
          via={screen.via}
          from={screen.from}
        />
      );
    case 'task':
      return <TaskScreen />;
    case 'new-task':
      return (
        <NewTaskScreen
          key={`${screen.connectionId ?? ''}:${screen.repoId ?? ''}:${screen.workItem?.id ?? ''}:${screen.dream?.id ?? ''}`}
          initial={screen}
        />
      );
    case 'setup':
      return <SetupScreen taskId={screen.taskId} />;
    case 'finish':
      return <FinishScreen key={screen.taskId} taskId={screen.taskId} />;
    case 'add-repo':
      return <AddRepoScreen key={screen.folder ?? ''} folder={screen.folder} />;
    case 'connect':
      return <ConnectScreen key={screen.connectionId ?? ''} />;
    case 'settings':
      return <SettingsScreen />;
    case 'secrets':
      return <SecretsScreen key={screen.repoId ?? ''} repoId={screen.repoId} />;
    case 'secrets-import':
      return <SecretsImportScreen key={screen.repoId} repoId={screen.repoId} />;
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
  useShortcuts();
  return (
    <div className={inFocus ? 'app in-focus' : 'app'}>
      <div className="shell">
        {(!inFocus || navCollapsed) && <TaskNav />}
        <main className="content">
          {!taskBar && <div className="titlestrip" />}
          <Page />
          <TaskTerminals />
        </main>
      </div>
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
  const setRepos = useStore((s) => s.setRepos);
  const setConnections = useStore((s) => s.setConnections);
  const notify = useStore((s) => s.notify);
  const go = useStore((s) => s.go);
  useTimeFocus();
  useAttention();
  useReadingFeed();
  useAskThreads();
  useEffect(followJoins, []);

  useEffect(() => {
    void load().catch((e: Error) => notify('error', e.message));
    const offs = [
      api().on('tasks:changed', setTasks),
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
      api().on('notice', (n) => notify(n.level, n.message, noticeAction(n.go))),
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
  }, [load, setTasks, setRepos, setConnections, notify]);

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
