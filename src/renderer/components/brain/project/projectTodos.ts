/**
 * The pure part of the Project screen's "This computer": the report's problem lines made into to-dos, one per thing
 * the person does, and what is left over. No React. The words are the screen's own ("part", not "repository").
 */
import { rangeWords } from '../../../../shared/projectNeeds';
import { isUnderWay, type FetchState } from '../../../../shared/projectFetch';
import {
  isNotChecked,
  isProblemLine,
  type ReportLine,
} from '../../../../shared/projectReport';
import { andList, plural } from '../../../../shared/text';

/** One thing to do. `lines[0]` gives the fix; the others are the same thing for another part. */
export type Todo = {
  id: string;
  title: string;
  why: string;
  lines: ReportLine[];
};

/** Where a to-do stands in the list: sign-in, pages, parts, tools, commands to accept, missing files, agent. */
const RANK = {
  'sign-in': 0,
  pages: 1,
  repository: 2,
  need: 3,
  commands: 4,
  'local-file': 5,
  agent: 6,
} as const;

const unique = (xs: readonly string[]): string[] => [...new Set(xs)];

const rangeOf = (l: ReportLine): string => {
  const words = rangeWords(l.need?.range ?? '');
  return words === 'any version' ? '' : words;
};

function toolTodo(toolId: string, lines: ReportLine[]): Todo {
  const name = lines[0].need?.tool ?? toolId;
  // One name per part, by its address: two parts may share a name.
  const parts = [
    ...new Map(
      lines.flatMap((l) =>
        l.repository
          ? [[l.identity ?? l.repository, l.repository] as const]
          : [],
      ),
    ).values(),
  ];
  const ranges = unique(lines.map(rangeOf));
  const found = lines.find((l) => l.need?.found)?.need?.found ?? null;
  const verb = found ? 'Update' : 'Install';
  const title =
    ranges.length === 1
      ? `${verb} ${name} ${ranges[0]}`.trim()
      : `${verb} ${name}`;
  const needs =
    ranges.length === 1
      ? `${andList(parts)} cannot run without it.`
      : unique(
          lines.map((l) => `${l.repository} needs ${rangeOf(l) || 'it'}.`),
        ).join(' ');
  return {
    id: `tool:${toolId}`,
    title,
    why: found ? `${needs} This computer has ${found}.` : needs,
    lines,
  };
}

/** The to-dos the lines make, in order; `fetches` keeps a part that is being fetched in the list. */
export function todosOf(
  lines: readonly ReportLine[],
  fetches: Record<string, FetchState>,
): Todo[] {
  const ranked: { rank: number; todo: Todo }[] = [];
  const tools = new Map<string, ReportLine[]>();
  for (const l of lines) {
    const underWay =
      l.about === 'repository' &&
      (l.state === 'fetching' ||
        (l.identity !== undefined &&
          fetches[l.identity] !== undefined &&
          isUnderWay(fetches[l.identity])));
    if (!isProblemLine(l) && !underWay) continue;
    const add = (todo: Todo) =>
      ranked.push({ rank: RANK[l.about as keyof typeof RANK], todo });
    switch (l.about) {
      case 'sign-in':
        add({
          id: 'sign-in',
          title: `Sign in to ${/github/i.test(l.text) ? 'GitHub' : 'Azure DevOps'}`,
          why: l.text,
          lines: [l],
        });
        break;
      case 'pages':
        add({
          id: 'pages',
          title: "Fix the project's pages",
          why: l.text,
          lines: [l],
        });
        break;
      case 'repository':
        add(
          l.fix?.kind === 'confirm-fork'
            ? {
                id: l.id,
                title: `Is this the right folder for ${l.repository}?`,
                why: l.text,
                lines: [l],
              }
            : {
                id: l.id.startsWith('repo:') ? l.id : `repo:${l.identity}`,
                title: `Download ${l.repository}`,
                why: 'This part is not on your computer yet.',
                lines: [l],
              },
        );
        break;
      case 'need': {
        const id = l.need?.toolId;
        if (!id) break;
        tools.set(id, [...(tools.get(id) ?? []), l]);
        break;
      }
      case 'commands':
        add({
          id: l.id,
          title: `${l.repository}'s commands changed`,
          why: 'Shellie runs them only after you say yes.',
          lines: [l],
        });
        break;
      case 'local-file': {
        const entry =
          l.fix?.kind === 'choose-file'
            ? l.fix.entry
            : l.id.split(':').slice(2).join(':');
        add({
          id: l.id,
          title: `${l.repository} needs ${entry}`,
          // Missing: Shellie's own words. Refused (outside the repository, a link in its place): main's sentence.
          why:
            l.fix?.kind === 'choose-file'
              ? 'Shellie copies it into each task, and it is not on this computer yet.'
              : l.text,
          lines: [l],
        });
        break;
      }
      case 'agent':
        add({ id: 'agent', title: 'Set up an agent', why: l.text, lines: [l] });
        break;
    }
  }
  for (const [id, group] of tools)
    ranked.push({ rank: RANK.need, todo: toolTodo(id, group) });
  // Stable: the lines keep their own order inside a rank.
  return ranked
    .map((r, i) => ({ ...r, i }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((r) => r.todo);
}

/** The lines that are not to-dos: fine ones, ones Shellie could not check, and ones the person checks. Bots are left out. */
export function restOf(lines: readonly ReportLine[]): {
  fine: ReportLine[];
  unchecked: ReportLine[];
  yours: ReportLine[];
} {
  const rest = {
    fine: [] as ReportLine[],
    unchecked: [] as ReportLine[],
    yours: [] as ReportLine[],
  };
  for (const l of lines) {
    if (l.about === 'bots') continue;
    if (l.state === 'self-check') rest.yours.push(l);
    else if (isNotChecked(l)) rest.unchecked.push(l);
    else if (l.state === 'ok') rest.fine.push(l);
  }
  return rest;
}

/**
 * The heading over the to-dos, or the words the status line stands on when there are none. The things the person
 * checks themselves are no heading: the status line says them as tags (`checkTag`).
 */
export function heading(todos: number, lines: readonly ReportLine[]): string {
  if (todos > 0)
    return `${plural(todos, 'thing')} left to set up on this computer`;
  if (lines.some((l) => l.state === 'checking'))
    return 'Checking this computer…';
  if (restOf(lines).unchecked.length > 0)
    return 'Some things could not be checked';
  return 'This computer is ready';
}

/** The short words of a line the person checks themselves: "Aspire.AppHost.Sdk 13.4.6 or newer", "Vault". */
export function checkTag(l: ReportLine): string {
  if (l.need) {
    const range = rangeOf(l);
    return range ? `${l.need.tool} ${range}` : l.need.tool;
  }
  return l.text
    .replace(/^Check this yourself:\s*/, '')
    .replace(/\.\s*$/, '')
    .trim();
}
