/** An Azure Repos remote URL as organization, project and repository. Pure: no I/O. */

export type AzureRepoRef = { org: string; project: string; repo: string };

const PATTERNS = [
  /^https:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/?#]+?)(?:\.git)?\/?$/i,
  /^https:\/\/(?:[^@/]+@)?([^./@]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_git\/([^/?#]+?)(?:\.git)?\/?$/i,
  /^(?:ssh:\/\/)?git@ssh\.dev\.azure\.com[:/]v3\/([^/]+)\/([^/]+)\/([^/]+?)\/?$/i,
  /^(?:ssh:\/\/)?[^@/]+@vs-ssh\.visualstudio\.com[:/]v3\/([^/]+)\/([^/]+)\/([^/]+?)\/?$/i,
];

/** Without its `%20` and the like; as it is when it cannot be read so. */
export const decode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export function parseAzureReposRemote(url: string): AzureRepoRef | null {
  const trimmed = url.trim();
  for (const re of PATTERNS) {
    const m = re.exec(trimmed);
    if (m && m[3] !== '_git')
      return {
        org: decode(m[1]).toLowerCase(),
        project: decode(m[2]),
        repo: decode(m[3]),
      };
  }
  return null;
}
