import type { InvoiceView } from '../../shared/invoiceText';
import { errorMessage, plainRemoteMessage } from '../../shared/errors';
import { StartSettingsSchema } from '../../shared/types';
import { defaultDreaming, defaultDreamingAll } from '../../shared/dreams';
import { viewOf } from './dreamFixtures';
import { botsOff } from './botFixtures';
import type { TaskTime } from '../../shared/time';
import type { TaskUsage } from '../../shared/usage';
import type { Channels, Events, ShellieApi } from '../../shared/ipc';
import type { RendererTelemetry } from '../../shared/telemetry';
import { OVERRIDE_KEYS, type ConfigSource } from '../../shared/repoConfig';
import type { SetupReport } from '../../shared/setup';

type AnyFn = (...args: never[]) => unknown;
export type FakeHandlers = Partial<{
  [K in keyof Channels]: (
    ...args: Channels[K]['args']
  ) => Channels[K]['result'] | Promise<Channels[K]['result']>;
}>;

export const emptyUsage = (taskId: string): TaskUsage => ({
  taskId,
  sessions: [],
  recent: [],
  byModel: [],
  unpricedRequests: 0,
  usdToEur: 0.92,
  billable: { costUsd: 0, costEur: 0, tokens: 0 },
  byTool: {
    'claude-code': { costUsd: 0, costEur: 0, sessions: 0, tokens: 0 },
    'copilot-cli': { costUsd: 0, costEur: 0, sessions: 0, tokens: 0 },
    opencode: { costUsd: 0, costEur: 0, sessions: 0, tokens: 0 },
    codex: { costUsd: 0, costEur: 0, sessions: 0, tokens: 0 },
  },
});

export const emptyTime = (taskId: string): TaskTime => ({
  taskId,
  activeSeconds: 0,
  agentSeconds: { 'claude-code': 0, 'copilot-cli': 0, opencode: 0, codex: 0 },
  realisticSeconds: 0,
  wallClockSeconds: 0,
  measuredSinceReopenSeconds: 0,
  booking: null,
  estimate: null,
});

/** The `repos:config` fields of a repo with no overrides and nothing from the file; spread next to `config`. */
export const noOverrides = {
  sources: Object.fromEntries(
    OVERRIDE_KEYS.map((k) => [k, 'default' as ConfigSource]),
  ) as Channels['repos:config']['result']['sources'],
  file: {},
  fileError: null,
};

const SETUP_REPORT: SetupReport = {
  checkedAt: '2026-10-22T10:00:00.000Z',
  checks: [
    { id: 'git', state: 'ok', detail: '2.45.0', needed: false },
    {
      id: 'git-identity',
      state: 'ok',
      detail: 'Ann <ann@example.com>',
      needed: false,
    },
    { id: 'claude', state: 'ok', detail: '2.1.307', needed: false },
    { id: 'opencode', state: 'missing', detail: null, needed: false },
    { id: 'copilot', state: 'missing', detail: null, needed: false },
    { id: 'node', state: 'ok', detail: 'Node 22.0.0', needed: false },
  ],
};

/** The text for the invoice of a task that has no customer. */
const NO_INVOICE: InvoiceView = {
  asked: false,
  text: '',
  state: 'empty',
  read: false,
  why: null,
  language: 'English',
  notRead: [],
};

