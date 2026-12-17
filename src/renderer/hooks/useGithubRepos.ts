import { useEffect, useState } from 'react';
import { api } from '../api';
import { useStore } from '../store';

/**
 * For a GitHub project: its added repositories by their name on GitHub (lower case), as an issue's `project` names
 * them, to the repo id in Shellie. Null while it loads, when it cannot be read, and for another provider.
 */
export function useGithubRepos(
  connectionId: string | null,
  github: boolean,
): Map<string, string> | null {
  const repos = useStore((s) => s.repos);
  const [byName, setByName] = useState<Map<string, string> | null>(null);
  useEffect(() => {
    if (!connectionId || !github) {
      setByName(null);
      return;
    }
    let live = true;
    api()
      .invoke('repos:githubNames', connectionId)
      .then((list) => {
        if (live)
          setByName(new Map(list.map((r) => [r.name.toLowerCase(), r.repoId])));
      })
      .catch(() => {
        if (live) setByName(null);
      });
    return () => {
      live = false;
    };
    // An added or removed repo changes the answer.
  }, [connectionId, github, repos]);
  return byName;
}

/** The repo id in Shellie of an issue's repository, or null when it is not added. */
export const repoOfIssue = (
  byName: Map<string, string> | null,
  project: string | null,
): string | null =>
  byName && project ? (byName.get(project.toLowerCase()) ?? null) : null;
