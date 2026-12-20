/**
 * What the Project view shows of a brain's project and repository pages, and what a person saves from it. Shared by
 * main (which makes the view and saves) and the window.
 */
import type { SuggestionsUsed } from './projectRelations';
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
  /** The identity of `facts.address` (see `remoteIdentity`); null when the view has no facts (a broken page). */
  identity: string | null;
  summary: string;
  here: RepositoryHere;
  /** The repository on this computer the card stands for (an added one before a discovered one); absent when not here. */
  repoId?: string;
  problems: FormProblem[];
};

/** A bot of the brain, as the project card names it. */
export type ProjectViewBot = { id: string; name: string };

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
    /** The title of the GitHub board the page names, when this computer's connection knows it; else absent. */
    boardTitle?: string | null;
  };
  repositories: ProjectViewRepository[];
  /**
   * The bots this brain has (its bot pages), by id and name: what the project card offers to tick. A page Shellie
   * cannot read is listed by its id.
   */
  bots: ProjectViewBot[];
  /** Repositories of the project on this computer that cannot be proposed (no remote, an unreadable one), and why. */
  notProposed: { folder: string; reason: string }[];
};

/**
 * What a person saves. Each page carries `base`: the facts the view showed for it (`facts` of a `there` page, null for
 * a proposed or broken one; `summaryBase` likewise for a repository's summary). Per field, a change only a colleague made since stays, a change only the person made is
 * written, and a field both changed to different values refuses the save; the project's sign-ins and bots, both
 * changed, are merged as sets (what each added, without what each removed). A repository also carries the `path` the
 * view showed: the save is refused when the page would now be written elsewhere.
 */
export type ProjectSave = {
  project?: { facts: ProjectFacts; base: ProjectFacts | null };
  /**
   * The agent's suggestions the saved cards carried (`brain/project-relations.json`): taken out of the file in the
   * save's commit, and the file removed with the last of them. Left out when the cards carried none.
   */
  suggestions?: SuggestionsUsed;
  repositories: {
    /** The page's title for a new page (the repository's name). */
    name: string;
    /** The repository's name as its card shows it, for the save's sentences; the address's last part when absent. */
    label?: string;
    /** The page as the view showed it (`ProjectViewRepository.path`). */
    path: string;
    facts: RepositoryFacts;
    base: RepositoryFacts | null;
    summary: string;
    /**
     * The summary the view showed when editing started (null for a proposed page): merged like a field, so a
     * colleague's newer summary is kept when the person did not change it, and both changing it refuses the save.
     */
    summaryBase: string | null;
  }[];
};