const defaults: FakeHandlers = {
  // A project without bots: the band on the project page asks on every mount.
  'bot:get': () => botsOff({ brain: null, bots: [], runners: [] }),
  'bot:team': () => ({ claims: [], triaged: [], waiting: 0 }),
  'bot:work': () => ({}),
  'bot:onItems': () => [],
  'bot:startable': () => [],
  'build:uncommitted': () => null,
  'build:log': () => ({
    seq: 0,
    now: null,
    output: null,
    lines: [],
    going: false,
  }),
  'brain:conflicts': () => ({ open: [], parked: [], settled: [], answers: [] }),
  // The Project view asks for the agent's suggestions on every mount: none waiting, no pass yet.
  'brain:project:suggestions': () => ({ suggestions: null, lastPass: null }),
  'brain:ways:view': () => ({
    ready: false,
    ways: [],
    training: { state: 'idle', done: 0, of: 0, reason: null },
    staged: [],
    week: { proven: [], doubtful: [], cameBack: [] },
    notWanted: 0,
    waits: [],
    byItself: null,
  }),
  'brain:ways:count': () => 0,
  'brain:lessons:list': () => [],
  'brain:ways:survey': () => ({
    work: 0,
    sessions: { claude: 0, opencode: 0 },
    from: null,
    notPlaced: [],
    byHand: [],
    alreadyRead: 0,
    claudeKeepsDays: null,
  }),
  'budget:get': () => ({
    startDay: '2026-10-01',
    endDay: '2026-10-31',
    budgetEur: null,
    spentEur: 0,
    daysInMonth: 31,
    forecastEur: null,
    status: 'none',
    cumulative: [],
    days: [],
    models: [],
    todayEur: 0,
    todayAllowanceEur: null,
    spread: true,
    weekEur: 0,
    outsideShare: 0,
    unpriced: [],
    sources: { claudeCode: false, openCode: false, codex: false },
    scanned: true,
    alertsDue: [],
  }),
  'budget:today': () => [],
  'limits:get': () => [],
  'budget:unattended': () => ({
    usedUp: [],
    spentEur: 0,
    from: '2026-10-01',
    until: '2026-10-31',
    aboutEur: null,
    atMostEur: null,
    noLimit: [],
  }),
  'home:get': () => null,
  'costServer:status': () => ({
    connected: false,
    url: null,
    email: null,
    lastSentAt: null,
    waiting: 0,
    error: null,
    budgets: null,
  }),
  'reader:status': () => ({
    connected: false,
    url: null,
    lastPush: null,
    refused: false,
  }),
  'reader:marks': (_brainId, marks) => marks,
  'reading:get': () => [],
  // A task of no project has no text for an invoice; tests that care give their own.
  'invoice:unread': () => [],
  'invoice:get': () => NO_INVOICE,
  'invoice:open': () => NO_INVOICE,
  // Finish asks for a PR description when a PR is ticked; tests that care give their own.
  'prDrafts:get': () => ({}),
  'prDrafts:write': () => ({
    status: 'failed',
    source: null,
    tab: null,
    text: '',
    error: 'not in tests',
    note: null,
  }),
  'prDrafts:skip': () => undefined,
  'prDrafts:edit': () => undefined,
  'pulse:get': () => ({
    tasks: {},
    error: null,
    checkedAt: null,
  }),
  'pulse:refresh': () => ({
    tasks: {},
    error: null,
    checkedAt: null,
  }),
  'home:refresh': () => ({
    version: 1,
    builtAt: '2026-10-17T09:00:00.000Z',
    connections: [],
  }),
  'home:stats': (period) => ({
    period,
    from: '2026-10-12T00:00:00.000Z',
    to: '2026-10-17T09:00:00.000Z',
    costEur: 0,
    costByTool: { 'claude-code': 0, 'copilot-cli': 0, opencode: 0, codex: 0 },
    costByConnection: [],
    activeSeconds: 0,
    activeByTask: {},
    agentSeconds: 0,
    accuracy: null,
    accuracyTasks: 0,
    tasksFinished: 0,
    prsOpened: 0,
  }),
  'time:focus': () => undefined,
  'attention:view': () => undefined,
  'attention:get': () => ({}),
  'activity:working': () => [],
  'brain:list': () => [],
  'brain:forTask': () => null,
  'brain:taught': () => null,
  'brain:forNewTask': () => null,
  'project:repositories': () => [],
  'tasks:projectRepositories': () => [],
  'tasks:folderPreview': () => '',
  'tasks:proposeName': () => 'heisenbug',
  'brain:pickFolder': () => null,
  'brain:wikis': () => [],
  'brain:wikiPages': () => [],
  'brain:addFiles': () => [],
  'brain:mailPeek': () => ({ ok: false, message: '' }),
  'brain:sources': () => [],
  'brain:counts': () => ({ pages: 0, sources: 0 }),
  'brain:read': () => ({ text: '' }),
  'brain:pictures': (_id, source) => ({
    source,
    counts: {
      total: 0,
      described: 0,
      skipped: 0,
      missing: 0,
      dropped: 0,
      accepted: 0,
      tiny: 0,
    },
    rows: [],
  }),
  'brain:acceptDrop': () => undefined,
  'brain:verify': () => ({ verified: '2026-11-04' }),
  'brain:removeSource': () => undefined,
  'brain:scrub': () => ({ files: 0, skipped: 0 }),
  'brain:scrubFound': () => ({ values: 0, files: 0 }),
  'brain:pages': () => [],
  'brain:book': () => null,
  'brain:reads': () => ({ reads: [], letters: [] }),
  'brain:search': () => [],
  'brain:relevant': () => [],
  'brain:taskUse': () => ({
    reads: 0,
    files: [],
    fileCount: 0,
    searches: 0,
    asks: 0,
    sessions: 0,
    chars: 0,
  }),
  'brain:ask': () => ({ ok: false, refused: null, message: 'not faked' }),
  'brain:askStop': () => undefined,
  'brain:openSource': () => undefined,
  'brain:asset': () => '',
  'brain:addText': () => ({ ok: false, reason: 'error', message: 'fake' }),
  'brain:templateDiff': () => [],
  'brain:refresh': () => ({ ok: false, message: 'No wiki' }),
  'brain:delete': () => undefined,
  'brain:resumeQueue': () => undefined,
  'brain:syncNow': () => undefined,
  'brainHome:get': () => null,
  'brain:pendingJoin': () => null,
  'brain:discover': () => [],
  'brain:readers': () => ({ unknown: '' }),
  'brain:access': () => ({ status: 'noRepos', pageUrl: '' }),
  'brain:giveAccess': () => [],
  'brain:share': () => ({ status: 'syncing' }),
  'brain:teams:look': () => ({
    oneDrive: 'ok',
    git: 'ok',
    gitVersion: '2.47.1',
    folders: [],
    brains: [],
  }),
  'brain:teams:inspect': () => ({
    synced: true,
    brain: null,
    duplicateMarker: false,
    writable: true,
  }),
  'brain:teams:open': () => undefined,
  'brain:shareFolder': () => ({ status: 'syncing' }),
  'brain:fillFolderAgain': () => undefined,
  'brain:relinkFolder': () => undefined,
  'brain:dismissLeft': () => undefined,
  'brain:releaseHold': () => undefined,
  'brain:joinLink': () => 'shellie://join?org=o&project=p&repo=r',
  'brain:abandonJoin': () => undefined,
  'brain:joinRunning': () => null,
  'project:fetchStates': () => ({}),
  // No project report (no project page): the Project view, Settings and the join screen ask on every mount.
  'project:report': () => null,
  'project:fetch': () => undefined,
  'project:fetchCancel': () => undefined,
  'project:keepCheck': () => ({ refusal: null, work: null, seen: 'seen-1' }),
  'project:keep': () => undefined,
  // No repository settings on a page and no commands that wait: the cards and New task ask on every mount.
  'project:settings': () => null,
  'project:commands': () => null,
  'project:acceptCommands': () => ({ ok: true }),
  'project:chooseLocalFile': () => null,
  'project:keptFiles': () => [],
  'project:moveSettings': () => ({ ok: true }),
  'project:saveSettings': () => ({ ok: true }),
  'repos:removeCheck': () => ({
    deletesFolder: false,
    refusal: null,
    work: null,
    seen: 'seen-1',
  }),
  'repos:dismissKept': () => undefined,
  'repos:usePath': () => ({ ok: true }),
  'brain:activity': () => [],
  'brain:stopSharing': () => undefined,
  'brain:leave': () => undefined,
  'brain:handOver': () => undefined,
  'brain:takeOver': () => undefined,
  'brain:updateTemplates': () => undefined,
  'brain:openFolder': () => undefined,
  'brain:azure:status': () => ({
    az: 'ok',
    account: null,
    config: { environments: [] },
    overviews: [],
    last: null,
    reading: null,
  }),
  'brain:services:list': () => ({ services: [], repositories: [] }),
  'brain:services:answer': () => ({ services: [], repositories: [] }),
  'brain:azure:choices': () => ({ subscriptions: [], groups: [] }),
  'time:task': (taskId) => emptyTime(taskId),
  'time:sprint': () => ({}),
  'docs:list': () => ({ files: [] }),
  'docs:session': () => ({ files: [] }),
  'docs:watch': () => ({ live: true }),
  'review:files': () => ({ repos: [] }),
  'review:count': () => 0,
  'review:counts': () => [],
  'review:state': () => ({ version: 1, comments: [] }),
  'review:watch': () => ({ live: true }),
  'docs:resolve': () => null,
  'agents:room': () => ({ agents: [], share: false }),
  'settings:get': () => ({
    version: 1,
    receiverPort: 4319,
    idleMinutes: 5,
    workHours: { start: '09:00', end: '17:00', days: [1, 2, 3, 4, 5] },
    showSplash: true,
    notifyOnDone: true,
    readingNudges: true,
    teamsSharing: false,
    shareTasks: false,
    theme: 'system',
    look: 'calm',
    claudeBudget: {
      monthlyEur: null,
      monthStartDay: 1,
      alerts: { at80: true, forecastOver: true, at100: true },
    },
    copilotBudget: {
      monthlyEur: null,
      monthStartDay: 1,
      alerts: { at80: true, forecastOver: true, at100: true },
    },
    openaiBudget: {
      monthlyEur: null,
      monthStartDay: 1,
      alerts: { at80: true, forecastOver: true, at100: true },
    },
    otherBudget: {
      monthlyEur: null,
      monthStartDay: 1,
      alerts: { at80: true, forecastOver: true, at100: true },
    },
    sendTelemetry: true,
    terminalsOnQuit: 'ask',
    prices: { own: [], usdToEur: 0.92 },
    editor: { default: null, repos: {} },
    secrets: { productionMinutes: 60 },
    dreaming: defaultDreamingAll(),
    bots: { projects: {} },
    onboarding: {
      dismissedAt: null,
      agentsCheckedAt: '2026-10-22T09:00:00.000Z',
      tracker: null,
      brain: null,
      migrated: false,
      setupDismissed: [],
    },
    defaultTerminals: {
      claude: true,
      copilot: false,
      opencode: false,
      codex: false,
      shell: true,
    },
  }),
  'setup:check': () => SETUP_REPORT,
  'setup:cached': () => SETUP_REPORT,
  'setup:fixes': () => [],
  'setup:run': () => ({ id: 'setup-fix', kind: 'run', label: 'Setup' }),
  'setup:stop': () => undefined,
  'setup:fixStatus': () => null,
  'setup:fixClear': () => undefined,
  'setup:identity': () => SETUP_REPORT,
  'agents:detect': () => ({
    checkedAt: '2026-10-22T10:00:00.000Z',
    agents: {
      claude: {
        found: true,
        version: '2.1.307',
        path: '/usr/local/bin/claude',
      },
      copilot: { found: false, version: null, path: null },
      opencode: { found: false, version: null, path: null },
      codex: { found: false, version: null, path: null },
    },
    shell: { label: 'zsh' },
  }),
  'agents:opencodeModels': () => null,
  'agents:codexModels': () => null,
  'agents:testModel': () => ({ ok: true }),
  'dream:get': () =>
    viewOf({
      settings: defaultDreaming(),
      with: null,
      usage: { day: '2026-11-20', tokens: 0, eur: 0 },
      waiting: null,
      repos: [],
    }),
  'dream:save': (_project, next) => next,
  'dream:switchOn': () => ({ ...defaultDreaming(), enabled: true }),
  'dream:switchOff': () => defaultDreaming(),
  'dream:brainNoticeSeen': () => undefined,
  'dream:now': () => ({ started: true }),
  'dream:stop': () => undefined,
  'dream:drop': () => undefined,
  'dream:adjust': () => undefined,
  'dream:adjustStop': () => undefined,
  'dream:adjustUndo': () => undefined,
  'dream:discard': () => undefined,
  'dream:openAsTask': () => ({ branch: 'dream/2026-11-20-1' }),
  'dream:leaveBranch': () => undefined,
  'dream:pr': () => ({
    kind: 'pr',
    id: 7,
    url: 'https://example.invalid/pr/7',
  }),
  'dream:prTarget': () => ({ available: true, reason: null }),
  'dream:folderExists': () => true,
  'dream:diff': () => [],
  'dream:file': () => ({ before: '', after: '' }),
  'editor:options': () => ({
    editors: [{ id: 'vscode', label: 'VS Code' }],
    chosen: 'vscode',
    solutions: [],
    solution: null,
  }),
  'editor:installed': () => [{ id: 'vscode', label: 'VS Code' }],
  'editor:openFolder': () => undefined,
  'editor:openFile': () => undefined,
  'app:info': () => ({ version: '1.0.0', windowsBuild: null }),
  'update:status': () => null,
  'app:whatsNew': () => null,
  'rates:list': () => ({ rates: [], officialAsOf: '2026-10-14' }),
  'prices:unpriced': () => [],
  'usage:task': (taskId) => emptyUsage(taskId),
  'usage:costs': () => ({}),
  'usage:costByTool': () => null,
  'repos:list': () => [],
  'repos:githubNames': () => [],
  'repos:pageState': () => ({ state: 'none' }),
  'repos:pageStates': () => ({}),
  'repos:inspect': (folder) => ({
    folder,
    remote: null,
    baseBranch: 'main',
    facts: {
      lockfile: null,
      dotnet: [],
      devScript: null,
      apm: false,
      envFiles: [],
      existing: null,
    },
    proposal: 'base: main\n',
  }),
  'workItems:types': () => [],
  'workItems:byNumber': () => [],
  'workItems:iterations': () => [],
  'token:check': () => ({ user: null, lines: [], problem: null, ok: true }),
  'connections:list': () => [],
  'connections:update': (id, patch) => ({
    id,
    name: 'unreliablewitness',
    organizationUrl: 'https://dev.azure.com/unreliablewitness',
    project: 'Shellie',
    user: 'Dries Hoebeke',
    status: 'ok',
    checkedAt: null,
    userUniqueName: null,
    provider: 'azure-devops',
    workItemOnStart: StartSettingsSchema.parse({}),
    ...patch,
    defaultRepoId: patch.defaultRepoId ?? undefined,
  }),
  'secrets:list': () => [],
  'secrets:forget': () => undefined,
  'secrets:repoDefault': () => 'development',
  'repos:copyEntries': () => ({ entries: [], suggestions: [] }),
  'secrets:status': () => ({
    state: 'empty',
    reasons: [],
    given: [],
    secrets: 0,
  }),
  'connections:probe': () => ({
    user: 'Dries Hoebeke',
    uniqueName: null,
    projects: [],
    canListProjects: true,
  }),
  'connections:saveMany': () => [],
  'tasks:list': () => [],
  'tasks:scanWorkspaces': () => [],
  'tasks:setupState': () => null,
  'tasks:prAvailability': () => ({
    available: false,
    reason: 'origin is not an Azure Repos URL',
    target: null,
  }),
  'tasks:prStatus': () => null,
  'repos:setWorkItemOnStart': (repoId, settings) => ({
    id: repoId,
    name: 'repo',
    path: '/src/repo',
    baseBranch: 'main',
    connectionId: null,
    configFound: false,
    discovered: false,
    managed: false,
    overrides: {},
    workItemOnStart: settings,
  }),
  'repos:clearWorkItemOnStart': (repoId) => ({
    id: repoId,
    name: 'repo',
    path: '/src/repo',
    baseBranch: 'main',
    connectionId: null,
    configFound: false,
    discovered: false,
    managed: false,
    overrides: {},
  }),
  'repos:setAgentCommands': (repoId, commands) => ({
    id: repoId,
    name: 'repo',
    path: '/src/repo',
    baseBranch: 'main',
    connectionId: null,
    configFound: false,
    discovered: false,
    managed: false,
    overrides: {},
    workItemOnStart: {
      moveToInProgress: true,
      assignToMe: true,
      stateOverrides: {},
    },
    agentCommands: commands,
  }),
  'terminals:buffer': () => '',
  'terminals:isRunning': () => false,
  'terminals:exitCode': () => null,
  'terminals:failure': () => null,
  'terminals:leak': () => null,
  'runs:pending': () => [],
  'terminals:reportScheme': () => undefined,
  'terminals:write': () => undefined,
  'terminals:resize': () => undefined,
  'usage:receiverStatus': () => ({
    listening: true,
    port: 4319,
    error: null,
    copilot: { records: 0, unreadable: 0 },
  }),
};

