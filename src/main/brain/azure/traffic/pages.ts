import { stringify } from 'yaml';
import { AZURE_DIR } from '../../../../shared/brainAzure';
import { NOT_OURS } from '../../../../shared/running';
import { andList } from '../../../../shared/text';
import {
  isRunningPagePath,
  REPOSITORY_PAGE_PATH,
  SERVICE_PAGE_PREFIX,
  SERVICE_TYPE,
  SYSTEM_PAGE_PREFIX,
  SYSTEM_TYPE,
} from '../../../../shared/shelliePages';
import { splitFrontmatter, str } from '../../pages';
import { esc } from '../render';
import { ownNames, systemWords, TRAFFIC_DIR } from './files';
import {
  SYSTEM_KINDS,
  type ServiceTraffic,
  type SystemKind,
  type Target,
} from './model';

export type System = { name: string; kind: SystemKind };

/** An environment with what its files say. */
export type RunningEnvironment = {
  /** Its name, and its folder under `sources/azure/`. */
  name: string;
  slug: string;
  /** Its traffic is read. When not, the files say how it was. */
  live: boolean;
  /** By file name in its `traffic` folder. */
  services: ReadonlyMap<string, ServiceTraffic>;
  /** Azure is still read here. */
  read: boolean;
  /** The apps no service is known to run in, by the file of their resource. */
  apps: ReadonlyMap<string, { name: string; resource: string }>;
  /** The databases, queues, storage and the like, by the file of their resource. */
  systems: ReadonlyMap<string, System>;
};

/** Where a service's code is, as a person said: a repository's page, `not-ours`, or null while nobody said. */
export type CodeAnswer = string | null;
export { NOT_OURS };

/** What a person said of a service, from its page. */
export function answerOf(page: string | null | undefined): CodeAnswer {
  const data = page ? splitFrontmatter(page).data : null;
  if (!data) return null;
  if (data.code === NOT_OURS) return NOT_OURS;
  const repo = str(data.runsRepository);
  return data.code === 'known' && repo && REPOSITORY_PAGE_PATH.test(repo)
    ? repo
    : null;
}

/** The files a page is made of, by their path in the brain. */
export function sourcesOf(page: string): string[] {
  const list = splitFrontmatter(page).data?.sources;
  return Array.isArray(list)
    ? list.filter((s): s is string => typeof s === 'string')
    : [];
}

/**
 * What a call goes to: one to an app is one to a service, also when that app logs nothing. `apps` are those no service is
 * known to run in.
 */
export function targetIn(
  apps: ReadonlyMap<string, { name: string }>,
  to: Target,
): Target {
  const app = to.is === 'system' && to.file ? apps.get(to.file) : null;
  return app ? { is: 'service', name: app.name } : to;
}

/** Whether a page is one of what runs, and not a person's own with such a name. */
export function isRunningPage(text: string): boolean {
  const type = splitFrontmatter(text).data?.type;
  return type === SERVICE_TYPE || type === SYSTEM_TYPE;
}

const CODE = '## Code';

/** Text for the words of a link: a bracket in it would end them. */
const linkText = (s: string) =>
  esc(s).replace(/[[\]]/g, (c) => (c === '[' ? '(' : ')'));
const link = (text: string, to: string) => `[${linkText(text)}](${to})`;
const beside = (page: string) => page.slice('wiki/'.length);

const codeLines = (
  answer: CodeAnswer,
  repositories: ReadonlyMap<string, string>,
) =>
  answer === NOT_OURS
    ? 'Not ours: a person said so.'
    : answer
      ? `Its code is in ${link(repositories.get(answer) ?? answer, beside(answer))}: a person said so.`
      : "Not known. A person can say it on the brain's Sources page, under Azure.";

/** A page as text, or the page that is there when only its day would change. */
function page(
  front: Record<string, unknown>,
  body: string[],
  existing: string | undefined,
  today: string,
): string {
  const text = (day: unknown) =>
    `---\n${stringify({ ...front, last_updated: day }, { lineWidth: 0 })}---\n\n${body.join('\n\n')}\n`;
  if (existing !== undefined) {
    const day = splitFrontmatter(existing).data?.last_updated;
    if (
      typeof day === 'string' &&
      existing.replaceAll('\r\n', '\n') === text(day)
    )
      return existing;
  }
  return text(today);
}

