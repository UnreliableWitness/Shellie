import { useCallback, useState } from 'react';
import { readText, writeStored } from '../../localStorage';

const KEY = 'shellie.brain.textSize';

/** The sizes the Aa button offers for what is read, in px. */
export const TEXT_SIZES = [
  { px: 16, label: 'Small' },
  { px: 18, label: 'Normal' },
  { px: 21, label: 'Large' },
  { px: 24, label: 'Larger' },
] as const;
const NORMAL = 18;

function stored(): number {
  const px = Number(readText(KEY));
  return TEXT_SIZES.some((s) => s.px === px) ? px : NORMAL;
}

/** The reader's text size, one for every brain on this computer. */
export function useTextSize(): [number, (px: number) => void] {
  const [size, setSize] = useState(stored);
  const choose = useCallback((px: number) => {
    setSize(px);
    writeStored(KEY, String(px));
  }, []);
  return [size, choose];
}
