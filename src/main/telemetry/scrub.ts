/** Escapes a literal for use in a RegExp. */
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Path forms of `dir` as they can appear in text: as is, with forward slashes, as a file URL path. */
function forms(dir: string): string[] {
  const out = new Set<string>([dir]);
  out.add(dir.replace(/\\/g, '/'));
  out.add(dir.replace(/\//g, '\\'));
  out.add(encodeURI(dir.replace(/\\/g, '/')));
  return [...out].filter((f) => f.length > 1);
}

/** A literal to look for, in any casing. A text shorter than it cannot hold it, so it is not searched then. */
type Pattern = { length: number; re: RegExp };

/** The patterns of the last set of sensitive values: the same values are scrubbed from every event, so they are built once. */
let cached: { key: string; patterns: Pattern[] } | null = null;

function sensitivePatterns(sensitive: Iterable<string> = []): Pattern[] {
  const secrets = [...sensitive]
    .map((s) => s.trim())
    .filter((s) => s.length >= 3)
    // Longest first, so a repo path is replaced before the repo name inside it.
    .sort((a, b) => b.length - a.length);
  const key = secrets.join('\0');
  if (cached?.key !== key)
    cached = {
      key,
      patterns: secrets.flatMap((s) =>
        forms(s).map((f) => ({
          length: f.length,
          re: new RegExp(escape(f), 'gi'),
        })),
      ),
    };
  return cached.patterns;
}

type ScrubOptions = { home?: string; sensitive?: Iterable<string> };

/**
 * Makes a stack trace or message safe to send: the home folder becomes `~`, any other user
 * folder (`/Users/x`, `/home/x`, `C:\Users\x`) becomes `~` too, and every sensitive value
 * (repo names and paths, branch names, task and work item titles, organization URLs) becomes `<redacted>`.
 */
export function scrub(text: string, opts: ScrubOptions = {}): string {
  return scrubber(opts)(text);
}

/**
 * `scrub` for many texts at one moment: the sensitive values are read once, here. With a hundred tasks there are
 * hundreds of them, and gathering them again for each of a report's hundreds of names held the main process.
 */
export function scrubber(opts: ScrubOptions = {}): (text: string) => string {
  const patterns = sensitivePatterns(opts.sensitive);
  return (text) => scrubWith(text, patterns, opts.home);
}

function scrubWith(text: string, patterns: Pattern[], home?: string): string {
  let out = text;
  for (const p of patterns)
    if (p.length <= out.length) out = out.replace(p.re, '<redacted>');
  out = out.replace(/([A-Za-z]:)?[\\/](Users|home)[\\/][^\\/\s'"`:)]+/gi, '~');
  if (home)
    for (const f of forms(home))
      out = out.replace(new RegExp(`([A-Za-z]:)?${escape(f)}`, 'gi'), '~');
  out = out
    .replace(/\b(?:https?|ssh|git):\/\/[^\s'")]+/gi, '<url>')
    // scp-like ssh remotes (git@ssh.dev.azure.com:v3/org/project/repo) name the project and repo.
    .replace(/\b[\w.-]+@[\w-]+(\.[\w-]+)+:[^\s'")]+/g, '<url>')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>');
  return out;
}
