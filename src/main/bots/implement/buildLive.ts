import { isDeepStrictEqual } from 'node:util';
import {
  directionOver,
  failedChecks,
  holdsLane,
  isEnded,
  mustFix,
  openTidy,
  owesDirection,
  personHas,
  roundsOf,
  tidyWords,
  type Build,
} from '../../../shared/botBuild';
import {
  OUTPUT_LINE_MAX,
  OUTPUT_LINES,
  phaseWords,
  SAID_MAX,
  TELL_MS,
  withLines,
  type BuildLive,
  type BuildLiveChange,
  type BuildLogLine,
  type BuildNow,
  type BuildOutput,
  type BuildPhase,
} from '../../../shared/buildLive';
import { hiding, type Folder } from '../../../shared/buildView';
import { ANSI } from '../../../shared/terminalFailure';
import { clip, oneLine, plural } from '../../../shared/text';
import { agentSaid } from './buildProgress';
import type { LiveLogs } from './liveLog';
import { outputLines, type OutputLines } from './outputLines';

/**
 * Takes the secrets out of a text that comes in parts (`LeakWatch.mask`): `carry` may be the start of one, `ends` is
 * where the name of each one that was taken out ends.
 */
export type MaskPart = (
  data: string,
  carry: string,
  final: boolean,
) => { text: string; carry: string; ends: number[] };

type Of = Pick<Build, 'id' | 'project' | 'taskId'>;
type Tone = BuildLogLine['tone'];
/** What something came to: other words for its line, and whether that is good. `cut`: it was stopped. */
export type Came = { text?: string; tone?: Tone; cut?: boolean };

/** How the pipeline's side tells what goes on. None of these waits, and none can fail a build. */
export type BuildTeller = {
  /** A phase begins, and with it the one before it is over. The same one again goes on as it was. */
  phase: (
    b: Build,
    p: {
      what: BuildPhase;
      repo?: string | null;
      limitMs?: number | null;
      /** What ends it when nothing comes, from its start on. */
      quietMs?: number | null;
      /** It gets no line in the log. */
      silent?: boolean;
    },
  ) => void;
  /** The phase is over. */
  came: (b: Of, came?: Came) => void;
  /** A part of the phase begins, and the one before it is over. Without secrets. `quietMs`: what ends it. */
  part: (b: Of, text: string, o?: { quietMs?: number | null }) => void;
  partCame: (b: Of, came?: Came) => void;
  /** What is printed from here on is of this command. */
  command: (
    b: Of,
    c: { command: string | null; terminalId?: string | null; mask: MaskPart },
  ) => void;
  /** What the command printed, as it came. */
  print: (b: Of, text: string) => void;
  /** The last line the command printed; null when there is none. */
  printed: (b: Of) => string | null;
  /** A line an agent printed, without secrets. `quietMs`: what ends it when nothing more comes. */
  agent: (b: Of, line: string, quietMs: number | null) => void;
  /** The build was saved: what it came to is told from that. */
  saved: (was: Build | null, kept: Build) => void;
  /** The task of the build was discarded: its log goes too. */
  removed: (b: Of) => Promise<void>;
  /** Writes what is not on disk yet: Shellie ends. */
  flush: () => Promise<void>;
};

/** How much a command may print before it is taken in, when no window looks. */
const PENDING_MAX = 64_000;
/** Builds whose log is in memory. One is built at a time; others are looked at. */
const IN_MEMORY = 4;
/** How long the folders of a task are taken to be the same. */
const FOLDERS_MS = 30_000;

/**
 * What the mask holds back is not shown, but for a letter or two: a line that ends as a value begins would else miss
 * them for as long as nothing more is printed.
 */
const heldBack = (carry: string): string => {
  const letters = carry.replace(ANSI, '').replace(/\s/g, '');
  return letters.length <= 2 ? letters : '';
};

