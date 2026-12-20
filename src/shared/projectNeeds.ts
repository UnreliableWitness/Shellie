/**
 * The tools a repository page's needs can name that Shellie reads the version of itself, and the version ranges a
 * need may give. A tool outside this table, or a range that cannot be read, is shown as "Check this yourself".
 */

export type KnownTool = {
  /** What main runs it by: never text from a page. */
  id: string;
  /** Its common name, for the screens. */
  name: string;
  /** Other names a page may use for it (lower case). */
  aliases: string[];
  /** Where a person gets it. */
  installUrl: string;
};

export const KNOWN_TOOLS: readonly KnownTool[] = [
  {
    id: 'node',
    name: 'Node',
    aliases: ['nodejs', 'node.js'],
    installUrl: 'https://nodejs.org/en/download',
  },
  {
    id: 'dotnet',
    name: '.NET',
    aliases: ['.net', 'net', 'dotnet-sdk', '.net-sdk'],
    installUrl: 'https://dotnet.microsoft.com/download',
  },
  {
    id: 'python',
    name: 'Python',
    aliases: ['python3', 'py'],
    installUrl: 'https://www.python.org/downloads/',
  },
  {
    id: 'java',
    name: 'Java',
    aliases: ['jdk', 'openjdk'],
    installUrl: 'https://adoptium.net/',
  },
  {
    id: 'go',
    name: 'Go',
    aliases: ['golang'],
    installUrl: 'https://go.dev/dl/',
  },
  {
    id: 'docker',
    name: 'Docker',
    aliases: [],
    installUrl: 'https://docs.docker.com/get-started/get-docker/',
  },
  {
    id: 'git',
    name: 'Git',
    aliases: [],
    installUrl: 'https://git-scm.com/downloads',
  },
  {
    id: 'az',
    name: 'Azure CLI',
    aliases: ['azure-cli', 'azure cli', 'azcli'],
    installUrl: 'https://learn.microsoft.com/cli/azure/install-azure-cli',
  },
];

/** The table's tool a page means by `name` (its id or an alias, case ignored); null outside the table. */
export function knownTool(name: string): KnownTool | null {
  const n = name.trim().toLowerCase();
  return KNOWN_TOOLS.find((t) => t.id === n || t.aliases.includes(n)) ?? null;
}

/** A version's numeric parts, as written: [22] for "22", [22, 1, 0] for "22.1.0". */
type Parts = number[];
type Bound = { parts: Parts; inclusive: boolean };
/** The versions between `min` and `max`; a missing bound is open. */
export type Range = { min: Bound | null; max: Bound | null };

/** The numeric parts at the start of a version, after an optional "v"; null when it does not start with a number. */
function versionParts(version: string): Parts | null {
  const m = /^\s*v?(\d+(?:\.\d+)*)/i.exec(version);
  return m ? m[1].split('.').map(Number) : null;
}

/** Compares by numeric parts, a missing part counting as 0 (9 equals 9.0.0). */
function compare(a: Parts, b: Parts): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Orders two versions by their numeric parts (`sort(compareVersions)` puts the newest last); a non-version first. */
export function compareVersions(a: string, b: string): number {
  const pa = versionParts(a);
  const pb = versionParts(b);
  if (!pa || !pb) return Number(!!pa) - Number(!!pb);
  return compare(pa, pb);
}

/** The first version past every version that starts with `parts` at `index`: [3, 11] at 1 is [3, 12]. */
const bump = (parts: Parts, index: number): Parts => [
  ...parts.slice(0, index),
  parts[index] + 1,
];

const same = (a: Parts, b: Parts) =>
  a.length === b.length && a.every((n, i) => n === b[i]);

type Comparator = { min?: Bound; max?: Bound };