const kindWords = (kind: SystemKind) => {
  const words = systemWords(kind);
  return `${words[0].toUpperCase()}${words.slice(1)}`;
};
const systemKey = (s: System) => `${s.kind} ${s.name.toLowerCase()}`;
/** The key of the system a page is of: its summary says the kind, and its title too when another has its name. */
function systemKeyOf(page: string): string | null {
  const { data } = splitFrontmatter(page);
  const [title, summary] = [str(data?.title), str(data?.summary)];
  const kind = SYSTEM_KINDS.find((k) =>
    [', used by ', ' in '].some((then) =>
      summary?.startsWith(`${kindWords(k)}${then}`),
    ),
  );
  return title && kind
    ? systemKey({ name: title.replace(` (${kind})`, ''), kind })
    : null;
}

/**
 * What each resource of an environment is called on the page it has, by its file: a new resource with a like name takes
 * no page over.
 */
export function namesOnPages(
  existing: ReadonlyMap<string, string>,
  slug: string,
): Map<string, System> {
  const out = new Map<string, System>();
  const under = `${AZURE_DIR}/${slug}/`;
  for (const [p, text] of existing) {
    const data = splitFrontmatter(text).data;
    const title = str(data?.title);
    const kind = p.startsWith(SERVICE_PAGE_PREFIX)
      ? 'app without a log'
      : SYSTEM_KINDS.find((k) => systemKeyOf(text)?.startsWith(`${k} `));
    if (!title || !kind) continue;
    for (const s of sourcesOf(text)) {
      const file = s.startsWith(under) ? s.slice(under.length) : '';
      if (file && !file.includes('/'))
        out.set(file, { name: title.replace(` (${kind})`, ''), kind });
    }
  }
  return out;
}

/**
 * The pages of what runs, from every environment's files: one per service and one per system, for all environments
 * together. `existing` are the pages the brain has; what a person said on them stays, unless its repository's page is
 * gone. `answers` are new ones, by page. `repositories` are the titles of the repository pages, by path. Pure: the same
 * again writes nothing.
 */
