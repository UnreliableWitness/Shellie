import { api } from '../../api';

/** Opens a link in the browser; main allows Azure DevOps and github.com pages. */
export function openLink(e: React.MouseEvent, url: string) {
  e.preventDefault();
  void api()
    .invoke('shell:openExternal', url)
    .catch(() => undefined);
}

/** The address if it is a github.com page over https (no credentials, no port), else null. */
export function githubUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' &&
      u.hostname === 'github.com' &&
      !u.username &&
      !u.password &&
      u.port === ''
      ? url
      : null;
  } catch {
    return null;
  }
}

/**
 * A message from main that may end in a page to open ("Authorise this token for acme: https://…"): the words,
 * then a github.com address as a link.
 */
export function LinkedText({
  text,
  label = 'Open on GitHub',
}: {
  text: string;
  label?: string;
}) {
  const url = githubUrl(/https:\/\/\S+/.exec(text)?.[0]);
  // Only a GitHub page becomes a link; any other address stays text.
  if (!url) return <>{text}</>;
  const before = text.slice(0, text.indexOf(url)).replace(/[:\s]+$/, '');
  return (
    <>
      {before ? `${before}. ` : ''}
      <a href={url} className="link" onClick={(e) => openLink(e, url)}>
        {label} &#8599;
      </a>
    </>
  );
}
