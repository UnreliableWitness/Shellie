import type { Screen } from './store';

/** The parts of Shellie with a colour of their own (`--area-*` in tokens.css, docs/style.md). */
export type Area = 'work' | 'sprint' | 'brain' | 'bots' | 'cost';

const AREAS: Partial<Record<Screen['kind'], Area>> = {
  home: 'work',
  project: 'work',
  sprint: 'sprint',
  brain: 'brain',
  'brain-new': 'brain',
  'brain-join': 'brain',
  dreams: 'brain',
  dream: 'brain',
  'dream-setup': 'brain',
  bots: 'bots',
  bot: 'bots',
  'bot-edit': 'bots',
  'bot-run': 'bots',
  'bot-try': 'bots',
  'bot-team': 'bots',
  cost: 'cost',
  week: 'cost',
};

/** The area a page is in; null for the pages that are of none (a task, settings, setting things up). */
export const areaOf = (kind: Screen['kind']): Area | null =>
  AREAS[kind] ?? null;
