/** What runs, as it is in a brain's folder. */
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
import { fileCache, mapAtOnce } from '../../fileCache';
import { readPages } from '../../pages';
import { absPath } from '../../paths';
import { parseOverview } from '../render';
import { isBroken, isTraffic, parseTraffic, TRAFFIC_DIR } from './files';
import type { ServiceTraffic } from './model';
import {
  answerOf,
  isRunningPage,
  namesOnPages,
  runningPages,
  sourcesOf,
  targetIn,
  type CodeAnswer,
  type RunningEnvironment,
  type System,
} from './pages';
import { nameOfResource } from './measure';
import {
  isApp,
  resourcesOf,
  systemKind,
  systemsOf,
  type KnownResource,
} from './resources';
import { suggestRepository } from './suggest';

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
 * The services in an environment's `traffic` folder, by file name. One that is held, or that a newer Shellie wrote, fails the whole: without it its service would read as gone. The path of a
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
    else if (text !== null) {
      if (isTraffic(text) && !isBroken(text)) throw new Error(NEWER);
      broken.push(`${AZURE_DIR}/${slug}/${TRAFFIC_DIR}/${name}`);
    }
  }
  return out;
}

const resources = fileCache<KnownResource | null>();

/** The resources an environment's folder has, each read again only when its file changed. */
async function resourcesIn(dir: string): Promise<KnownResource[]> {
  const files = (await names(dir)).filter((n) => n !== AZURE_OVERVIEW);
  const read = await mapAtOnce(files, (name) =>
    ifThere(
      resources.read(
        path.join(dir, name),
        (text) => resourcesOf(new Map([[name, text]]))[0] ?? null,
      ),
    ),
  );
  return read.flatMap((r) => r ?? []);
}

/**
 * The apps and systems of an environment by their files, and its services with every call to such an app as one to a
 * service: an app that logs nothing is one all the same.
 */
function withResources(
  services: ReadonlyMap<string, ServiceTraffic>,
  all: readonly KnownResource[],
  environment: string,
  onPages: ReadonlyMap<string, System>,
): Pick<RunningEnvironment, 'services' | 'apps' | 'systems'> {
  const had = new Map(onPages);
  for (const { to } of [...services.values()].flatMap((s) => s.calls))
    if (to.is === 'system' && to.file)
      had.set(to.file, { name: to.name, kind: to.kind });
  const nameOf = (r: KnownResource) => nameOfResource(r, all, environment, had);
  const claimed = new Set([...services.values()].map((s) => s.file));
  const apps = new Map(
    all
      .filter((r) => isApp(r) && !claimed.has(r.file))
      .map((r) => [r.file, { name: nameOf(r), resource: r.name }]),
  );
  // `shop` in the log and the app `shop-dev`: one service has one name in all environments, so these are one too.
  const homes = new Map<string, string>();
  for (const [name, s] of services) {
    const like = [...apps].filter(
      ([, a]) => a.name.toLowerCase() === s.service.toLowerCase(),
    );
    if (s.file || like.length !== 1) continue;
    homes.set(name, like[0][0]);
    apps.delete(like[0][0]);
  }
  return {
    services: new Map(
      [...services].map(([file, s]) => [
        file,
        {
          ...s,
          file: s.file ?? homes.get(file) ?? null,
          calls: s.calls.map((c) => ({ ...c, to: targetIn(apps, c.to) })),
        },
      ]),
    ),
    apps,
    systems: new Map(
      systemsOf(all).map((r) => [
        r.file,
        { name: nameOf(r), kind: systemKind(r, '', '') },
      ]),
    ),
  };
}

