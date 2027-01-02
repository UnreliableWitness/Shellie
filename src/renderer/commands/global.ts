import { openAddProject } from '../openAddProject';
import { hasSprints } from '../../shared/trackers';
import { activeConnection, type Store, useStore } from '../store';
import { startBlankTask } from '../startTask';
import { listTasks } from '../taskList';
import { track } from '../telemetry';
import { settingsCommands } from './settings';
import type { Command, Shortcut } from './types';

/**
 * Focus mode: the one command with a shortcut that needs no component. It reads the store when it runs, so the
 * shortcut handler and the task menu can hold it without building the rest of the store's commands.
 */
export function focusCommand(): Command {
  return {
    id: 'app.focus',
    title: 'Focus mode',
    group: 'app',
    shortcut: { code: 'KeyF', shift: true },
    run: () => useStore.getState().toggleFocus(),
  };
}

/** O for "other project": free in the shell, the window and the dev tools. */
export const NEXT_PROJECT_SHORTCUT: Shortcut = { code: 'KeyO', shift: true };

/**
 * The next project in the list, round again at its end: with two projects the key flips between them. It reads
 * the store when it runs, as `focusCommand` does, and does nothing with one project.
 */
export function nextProjectCommand(): Command {
  return {
    id: 'goto.nextProject',
    title: 'Next project',
    group: 'goto',
    shortcut: NEXT_PROJECT_SHORTCUT,
    run: () => {
      const s = useStore.getState();
      if (s.connections.length < 2) return;
      const at = s.connections.findIndex(
        (c) => c.id === activeConnection(s)?.id,
      );
      s.switchProject(s.connections[(at + 1) % s.connections.length].id);
      track('project.open', { from: 'key' });
    },
  };
}

type Screen = Parameters<Store['go']>[0];

/**
 * The places that are always there, with their keys (the project's Home has its own, `projectHome`): Mod+Shift and a letter, since Mod and a letter alone belongs to
 * the shell on Windows (Ctrl+S, Ctrl+W) and to the window on macOS (Cmd+W, Cmd+H). Dreams (M, for its moon) and
 * the project's brain (B) are offered by `usePlaceCommands`, which knows whether the project has them.
 */
const PLACES: {
  id: string;
  title: string;
  screen: Screen;
  code?: string;
  keywords?: string[];
}[] = [
  {
    id: 'goto.home',
    title: 'My work',
    screen: { kind: 'home' },
    // Its name until 2026-12-29 is the project's page now.
    keywords: ['dashboard', 'needs you', 'all projects'],
  },
  {
    id: 'goto.sprint',
    title: 'Sprint',
    screen: { kind: 'sprint' },
    code: 'KeyS',
  },
  { id: 'goto.week', title: 'Week', screen: { kind: 'week' }, code: 'KeyW' },
  {
    id: 'goto.cost',
    title: 'AI and cost',
    screen: { kind: 'cost' },
    keywords: ['invoice', 'invoicing', 'export', 'hours', 'spend'],
  },
  {
    id: 'goto.budgets',
    title: 'Budgets',
    screen: { kind: 'cost', tab: 'budgets' },
  },
  {
    id: 'goto.order',
    title: 'Who does the work',
    screen: { kind: 'cost', tab: 'order' },
    keywords: ['share tasks', 'agent', 'model', 'fallback'],
  },
  {
    id: 'goto.limits',
    title: 'Limits',
    screen: { kind: 'cost', tab: 'limits' },
    keywords: ['daily limit', 'unattended work'],
  },
  {
    id: 'goto.newTask',
    title: 'New task',
    screen: { kind: 'new-task' },
    code: 'KeyN',
  },
  { id: 'goto.settings', title: 'Settings', screen: { kind: 'settings' } },
  { id: 'goto.secrets', title: 'Secrets', screen: { kind: 'secrets' } },
];
export const DREAMS_SHORTCUT: Shortcut = { code: 'KeyM', shift: true };
export const BRAIN_SHORTCUT: Shortcut = { code: 'KeyB', shift: true };

const placeCommand = (
  p: (typeof PLACES)[number],
  go: (screen: Screen) => void,
): Command => ({
  id: p.id,
  title: p.title,
  group: 'goto',
  ...(p.code ? { shortcut: { code: p.code, shift: true } } : {}),
  ...(p.keywords ? { keywords: p.keywords } : {}),
  run: () => go(p.screen),
});

