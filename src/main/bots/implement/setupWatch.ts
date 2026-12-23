import type { Build } from '../../../shared/botBuild';
import { clip } from '../../../shared/text';
import type { SetupWatch } from '../../tasks/taskSetup';
import type { BuildTeller, MaskPart } from './buildLive';
import { shownCommand } from './buildProgress';
import { outputLines } from './outputLines';

/** Steps of a setup that make the worktree; the others are the project's own setup. */
const OF_WORKTREE = ['fetch', 'worktree'];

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
      ...(what === 'setup' ? { limitMs: o.leftMs() } : {}),
    });
  /** The step that prints now has an output of its own. */
  let prints = false;
  let commands: string[] = [];
  let at = -1;
  let line = '';

  /** The command a line of the tab begins, by its place; -1 for any other line. */
  const begun = (text: string): number => {
    if (!text.includes('$ ')) return -1;
    const [first = ''] = outputOf(text);
    if (!first.startsWith('$ ')) return -1;
    const said = first.slice(2).trim();
    const is = (c: string | undefined) => {
      const one = c?.split('\n')[0].trim();
      // A console can break a long line where its screen ends.
      return (
        one !== undefined &&
        (one === said || (said.length >= 40 && one.startsWith(said)))
      );
    };
    if (is(commands[at + 1])) return at + 1;
    // The tab was started again.
    return is(commands[0]) ? 0 : -1;
  };

  return o.watch({
    step: ({ def, status }) => {
      if (status === 'running') {
        begin(OF_WORKTREE.includes(def.kind) ? 'worktree' : 'setup');
        prints = false;
        live.part(b, clean(def.label));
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
      line = '';
      prints = true;
      live.command(b, { command: null, terminalId: id, mask: o.mask });
    },
    print: (text) => {
      live.print(b, text);
      const parts = (line + text).split('\n');
      line = (parts.pop() ?? '').slice(-4000);
      for (const p of parts) {
        const n = begun(p);
        if (n < 0) continue;
        at = n;
        const words = shownCommand(clean(commands[n]));
        live.part(
          b,
          commands.length > 1
            ? `${words} (${n + 1} of ${commands.length})`
            : words,
        );
      }
    },
  });
}

const outputOf = (text: string): string[] => {
  const screen = outputLines();
  screen.write(text);
  return screen.lines();
};
