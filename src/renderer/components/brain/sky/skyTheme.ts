import { currentColorScheme } from '../../../colorScheme';

/**
 * What the scene needs to know of the app's theme: the page's background, the accent, the colour of a ring, and whether
 * it is a light one.
 */
export type SkyTheme = {
  light: boolean;
  background: number;
  accent: number;
  ring: number;
};

export const DARK_SKY: SkyTheme = {
  light: false,
  background: 0x201f1e,
  accent: 0x6fb1ff,
  ring: 0xf7b955,
};
const LIGHT_SKY: SkyTheme = {
  light: true,
  background: 0xfaf9f8,
  accent: 0x0078d4,
  ring: 0xb86e00,
};

/** The theme as the app shows it now: the scheme, and the colours as the styles give them to `el` (as `#rrggbb`). */
export function skyTheme(el: Element | null): SkyTheme {
  const base = currentColorScheme() === 'light' ? LIGHT_SKY : DARK_SKY;
  const styles = el ? getComputedStyle(el) : null;
  const written = (token: string, otherwise: number) => {
    const hex = /^#([0-9a-f]{6})$/i.exec(
      styles?.getPropertyValue(token).trim() ?? '',
    );
    return hex ? Number.parseInt(hex[1], 16) : otherwise;
  };
  return {
    light: base.light,
    background: written('--sky', base.background),
    accent: written('--sky-accent', base.accent),
    ring: written('--sky-ring', base.ring),
  };
}