/** The active project's Home. Its key goes to My work while there is no project. */
function projectHome(from: 'key' | 'palette'): Command {
  return {
    id: 'goto.project',
    title: 'Home',
    group: 'goto',
    shortcut: { code: 'KeyH', shift: true },
    keywords: ['overview', 'project'],
    run: () => {
      const s = useStore.getState();
      if (!activeConnection(s)) return s.go({ kind: 'home' });
      s.go({ kind: 'project' });
      track('project.open', { from });
    },
  };
}

/**
 * The places with a key, for the shortcut handler: built once, and they read the store when they run, so asking
 * on every key press with the mod key down costs nothing.
 */
const PLACE_SHORTCUTS: Command[] = [
  projectHome('key'),
  ...PLACES.filter((p) => p.code).map((p) =>
    placeCommand(p, (screen) => useStore.getState().go(screen)),
  ),
];
export const placeShortcutCommands = (): Command[] => PLACE_SHORTCUTS;

/**
 * The commands that need nothing but the store: the places, the active project's open tasks and the app's own
 * switches. What a mounted component knows (a task's brain, its editors, its run entries) that component offers
 * itself, through `useContributeCommands`.
 */
export function globalCommands(s: Store): Command[] {
  const connection = activeConnection(s);
  const { open } = listTasks(
    s.tasks,
    s.repos,
    connection?.id,
    s.connections.map((c) => c.id),
  );
  const place = (id: string): Command =>
    placeCommand(
      PLACES.find((p) => p.id === id)!,
      s.go,
    );
  return [
    place('goto.home'),
    ...(connection
      ? [
          projectHome('palette'),
          {
            id: 'goto.live',
            title: 'Live view',
            group: 'goto' as const,
            whole: true,
            run: () => s.go({ kind: 'live' }),
          },
        ]
      : []),
    {
      ...place('goto.sprint'),
      // A GitHub project whose board has no sprints: the page lists its open issues.
      ...(connection && !hasSprints(connection) && { title: 'Issues' }),
    },
    {
      id: 'goto.addProject',
      title: 'Add project',
      group: 'goto',
      keywords: [
        'new project',
        'repository',
        'connect',
        'join',
        'GitHub',
        'Azure DevOps',
      ],
      run: () => openAddProject('palette'),
    },
    place('goto.week'),
    place('goto.cost'),
    place('goto.budgets'),
    place('goto.order'),
    place('goto.limits'),
    ...(connection
      ? [
          {
            id: 'goto.bots',
            title: 'Bots',
            group: 'goto' as const,
            run: () => s.go({ kind: 'bots' }),
          },
        ]
      : []),
    place('goto.newTask'),
    {
      id: 'tasks.blank',
      title: 'Start a blank task',
      group: 'goto',
      keywords: ['quick', 'without a work item', 'no name'],
      run: () => void startBlankTask(),
    },
    place('goto.settings'),
    place('goto.secrets'),
    ...(s.connections.length > 1
      ? s.connections.flatMap((c, i): Command[] =>
          c.id === connection?.id
            ? []
            : [
                {
                  id: `goto.connection.${i}`,
                  title: `Switch to project ${c.name}/${c.project}`,
                  group: 'goto',
                  run: () => {
                    s.switchProject(c.id);
                    track('project.open', { from: 'palette' });
                  },
                },
              ],
        )
      : []),
    ...(s.connections.length > 1 ? [nextProjectCommand()] : []),
    ...open.map((t, i): Command => ({
      id: `tasks.open.${i}`,
      title: t.workItem
        ? `Task ${t.workItem.id}: ${t.workItem.title}`
        : `Task ${t.name}`,
      group: 'tasks',
      run: () => s.openTask(t.id),
    })),
    focusCommand(),
    {
      id: 'app.nav',
      title: s.navCollapsed ? 'Expand navigation' : 'Collapse navigation',
      group: 'app',
      run: () => s.setNavCollapsed(!s.navCollapsed),
    },
    {
      id: 'app.getStarted',
      title: 'Get started',
      group: 'app',
      run: () => s.go({ kind: 'get-started' }),
    },
    ...settingsCommands(s.go, s.connections.length > 0),
  ];
}