/** One comparator: an operator (or none) and a version of up to three parts, the last ones may be x or *. */
function comparator(token: string): Comparator | null {
  const m = /^(>=|<=|>|<|=|\^|~)?v?(\d+(?:\.\d+){0,2})((?:\.[xX*]){0,2})$/.exec(
    token,
  );
  if (!m) return token === '*' || /^[xX]$/.test(token) ? {} : null;
  const [, op = '', numbers, wild] = m;
  const parts = numbers.split('.').map(Number);
  if (parts.length + wild.split('.').length - 1 > 3) return null;
  const from: Bound = { parts, inclusive: true };
  /** Below every version that starts with all of `parts`. */
  const pastAll: Bound = {
    parts: bump(parts, parts.length - 1),
    inclusive: false,
  };
  const full = parts.length === 3;
  if (wild) {
    // 9.x is any 9; an operator with it is not part of the rule.
    return op === '' ? { min: from, max: pastAll } : null;
  }
  switch (op) {
    case '':
      return { min: from };
    case '>=':
      return { min: from };
    case '>':
      return full
        ? { min: { parts, inclusive: false } }
        : { min: { parts: pastAll.parts, inclusive: true } };
    case '<':
      return { max: { parts, inclusive: false } };
    case '<=':
      return full ? { max: from } : { max: pastAll };
    case '=':
      return full ? { min: from, max: from } : { min: from, max: pastAll };
    case '^': {
      const first = parts.findIndex((n) => n !== 0);
      const at = first < 0 ? parts.length - 1 : first;
      return { min: from, max: { parts: bump(parts, at), inclusive: false } };
    }
    case '~':
      return {
        min: from,
        max: { parts: bump(parts, parts.length > 1 ? 1 : 0), inclusive: false },
      };
  }
  return null;
}

/** The tighter of two lower (`side` 1) or upper (`side` -1) bounds. */
function tighter(a: Bound | null, b: Bound | undefined, side: 1 | -1) {
  if (!b) return a;
  if (!a) return b;
  const d = compare(a.parts, b.parts) * side;
  if (d !== 0) return d > 0 ? a : b;
  return a.inclusive ? b : a;
}

/**
 * Reads a need's range as a person writes it on a page:
 * - a bare version ("22", "9.0", "22.1.0") means that version or newer;
 * - `>=`, `>`, `<=`, `<` or `=` with a version; a version of fewer than three parts stands for all of it, as in npm:
 *   ">9" is 10 or newer, "<=9" and "=9" include every 9;
 * - `^` and `~` as in npm: "^20.1" is at least 20.1 and below 21, "~3.11" is any 3.11;
 * - "9.x" and "9.*" mean any 9, "*" any version;
 * - two of these with a space between mean both (">=17 <22").
 * A space after an operator is allowed. Anything else (a "||", a hyphen range, a suffix like "-preview", a fourth
 * part) gives null: the caller shows "Check this yourself".
 */
export function parseRange(range: string): Range | null {
  const tokens = range
    .trim()
    .replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1')
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length < 1 || tokens.length > 2) return null;
  let r: Range = { min: null, max: null };
  for (const token of tokens) {
    const c = comparator(token);
    if (!c) return null;
    r = { min: tighter(r.min, c.min, 1), max: tighter(r.max, c.max, -1) };
  }
  return r;
}

/**
 * Whether `version` is in `range`. A version is compared by its numeric parts, ignoring a leading "v" and anything
 * after the numbers ("9.0.100-preview.7" is 9.0.100, "2.45.1.windows.1" is 2.45.1); one that does not start with a
 * number never holds.
 */
export function satisfies(version: string, range: Range): boolean {
  const v = versionParts(version);
  if (!v) return false;
  const { min, max } = range;
  if (min) {
    const d = compare(v, min.parts);
    if (d < 0 || (d === 0 && !min.inclusive)) return false;
  }
  if (max) {
    const d = compare(v, max.parts);
    if (d > 0 || (d === 0 && !max.inclusive)) return false;
  }
  return true;
}

/**
 * The range in plain words for the screens ("22 or newer", "9" for any 9, "at least 17 and below 22"): "api needs
 * .NET 9."; the text as written when it cannot be read.
 */
export function rangeWords(range: string): string {
  const r = parseRange(range);
  if (!r) return range.trim();
  const { min, max } = r;
  const v = (b: Bound) => b.parts.join('.');
  if (!min && !max) return 'any version';
  if (min && !max)
    return min.inclusive ? `${v(min)} or newer` : `newer than ${v(min)}`;
  if (max && !min)
    return max.inclusive ? `${v(max)} or older` : `below ${v(max)}`;
  if (!min || !max) return range.trim();
  if (min.inclusive && max.inclusive && same(min.parts, max.parts))
    return `exactly ${v(min)}`;
  if (
    min.inclusive &&
    !max.inclusive &&
    same(max.parts, bump(min.parts, min.parts.length - 1))
  )
    return v(min);
  return `${min.inclusive ? 'at least' : 'above'} ${v(min)} and ${max.inclusive ? 'at most' : 'below'} ${v(max)}`;
}