export function runningPages(o: {
  environments: readonly RunningEnvironment[];
  existing: ReadonlyMap<string, string>;
  /** Pages of a person that have such a name: left alone. */
  foreign?: readonly string[];
  /** Damaged files of figures: a page made of one stays. */
  broken?: readonly string[];
  repositories: ReadonlyMap<string, string>;
  answers?: ReadonlyMap<string, CodeAnswer>;
  today: string;
}): { writes: Map<string, string>; removes: string[] } {
  const services = new Map<string, string>();
  const systems = new Map<string, System>();
  for (const env of o.environments)
    for (const s of env.services.values()) {
      const key = s.service.toLowerCase();
      if (!services.has(key)) services.set(key, s.service);
      for (const { to } of s.calls)
        if (to.is === 'system' && !systems.has(systemKey(to)))
          systems.set(systemKey(to), to);
    }
  for (const env of o.environments) {
    for (const { name } of env.apps.values())
      if (!services.has(name.toLowerCase()))
        services.set(name.toLowerCase(), name);
    for (const s of env.systems.values())
      if (!systems.has(systemKey(s))) systems.set(systemKey(s), s);
  }

  // Each keeps the page it has: other pages point at it.
  const paths = (
    prefix: string,
    names: ReadonlyMap<string, string>,
    keyOf: (page: string) => string | null,
  ) => {
    const taken = new Map<string, string>();
    const own = (p: string) => p.slice(prefix.length, -'.md'.length);
    for (const p of o.foreign ?? [])
      if (p.startsWith(prefix)) taken.set(`? ${p}`, own(p));
    for (const [p, text] of o.existing) {
      if (!p.startsWith(prefix) || !isRunningPagePath(p)) continue;
      const key = keyOf(text);
      taken.set(key && !taken.has(key) ? key : `? ${p}`, own(p));
    }
    return new Map(
      [
        ...ownNames(
          [...names].map(([key, name]) => ({ key, name })),
          taken,
        ),
      ].map(([key, name]) => [key, `${prefix}${name}.md`]),
    );
  };
  const servicePaths = paths(
    SERVICE_PAGE_PREFIX,
    services,
    (page) => str(splitFrontmatter(page).data?.title)?.toLowerCase() ?? null,
  );
  const systemPaths = paths(
    SYSTEM_PAGE_PREFIX,
    new Map([...systems].map(([key, s]) => [key, s.name])),
    systemKeyOf,
  );
  /** A system's name, with its kind when another has the same. */
  const titleOf = (s: System) =>
    [...systems.values()].filter(
      (x) => x.name.toLowerCase() === s.name.toLowerCase(),
    ).length > 1
      ? `${s.name} (${s.kind})`
      : s.name;
  const nameOf = (t: Target) => (t.is === 'service' ? t.name : titleOf(t));
  /** The page of what is called; none for a service that is not in the brain any more. */
  const pathOf = (t: Target) =>
    t.is === 'service'
      ? servicePaths.get(t.name.toLowerCase())
      : systemPaths.get(systemKey(t));

  const pages = new Map<string, string>();
  const put = (
    p: string,
    front: Record<string, unknown>,
    body: string[],
  ): void => {
    pages.set(p, page(front, body, o.existing.get(p), o.today));
  };
  const folder = (env: RunningEnvironment) => `${AZURE_DIR}/${env.slug}`;
  const resource = (env: RunningEnvironment, file: string) =>
    `../${folder(env)}/${file}`;
  const notRead = (env: RunningEnvironment) =>
    env.live ? [] : ['Its traffic is not read any more: this is how it was.'];
  const gone = (env: RunningEnvironment) =>
    env.read ? [] : ['Azure is not read here any more: this is how it was.'];
  /** Its figures are damaged: the page stays as it is until a read has them again. */
  const isBroken = (p: string) =>
    o.broken?.some((file) => o.existing.get(p)?.includes(file)) === true;

  for (const [key, name] of services) {
    const p = servicePaths.get(key)!;
    const here = o.environments.flatMap((env) =>
      [...env.services]
        .filter(([, s]) => s.service.toLowerCase() === key)
        .map(([file, s]) => ({ env, file, s })),
    );
    const apps = o.environments.flatMap((env) =>
      [...env.apps]
        .filter(([, a]) => a.name.toLowerCase() === key)
        .map(([file, a]) => ({ env, file, resource: a.resource })),
    );
    if (!here.length && isBroken(p)) {
      pages.set(p, o.existing.get(p)!);
      continue;
    }
    const said =
      o.answers && o.answers.has(p)
        ? o.answers.get(p)!
        : answerOf(o.existing.get(p));
    const answer =
      said && said !== NOT_OURS && !o.repositories.has(said) ? null : said;
    const called = (is: Target['is']) => {
      const found = new Map<string, Target>();
      for (const { s } of here)
        for (const { to } of s.calls) {
          const at = to.is === is ? pathOf(to) : undefined;
          if (at && at !== p) found.set(at, to);
        }
      return [...found].sort(([a], [b]) => (a < b ? -1 : 1));
    };
    const calls = called('service');
    const uses = called('system');
    const running = o.environments
      .filter(
        (env) =>
          here.some((h) => h.env === env && !h.s.quiet) ||
          apps.some((a) => a.env === env),
      )
      .map((env) => env.name);
    const names = (list: [string, Target][]) =>
      andList(list.map(([, t]) => nameOf(t)));
    const summary = [
      running.length
        ? `A service that runs in ${andList(running)}.`
        : 'A service that has not been seen lately.',
      ...(calls.length ? [`It calls ${names(calls)}.`] : []),
      ...(uses.length ? [`It uses ${names(uses)}.`] : []),
    ].join(' ');
    put(
      p,
      {
        title: name,
        summary,
        type: SERVICE_TYPE,
        code: answer === NOT_OURS ? NOT_OURS : answer ? 'known' : 'not-known',
        ...(answer && answer !== NOT_OURS && { runsRepository: answer }),
        ...(calls.length && { callsService: calls.map(([at]) => at) }),
        ...(uses.length && { usesSystem: uses.map(([at]) => at) }),
        sources: [
          ...here.map(
            ({ env, file }) => `${folder(env)}/${TRAFFIC_DIR}/${file}`,
          ),
          ...apps.map(({ env, file }) => `${folder(env)}/${file}`),
        ],
      },
      [
        `# ${esc(name)}`,
        esc(summary),
        ...here.flatMap(({ env, file, s }) => [
          `## ${esc(env.name)}`,
          ...notRead(env),
          ...(s.quiet ? [`Quiet: last seen ${s.quiet}.`] : []),
          [
            s.file
              ? `- Runs in ${link(s.logged, resource(env, s.file))}`
              : `- Logs as ${esc(s.logged)}; where it runs is not known`,
            ...s.calls.map((c) => {
              const at = pathOf(c.to);
              const called = at
                ? link(nameOf(c.to), beside(at))
                : esc(nameOf(c.to));
              const what =
                c.to.is === 'service'
                  ? `Calls ${called}`
                  : `Uses ${called}, ${systemWords(c.to.kind)}`;
              return `- ${what}${c.quiet ? ` (quiet, last seen ${c.quiet})` : ''}`;
            }),
            `- ${link('How often, how long and what fails', resource(env, `${TRAFFIC_DIR}/${file}`))}`,
          ].join('\n'),
        ]),
        ...apps.flatMap(({ env, file, resource: name }) => [
          `## ${esc(env.name)}`,
          ...gone(env),
          [
            `- Runs in ${link(name, resource(env, file))}`,
            env.live
              ? '- It logs nothing that was read, so what it calls is not known'
              : '- Its traffic is not read, so what it calls is not known',
          ].join('\n'),
        ]),
        CODE,
        codeLines(answer, o.repositories),
      ],
    );
  }

  for (const [key, system] of systems) {
    const name = titleOf(system);
    const p = systemPaths.get(key)!;
    const by = new Map<string, string>();
    const here = o.environments.flatMap((env) => {
      const found = [...env.services].filter(([, s]) =>
        s.calls.some((c) => pathOf(c.to) === p),
      );
      const users = found.map(([, s]) => s);
      for (const s of users)
        by.set(servicePaths.get(s.service.toLowerCase())!, s.service);
      const file =
        users
          .flatMap((s) => s.calls)
          .map((c) =>
            pathOf(c.to) === p && c.to.is === 'system' ? c.to.file : null,
          )
          .find((f) => f) ??
        [...env.systems].find(([, s]) => systemKey(s) === key)?.[0];
      return users.length || file
        ? [{ env, users, file: file ?? null, figures: found.map(([f]) => f) }]
        : [];
    });
    if (!by.size && isBroken(p)) {
      pages.set(p, o.existing.get(p)!);
      continue;
    }
    const summary = by.size
      ? `${kindWords(system.kind)}, used by ${andList([...by.values()].sort())}.`
      : `${kindWords(system.kind)} in ${andList(here.map((h) => h.env.name))}.`;
    put(
      p,
      {
        title: name,
        summary,
        type: SYSTEM_TYPE,
        sources: here.flatMap(({ env, file, figures }) => [
          ...(file ? [`${folder(env)}/${file}`] : []),
          ...figures.map((f) => `${folder(env)}/${TRAFFIC_DIR}/${f}`),
        ]),
      },
      [
        `# ${esc(name)}`,
        esc(summary),
        ...here.flatMap(({ env, users, file }) => [
          `## ${esc(env.name)}`,
          ...(users.length ? notRead(env) : gone(env)),
          [
            ...(file
              ? [`- ${link('How it is set up', resource(env, file))}`]
              : []),
            ...users.map((s) => {
              const at = servicePaths.get(s.service.toLowerCase())!;
              return `- Used by ${link(s.service, beside(at))}`;
            }),
            ...(users.length
              ? []
              : [
                  env.live
                    ? '- No service was seen using it'
                    : '- Traffic is not read here, so who uses it is not known',
                ]),
          ].join('\n'),
        ]),
      ],
    );
  }

  return {
    writes: new Map(
      [...pages].filter(([p, text]) => o.existing.get(p) !== text),
    ),
    removes: [...o.existing]
      .filter(
        ([p, text]) =>
          !pages.has(p) && !o.broken?.some((file) => text.includes(file)),
      )
      .map(([p]) => p)
      .sort(),
  };
}

/**
 * `page` with what `from` says of its code: two people read Azure or answered at the same time, and an answer is never
 * lost to a read. The next read writes the page as a whole again.
 */
export function withAnswerOf(page: string, from: string): string {
  const answer = answerOf(from);
  const lf = (t: string) => t.replaceAll('\r\n', '\n');
  const [head, code] = [
    lf(page).lastIndexOf(`\n${CODE}\n`),
    lf(from).lastIndexOf(`\n${CODE}\n`),
  ];
  const text =
    head >= 0 && code >= 0
      ? lf(page).slice(0, head) + lf(from).slice(code)
      : lf(page);
  return text.replace(/^---\n[\s\S]*?\n---\n/, (front) =>
    front
      .replace(/^runsRepository:.*\n/m, '')
      .replace(
        /^code:.*\n/m,
        answer === NOT_OURS
          ? `code: ${NOT_OURS}\n`
          : answer
            ? `code: known\nrunsRepository: ${answer}\n`
            : 'code: not-known\n',
      ),
  );
}
