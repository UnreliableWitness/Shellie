import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NOTHING_TO_ASK,
  RUNNING_ELSEWHERE,
  type PageLinksView,
} from '../../../../shared/pageLinks';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { ConnectCard, offered } from './ConnectCard';
import { closed } from './linksLater';
import { usePageLinks } from './usePageLinks';

const VIEW: PageLinksView = {
  ready: true,
  offer: null,
  running: null,
  runningElsewhere: false,
  last: null,
  unsure: [],
  reasons: {},
};
const OFFER = { pages: 58, repositories: 4, tokens: 100_000, euros: 0.2 };
const LAST = {
  id: 'p1',
  linked: 24,
  other: 32,
  unsure: 2,
  ended: 'done' as const,
  canUndo: true,
  undone: false,
};

const look = vi.fn();
const update = vi.fn();
function Harness({ cap = 500_000 }: { cap?: number }) {
  const links = usePageLinks('b1', true);
  return (
    <ConnectCard
      brainId="b1"
      limit={{ kind: 'tokens', perDay: cap }}
      links={links}
      onLook={look}
      onUpdateSkills={update}
    />
  );
}
const calls: string[] = [];
function api(view: Partial<PageLinksView>, over: Record<string, unknown> = {}) {
  const current = { ...VIEW, ...view };
  const fake = installFakeApi({
    'brain:links:view': () => current,
    'brain:links:start': () => (
      calls.push('start'),
      {
        pages: 58,
        batches: 2,
        repositories: 4,
      }
    ),
    'brain:links:stop': () => (calls.push('stop'), null),
    'brain:links:undo': () => (calls.push('undo'), 24),
    ...over,
  } as never);
  return fake;
}

beforeEach(() => {
  localStorage.clear();
  calls.length = 0;
  look.mockClear();
  update.mockClear();
  offered.clear();
  closed.clear();
});

