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

/** Whether a source is a file of the project's code (`repo:<repository>/<path>@<commit>`), not a page of the brain. */
export const isCode = (source: string) => source.startsWith('repo:');
/** `repo:web/infra/main.bicep@abc1234` as people read it: `web/infra/main.bicep`. */
export const codeName = (source: string) =>
  source.replace(/^repo:/, '').replace(/@[0-9a-f]{4,40}$/i, '');
