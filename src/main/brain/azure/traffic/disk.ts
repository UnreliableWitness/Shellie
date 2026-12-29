import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AZURE_DIR,
  AZURE_OVERVIEW,
  environmentSlug,
  type AzureConfig,
} from '../../../../shared/brainAzure';
import { addressName } from '../../../../shared/projectPages';
import {
  isRunningPagePath,
  REPOSITORY_PAGE_PATH,
  SERVICE_PAGE_PREFIX,
} from '../../../../shared/shelliePages';
import {
  NOT_OURS,
  readsTraffic,
  type ServicesView,
} from '../../../../shared/running';
import { readPages } from '../../pages';
import { absPath } from '../../paths';
import { parseOverview } from '../render';
import { isBroken, isTraffic, parseTraffic, TRAFFIC_DIR } from './files';
import type { ServiceTraffic } from './model';
import {
  answerOf,
  isRunningPage,
  runningPages,
  type CodeAnswer,
  type RunningEnvironment,
} from './pages';
import { resourcesOf } from './resources';
import { suggestRepository } from './suggest';

/** What runs, as it is in a brain's folder. */

/** Null for what is not there. Anything else, such as a file that is held, is no reason to take it for gone. */
const ifThere = async <T>(read: Promise<T>): Promise<T | null> => {
  try {
    return await read;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error(UNREADABLE);
  }
};
const UNREADABLE =
  'What the brain knows of the services could not be read. Try again in a moment.';
const NEWER =
  'What the brain knows of the services was written by a newer Shellie. Update Shellie on this computer.';
const names = async (dir: string): Promise<string[]> =>
  ((await ifThere(fs.readdir(dir))) ?? [])
    .filter((n) => n.endsWith('.md'))
    .sort();
const textOf = (file: string) => ifThere(fs.readFile(file, 'utf8'));

/**
 * The services in an environment's `traffic` folder, by file name. A file that is none of ours is left out; one of ours
 * that is held, or that a newer Shellie wrote, fails the whole: without it its service would read as gone. The path of a
 * damaged one goes in `broken`: a next read writes it again.
 */
export async function readTrafficDir(
  brainDir: string,
  slug: string,
  broken: string[] = [],
): Promise<Map<string, ServiceTraffic>> {
  const dir = path.join(brainDir, AZURE_DIR, slug, TRAFFIC_DIR);
  const out = new Map<string, ServiceTraffic>();
  for (const name of await names(dir)) {
    const text = await textOf(path.join(dir, name));
    const s = text === null ? null : parseTraffic(text);
    if (s) out.set(name, s);
    else if (text !== null && isTraffic(text)) {
      if (!isBroken(text)) throw new Error(NEWER);
      broken.push(`${AZURE_DIR}/${slug}/${TRAFFIC_DIR}/${name}`);
    }
  }
  return out;
}

/** Every environment that has services in the brain, also one that is not read any more. */
async function environmentsOf(
  brainDir: string,
  config: AzureConfig,
  broken: string[],
): Promise<RunningEnvironment[]> {
  const root = path.join(brainDir, AZURE_DIR);
  const slugs = (
    (await ifThere(fs.readdir(root, { withFileTypes: true }))) ?? []
  )
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  const order = config.environments.map((e) => environmentSlug(e.name));
  const at = (slug: string) =>
    order.includes(slug) ? order.indexOf(slug) : order.length;
  const out: RunningEnvironment[] = [];
  for (const slug of slugs.sort((a, b) => at(a) - at(b) || (a < b ? -1 : 1))) {
    const services = await readTrafficDir(brainDir, slug, broken);
    if (!services.size) continue;
    const env = config.environments[at(slug)];
    const overview = env
      ? null
      : await textOf(path.join(root, slug, AZURE_OVERVIEW));
    out.push({
      name: env?.name ?? (overview && parseOverview(overview)?.name) ?? slug,
      slug,
      live: env !== undefined && readsTraffic(env),
      services,
    });
  }
  return out;
}

type OnDisk = {
  environments: RunningEnvironment[];
  /** The pages of what runs, by path. */
  existing: Map<string, string>;
  /** Pages with such a name that a person made: never written or removed. */
  foreign: string[];
  /** Damaged files of figures: the pages made of them stay as they are. */
  broken: string[];
  repositories: { page: string; name: string; title: string }[];
};

