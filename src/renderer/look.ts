import { useSyncExternalStore } from 'react';
import { lookOf, paletteOf, type Look, type Palette } from '../shared/look';
import type { ColorScheme } from '../shared/theme';
import { currentColorScheme, onColorSchemeChange } from './colorScheme';

/** `<html data-look>` is the one answer to "which look?": the styles read it, and so does what cannot use CSS. */
const root = () => document.documentElement;
const listeners = new Set<() => void>();

export const currentLook = (): Look => lookOf(root().dataset.look);

/** Puts the window in a look: at the start the one main gave along, later the one in the settings. */
export function setLook(look: Look): void {
  if (root().dataset.look === look) return;
  root().dataset.look = look;
  for (const l of listeners) l();
}

/** What a literal colour depends on, for what cannot read CSS variables (the terminal, Monaco). */
export type Paint = `${Palette}-${ColorScheme}`;
export const currentPaint = (): Paint =>
  `${paletteOf(currentLook())}-${currentColorScheme()}`;

/** Calls `cb` when the look or the colour scheme changes; returns the unsubscribe. */
export function onPaintChange(cb: () => void): () => void {
  listeners.add(cb);
  const off = onColorSchemeChange(cb);
  return () => {
    listeners.delete(cb);
    off();
  };
}
export const usePaint = (): Paint =>
  useSyncExternalStore(onPaintChange, currentPaint);

/** The Monaco theme for a paint (defined in review/monacoSetup.ts). */
export const monacoTheme = (p: Paint) => `shellie-${p}`;
