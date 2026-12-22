/** GitHub's limit on a repository's name. */
const MAX = 100;

/**
 * A repository name made of what someone typed, as GitHub would take it: the window shows it before anything is
 * made, so GitHub must not change it afterwards. '' when nothing usable is left.
 */
export function githubRepoName(text: string): string {
  const name = text
    // An accented letter splits into the letter and its accent, which is then dropped.
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .slice(0, MAX)
    // Only now: the cut can leave a dash at the end. GitHub removes a trailing .git itself.
    .replace(/^-+|(?:-|\.git)+$/gi, '');
  return name === '.' || name === '..' ? '' : name;
}
