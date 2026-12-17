import type { GithubBoard } from '../../../shared/types';
import { TrackerError } from '../TrackerError';
import type { GitHubClient } from './GitHubClient';

export type BoardIssue = {
  number: number;
  title: string;
  url: string;
  repo: string;
  assignees: string[];
  labels: string[];
  issueType: string | null;
  /** The Status option's name; null when the item has none. */
  status: string | null;
  /** The iteration of the board's iteration field; null when the item is in none. */
  iterationId: string | null;
  closed: boolean;
  /** Closed as not planned or as a duplicate. */
  closedAsNotPlanned: boolean;
  /** The parent issue, when it belongs to the connection's owner. */
  parentNumber: number | null;
  parentRepo: string | null;
};

export interface BoardIteration {
  id: string;
  title: string;
  /** The first day, YYYY-MM-DD. */
  startDate: string;
  /** In days. */
  duration: number;
  completed: boolean;
}

export type BoardRead = {
  projectId: string;
  /** The Status field's options, in the board's order. */
  options: { id: string; name: string }[];
  /** Open and closed issues; callers that list open issues filter `!closed`. */
  issues: BoardIssue[];
  /** The iteration field's iterations, then its completed ones; [] without one. */
  iterations: BoardIteration[];
};

type IterationNode = {
  id: string;
  title: string;
  startDate: string;
  duration: number;
};

type FieldNode = {
  __typename?: string;
  id?: string;
  name?: string;
  options?: { id: string; name: string }[];
  configuration?: {
    iterations?: IterationNode[];
    completedIterations?: IterationNode[];
  };
};
type ItemNode = {
  content: {
    __typename?: string;
    number?: number;
    title?: string;
    url?: string;
    state?: string;
    stateReason?: string | null;
    parent?: {
      number: number;
      repository: { name: string; owner: { login: string } };
    } | null;
    repository?: { name: string; owner: { login: string } };
    assignees?: { nodes: { login: string }[] };
    labels?: { nodes: { name: string }[] };
    issueType?: { name: string } | null;
  } | null;
  fieldValues?: {
    nodes: {
      __typename?: string;
      name?: string;
      iterationId?: string;
      field?: { id?: string };
    }[];
  };
};
type Root = {
  projectV2: {
    id: string;
    title: string;
    fields: { nodes: FieldNode[] };
    items: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: ItemNode[];
    };
  } | null;
} | null;

const FIELDS = `__typename ... on ProjectV2SingleSelectField{ id name options{ id name } } ... on ProjectV2IterationField{ id name configuration{ iterations{ id title startDate duration } completedIterations{ id title startDate duration } } }`;
const ITEMS = `id content{ __typename ... on Issue{ number title url state stateReason parent{ number repository{ name owner{ login } } } repository{ name owner{ login } } assignees(first:5){nodes{login}} labels(first:20){nodes{name}} issueType{ name } } } fieldValues(first:20){ nodes{ __typename ... on ProjectV2ItemFieldSingleSelectValue{ name optionId field{ ... on ProjectV2SingleSelectField{ id name } } } ... on ProjectV2ItemFieldIterationValue{ iterationId field{ ... on ProjectV2IterationField{ id } } } } }`;

export function boardQuery(kind: 'organization' | 'user'): string {
  return `query($login:String!,$number:Int!,$after:String){ ${kind}(login:$login){ projectV2(number:$number){ id title fields(first:20){ nodes{ ${FIELDS} } } items(first:100,after:$after){ pageInfo{ hasNextPage endCursor } nodes{ ${ITEMS} } } } } }`;
}

const MAX_PAGES = 20;
const TTL_MS = 30_000;

/** Reads a board's issues and iterations, paged, and keeps the read for 30 seconds. */
export class BoardReader {
  private inflight: Promise<BoardRead> | null = null;
  private cached: { at: number; read: BoardRead } | null = null;

