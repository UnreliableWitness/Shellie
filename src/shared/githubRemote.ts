/** A github.com remote URL as an owner and repository name. */

const NAME = '([^/\\s]+?)';
const FORMS = [
  // https://[user@]github.com/owner/name[.git][/]
  new RegExp(
    `^https?://(?:[^@/\\s]+@)?github\\.com(?::\\d+)?/([^/\\s]+)/${NAME}(?:\\.git)?/?$`,
    'i',
  ),
  // ssh://[git@]github.com[:port]/owner/name[.git]
  new RegExp(
    `^ssh://(?:[^@/\\s]+@)?github\\.com(?::\\d+)?/([^/\\s]+)/${NAME}(?:\\.git)?/?$`,
    'i',
  ),
  // git@github.com:owner/name[.git]
  new RegExp(
    `^(?:[^@/\\s]+@)?github\\.com:([^/\\s]+)/${NAME}(?:\\.git)?/?$`,
    'i',
  ),
];

/** The owner and name of a github.com remote (https, ssh:// and scp forms, with or without `.git`); else null. */
export function parseGithubRemote(
  url: string,
): { owner: string; name: string } | null {
  const trimmed = url.trim();
  for (const re of FORMS) {
    const m = re.exec(trimmed);
    if (m) return { owner: m[1], name: m[2] };
  }
  return null;
}
