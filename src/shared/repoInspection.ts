/** What Shellie finds in a folder before it is added as a repository (`repos:inspect`). */
export type RepoInspection = {
  folder: string;
  remote: {
    url: string;
    provider: 'azure-devops' | 'github' | 'other';
    connectionId: string | null;
    project: string | null;
    /** GitHub only: the ids of the GitHub connections of the remote's owner, when several; else empty. */
    candidates?: string[];
  } | null;
  baseBranch: string;
  facts: RepoFacts;
  /** The `.shellie.yml` Shellie would write; null when the repo already has one. */
  proposal: string | null;
  /** Secrets: how many secret-like names discovery found (the Add page offers the Import page); absent: none. */
  secretsFound?: number;
};

export type RepoFacts = {
  lockfile: 'npm' | 'pnpm' | 'yarn' | null;
  /** Names of `.sln` / `.csproj` files in the root. */
  dotnet: string[];
  devScript: 'dev' | 'start' | null;
  apm: boolean;
  /** Git-ignored `.env*` and `appsettings.*.local.json` files in the root. */
  envFiles: string[];
  /** The text of an existing `.shellie.yml`. */
  existing: string | null;
};
