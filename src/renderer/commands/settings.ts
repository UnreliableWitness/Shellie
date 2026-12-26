import { BUDGETS, VENDORS } from '../../shared/budget';
import type { Store } from '../store';
import type { Command } from './types';

type Place = {
  /** The row in Settings (or its section), where the page scrolls to. */
  section: string;
  title: string;
  /** Other words a person may type. */
  words?: string[];
};

/** Every row of Settings › User, for the palette. A test keeps it the same as the page. */
export const SETTINGS_PLACES: Place[] = [
  { section: 'user-conn-tracker', title: 'Work item tracker' },
  {
    section: 'user-conn-ado',
    title: 'Connected projects',
    words: ['Azure DevOps', 'GitHub', 'token', 'PAT', 'connection'],
  },
  {
    section: 'user-editor-default',
    title: 'Default editor',
    words: ['VS Code', 'Visual Studio', 'Rider'],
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
    section: 'user-terminals-on-quit',
    title: 'When Shellie quits with terminals running',
    words: ['close', 'exit'],
  },
  {
    section: 'user-cost-port',
    title: 'Usage receiver port',
    words: ['OpenTelemetry', 'capture'],
  },
  {
    section: 'user-cost-prices',
    title: 'Prices',
    words: ['rate', 'dollar', 'euro', 'currency', 'invoice'],
  },
  { section: 'user-cost-rates', title: 'Rates', words: ['price', 'token'] },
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
    section: `user-budget-${v}-amount`,
    title: `${BUDGETS[v].name} monthly budget`,
    words: ['spend', 'limit', 'warning', 'month start', 'spread'],
  })),
  { section: 'user-cost-server', title: 'Cost server' },
  {
    section: 'user-brain-home',
    title: 'Company brain home',
    words: ['share'],
  },
  { section: 'user-phone', title: 'Read on your phone', words: ['mobile'] },
  {
    section: 'user-appearance-theme',
    title: 'Theme',
    words: ['dark', 'light', 'colour', 'color', 'appearance'],
  },
  { section: 'user-appearance-splash', title: 'Show splash on start' },
  {
    section: 'user-appearance-notify',
    title: 'Notify when an agent finishes',
    words: ['sound', 'alert', 'notification'],
  },
  { section: 'user-appearance-reading', title: 'Reading nudges' },
  {
    section: 'user-appearance-teams',
    title: 'Try sharing a brain through Teams',
  },
  {
    section: 'user-appearance-telemetry',
    title: 'Send anonymous usage data',
    words: ['telemetry', 'privacy'],
  },
  {
    section: 'user-about-version',
    title: 'Version of Shellie',
    words: ['update', 'about'],
  },
];

export const settingsCommands = (go: Store['go']): Command[] =>
  SETTINGS_PLACES.map(({ section, title, words }) => ({
    id: `settings.${section}`,
    title,
    group: 'settings',
    onlyAsked: true,
    ...(words ? { keywords: words } : {}),
    run: () => go({ kind: 'settings', section }),
  }));
