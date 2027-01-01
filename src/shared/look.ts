/** What the developer picks in Settings → Appearance beside light or dark (docs/style.md). */
export const LOOKS = ['calm', 'loud', 'classic'] as const;
export type Look = (typeof LOOKS)[number];
export const DEFAULT_LOOK: Look = 'calm';

/** The set of colours a look has: Loud has Calm's, with more of them on screen. */
export type Palette = 'syntax' | 'classic';
export const paletteOf = (look: Look): Palette =>
  look === 'classic' ? 'classic' : 'syntax';

/** The look a text names; the default for anything else. */
export const lookOf = (text: string | null | undefined): Look =>
  LOOKS.find((l) => l === text) ?? DEFAULT_LOOK;

/** The window's extra argument that carries the look into the preload, so the first frame has it. */
export const LOOK_ARG = '--shellie-look=';
export const lookFromArgs = (argv: readonly string[]): Look =>
  lookOf(argv.find((a) => a.startsWith(LOOK_ARG))?.slice(LOOK_ARG.length));
