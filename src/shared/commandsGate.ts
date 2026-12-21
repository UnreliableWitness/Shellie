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

type Overrides = { setup?: unknown; run?: unknown; apm?: unknown };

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
    (o.apm !== undefined || sameList(a.apm, b.apm))
  );
}

export function commandsGate(o: {
  page: Commands | null;
  /** What a person accepted here; a field that is absent was never accepted, so whatever the page sets there waits. */
  accepted: Partial<Commands> | null;
  fileNow: Commands | null;
  overrides: Overrides;
}): Gate & { autoAccept?: Commands } {
  const { page, fileNow, overrides } = o;
  // A field nobody accepted has no value to use, and equals only a page that does not set it.
  const accepted: Commands | null = o.accepted && {
    setup: o.accepted.setup ?? null,
    run: o.accepted.run ?? null,
    apm: o.accepted.apm ?? null,
  };
  if (!page) return { state: 'file' };
  if (!accepted) {
    // Nothing to gate: no command field of the page is in play on this computer.
    const inPlay =
      (overrides.setup === undefined && page.setup !== null) ||
      (overrides.run === undefined && page.run !== null) ||
      (overrides.apm === undefined && page.apm !== null);
    if (!inPlay) return { state: 'accepted', use: page };
  }
  if (accepted) {
    return same(page, accepted, overrides)
      ? { state: 'accepted', use: accepted }
      : { state: 'waiting', use: accepted, next: page };
  }
  // Nothing accepted yet: the same commands already in this computer's file are accepted.
  // A field that was never compared (overridden) stores what the file has, not the page.
  if (fileNow && same(page, fileNow, overrides)) {
    const use: Commands = {
      setup: overrides.setup !== undefined ? fileNow.setup : page.setup,
      run: overrides.run !== undefined ? fileNow.run : page.run,
      apm: overrides.apm !== undefined ? fileNow.apm : page.apm,
    };
    return { state: 'accepted', use, autoAccept: use };
  }
  return { state: 'never', next: page };
}

/** The command fields whose page value waits for a yes; a field this computer overrides never does. */
export function fieldsWaiting(
  gate: Gate,
  overrides: Overrides,
): (keyof Commands)[] {
  if (gate.state !== 'waiting' && gate.state !== 'never') return [];
  const use = gate.state === 'waiting' ? gate.use : null;
  const { next } = gate;
  const waits = {
    setup: !sameList(next.setup, use?.setup ?? null),
    run: !sameRun(next.run, use?.run ?? null),
    apm: !sameList(next.apm, use?.apm ?? null),
  };
  return (['setup', 'run', 'apm'] as const).filter(
    (k) => overrides[k] === undefined && waits[k],
  );
}