type Output = {
  command: string | null;
  terminalId: string | null;
  mask: MaskPart;
  pending: string;
  carry: string;
  screen: OutputLines;
};
type State = {
  id: string;
  project: string;
  isLoaded: boolean;
  loading: Promise<void>;
  waiting: (() => void)[];
  lines: BuildLogLine[];
  next: number;
  /** What no window was told yet. */
  changed: Map<number, BuildLogLine>;
  isOutputNew: boolean;
  seq: number;
  now: BuildNow | null;
  phase: number | null;
  part: number | null;
  out: Output | null;
  timer: ReturnType<typeof setTimeout> | null;
  toldAt: number;
  folders: {
    at: number;
    hide: (text: string) => string;
    worktrees: string[];
  } | null;
};

/**
 * Keeps what goes on in the builds of this computer and what went on, and tells the windows that follow: at most every
 * `TELL_MS`. The log is kept on disk too, so it is there after a restart.
 */
export function createBuildLive(d: {
  logs: LiveLogs;
  /** Folders of this computer, and the task's worktrees. */
  foldersOf: (b: Of) => { folders: Folder[]; worktrees: string[] };
  isFollowed: (buildId: string) => boolean;
  tell: (change: BuildLiveChange) => void;
  now: () => number;
}) {
  const states = new Map<string, State>();
  const iso = () => new Date(d.now()).toISOString();

  const forgetOld = () => {
    for (const s of states.values()) {
      if (states.size <= IN_MEMORY) return;
      if (s.now === null && s.isLoaded && !d.isFollowed(s.id)) {
        if (s.timer) clearTimeout(s.timer);
        states.delete(s.id);
      }
    }
  };

  const stateOf = (b: Of): State => {
    const there = states.get(b.id);
    if (there) return there;
    const s: State = {
      id: b.id,
      project: b.project,
      isLoaded: false,
      loading: Promise.resolve(),
      waiting: [],
      lines: [],
      next: 1,
      changed: new Map(),
      isOutputNew: false,
      seq: 0,
      now: null,
      phase: null,
      part: null,
      out: null,
      timer: null,
      toldAt: Number.NEGATIVE_INFINITY,
      folders: null,
    };
    states.set(b.id, s);
    s.loading = d.logs.read(b.project, b.id).then((kept) => {
      // What went on when Shellie ended did not come to an end.
      s.lines = kept.map(({ open, ...l }) =>
        open ? { ...l, text: `${l.text}, cut off` } : l,
      );
      s.next = (s.lines.at(-1)?.n ?? 0) + 1;
      s.isLoaded = true;
      for (const fn of s.waiting.splice(0)) fn();
    });
    forgetOld();
    return s;
  };

  /** Does it now, or as soon as the log of before is read. */
  const on = (b: Of, fn: (s: State) => void): void => {
    const s = stateOf(b);
    if (s.isLoaded) fn(s);
    else s.waiting.push(() => fn(s));
  };

  const placesOf = (s: State, b: Of) => {
    if (!s.folders || d.now() - s.folders.at > FOLDERS_MS) {
      const { folders, worktrees } = d.foldersOf(b);
      s.folders = { at: d.now(), hide: hiding(folders), worktrees };
    }
    return s.folders;
  };

  // The windows

  const takeIn = (s: State, final = false): void => {
    const { out } = s;
    if (!out || (out.pending === '' && !final)) return;
    const r = out.mask(out.pending, out.carry, final);
    out.pending = '';
    out.carry = r.carry;
    let from = 0;
    for (const end of r.ends) {
      out.screen.write(r.text.slice(from, end));
      // The name is shorter or longer than the value: what stood behind it can be the end of one.
      out.screen.clearRest();
      from = end;
    }
    out.screen.write(r.text.slice(from));
  };
  const shown = (s: State): BuildOutput | null => {
    const { out } = s;
    if (!out) return null;
    takeIn(s);
    // Once more over whole lines, before anything is cut: a value can be drawn in parts.
    const clean = (lines: string) => out.mask(lines, '', true);
    const drawn = clean(out.screen.lines().join('\n') + heldBack(out.carry));
    // What is held back can make a value of what is drawn already, when its end was drawn first.
    const whole =
      out.carry === ''
        ? drawn
        : clean(out.screen.linesWith(out.carry).join('\n'));
    const { text } = whole.ends.length > drawn.ends.length ? whole : drawn;
    const hide = s.folders?.hide ?? ((t: string) => t);
    return {
      command: out.command,
      terminalId: out.terminalId,
      lines:
        text === ''
          ? []
          : hide(text)
              .split('\n')
              .slice(-OUTPUT_LINES)
              .map((l) => clip(l, OUTPUT_LINE_MAX)),
    };
  };
  const tell = (s: State): void => {
    s.timer = null;
    if (!d.isFollowed(s.id)) return;
    s.toldAt = d.now();
    s.seq += 1;
    const lines = [...s.changed.values()];
    s.changed.clear();
    const isNew = s.isOutputNew;
    s.isOutputNew = false;
    d.tell({
      project: s.project,
      buildId: s.id,
      seq: s.seq,
      now: s.now,
      ...(isNew ? { output: shown(s) } : {}),
      lines,
    });
  };
  const touch = (s: State): void => {
    if (s.timer) return;
    if (!d.isFollowed(s.id)) {
      // A window that comes gets all of it.
      s.changed.clear();
      return;
    }
    const wait = Math.min(TELL_MS, Math.max(0, s.toldAt + TELL_MS - d.now()));
    s.timer = setTimeout(() => tell(s), wait);
    s.timer.unref();
  };

  // The log

  const put = (s: State, line: BuildLogLine): void => {
    s.lines = withLines(s.lines, [line]);
    s.changed.set(line.n, line);
    d.logs.add(s.project, s.id, line, s.lines);
    touch(s);
  };
  const add = (s: State, line: Omit<BuildLogLine, 'n' | 'at'>): number => {
    const n = s.next++;
    put(s, { ...line, n, at: iso() });
    return n;
  };
  const close = (s: State, n: number | null, came: Came): void => {
    const line = s.lines.find((l) => l.n === n);
    if (!line?.open) return;
    const { open: _, ...rest } = line;
    const words = came.text ?? line.text;
    const tone = came.tone ?? line.tone;
    put(s, {
      ...rest,
      text: clip(came.cut ? `${words}, stopped` : words, SAID_MAX),
      ms: Math.max(0, d.now() - Date.parse(line.at ?? iso())),
      ...(tone ? { tone } : {}),
    });
  };
  const partOver = (s: State, came: Came): void => {
    close(s, s.part, came);
    s.part = null;
  };
  const over = (s: State, came: Came): void => {
    partOver(s, came.cut ? { cut: true } : {});
    close(s, s.phase, came);
    s.phase = null;
    s.now = null;
    if (s.out) s.isOutputNew = true;
    s.out = null;
    touch(s);
  };
  const mark = (s: State, text: string, tone?: Tone): void => {
    const hide = s.folders?.hide ?? ((t: string) => t);
    add(s, {
      who: 'shellie',
      kind: 'mark',
      text: clip(oneLine(hide(text)), SAID_MAX),
      ...(tone ? { tone } : {}),
    });
  };
  const heard = (s: State, more: Partial<BuildNow> = {}): void => {
    if (s.now) s.now = { ...s.now, ...more, heardAt: iso() };
  };

  const teller: BuildTeller = {
    phase: (
      b,
      { what, repo = null, limitMs = null, quietMs = null, silent = false },
    ) =>
      on(b, (s) => {
        const round = b.rounds.length - b.roundsBefore;
        const { now } = s;
        if (now?.what === what && now.repo === repo && now.round === round)
          return;
        over(s, {});
        s.folders = null;
        placesOf(s, b);
        const at = iso();
        s.now = {
          what,
          repo,
          round,
          detail: null,
          since: at,
          limitMs,
          spoken: false,
          heardAt: at,
          quietMs,
        };
        if (!silent)
          s.phase = add(s, {
            who: 'shellie',
            kind: 'phase',
            text: phaseWords({ what, repo, spoken: true }),
            open: true,
          });
        touch(s);
      }),

    came: (b, came = {}) =>
      on(b, (s) =>
        over(s, {
          ...came,
          ...(came.text ? { text: placesOf(s, b).hide(came.text) } : {}),
        }),
      ),

    part: (b, text, { quietMs = null } = {}) =>
      on(b, (s) => {
        partOver(s, {});
        // What the part before it printed is not of this one; a tab goes on.
        if (s.out?.terminalId === null) {
          s.out = null;
          s.isOutputNew = true;
        }
        const words = clip(oneLine(placesOf(s, b).hide(text)), SAID_MAX);
        heard(s, { detail: words, quietMs });
        s.part = add(s, {
          who: 'shellie',
          kind: 'step',
          text: words,
          open: true,
        });
      }),
    partCame: (b, came = {}) =>
      on(b, (s) => {
        partOver(s, {
          ...came,
          ...(came.text
            ? { text: oneLine(placesOf(s, b).hide(came.text)) }
            : {}),
        });
        heard(s, { detail: null });
        touch(s);
      }),

    command: (b, c) =>
      on(b, (s) => {
        s.out = {
          command:
            c.command === null
              ? null
              : placesOf(s, b).hide(c.mask(c.command, '', true).text),
          terminalId: c.terminalId ?? null,
          mask: c.mask,
          pending: '',
          carry: '',
          screen: outputLines(),
        };
        s.isOutputNew = true;
        touch(s);
      }),
    print: (b, text) =>
      on(b, (s) => {
        const { out } = s;
        if (!out) return;
        out.pending += text;
        if (out.pending.length > PENDING_MAX) takeIn(s);
        s.isOutputNew = true;
        heard(s);
        touch(s);
      }),
    printed: (b) => {
      const s = states.get(b.id);
      return (s && shown(s)?.lines.findLast((l) => l.trim() !== '')) ?? null;
    },

    agent: (b, line, quietMs) =>
      on(b, (s) => {
        const { hide, worktrees } = placesOf(s, b);
        const all = agentSaid(line, worktrees, hide);
        heard(s, {
          quietMs,
          ...(all.length > 0 ? { spoken: true } : {}),
        });
        const who = s.now?.what === 'review' ? 'reviewer' : 'builder';
        for (const x of all) {
          const last = s.lines.at(-1);
          // Reading one file in parts is one line.
          if (last?.kind === x.kind && last.text === x.text) continue;
          add(s, { who, ...x });
        }
        touch(s);
      }),

    saved: (was, kept) => {
      if (!was) return;
      const marks = marksOf(was, kept);
      const stops = holdsLane(was) && kept.state !== 'running';
      if (marks.length === 0 && !stops) return;
      on(kept, (s) => {
        if (stops) over(s, { cut: true });
        placesOf(s, kept);
        for (const m of marks) mark(s, m.text, m.tone);
      });
    },
    removed: async (b) => {
      const s = stateOf(b);
      await s.loading;
      Object.assign(s, {
        lines: [],
        now: null,
        phase: null,
        part: null,
        out: null,
      });
      s.changed.clear();
      await d.logs.remove(b.project, b.id);
    },
    flush: () => d.logs.flush(),
  };

  return {
    ...teller,
    /** All of it, once the log is read. */
    read: async (b: Of): Promise<Omit<BuildLive, 'going'>> => {
      const s = stateOf(b);
      await s.loading;
      placesOf(s, b);
      return { seq: s.seq, now: s.now, output: shown(s), lines: s.lines };
    },
  };
}

