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

/** An environment with the services in its files. */
export type RunningEnvironment = {
  /** Its name, and its folder under `sources/azure/`. */
  name: string;
  slug: string;
  /** Its traffic is read. When not, the files say how it was. */
  live: boolean;
  /** By file name in its `traffic` folder. */
  services: ReadonlyMap<string, ServiceTraffic>;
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

type System = { name: string; kind: SystemKind };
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
    summary?.startsWith(`${kindWords(k)}, used by `),
  );
  return title && kind
    ? systemKey({ name: title.replace(` (${kind})`, ''), kind })
    : null;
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

  for (const [key, name] of services) {
    const p = servicePaths.get(key)!;
    const here = o.environments.flatMap((env) =>
      [...env.services]
        .filter(([, s]) => s.service.toLowerCase() === key)
        .map(([file, s]) => ({ env, file, s })),
    );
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
    const running = [
      ...new Set(here.filter((h) => !h.s.quiet).map((h) => h.env.name)),
    ];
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
        sources: here.map(
          ({ env, file }) => `${folder(env)}/${TRAFFIC_DIR}/${file}`,
        ),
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
      const file = users
        .flatMap((s) => s.calls)
        .map((c) =>
          pathOf(c.to) === p && c.to.is === 'system' ? c.to.file : null,
        )
        .find((f) => f);
      return users.length
        ? [{ env, users, file: file ?? null, figures: found.map(([f]) => f) }]
        : [];
    });
    const summary = `${kindWords(system.kind)}, used by ${andList([...by.values()].sort())}.`;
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
          ...notRead(env),
          [
            ...(file
              ? [`- ${link('How it is set up', resource(env, file))}`]
              : []),
            ...users.map((s) => {
              const at = servicePaths.get(s.service.toLowerCase())!;
              return `- Used by ${link(s.service, beside(at))}`;
            }),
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
