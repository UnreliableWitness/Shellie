// Decides whether the commands a repository page names may run on this computer.
// Pure: the caller reads the page, the accepted commands and the local file.
export type Commands = {
  setup: string[] | null;
  run: Record<string, string> | null;
  apm: false | string[] | null;
};

export type Gate =
  | { state: 'file' }
  | { state: 'accepted'; use: Commands }
  | { state: 'waiting'; use: Commands; next: Commands }
  | { state: 'never'; next: Commands };

type Overrides = { setup?: unknown; run?: unknown };

function sameList(
  a: string[] | false | null,
  b: string[] | false | null,
): boolean {
  if (a === null || b === null || a === false || b === false) return a === b;
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function sameRun(
  a: Record<string, string> | null,
  b: Record<string, string> | null,
): boolean {
  if (a === null || b === null) return a === b;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
}

// Exact comparison. A field the person overrides on this computer is left out.
function same(a: Commands, b: Commands, o: Overrides): boolean {
  return (
    (o.setup !== undefined || sameList(a.setup, b.setup)) &&
    (o.run !== undefined || sameRun(a.run, b.run)) &&
    sameList(a.apm, b.apm)
  );
}

export function commandsGate(o: {
  page: Commands | null;
  accepted: Commands | null;
  fileNow: Commands | null;
  overrides: Overrides;
}): Gate & { autoAccept?: Commands } {
  const { page, accepted, fileNow, overrides } = o;
  if (!page) return { state: 'file' };
  if (accepted) {
    return same(page, accepted, overrides)
      ? { state: 'accepted', use: accepted }
      : { state: 'waiting', use: accepted, next: page };
  }
  // Nothing accepted yet: the same commands already in this computer's file are accepted.
  if (fileNow && same(page, fileNow, overrides)) {
    return { state: 'accepted', use: page, autoAccept: page };
  }
  return { state: 'never', next: page };
}
