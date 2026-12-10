import type { SystemComponent } from '../../../shared/systemMap';
import { kindInfo } from './systemKinds';

/** A kind as people say it; a word Shellie does not know is shown as written, none as "part". */
export const kindWords = (kind: string | null) => kindInfo(kind).words;

/** What a kind is drawn as: its colour family on the map. */
export type Tone = 'app' | 'data' | 'secret' | 'watch' | 'outside' | 'plain';
export const toneOf = (kind: string | null): Tone => kindInfo(kind).tone;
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
