import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { Notices } from './Notices';

describe('update notice', () => {
  it('shows nothing until an update is ready, then offers Restart and update', async () => {
    const { emit, calls } = installFakeApi({
      'update:install': () => undefined,
    });
    render(<Notices />);
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'update:status')).toBe(true),
    );
    expect(screen.queryByText(/is ready/)).toBeNull();
    act(() => emit('update:ready', { version: '1.0.3' }));
    expect(screen.getByText('Shellie 1.0.3 is ready')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Restart and update' }),
    );
    expect(calls.some((c) => c.channel === 'update:install')).toBe(true);
  });

  it('shows an update that downloaded before the window opened', async () => {
    installFakeApi({ 'update:status': () => ({ version: null }) });
    render(<Notices />);
    expect(
      await screen.findByText('A new version of Shellie is ready'),
    ).toBeInTheDocument();
  });

  it('Later hides it without installing', async () => {
    const { calls } = installFakeApi({
      'update:status': () => ({ version: '1.0.3' }),
    });
    render(<Notices />);
    await userEvent.click(await screen.findByRole('button', { name: 'Later' }));
    expect(screen.queryByText('Shellie 1.0.3 is ready')).toBeNull();
    expect(calls.some((c) => c.channel === 'update:install')).toBe(false);
  });

  it('shows the card again when a newer version downloads after Later (#126)', async () => {
    const { emit } = installFakeApi({
      'update:status': () => ({ version: '1.0.3' }),
    });
    render(<Notices />);
    await userEvent.click(await screen.findByRole('button', { name: 'Later' }));
    act(() => emit('update:ready', { version: '1.0.3' }));
    expect(screen.queryByText('Shellie 1.0.3 is ready')).toBeNull();
    act(() => emit('update:ready', { version: '1.0.4' }));
    expect(screen.getByText('Shellie 1.0.4 is ready')).toBeInTheDocument();
  });

  it('stays visible with a notice when the install fails', async () => {
    installFakeApi({
      'update:status': () => ({ version: '1.0.3' }),
      'update:install': () => {
        throw new Error('No update is ready to install');
      },
    });
    render(<Notices />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Restart and update' }),
    );
    expect(
      await screen.findByText('No update is ready to install'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Restart and update' }),
    ).toBeEnabled();
  });
});

describe('notices', () => {
  beforeEach(() => useStore.setState({ notices: [] }));
  afterEach(() => {
    vi.useRealTimers();
    useStore.setState({ notices: [] });
  });
  const setup = () => {
    installFakeApi({});
    render(<Notices />);
  };

  it('keeps the close button for a long unbroken message and clamps it', async () => {
    setup();
    const msg = '/very/long/path/'.repeat(40);
    act(() => useStore.getState().notify('error', msg));
    const close = screen.getByRole('button', { name: 'Dismiss' });
    expect(close).toHaveClass('notice-close');
    expect(screen.getByText(msg)).toHaveClass('notice-clamped');
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(screen.getByText(msg)).not.toHaveClass('notice-clamped');
    await userEvent.click(close);
    expect(screen.queryByText(msg)).toBeNull();
  });

  it('dismisses info after 6 s and errors after 12 s', () => {
    vi.useFakeTimers();
    setup();
    act(() => {
      useStore.getState().notify('info', 'saved');
      useStore.getState().notify('error', 'broke');
    });
    act(() => void vi.advanceTimersByTime(6000));
    expect(screen.queryByText('saved')).toBeNull();
    expect(screen.getByText('broke')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(6000));
    expect(screen.queryByText('broke')).toBeNull();
  });

  it('pauses while hovered', () => {
    vi.useFakeTimers();
    setup();
    act(() => useStore.getState().notify('error', 'broke'));
    const el = screen.getByText('broke').closest('.notice') as HTMLElement;
    act(() => void fireEvent.mouseEnter(el));
    act(() => void vi.advanceTimersByTime(60000));
    expect(screen.getByText('broke')).toBeInTheDocument();
    act(() => void fireEvent.mouseLeave(el));
    act(() => void vi.advanceTimersByTime(12000));
    expect(screen.queryByText('broke')).toBeNull();
  });

  it('the same notice again counts and restarts its timer instead of stacking', () => {
    vi.useFakeTimers();
    setup();
    act(() =>
      useStore.getState().notify('error', 'Azure DevOps cannot be reached'),
    );
    act(() => void vi.advanceTimersByTime(10000));
    act(() => {
      useStore.getState().notify('error', 'Azure DevOps cannot be reached');
      useStore.getState().notify('error', 'Azure DevOps cannot be reached');
    });
    expect(screen.getAllByText('Azure DevOps cannot be reached')).toHaveLength(
      1,
    );
    expect(screen.getByText('3 times')).toBeInTheDocument();
    expect(screen.getByText('×3')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(10000));
    expect(
      screen.getByText('Azure DevOps cannot be reached'),
    ).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(2000));
    expect(screen.queryByText('Azure DevOps cannot be reached')).toBeNull();
  });

  it('the same words for two different tasks stay two notices, each with its own button', () => {
    setup();
    const opened: string[] = [];
    act(() => {
      for (const id of ['t1', 't2'])
        useStore.getState().notify('error', 'Setup failed: npm ci', {
          label: 'Open setup',
          key: `setup:${id}`,
          run: () => opened.push(id),
        });
    });
    const buttons = screen.getAllByRole('button', { name: 'Open setup' });
    expect(buttons).toHaveLength(2);
    act(() => buttons[0].click());
    expect(opened).toEqual(['t1']);
  });

  it('keeps the raw text behind Details', async () => {
    setup();
    act(() =>
      useStore
        .getState()
        .notify(
          'error',
          'The page could not be saved.',
          undefined,
          'EACCES brain/x.md',
        ),
    );
    expect(screen.queryByText('EACCES brain/x.md')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByText('EACCES brain/x.md')).toBeInTheDocument();
  });

  it('Escape dismisses a focused notice', async () => {
    setup();
    act(() => useStore.getState().notify('error', 'broke'));
    screen.getByRole('button', { name: 'Dismiss' }).focus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByText('broke')).toBeNull();
  });

  it('does not auto-dismiss the update card', async () => {
    installFakeApi({ 'update:status': () => ({ version: '1.0.3' }) });
    render(<Notices />);
    await screen.findByText('Shellie 1.0.3 is ready');
    vi.useFakeTimers();
    act(() => void vi.advanceTimersByTime(60000));
    expect(screen.getByText('Shellie 1.0.3 is ready')).toBeInTheDocument();
  });
});

