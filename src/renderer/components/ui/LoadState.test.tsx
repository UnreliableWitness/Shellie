import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Empty, Failed, Loading, LoadState, Stale } from './LoadState';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Loading', () => {
  it('says nothing for the first moment, then a quiet line', () => {
    vi.useFakeTimers();
    render(<Loading text="Reading the log…" />);
    expect(screen.queryByText('Reading the log…')).toBeNull();
    act(() => vi.advanceTimersByTime(400));
    expect(screen.getByText('Reading the log…')).toHaveAttribute(
      'aria-live',
      'polite',
    );
  });
});

describe('Empty', () => {
  it('says why and offers the next step', () => {
    render(
      <Empty title="Nothing here yet." note="Drop a file.">
        <button type="button">Add a file</button>
      </Empty>,
    );
    expect(screen.getByText('Nothing here yet.')).toBeInTheDocument();
    expect(screen.getByText('Drop a file.')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Add a file' }),
    ).toBeInTheDocument();
  });
});

describe('Failed', () => {
  it('says what could not be read, tries again, and keeps the raw text behind Details', async () => {
    const retry = vi.fn();
    const write = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText: write } });
    render(
      <Failed
        what="The log could not be read."
        details="EACCES /x"
        onRetry={retry}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The log could not be read.',
    );
    expect(screen.queryByText('EACCES /x')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByText('EACCES /x')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Copy details' }));
    expect(write).toHaveBeenCalledWith('EACCES /x');
  });

  it('a busy retry is off and says so', () => {
    render(<Failed what="x" onRetry={() => undefined} busy />);
    expect(
      screen.getByRole('button', { name: 'Trying again…' }),
    ).toBeDisabled();
  });
});

describe('Stale', () => {
  it('keeps what was shown and says when it was read', () => {
    const todayAt1405 = new Date();
    todayAt1405.setHours(14, 5, 0, 0);
    render(
      <Stale what="the brain" at={todayAt1405} onRetry={() => undefined} />,
    );
    expect(
      screen.getByText(
        'Showing the brain as of 14:05. It could not be read again.',
      ),
    ).toBeInTheDocument();
  });
});

describe('LoadState', () => {
  const q = (value: string[] | null, error = false) => ({
    value,
    error,
    reload: vi.fn(),
  });
  const view = (query: ReturnType<typeof q>) =>
    render(
      <LoadState
        query={query}
        what="The log could not be read."
        stale="the log"
        loading="Reading the log…"
        isEmpty={(v) => v.length === 0}
        empty={<Empty title="The log is empty." />}
      >
        {(v) => (
          <ul>
            {v.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        )}
      </LoadState>,
    );

  it('failed before anything was read: Failed, never empty', () => {
    view(q(null, true));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The log could not be read.',
    );
    expect(screen.queryByText('The log is empty.')).toBeNull();
  });

  it('read and empty: the empty state', () => {
    view(q([]));
    expect(screen.getByText('The log is empty.')).toBeInTheDocument();
  });

  it('read, then a refresh failed: the content stays with a Stale line', () => {
    view(q(['a'], true));
    expect(screen.getByText('a')).toBeInTheDocument();
    expect(screen.getByText(/^Showing the log as of/)).toBeInTheDocument();
  });

  it('still loading: the quiet line, after the moment', () => {
    vi.useFakeTimers();
    view(q(null));
    act(() => vi.advanceTimersByTime(400));
    expect(screen.getByText('Reading the log…')).toBeInTheDocument();
  });
});
