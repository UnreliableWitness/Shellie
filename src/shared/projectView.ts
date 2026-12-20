/**
 * What the Project view shows of a brain's project and repository pages, and what a person saves from it. Shared by
 * main (which makes the view and saves) and the window.
 */
import type {
  FormProblem,
  ProjectFacts,
  RepositoryFacts,
} from './projectPages';

/** `there`: the page fits the form. `proposed`: there is no page; Shellie proposes these facts. `broken`: a page that does not fit. */
export type ProjectPageState = 'there' | 'proposed' | 'broken';

/** What this computer has of a repository: added by the person, discovered by Shellie, or none of its clones. */
export type RepositoryHere = 'added' | 'discovered' | 'not-here';

export type ProjectViewRepository = {
  /** The repository's name: a clone's name on this computer, else the page's title. */
  name: string;
  /** `wiki/shellie-repo-<name>.md`. */
  path: string;
  state: ProjectPageState;
  facts: RepositoryFacts | null;
  summary: string;
  here: RepositoryHere;
  problems: FormProblem[];
};

export type ProjectView = {
  /** The brain has Shellie's project module (templates v20 or later). */
  ready: boolean;
  project: {
    state: ProjectPageState;
    facts: ProjectFacts | null;
    /** `wiki/shellie-project.md`. */
    path: string;
    /** Why the page does not fit (`broken`), or why nothing can be proposed (no connection here). */
    problems: FormProblem[];
  };
  repositories: ProjectViewRepository[];
  /** Repositories of the project on this computer that cannot be proposed (no remote, an unreadable one), and why. */
  notProposed: { folder: string; reason: string }[];
};

/** What a person saves: the project's facts, and the repositories to write, each with the page's title and summary. */
export type ProjectSave = {
  project?: ProjectFacts;
  repositories: { name: string; facts: RepositoryFacts; summary: string }[];
};
