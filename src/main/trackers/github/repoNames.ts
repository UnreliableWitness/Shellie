/**
 * Repository path → the repository's name on GitHub, from its `origin` remote, filled as `createGithubReposOf` reads the
 * remotes. A sync lookup for the ledger, which names a GitHub record's project by it; a path whose remote was never
 * read has none.
 */
const names = new Map<string, string>();

export function rememberGithubRepoName(path: string, name: string): void {
  names.set(path, name);
}

export function githubRepoName(path: string): string | undefined {
  return names.get(path);
}

/** For tests. */
export function forgetGithubRepoNames(): void {
  names.clear();
}
