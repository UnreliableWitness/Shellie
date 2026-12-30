import { act } from '@testing-library/react';
import { vi } from 'vitest';

/** Puts the window out of sight, or back; undo with `vi.restoreAllMocks()`. */
export function hideWindow(hidden: boolean): void {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}