describe('move to Applications notice', () => {
  it('shows the Move card when update:needsMove is true', async () => {
    installFakeApi({ 'update:needsMove': () => true });
    render(<Notices />);
    expect(
      await screen.findByText('Move Shellie to Applications to get updates'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeInTheDocument();
  });

  it('shows no card when update:needsMove is false', async () => {
    const { calls } = installFakeApi({ 'update:needsMove': () => false });
    render(<Notices />);
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'update:needsMove')).toBe(true),
    );
    expect(screen.queryByText(/Move Shellie to Applications/)).toBeNull();
  });

  it('Not now hides it for this launch', async () => {
    installFakeApi({ 'update:needsMove': () => true });
    render(<Notices />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Not now' }),
    );
    expect(screen.queryByText(/Move Shellie to Applications/)).toBeNull();
  });

  it('Move calls update:moveToApplications and keeps the card when it returns false', async () => {
    const { calls } = installFakeApi({
      'update:needsMove': () => true,
      'update:moveToApplications': () => false,
    });
    render(<Notices />);
    await userEvent.click(await screen.findByRole('button', { name: 'Move' }));
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'update:moveToApplications')).toBe(
        true,
      ),
    );
    expect(
      await screen.findByText('Move Shellie to Applications to get updates'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move' })).toBeEnabled();
  });
});

describe('a notice with an action', () => {
  beforeEach(() => {
    installFakeApi({});
    useStore.setState({ notices: [] });
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => vi.useRealTimers());

  it('stays until it is acted on, and goes when it is', async () => {
    const run = vi.fn();
    render(<Notices />);
    act(() =>
      useStore
        .getState()
        .notify('info', 'The brain answered “Why?”', { label: 'Show', run }),
    );
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText('The brain answered “Why?”')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('The brain answered “Why?”')).toBeNull();
  });

  it('leaves after half a minute when what it says has a lasting place, unless the pointer is on it', () => {
    render(<Notices />);
    act(() =>
      useStore.getState().notify('warn', 'AI usage capture is off', {
        label: 'Open Settings',
        run: () => undefined,
        fades: true,
      }),
    );
    act(() => {
      vi.advanceTimersByTime(12_000);
    });
    expect(screen.getByText('AI usage capture is off')).toBeInTheDocument();
    const el = screen
      .getByText('AI usage capture is off')
      .closest('.notice') as HTMLElement;
    act(() => void fireEvent.mouseEnter(el));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText('AI usage capture is off')).toBeInTheDocument();
    act(() => void fireEvent.mouseLeave(el));
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.queryByText('AI usage capture is off')).toBeNull();
  });

  it('still goes by itself without one', () => {
    render(<Notices />);
    act(() => useStore.getState().notify('info', 'Saved'));
    act(() => {
      vi.advanceTimersByTime(7000);
    });
    expect(screen.queryByText('Saved')).toBeNull();
  });
});
