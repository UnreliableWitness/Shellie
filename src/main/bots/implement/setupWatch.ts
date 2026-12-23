import type { Build } from '../../../shared/botBuild';
import { clip } from '../../../shared/text';
import { WORKTREE_TIMEOUT_MS } from '../../services/GitClient';
import type { SetupWatch } from '../../tasks/taskSetup';
import type { BuildTeller, MaskPart } from './buildLive';
import { shownCommand } from './buildProgress';
import { outputLines } from './outputLines';

/** Steps of a setup that make the worktree; the others are the project's own setup. */
const OF_WORKTREE = ['fetch', 'worktree'];

/** Where a line ends: at its end, or where the cursor goes to another row (a console on Windows draws that way). */
// eslint-disable-next-line no-control-regex
const LINE_ENDS = /(?=\n|\x1b\[[\d;]*[ABEFHf])/;
// eslint-disable-next-line no-control-regex
const IS_NEXT = /^(?:\n|\x1b\[[\d;]*[ABEFHf])/;

/** Why a setup was ended. `last`: what it printed last, without secrets. */
export const setupOverdue = (maxMs: number, last: string | null): string =>
  `The setup was not done after ${Math.round(maxMs / 60_000)} minutes.${
    last ? ` The last it printed: ${clip(last, 300)}` : ''
  }`;

/**
 * Tells the page what the setup of a build's task does: the worktree, then each step, then each command of the Setup
 * tab. That tab says `$ <command>` before each command it runs, which is how the one that runs is known.
 */
export function followSetup(
  live: BuildTeller,
  b: Build,
  o: {
    watch: (w: SetupWatch) => () => void;
    mask: MaskPart;
    /** What is left of the time the setup has. */
    leftMs: () => number;
  },
): () => void {
  const clean = (text: string) => o.mask(text, '', true).text;
  const begin = (what: 'worktree' | 'setup') =>
    live.phase(b, {
      what,
      limitMs: o.leftMs(),
    });
  /** The step that prints now has an output of its own. */
  let prints = false;
  let commands: string[] = [];
  let at = -1;
  /** The tab as it is drawn, and the row of the command that runs. */
  let screen = outputLines();
  let row = -1;

  /**
   * The command that the row of the cursor begins, by its place; -1 for any other row. `isWhole`: nothing more comes on
   * that row.
   */
  const begun = (isWhole: boolean): number => {
    const here = screen.row();
    const drawn = screen.line(here);
    if (!drawn.startsWith('$ ')) return -1;
    const said = drawn.slice(2).trim();
    const is = (c: string | undefined) => {
      const one = c?.split('\n')[0].trim();
      // A console can break a long line where its screen ends.
      return (
        one !== undefined &&
        (one === said || (isWhole && said.length >= 40 && one.startsWith(said)))
      );
    };
    // The screen was cleared since.
    if (!screen.line(row).startsWith('$ ')) row = -1;
    if (here !== row && is(commands[at + 1])) return at + 1;
    // The tab was started again; higher up it is only drawn again.
    return here > row && is(commands[0]) ? 0 : -1;
  };
  const look = (isWhole: boolean): void => {
    const n = begun(isWhole);
    if (n < 0) return;
    at = n;
    row = screen.row();
    const words = shownCommand(clean(commands[n]));
    live.part(
      b,
      commands.length > 1 ? `${words} (${n + 1} of ${commands.length})` : words,
    );
  };

  return o.watch({
    step: ({ def, status }) => {
      if (status === 'running') {
        begin(OF_WORKTREE.includes(def.kind) ? 'worktree' : 'setup');
        prints = false;
        live.part(b, clean(def.label), {
          quietMs:
            def.kind === 'worktree'
              ? Math.min(WORKTREE_TIMEOUT_MS, o.leftMs())
              : null,
        });
      } else if (status !== 'todo')
        live.partCame(
          b,
          status === 'failed'
            ? { tone: 'bad' }
            : status === 'warn'
              ? { tone: 'warn' }
              : {},
        );
    },
    line: (text) => {
      if (!prints) live.command(b, { command: null, mask: o.mask });
      prints = true;
      live.print(b, `${text}\n`);
    },
    tab: (id, all) => {
      begin('setup');
      commands = all;
      at = -1;
      screen = outputLines();
      row = -1;
      prints = true;
      live.command(b, { command: null, terminalId: id, mask: o.mask });
    },
    print: (text) => {
      live.print(b, text);
      for (const p of text.split(LINE_ENDS)) {
        if (IS_NEXT.test(p)) look(true);
        screen.write(p);
      }
      look(false);
    },
  });
}