type Mark = { text: string; tone?: Tone };

/** What a save of a build came to, for the log. */
export function marksOf(was: Build, now: Build): Mark[] {
  const marks: Mark[] = [];
  const say = (text: string, tone?: Tone) =>
    marks.push(tone ? { text, tone } : { text });
  const round = now.rounds.length - now.roundsBefore;
  const had = personHas(was);
  const isTaken = !had && personHas(now) !== null;
  const back =
    had && !personHas(now) && !isEnded(now)
      ? now.steers?.[was.steers?.indexOf(had) ?? -1]
      : undefined;
  if (isTaken) say('You took it over for a while');
  // Only what is given back as it was needs no direction any more.
  if (back)
    say(back.told ? 'You handed it back as it was' : 'You handed it back');
  else if (now.state === 'running') {
    if (was.state === 'waiting') say('It goes on');
    if (!holdsLane(was)) say('A person said to try again');
  }
  if (now.rounds.length > was.rounds.length)
    say(`Round ${round} of at most ${roundsOf(now)} begins`);
  const [a, b] = [was.rounds.at(now.rounds.length - 1), now.rounds.at(-1)];
  const looked = now.understanding;
  const asked = directionOver(was, now);
  if (asked) {
    if (asked.direction) say('It wrote down what you decided', 'good');
    else if (asked.refused === null)
      say('It read what you did, and goes on', 'good');
    else
      say(
        'It could not write down what you decided, so it goes on with your own words',
        'warn',
      );
  } else if (looked?.came && !was.understanding?.came) {
    if (looked.came === 'understood')
      say('The builder found what is going on, and has a plan', 'good');
    else if (looked.came === 'time')
      say('It was not found out in the time for that; it builds now', 'warn');
    else say('What it found was not said well; it builds now', 'warn');
  }
  const refused = looked?.refused;
  const steer = owesDirection(now)?.refused;
  if (steer && steer !== owesDirection(was)?.refused)
    say(`The builder’s report was not taken: ${steer}`, 'warn');
  if (refused && refused !== was.understanding?.refused)
    say(`The builder’s report was not taken: ${refused}`, 'warn');
  if (a && b) {
    if (!a.report && b.report?.result === 'done')
      say('The builder says it is done', 'good');
    if (!a.usedUp && b.usedUp === 'time')
      say('The builder was not done in the time it has', 'bad');
    if (b.refused && b.refused !== a.refused)
      say(`The builder’s report was not taken: ${b.refused}`, 'warn');
    const tidied = openTidy(was) && now.tidy?.at === 'over' ? now.tidy : null;
    if (tidied) {
      const isGood = tidied.came === 'tidied' || tidied.came === 'nothing';
      say(tidyWords(tidied), isGood ? 'good' : 'warn');
      for (const x of tidied.aside)
        say(
          `What was there in ${x.repo} is kept in git: ${x.ref}${x.loose > 0 ? `, with ${plural(x.loose, 'file')} that ${x.loose === 1 ? 'was' : 'were'} not committed` : ''}`,
          x.loose > 0 ? 'warn' : undefined,
        );
    }
    // The check of what was tidied is told by what that came to.
    if (
      b.checks.length > 0 &&
      !openTidy(was) &&
      !isDeepStrictEqual(a.checks, b.checks)
    ) {
      const bad = failedChecks(b);
      if (bad.length === 0) say(`Round ${round} passed the check`, 'good');
      else
        say(
          `Round ${round} did not pass the check. ${bad.map((c) => `${c.repo}: ${c.says}`).join(' ')}`,
          'bad',
        );
    }
    if (!a.recheck && b.recheck && !tidied)
      say('Something changed since the check, so Shellie checks again', 'warn');
    if (!a.review && b.review) {
      const n = mustFix(b.review).length;
      if (n === 0) say(`The review of round ${round}: nothing to fix`, 'good');
      else
        say(
          `The review of round ${round}: ${plural(n, 'thing')} to fix`,
          'warn',
        );
    }
    if (b.reviewRefused && b.reviewRefused !== a.reviewRefused)
      say(`The review was not taken: ${b.reviewRefused}`, 'warn');
  }
  if (was.state !== now.state && !isTaken) {
    const why = now.reason ? `: ${now.reason}` : '';
    switch (now.state) {
      case 'waiting':
        if (now.waitsFor === 'person') say(`It waits for you${why}`, 'warn');
        else if (now.waitsFor === 'limit')
          say('It waits: a limit was reached', 'warn');
        else if (now.waitsFor === 'computer')
          say(`Something failed here, and is tried again later${why}`, 'warn');
        else say('It was stopped, and goes on later');
        break;
      case 'ready':
        say('Built and reviewed', 'good');
        break;
      case 'stuck':
        say(`It is stuck: ${now.stuck?.reason ?? ''}`, 'bad');
        break;
      case 'failed':
        say(`The task could not be made${why}`, 'bad');
        break;
      case 'opened':
        say('The pull requests are open', 'good');
        break;
      case 'taken-over':
        say('A person took it over');
        break;
      case 'let-go':
        say(`The bot let go of it${why}`);
        break;
    }
  }
  return marks;
}
