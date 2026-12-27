import type { TaskView } from '../../shared/types';
import type { BuildView } from '../../shared/buildView';
import { useBuildNotes } from '../components/bots/buildNotes';
import { useStore } from '../store';
import { botsView, implementerCard } from './botFixtures';
import {
  BUILD_TASK,
  sampleBuild,
  sampleBuilding,
  type BuildSample,
} from './buildFixtures';
import { noOverrides, type FakeHandlers } from './fakeApi';
import { projectOf } from './project';

/** The task the sample builds work in: its bot opened no tab. */
export const buildTask: TaskView = {
  id: BUILD_TASK,
  repoId: 'r1',
  name: '',
  workItem: {
    id: '1423',
    type: 'Bug',
    title: 'Discount is lost when the basket is edited',
    url: null,
    project: null,
  },
  slug: 'a',
  branch: 'fix/1423-discount-lost',
  worktreePath: '/w/a',
  baseRef: 'origin/main',
  baseSha: null,
  taskFolder: null,
  repoCommits: {},
  openPeriods: [],
  time: null,
  status: 'ready',
  setup: {
    copy: true,
    commands: [],
    startClaude: false,
    openShell: false,
    openCopilot: false,
    summary: null,
  },
  terminals: [],
  createdAt: '2026-12-23T14:12:00.000Z',
  finishedAt: null,
  usageSyncedAt: null,
  usageSyncError: null,
  usageCommentId: null,
  summary: null,
  pullRequest: null,
  closedTerminals: [],
  reopen: null,
  extraWorkspaces: [],
  detachedPaths: [],
  homeDropped: false,
  connectionId: 'c1',
  mainCheckoutEdits: [],
  environment: 'development',
  environmentUntil: null,
  pendingCleanup: [],
  worktreeMissing: false,
  botBuild: 'b1423',
};

/** The app on the page of that task. */
export const showBuildTask = (over: Partial<TaskView> = {}): void => {
  localStorage.clear();
  useBuildNotes.setState({ notes: {} });
  useStore.setState({
    repos: [],
    tasks: [{ ...buildTask, ...over }],
    connections: [projectOf('c1')],
    connectionId: 'c1',
    notices: [],
    attention: {},
    working: [],
    discardTaskId: null,
    tabByTask: {},
    shownTabsByTask: {},
    botWork: {},
    screen: { kind: 'task' },
    previous: null,
    selectedTaskId: BUILD_TASK,
  });
};

/** What the page of the task asks; `of` gives the build as it is by then. */
export const buildTaskHandlers = (
  of: BuildSample | (() => BuildView),
): FakeHandlers => ({
  'repos:config': () => ({
    worktreeRoot: '/w',
    ...noOverrides,
    config: {
      base: 'main',
      branch: '',
      copy: [],
      setup: [],
      run: {},
      found: true,
    },
  }),
  'tasks:gitSummary': () => ({
    branch: buildTask.branch,
    ahead: 0,
    behind: 0,
    hasUpstream: false,
    files: [],
  }),
  'bot:get': () => {
    const b = typeof of === 'function' ? of() : sampleBuild(of);
    return botsView({
      bots: [implementerCard()],
      builds: [b],
      building: sampleBuilding([b]),
    });
  },
});