async function load(brainDir: string, config: AzureConfig): Promise<OnDisk> {
  const existing = new Map<string, string>();
  const foreign: string[] = [];
  for (const name of await names(absPath(brainDir, 'wiki'))) {
    const p = `wiki/${name}`;
    const text = isRunningPagePath(p)
      ? await textOf(absPath(brainDir, p))
      : null;
    if (text === null) continue;
    if (isRunningPage(text)) existing.set(p, text);
    else foreign.push(p);
  }
  const repositories = (await readPages(brainDir))
    .filter((p) => REPOSITORY_PAGE_PATH.test(p.path))
    .map((p) => {
      const address = p.data?.address;
      const title = p.title ?? p.path.slice('wiki/shellie-repo-'.length, -3);
      return {
        page: p.path,
        title,
        name:
          (typeof address === 'string' ? addressName(address) : null) ?? title,
      };
    });
  const broken: string[] = [];
  return {
    environments: await environmentsOf(brainDir, config, broken),
    broken,
    existing,
    foreign,
    repositories,
  };
}

/**
 * Writes the pages of what runs from the figures in the folder, and returns the paths it wrote or removed. Call under
 * the brain's git lock: a person's answer given meanwhile is on a page, and is read here.
 */
export async function writeRunningPages(
  brainDir: string,
  config: AzureConfig,
  today: string,
  answers?: ReadonlyMap<string, CodeAnswer>,
): Promise<string[]> {
  // A brain without a wiki has no pages to put them beside.
  const hasWiki = await fs.stat(absPath(brainDir, 'wiki')).then(
    (s) => s.isDirectory(),
    () => false,
  );
  if (!hasWiki) return [];
  const { environments, existing, foreign, broken, repositories } = await load(
    brainDir,
    config,
  );
  if (!environments.length && !existing.size) return [];
  const { writes, removes } = runningPages({
    environments,
    existing,
    foreign,
    broken,
    repositories: new Map(repositories.map((r) => [r.page, r.title])),
    answers,
    today,
  });
  for (const [p, text] of writes)
    await fs.writeFile(absPath(brainDir, p), text);
  for (const p of removes) await fs.rm(absPath(brainDir, p), { force: true });
  return [...writes.keys(), ...removes];
}

/** The services with what a person said of their code, and what Shellie would say. */
export async function servicesView(
  brainDir: string,
  config: AzureConfig,
): Promise<ServicesView> {
  const { environments, existing, repositories } = await load(brainDir, config);
  const images = new Map<string, Map<string, string[]>>();
  for (const env of environments) {
    const dir = path.join(brainDir, AZURE_DIR, env.slug);
    const files = new Map<string, string>();
    for (const file of new Set(
      [...env.services.values()].flatMap((s) => s.file ?? []),
    )) {
      const text = await textOf(path.join(dir, file));
      if (text !== null) files.set(file, text);
    }
    images.set(
      env.slug,
      new Map(resourcesOf(files).map((r) => [r.file, r.images])),
    );
  }
  const services = [...existing]
    .filter(([p]) => p.startsWith(SERVICE_PAGE_PREFIX))
    .flatMap(([page, text]) => {
      // The page's own words for its sources say which figures are its.
      const here = environments.flatMap((env) =>
        [...env.services]
          .filter(([file]) =>
            text.includes(`${AZURE_DIR}/${env.slug}/${TRAFFIC_DIR}/${file}`),
          )
          .map(([, s]) => ({ env, s })),
      );
      if (!here.length) return [];
      return [
        {
          page,
          name: here[0].s.service,
          environments: [...new Set(here.map((h) => h.env.name))],
          suggestion: suggestRepository(
            {
              names: here.flatMap(({ s }) => [s.service, s.logged]),
              images: here.flatMap(
                ({ env, s }) =>
                  (s.file && images.get(env.slug)?.get(s.file)) || [],
              ),
            },
            repositories,
          ),
          answer: answerOf(text),
        },
      ];
    });
  return {
    services,
    repositories: repositories
      .map(({ page, title }) => ({ page, name: title }))
      .sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)),
  };
}

const UNKNOWN_ANSWER =
  'That service or repository is not in this brain any more';

/** The answers a screen sent, checked against the brain: only its own services and repositories. */
export function checkAnswers(
  view: ServicesView,
  input: Record<string, unknown>,
): Map<string, CodeAnswer> {
  const out = new Map<string, CodeAnswer>();
  for (const [page, said] of Object.entries(input)) {
    const known =
      view.services.some((s) => s.page === page) &&
      (said === NOT_OURS || view.repositories.some((r) => r.page === said));
    if (!known) throw new Error(UNKNOWN_ANSWER);
    out.set(page, said as string);
  }
  return out;
}
