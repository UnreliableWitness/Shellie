import { api } from '../../api';

/** Opens a link in the browser; main allows Azure DevOps and github.com pages. */
export function openLink(e: React.MouseEvent, url: string) {
  e.preventDefault();
  void api()
    .invoke('shell:openExternal', url)
    .catch(() => undefined);
}

/**
 * A message from main that may end in a page to open ("Authorise this token for acme: https://…"): the words,
 * then the address as a link.
 */
export function LinkedText({
  text,
  label = 'Open on GitHub',
}: {
  text: string;
  label?: string;
}) {
  const url = /https:\/\/\S+/.exec(text)?.[0];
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
