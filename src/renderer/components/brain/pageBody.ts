/** Words as compared: no case, one space between them, no final full stop. */
const plain = (s: string): string =>
  s.trim().replace(/\s+/g, ' ').replace(/\.$/, '').toLowerCase();

/**
 * A page's body (its markdown after the frontmatter) for under a header that already shows the page's title and
 * summary: a first `# ` heading that is the title goes, and so does a first paragraph that is the summary (the
 * brain's rules have the agent repeat both). Anything else stays as written.
 */
export function bodyWithoutLead(
  body: string,
  row: { title: string; summary: string | null } | null | undefined,
): string {
  if (!row) return body;
  let rest = body.replace(/^\s*\n/, '');
  let cut = false;
  const heading = /^# +(.*)(?:\r?\n|$)/.exec(rest);
  if (heading && plain(heading[1]) === plain(row.title)) {
    rest = rest.slice(heading[0].length).replace(/^(?:[ \t]*\r?\n)+/, '');
    cut = true;
  }
  if (row.summary) {
    const end = rest.search(/\r?\n[ \t]*\r?\n/);
    const first = end === -1 ? rest : rest.slice(0, end);
    if (first.trim() && plain(first) === plain(row.summary)) {
      rest = end === -1 ? '' : rest.slice(end).replace(/^(?:[ \t]*\r?\n)+/, '');
      cut = true;
    }
  }
  return cut ? rest : body;
}