describe('ConnectCard, the offer', () => {
  it('counts pages and parts, says the tokens and the share of the limit', async () => {
    api({ offer: OFFER });
    render(<Harness />);
    expect(
      await screen.findByRole('heading', {
        name: 'Connect your pages to the parts',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/58 pages/)).toBeInTheDocument();
    expect(screen.getByText(/4 parts/)).toBeInTheDocument();
    expect(
      screen.getByText("About 100,000 tokens, a fifth of today's limit", {
        exact: false,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /what the figure counts/i }),
    ).toBeInTheDocument();
  });

  it('starts the pass on Connect them', async () => {
    api({ offer: OFFER });
    render(<Harness />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Connect them' }),
    );
    await waitFor(() => expect(calls).toEqual(['start']));
  });

  it('says it once per brain and session that the offer was shown', async () => {
    api({ offer: OFFER });
    const track = vi.fn();
    window.shellie = { ...window.shellie, track } as never;
    const first = render(<Harness />);
    await screen.findByText('Connect them');
    first.unmount();
    render(<Harness />);
    await screen.findByText('Connect them');
    const sent = track.mock.calls.filter(([m]) => m.name === 'brain.links');
    expect(sent).toHaveLength(1);
    expect(sent[0][0].props).toEqual({
      action: 'offered',
      pages: 58,
      repositories: 4,
    });
  });

  it('is hidden by Not now until 10 more pages wait or a part is added', async () => {
    api({ offer: OFFER });
    const first = render(<Harness />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Not now' }),
    );
    expect(screen.queryByText('Connect them')).toBeNull();
    first.unmount();

    render(<Harness />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Connect them')).toBeNull();
  });

  it('comes back with 10 more pages', async () => {
    localStorage.setItem(
      'shellie.brainLinksLater.b1',
      JSON.stringify({ pages: 48, repositories: 4 }),
    );
    api({ offer: OFFER });
    render(<Harness />);
    expect(await screen.findByText('Connect them')).toBeInTheDocument();
  });

  it('stays away with 9 more pages, and comes back with a new part', async () => {
    localStorage.setItem(
      'shellie.brainLinksLater.b1',
      JSON.stringify({ pages: 49, repositories: 4 }),
    );
    api({ offer: OFFER });
    const first = render(<Harness />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Connect them')).toBeNull();
    first.unmount();
    localStorage.setItem(
      'shellie.brainLinksLater.b1',
      JSON.stringify({ pages: 58, repositories: 3 }),
    );
    render(<Harness />);
    expect(await screen.findByText('Connect them')).toBeInTheDocument();
  });

  it('says in plain words when it is more than the limit', async () => {
    api({ offer: { ...OFFER, tokens: 900_000 } });
    render(<Harness />);
    expect(
      await screen.findByText(/more than today's limit/),
    ).toBeInTheDocument();
  });

  it('shows one quiet line and no buttons while another computer connects', async () => {
    api({ runningElsewhere: true });
    render(<Harness />);
    expect(
      await screen.findByText(
        "Another computer is connecting this brain's pages to the parts.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows one line with Try again when Start fails, and tries again', async () => {
    let n = 0;
    api(
      { offer: OFFER },
      {
        'brain:links:start': () => {
          if (n++ === 0) throw new Error('nope');
          calls.push('start');
          return { pages: 58, batches: 2, repositories: 4 };
        },
      },
    );
    render(<Harness />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Connect them' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('nope');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(calls).toEqual(['start']));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

describe('ConnectCard, skills too old', () => {
  it('asks for Update skills in place of the offer, and does not count it as offered', async () => {
    api({ ready: false, offer: OFFER });
    const track = vi.fn();
    window.shellie = { ...window.shellie, track } as never;
    render(<Harness />);
    expect(
      await screen.findByText(
        "Update the brain's skills to connect your pages to the parts.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Connect them')).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Update skills' }),
    );
    expect(update).toHaveBeenCalledTimes(1);
    expect(track.mock.calls.filter(([m]) => m.name === 'brain.links')).toEqual(
      [],
    );
  });

  it('shows nothing when there is no offer', async () => {
    api({ ready: false });
    const view = render(<Harness />);
    await new Promise((r) => setTimeout(r, 20));
    expect(view.container).toBeEmptyDOMElement();
  });
});

describe('ConnectCard, refusals', () => {
  it('shows Shellie’s own refusal as it is, with Close and no Try again', async () => {
    api(
      { offer: OFFER },
      {
        'brain:links:start': () => {
          throw new Error(NOTHING_TO_ASK);
        },
      },
    );
    render(<Harness />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Connect them' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(NOTHING_TO_ASK);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('reads Electron’s wrapper away, as the preload hands it on', async () => {
    api(
      { offer: OFFER },
      {
        'brain:links:start': () => {
          throw new Error(
            `Error invoking remote method 'brain:links:start': Error: ${RUNNING_ELSEWHERE}`,
          );
        },
      },
    );
    render(<Harness />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Connect them' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      RUNNING_ELSEWHERE,
    );
    expect(screen.getByRole('alert').textContent).not.toMatch(/invoking/);
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('says that did not work, with Try again, when the reading fails', async () => {
    api(
      {},
      {
        'brain:links:view': () => {
          throw new Error('disk');
        },
      },
    );
    render(<Harness />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That did not work.',
    );
    expect(
      screen.getByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument();
  });
});

describe('ConnectCard, calls', () => {
  it('waits for a call: the button is off while it runs and a second press is ignored', async () => {
    let release = () => {};
    api(
      { offer: OFFER },
      {
        'brain:links:start': () =>
          new Promise((r) => {
            calls.push('start');
            release = () => r({ pages: 58, batches: 2, repositories: 4 });
          }),
      },
    );
    render(<Harness />);
    const connect = await screen.findByRole('button', { name: 'Connect them' });
    await userEvent.click(connect);
    await waitFor(() => expect(connect).toBeDisabled());
    await userEvent.click(connect);
    release();
    await waitFor(() => expect(connect).toBeEnabled());
    expect(calls).toEqual(['start']);
  });

  it('clears the line of a failed call when a new call begins', async () => {
    let n = 0;
    api(
      { last: { ...LAST, unsure: 0 } },
      {
        'brain:links:undo': () => {
          if (n++ === 0) throw new Error('no');
          return 1;
        },
      },
    );
    render(<Harness />);
    const undo = await screen.findByRole('button', { name: 'Undo' });
    await userEvent.click(undo);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(n).toBe(2));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

describe('ConnectCard, running', () => {
  it('shows the progress and stops', async () => {
    api({ running: { done: 12, total: 58 } });
    render(<Harness />);
    expect(
      await screen.findByRole('heading', { name: 'Connecting your pages' }),
    ).toBeInTheDocument();
    expect(screen.getByText('12 of 58 pages')).toBeInTheDocument();
    expect(
      screen.getByText(
        'You can go on working. The lines appear as Shellie reads.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '12',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(calls).toEqual(['stop']));
  });
});

describe('ConnectCard, done', () => {
  it('shows the three counts, looks at the unsure ones, and undoes', async () => {
    api({ last: LAST, unsure: [{} as never, {} as never] });
    render(<Harness />);
    expect(
      await screen.findByRole('heading', { name: 'Your pages are connected' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('pages belong with one or more parts', {
        exact: false,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('24')).toBeInTheDocument();
    expect(
      screen.getByText(
        'are about something else, such as people or agreements',
        {
          exact: false,
        },
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Shellie was unsure about\./)).toBeInTheDocument();
    expect(
      screen.getByText(
        'New pages get this by themselves from now on. Click a part to see its pages, and why.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Look at them' }));
    expect(look).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(calls).toEqual(['undo']));
  });

  it('says all three counts, zeros included', async () => {
    api({ last: { ...LAST, linked: 0, other: 0, unsure: 0 } });
    render(<Harness />);
    await screen.findByText('Your pages are connected');
    expect(screen.getByText(/pages belong/)).toHaveTextContent(
      '0 pages belong with one or more parts',
    );
    expect(screen.getByText(/about something else/)).toHaveTextContent(
      '0 are about something else',
    );
    expect(screen.getByText(/Shellie was unsure about\./)).toHaveTextContent(
      '0 Shellie was unsure about.',
    );
  });

  it('stays closed when the storage cannot be written', async () => {
    api({ last: LAST });
    render(<Harness />);
    const set = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('full');
      });
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Your pages are connected')).toBeNull();
    set.mockRestore();
  });

  it('has no Look at them without unsure pages, and no Undo when it cannot', async () => {
    api({ last: { ...LAST, unsure: 0, canUndo: false } });
    render(<Harness />);
    await screen.findByText('Your pages are connected');
    expect(screen.queryByRole('button', { name: 'Look at them' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('stays until closed, and stays closed', async () => {
    api({ last: LAST });
    const first = render(<Harness />);
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Your pages are connected')).toBeNull();
    first.unmount();
    render(<Harness />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Your pages are connected')).toBeNull();
  });

  it('says "Taken back." after Undo, with Close', async () => {
    api({ last: { ...LAST, undone: true, canUndo: false } });
    render(<Harness />);
    expect(await screen.findByText('Taken back.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Taken back.')).toBeNull();
  });
});