/** Every environment that has something running in the brain, also one that is not read any more. */
async function environmentsOf(
  brainDir: string,
  config: AzureConfig,
  broken: string[],
  existing: ReadonlyMap<string, string>,
  o: Resources,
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
    const all = o.resources ? await resourcesIn(path.join(root, slug)) : [];
    const env = config.environments[at(slug)];
    const overview = env
      ? null
      : await textOf(path.join(root, slug, AZURE_OVERVIEW));
    const name =
      env?.name ?? (overview && parseOverview(overview)?.name) ?? slug;
    const found = {
      name,
      slug,
      live: env !== undefined && readsTraffic(env),
      read: env !== undefined,
      ...withResources(services, all, name, namesOnPages(existing, slug)),
    };
    if (services.size || found.apps.size || found.systems.size) out.push(found);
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

/** Whether the apps, databases and the like that no log told of have a page too: not in a brain with older skills. */
type Resources = { resources: boolean };

async function load(
  brainDir: string,
  config: AzureConfig,
  o: Resources,
): Promise<OnDisk> {
  const existing = new Map<string, string>();
  const foreign: string[] = [];
  const paths = (await names(absPath(brainDir, 'wiki')))
    .map((name) => `wiki/${name}`)
    .filter(isRunningPagePath);
  const texts = await mapAtOnce(paths, (p) => textOf(absPath(brainDir, p)));
  for (const [i, p] of paths.entries()) {
    const text = texts[i]!;
    if (text === null) continue;
    if (isRunningPage(text)) existing.set(p, text);
    else foreign.push(p);
  }
  const repositories = (
    await readPages(brainDir, (p) => REPOSITORY_PAGE_PATH.test(p))
  ).map((p) => {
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
    environments: await environmentsOf(brainDir, config, broken, existing, o),
    broken,
    existing,
    foreign,
    repositories,
  };
}

/**
 * Writes the pages of what runs from the figures and the resources in the folder, and returns the paths it wrote or removed. Call under
 * the brain's git lock: a person's answer given meanwhile is on a page, and is read here.
 */
export async function writeRunningPages(
  brainDir: string,
  config: AzureConfig,
  today: string,
  answers?: ReadonlyMap<string, CodeAnswer>,
  o: Resources = { resources: true },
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
    o,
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
  const { environments, existing, repositories } = await load(
    brainDir,
    config,
    { resources: true },
  );
  const images = new Map<string, Map<string, string[]>>();
  for (const env of environments) {
    const dir = path.join(brainDir, AZURE_DIR, env.slug);
    images.set(
      env.slug,
      new Map((await resourcesIn(dir)).map((r) => [r.file, r.images])),
    );
  }
  const services = [...existing]
    .filter(([p]) => p.startsWith(SERVICE_PAGE_PREFIX))
    .flatMap(([page, text]) => {
      const its = sourcesOf(text);
      // The page's own words for its sources say which figures are its.
      const here = environments.flatMap((env) =>
        [
          ...[...env.services].map(([file, s]) => ({
            env,
            at: `${TRAFFIC_DIR}/${file}`,
            s: { service: s.service, logged: s.logged, file: s.file },
          })),
          ...[...env.apps].map(([file, a]) => ({
            env,
            at: file,
            s: { service: a.name, logged: a.resource, file },
          })),
        ].filter(({ at }) => its.includes(`${AZURE_DIR}/${env.slug}/${at}`)),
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

/** What runs with whose code it is, for the live view. */
export type RunningHere = {
  environments: RunningEnvironment[];
  /** Whose code a service is, by its file in the environment's folder (`traffic/shop.md`, or the resource's own). */
  codeOf: (slug: string, file: string) => CodeAnswer;
  /** The page of a service, by the same; null while it has none. */
  pageOf: (slug: string, file: string) => string | null;
  /** The text of such a page. */
  textOf: (page: string) => string;
  /** The repository of a page: the name in its address. */
  repositoryOf: (page: string) => string | null;
  resourcesOf: (slug: string) => Promise<KnownResource[]>;
};

/** Files only: never runs `az`. */
export async function runningIn(
  brainDir: string,
  config: AzureConfig,
): Promise<RunningHere> {
  const { environments, existing, repositories } = await load(
    brainDir,
    config,
    { resources: true },
  );
  /** The page of a service, by each file it is made of. */
  const pageOf = new Map(
    [...existing]
      .filter(([p]) => p.startsWith(SERVICE_PAGE_PREFIX))
      .flatMap(([page, text]) =>
        sourcesOf(text).map((s) => [s, page] as const),
      ),
  );
  const pageAt = (slug: string, file: string) =>
    pageOf.get(`${AZURE_DIR}/${slug}/${file}`) ?? null;
  return {
    environments,
    codeOf: (slug, file) => answerOf(existing.get(pageAt(slug, file) ?? '')),
    pageOf: pageAt,
    textOf: (page) => existing.get(page) ?? '',
    repositoryOf: (page) =>
      repositories.find((r) => r.page === page)?.name ?? null,
    resourcesOf: (slug) => resourcesIn(path.join(brainDir, AZURE_DIR, slug)),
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