  constructor(
    private readonly client: GitHubClient,
    private readonly owner: string,
    private readonly kind: 'organization' | 'user',
    private readonly board: GithubBoard,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts drops: a read that began before a drop must not fill the cache afterwards. */
  private generation = 0;

  drop(): void {
    this.generation++;
    this.cached = null;
    this.inflight = null;
  }

  read(): Promise<BoardRead> {
    if (this.cached && this.now() - this.cached.at < TTL_MS)
      return Promise.resolve(this.cached.read);
    if (this.inflight) return this.inflight;
    const started = this.generation;
    const run = this.fetch().then(
      (read) => {
        if (started === this.generation) this.cached = { at: this.now(), read };
        return read;
      },
      (e: unknown) => {
        throw e;
      },
    );
    const clear = () => {
      if (this.inflight === run) this.inflight = null;
    };
    run.then(clear, clear);
    this.inflight = run;
    return run;
  }

  private async fetch(): Promise<BoardRead> {
    const query = boardQuery(this.kind);
    const owner = this.owner.toLowerCase();
    let projectId = '';
    let options: { id: string; name: string }[] = [];
    const issues: BoardIssue[] = [];
    let iterations: BoardIteration[] = [];
    const iterationFieldId = this.board.iterationFieldId;
    let after: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const data: Record<string, Root> = await this.client.graphql(query, {
        login: this.owner,
        number: this.board.number,
        after,
      });
      const project = data?.[this.kind]?.projectV2;
      if (!project) {
        throw new TrackerError(
          'not-found',
          'GitHub has no such board. Check the board in the project settings.',
        );
      }
      projectId = project.id;
      if (page === 0) {
        const status = project.fields.nodes.find(
          (f) => f.id !== undefined && f.id === this.board.statusFieldId,
        );
        options = status?.options ?? [];
        const field = iterationFieldId
          ? project.fields.nodes.find((f) => f.id === iterationFieldId)
          : undefined;
        const config = field?.configuration;
        const of = (nodes: IterationNode[] | undefined, completed: boolean) =>
          (nodes ?? []).map((n): BoardIteration => ({
            id: n.id,
            title: n.title,
            startDate: n.startDate,
            duration: n.duration,
            completed,
          }));
        iterations = [
          ...of(config?.iterations, false),
          ...of(config?.completedIterations, true),
        ];
      }
      for (const node of project.items.nodes) {
        const c = node.content;
        if (!c || c.__typename !== 'Issue') continue;
        if (!c.repository || c.repository.owner.login.toLowerCase() !== owner)
          continue;
        const status = node.fieldValues?.nodes.find(
          (v) =>
            v.__typename === 'ProjectV2ItemFieldSingleSelectValue' &&
            v.field?.id === this.board.statusFieldId,
        );
        const iteration = iterationFieldId
          ? node.fieldValues?.nodes.find(
              (v) =>
                v.__typename === 'ProjectV2ItemFieldIterationValue' &&
                v.field?.id === iterationFieldId,
            )
          : undefined;
        const closed = c.state === 'CLOSED';
        const parent =
          c.parent && c.parent.repository.owner.login.toLowerCase() === owner
            ? c.parent
            : null;
        issues.push({
          number: c.number ?? 0,
          title: c.title ?? '',
          url: c.url ?? '',
          repo: c.repository.name,
          assignees: c.assignees?.nodes.map((a) => a.login) ?? [],
          labels: c.labels?.nodes.map((l) => l.name) ?? [],
          issueType: c.issueType?.name ?? null,
          status: status?.name ?? null,
          iterationId: iteration?.iterationId ?? null,
          closed,
          closedAsNotPlanned:
            closed &&
            (c.stateReason === 'NOT_PLANNED' || c.stateReason === 'DUPLICATE'),
          parentNumber: parent?.number ?? null,
          parentRepo: parent?.repository.name ?? null,
        });
      }
      if (!project.items.pageInfo.hasNextPage) break;
      after = project.items.pageInfo.endCursor;
    }
    return { projectId, options, issues, iterations };
  }
}
