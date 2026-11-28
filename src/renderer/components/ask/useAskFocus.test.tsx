import { act, cleanup, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../../store';
import { useAskFocus } from './useAskFocus';

function Box({ k }: { k: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useAskFocus(k, ref);
  return <textarea aria-label={k} ref={ref} />;
}

beforeEach(() => useStore.setState({ askFocus: null }));
afterEach(cleanup);

describe('useAskFocus', () => {
  it('puts the cursor in the box of the thread that is asked for, each time it is asked', () => {
    render(
      <>
        <Box k="brain:t1" />
        <Box k="dream:r1:p1" />
      </>,
    );
    act(() => useStore.getState().focusAsk('dream:r1:p1'));
    expect(screen.getByLabelText('dream:r1:p1')).toHaveFocus();
    act(() => useStore.getState().focusAsk('brain:t1'));
    expect(screen.getByLabelText('brain:t1')).toHaveFocus();
    screen.getByLabelText('dream:r1:p1').focus();
    act(() => useStore.getState().focusAsk('brain:t1'));
    expect(screen.getByLabelText('brain:t1')).toHaveFocus();
  });

  it('puts it in a box that shows after it was asked for', () => {
    act(() => useStore.getState().focusAsk('brain:t1'));
    render(<Box k="brain:t1" />);
    expect(screen.getByLabelText('brain:t1')).toHaveFocus();
  });

  it('is used once: coming back to the box later does not take the cursor again', () => {
    const { unmount } = render(<Box k="brain:t1" />);
    act(() => useStore.getState().focusAsk('brain:t1'));
    expect(useStore.getState().askFocus).toBeNull();
    unmount();
    render(<Box k="brain:t1" />);
    expect(screen.getByLabelText('brain:t1')).not.toHaveFocus();
  });

  it('lets a request that found no box lapse, so a later box does not take the cursor', () => {
    vi.useFakeTimers();
    try {
      act(() => useStore.getState().focusAsk('brain:t1'));
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(useStore.getState().askFocus).toBeNull();
      render(<Box k="brain:t1" />);
      expect(screen.getByLabelText('brain:t1')).not.toHaveFocus();
    } finally {
      vi.useRealTimers();
    }
  });
});
