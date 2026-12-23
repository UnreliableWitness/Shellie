/** Lines kept while a command prints; a page shows fewer (`OUTPUT_LINES`). */
export const OUTPUT_KEPT = 400;
/** What a line may hold: past it nothing is added. */
const LINE_KEPT = 4000;
/** The screen of a tab nobody opened yet (`TerminalManager`). */
const SCREEN_ROWS = 30;
/** An escape sequence that is not over after this many characters is none. */
const SEQUENCE_MAX = 4096;

/** A whole sequence: with its numbers and last letter (CSI), a title or link (OSC), or two characters. */
const SEQUENCE =
  // eslint-disable-next-line no-control-regex
  /^\x1b(?:\[([0-?]*)[ -/]*([@-~])|[\]P^_][^\x07\x1b]*(?:\x07|\x1b\\)|[ -/]+[0-~]|[0-OQ-Z\\`-~=>])/;

/**
 * Text of a command as the lines a terminal would show: what is written over is gone, so of a progress bar the last
 * state is left, and colours are. It knows what tools use to draw progress, and drops every other sequence.
 */
export function outputLines(rows = SCREEN_ROWS) {
  let lines: string[] = [''];
  let row = 0;
  /** How many lines are gone from the top. */
  let gone = 0;
  let col = 0;
  /** The start of a sequence whose end did not come yet. */
  let rest = '';

  const to = (r: number) => {
    row = Math.max(0, r);
    while (lines.length <= row) lines.push('');
    const over = lines.length - OUTPUT_KEPT;
    // Not for every line: what is printed can be many thousands of them.
    if (over > OUTPUT_KEPT) {
      lines = lines.slice(over);
      row = Math.max(0, row - over);
      gone += over;
    }
  };
  const put = (text: string) => {
    const was = lines[row];
    if (col < LINE_KEPT) {
      const before = was.length < col ? was.padEnd(col) : was.slice(0, col);
      lines[row] = `${before}${text}${was.slice(col + text.length)}`.slice(
        0,
        LINE_KEPT,
      );
    }
    col += text.length;
  };
  const move = (args: string, letter: string) => {
    const ns = args.split(';').map((x) => Number.parseInt(x, 10));
    const n = Math.max(1, ns[0] || 1);
    const top = Math.max(0, lines.length - rows);
    switch (letter) {
      case 'A':
        return to(Math.max(top, row - n));
      case 'B':
        return to(row + Math.min(n, rows));
      case 'C':
        col = Math.min(LINE_KEPT, col + n);
        return;
      case 'D':
        col = Math.max(0, col - n);
        return;
      case 'E':
        col = 0;
        return to(row + Math.min(n, rows));
      case 'F':
        col = 0;
        return to(Math.max(top, row - n));
      case 'G':
        col = Math.min(LINE_KEPT, n - 1);
        return;
      case 'H':
      case 'f':
        col = Math.min(LINE_KEPT, Math.max(1, ns[1] || 1) - 1);
        return to(top + Math.min(n, rows) - 1);
      case 'X':
        lines[row] =
          lines[row].slice(0, col).padEnd(col) +
          ' '.repeat(Math.min(n, LINE_KEPT)) +
          lines[row].slice(col + n);
        return;
      case 'K':
        if (ns[0] === 1) lines[row] = ' '.repeat(col) + lines[row].slice(col);
        else lines[row] = ns[0] === 2 ? '' : lines[row].slice(0, col);
        return;
      case 'J':
        if (ns[0] >= 2) {
          lines = lines.slice(0, top);
          return to(row);
        }
        if (ns[0] === 1) return;
        lines = lines.slice(0, row + 1);
        lines[row] = lines[row].slice(0, col);
        return;
    }
  };

  const write = (chunk: string): void => {
    const s = rest + chunk;
    rest = '';
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === '\x1b') {
        const m = SEQUENCE.exec(s.slice(i, i + SEQUENCE_MAX));
        if (m) {
          if (m[2]) move(m[1], m[2]);
          i += m[0].length;
        } else if (s.length - i < SEQUENCE_MAX) {
          rest = s.slice(i);
          return;
        } else i += 1;
      } else if (c === '\n') {
        col = 0;
        to(row + 1);
        i += 1;
      } else if (c === '\r') {
        col = 0;
        i += 1;
      } else if (c === '\b') {
        col = Math.max(0, col - 1);
        i += 1;
      } else if (c === '\t') {
        put(' '.repeat(8 - (col % 8)));
        i += 1;
      } else if (c < ' ' || c === '\x7f') i += 1;
      else {
        let end = i + 1;
        while (end < s.length && s[end] >= ' ' && s[end] !== '\x7f') end += 1;
        put(s.slice(i, end));
        i = end;
      }
    }
  };

  /** Without the empty ones at the end. */
  const shown = (): string[] => {
    const all = lines.map((l) => l.trimEnd());
    while (all.length > 0 && all.at(-1) === '') all.pop();
    return all.slice(-OUTPUT_KEPT);
  };

  return {
    write,
    /** Takes away what stands behind the cursor on its line. */
    clearRest: (): void => {
      lines[row] = lines[row].slice(0, col);
    },
    lines: shown,
    /** The lines as they would be with `chunk` written too. */
    linesWith: (chunk: string): string[] => {
      const was = { lines: [...lines], row, col, gone, rest };
      write(chunk);
      const all = shown();
      ({ lines, row, col, gone, rest } = was);
      return all;
    },
    /** Where the cursor is, counted from the first line there was. */
    row: (): number => gone + row,
    /** A line as it is drawn, by that count; nothing for one that is gone or was not there yet. */
    line: (n: number): string => (lines[n - gone] ?? '').trimEnd(),
  };
}
export type OutputLines = ReturnType<typeof outputLines>;
