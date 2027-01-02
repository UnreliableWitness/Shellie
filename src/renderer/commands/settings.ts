import { USAGE_PORT_SECTION } from '../../shared/usage';
import { BUDGETS, VENDORS } from '../../shared/budget';
import type { Screen, Store } from '../store';
import { budgetFieldId } from '../components/budget/budgetField';
import type { Command } from './types';

type Place = {
  /** The row in Settings (or its section), where the page scrolls to. */
  section: string;
  title: string;
  /** Other words a person may type. */
  words?: string[];
  /** It is set on another page than Settings: where, and in what words. */
  elsewhere?: { screen: Screen; name: string };
};

const prices = (at: string) => ({
  screen: { kind: 'cost', tab: 'prices', at } as const,
  name: 'AI and cost › Prices',
});

/**
 * Every row of Settings › User, for "Go to or run", and what AI and cost holds; Settings' own search finds those
 * too. A test keeps the first the same as the page.
 */
export const SETTINGS_PLACES: Place[] = [
  {
    section: 'user-conn-ado',
    title: 'Your projects',
    words: ['Azure DevOps', 'GitHub', 'token', 'PAT', 'connection'],
  },
  {
    section: 'user-editor-default',
    title: 'Default editor',
    words: ['VS Code', 'Visual Studio', 'Rider'],
  },
  {
    section: 'user-secrets',
    title: 'Secrets on this computer',
    words: ['.env', 'password', 'environment'],
  },
  {
    section: 'user-computer',
    title: 'Setup check of this computer',
    words: ['git', 'Node', 'install'],
  },
  {
    section: 'user-terminals-default',
    title: 'Coding agents',
    words: [
      'Claude Code',
      'Codex',
      'OpenCode',
      'Copilot CLI',
      'install',
      'sign in',
      'model',
    ],
  },
  {
    section: 'user-terminals-shell',
    title: 'A shell in each new task',
    words: ['terminal', 'PowerShell'],
  },
  {
    section: 'user-terminals-pr-model',
    title: 'PR description model',
    words: ['pull request'],
  },
  {
    section: 'user-terminals-invoice',
    title: 'Text for the invoice',
    words: ['customer', 'summary', 'Finish'],
  },
  {
    section: 'user-terminals-on-quit',
    title: 'When Shellie quits with terminals running',
    words: ['close', 'exit'],
  },
  {
    section: USAGE_PORT_SECTION,
    title: 'Usage receiver port',
    words: ['OpenTelemetry', 'capture'],
  },
  {
    section: 'cost-own-prices',
    title: 'Your own prices',
    words: ['rate', 'dollar', 'euro', 'currency', 'invoice'],
    elsewhere: prices('cost-own-prices'),
  },
  {
    section: 'cost-list-prices',
    title: 'List prices',
    words: ['rates', 'token', 'model'],
    elsewhere: prices('cost-list-prices'),
  },
  {
    section: 'user-time-hours',
    title: 'Working hours',
    words: ['time tracking'],
  },
  { section: 'user-time-days', title: 'Working days', words: ['weekend'] },
  {
    section: 'user-time-idle',
    title: 'Idle minutes',
    words: ['away', 'timeout'],
  },
  ...VENDORS.map((v) => ({
    section: budgetFieldId(v),
    title: `${BUDGETS[v].name} monthly budget`,
    words: ['spend', 'limit', 'warning', 'month start', 'spread'],
    elsewhere: {
      screen: { kind: 'cost', tab: 'budgets', at: budgetFieldId(v) } as const,
      name: 'AI and cost › Budgets',
    },
  })),
  {
    section: 'cost-server',
    title: 'Cost server',
    words: ['company', 'invoice'],
    elsewhere: prices('cost-server'),
  },
  {
    section: 'project-brain-home',
    title: 'Company brain home',
    words: ['share'],
  },
  { section: 'project-phone', title: 'Read on your phone', words: ['mobile'] },
  {
    section: 'user-appearance-theme',
    title: 'Theme',
    words: ['dark', 'light', 'colour', 'color', 'appearance'],
  },
  {
    section: 'user-appearance-look',
    title: 'Look',
    words: ['calm', 'loud', 'classic', 'colour', 'color', 'style'],
  },
  { section: 'user-appearance-splash', title: 'Splash at start' },
  {
    section: 'user-notify-done',
    title: 'When an agent finishes',
    words: ['sound', 'alert', 'notification'],
  },
  {
    section: 'user-notify-reading',
    title: 'Reading tips',
    words: ['nudges', 'notification'],
  },
  {
    section: 'project-teams',
    title: 'Share a brain through Teams',
  },
  {
    section: 'user-about-telemetry',
    title: 'Send anonymous usage data',
    words: ['telemetry', 'privacy'],
  },
  {
    section: 'user-about-version',
    title: 'Version of Shellie',
    words: ['update', 'about'],
  },
];

/** The places as commands; what is set beside a project's brains needs a project. */
export const settingsCommands = (
  go: Store['go'],
  hasProject: boolean,
): Command[] =>
  SETTINGS_PLACES.filter(
    (p) => hasProject || !p.section.startsWith('project-'),
  ).map(({ section, title, words, elsewhere }) => ({
    id: `settings.${section}`,
    title,
    group: 'settings',
    onlyAsked: true,
    ...(words ? { keywords: words } : {}),
    run: () => go(elsewhere?.screen ?? { kind: 'settings', section }),
  }));
