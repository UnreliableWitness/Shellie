import type { Command } from '../../commands/types';

/** Mod+L: the cursor in the ask box of what shows. Left to a terminal that has the focus (Ctrl+L clears a shell). */
export const ASK_FOCUS_SHORTCUT = { code: 'KeyL' } as const;

/** The palette's row and the key for going to an ask box; `run` shows the box and asks for the cursor in it. */
export const askFocusCommand = (run: () => void): Command => ({
  id: 'ask.focus',
  title: 'Ask: go to the ask box',
  group: 'task',
  shortcut: ASK_FOCUS_SHORTCUT,
  notInTerminal: true,
  run,
});
