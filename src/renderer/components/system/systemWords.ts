import type { SystemComponent } from '../../../shared/systemMap';

const KIND_WORDS: Record<string, string> = {
  system: 'system',
  website: 'website',
  api: 'API',
  function: 'function',
  'container-app': 'container app',
  'app-service': 'app service',
  database: 'database',
  storage: 'storage',
  queue: 'queue',
  cache: 'cache',
  'key-vault': 'key vault',
  monitoring: 'monitoring',
  cms: 'CMS',
  erp: 'ERP',
  identity: 'sign-in',
  external: 'outside system',
  person: 'people',
};

/** A kind as people say it; a word Shellie does not know is shown as written, none as "part". */
export const kindWords = (kind: string | null) =>
  kind ? (KIND_WORDS[kind] ?? kind.replace(/-/g, ' ')) : 'part';

/** What a kind is drawn as: its colour family on the map. */
export type Tone = 'app' | 'data' | 'secret' | 'watch' | 'outside' | 'plain';
const TONES: Record<string, Tone> = {
  system: 'app',
  website: 'app',
  api: 'app',
  function: 'app',
  'container-app': 'app',
  'app-service': 'app',
  database: 'data',
  storage: 'data',
  queue: 'data',
  cache: 'data',
  'key-vault': 'secret',
  identity: 'secret',
  monitoring: 'watch',
  cms: 'outside',
  erp: 'outside',
  external: 'outside',
  person: 'outside',
};
export const toneOf = (kind: string | null): Tone =>
  (kind && TONES[kind]) || 'plain';
/** Each tone on a dark page and on a light one; they differ in lightness as well as hue. */
export const TONE_COLOR: Record<Tone, { dark: string; light: string }> = {
  app: { dark: '#5fb0f0', light: '#0b6fd1' },
  data: { dark: '#4cc2a8', light: '#0b7f6a' },
  secret: { dark: '#e0b04f', light: '#946200' },
  watch: { dark: '#b79bf5', light: '#6a45d6' },
  outside: { dark: '#e89a6c', light: '#b5541c' },
  plain: { dark: '#a3a19c', light: '#5c5b58' },
};

const ENV_WORDS: Record<string, string> = {
  dev: 'Dev',
  development: 'Development',
  test: 'Test',
  tst: 'Test',
  qa: 'QA',
  uat: 'UAT',
  acc: 'Acceptance',
  acceptance: 'Acceptance',
  staging: 'Staging',
  stage: 'Staging',
  preprod: 'Pre-production',
  prod: 'Production',
  prd: 'Production',
  production: 'Production',
};
/** An environment as a label: `qa` is QA, `production` is Production, another name with its first letter up. */
export const envLabel = (env: string) =>
  ENV_WORDS[env] ?? env.charAt(0).toUpperCase() + env.slice(1);

/** What a part is called in an environment, as the line under its title on the map; null: say its kind. */
export function nameIn(c: SystemComponent, env: string | null): string | null {
  if (!env) return null;
  const e = c.environments[env];
  if (!e) return null;
  if (e.absent) return `not in ${envLabel(env)}`;
  return e.name ?? e.group;
}

/** `sources/2026-11-02-architecture.md` as a name to click: `2026-11-02-architecture`. */
export const sourceName = (path: string) =>
  path.replace(/^.*\//, '').replace(/\.[a-z0-9]+$/i, '');

/** "1 part", "5 parts". */
export const parts = (n: number) => `${n} ${n === 1 ? 'part' : 'parts'}`;
