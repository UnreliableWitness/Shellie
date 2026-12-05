import { BOT_KINDS, botGrant, defaultBots } from '../../shared/bots';
import type {
  BotCard,
  BotRunDetail,
  BotRunRow,
  BotsView,
  BotTeam,
} from '../../shared/botView';

export const MODEL = 'opencode/glm-5.3';

export const botCard = (over: Partial<BotCard> = {}): BotCard => ({
  bot: {
    id: 'triage',
    name: 'Triage',
    kind: 'triage',
    since: '2026-12-01T09:00:00.000Z',
    job: BOT_KINDS.triage.defaultJob,
  },
  creature: 'octopus',
  state: 'on',
  changed: { by: 'Anna Peeters', at: '2026-12-02T10:00:00.000Z' },
  week: { posted: 5, failed: 0, highRisk: 1, tokens: 31_000, eur: 0.12 },
  ...over,
});

export const botRow = (over: Partial<BotRunRow> = {}): BotRunRow => ({
  id: 'r1',
  botId: 'triage',
  itemId: 417,
  itemTitle: 'Rotate the storage keys without downtime',
  startedAt: '2026-12-05T09:11:12.000Z',
  endedAt: '2026-12-05T09:12:00.000Z',
  outcome: 'posted',
  reason: null,
  tokens: 9400,
  size: 'm',
  risk: 'high',
  feedback: null,
  ...over,
});

export const botRun = (over: Partial<BotRunDetail> = {}): BotRunDetail => ({
  ...botRow(),
  model: MODEL,
  eur: 0.03,
  report: {
    size: 'm',
    risk: 'high',
    summary:
      'Exports that are running when the key changes will fail unless the old key keeps working for a while.',
    brain: [
      {
        page: 'wiki/retry.md',
        says: 'An export must never fail halfway for a customer.',
      },
    ],
    code: [
      {
        repo: 'fenix-export',
        file: 'src/storage/keys.ts',
        lines: [12, 40],
        says: 'The key is read once, when an export starts.',
      },
    ],
    closeTo: [{ id: 381, why: 'That key ran out; this change is planned.' }],
    missing: ['How long the old key stays valid after the switch.'],
    dropped: 1,
  },
  comment:
    '**Size M, risk high.** Exports that are running when the key changes will fail.\n\n**Missing**\n\n- How long the old key stays valid after the switch.\n\nTriage, by Shellie, on Dries’s computer.',
  notes: [],
  read: ['brain/wiki/retry.md', 'repos/fenix-export/src/storage/keys.ts'],
  posted: true,
  ...over,
});

/** A project with the Triage bot, switched on on this computer, three computers taking work. */
export const botsView = (over: Partial<BotsView> = {}): BotsView => ({
  project: 'Fenix Logistics',
  brain: { id: 'b1', name: 'Fenix Logistics', shared: true },
  brainOutdated: false,
  euroLimitOffered: false,
  settings: {
    ...defaultBots(),
    enabled: true,
    model: MODEL,
    testedModel: MODEL,
    accepted: { triage: botGrant('triage') },
  },
  wait: 'nothing-new',
  off: null,
  broken: [],
  bots: [botCard()],
  runners: [
    { name: 'Dries Hoebeke', since: '2026-12-01T09:00:00.000Z', me: true },
    { name: 'Anna Peeters', since: '2026-12-01T10:00:00.000Z', me: false },
    { name: 'Bram Claes', since: '2026-12-02T10:00:00.000Z', me: false },
  ],
  running: null,
  queuedTry: null,
  tried: null,
  usage: { tokens: 41_200, limit: { kind: 'tokens', perDay: 500_000 } },
  runs: [botRow()],
  signedInAs: 'Dries Hoebeke',
  ...over,
});

/** Bots not switched on on this computer, nothing set up. */
export const botsOff = (over: Partial<BotsView> = {}): BotsView =>
  botsView({
    settings: defaultBots(),
    wait: 'off',
    bots: [botCard({ state: 'not-on' })],
    runs: [],
    usage: { tokens: 0, limit: { kind: 'tokens', perDay: 500_000 } },
    ...over,
  });

export const botTeam = (over: Partial<BotTeam> = {}): BotTeam => ({
  claims: [],
  triaged: [],
  waiting: 0,
  ...over,
});