/** Installs `window.shellie` backed by plain functions. Returns the call log and an `emit` to push events. */
export function installFakeApi(overrides: FakeHandlers = {}) {
  const calls: { channel: keyof Channels; args: unknown[] }[] = [];
  const tracked: RendererTelemetry[] = [];
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  // The repositories left out per brain, kept as main keeps them: the window's old list taken in on the first read.
  const leftOut = new Map<string, string[]>();
  const leftOutHandlers: FakeHandlers = {
    'brain:project:leftOut': (brainId, fromWindow) => {
      if (!leftOut.has(brainId) && fromWindow?.length)
        leftOut.set(brainId, [...fromWindow].sort());
      return leftOut.get(brainId) ?? [];
    },
    'brain:project:setLeftOut': (brainId, identity, out) => {
      const ids = new Set(leftOut.get(brainId) ?? []);
      if (out) ids.add(identity);
      else ids.delete(identity);
      leftOut.set(brainId, [...ids].sort());
      return leftOut.get(brainId) ?? [];
    },
  };
  const handlers = { ...defaults, ...leftOutHandlers, ...overrides };
  const fake: ShellieApi = {
    invoke: async (channel, ...args) => {
      calls.push({ channel, args });
      const fn = handlers[channel] as AnyFn | undefined;
      if (!fn) throw new Error(`No fake handler for ${channel}`);
      try {
        return (await fn(...(args as never[]))) as never;
      } catch (e) {
        // As the preload hands it on: a message Electron wrapped arrives plain.
        const message = errorMessage(e);
        if (plainRemoteMessage(message) === message) throw e;
        throw new Error(plainRemoteMessage(message));
      }
    },
    on: (event, listener) => {
      const set = listeners.get(event) ?? new Set();
      set.add(listener as (p: unknown) => void);
      listeners.set(event, set);
      return () => set.delete(listener as (p: unknown) => void);
    },
    pathForFile: (file) => (file as { path?: string }).path ?? file.name,
    track: (message) => {
      tracked.push(message);
    },
    titleBar: 'native',
    look: 'calm',
    dropLog: false,
    logDrop: () => {},
  };
  window.shellie = fake;
  const emit = <K extends keyof Events>(event: K, payload: Events[K]) =>
    listeners.get(event)?.forEach((l) => l(payload));
  return { calls, emit, tracked };
}

/** What each call of `channel` was given, in order. */
export const callsOf = (
  calls: { channel: string; args: unknown[] }[],
  channel: string,
): unknown[][] => calls.filter((c) => c.channel === channel).map((c) => c.args);
