import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { JoinPreview } from '../../../../shared/brainShare';
import type { SetupReport, SetupState } from '../../../../shared/setup';
import { defaultSettings } from '../../../../shared/usage';
import { BrainJoinScreen } from '../../../screens/BrainJoinScreen';
import { useStore } from '../../../store';
import { brainView } from '../../../test-helpers/brainFixture';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';

const preview = (over: Partial<JoinPreview> = {}): JoinPreview => ({
  name: 'Acme',
  organizationUrl: 'https://dev.azure.com/acme',
  project: 'Shellie',
  connectionId: 'c1',
  needsToken: false,
  alreadyHave: false,
  ...over,
});
const needsToken = preview({
  name: '',
  project: '',
  connectionId: null,
  needsToken: true,
});
let at = 0;
const report = (state: SetupState, detail: string | null): SetupReport => ({
  checkedAt: new Date(Date.now() + ++at * 1000).toISOString(),
  checks: [{ id: 'git', state, detail, needed: true }],
});
const open = (over: FakeHandlers = {}) => {
  const a = installFakeApi({
    'brain:previewJoin': () => preview(),
    'brain:join': () => brainView({ id: 'joined' }),
    ...over,
  });
  return { a, ...render(<BrainJoinScreen link="l" />) };
};
const state = (title: string) =>
  screen.getByRole('heading', { level: 3, name: new RegExp(`^${title} ?\\(`) })
    .textContent;

beforeEach(() =>
  useStore.setState({
    screen: { kind: 'brain-join', link: 'l' },
    previous: null,
    settings: defaultSettings(),
  }),
);

describe('joining through git', () => {
  it('ticks what is in order and opens on Join, with no word of Teams', async () => {
    const { container } = open();
    await screen.findByRole('button', { name: 'Join' });
    expect(state('Git is installed')).toContain('Done');
    expect(state('Sign in')).toContain('Done');
    expect(state('The Shellie project is in Shellie')).toContain('Done');
    expect(state('Join')).toContain('Now');
    expect(container).not.toHaveTextContent(/Teams/);
  });
  it('is looking, and ticks no sign-in, until the preview is there', async () => {
    open({ 'brain:previewJoin': () => new Promise(() => undefined) });
    await waitFor(() => expect(state('Sign in')).toContain('Now'));
    expect(screen.getByText('Looking…')).toBeInTheDocument();
    expect(state('The project is in Shellie')).toContain('Later');
  });
  it('a token opens the next step with the focus on it', async () => {
    open({ 'brain:previewJoin': (_l, pat) => (pat ? preview() : needsToken) });
    await userEvent.type(await screen.findByLabelText('Token'), 'pat');
    expect(state('Sign in')).toContain('Now');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('button', { name: 'Join' })).toHaveFocus();
  });
  it('without git says so, and goes on after Check again, asking for the brain again', async () => {
    let has = false;
    const { a } = open({
      'setup:check': () =>
        has ? report('ok', '2.47.1') : report('missing', null),
      'brain:previewJoin': () => {
        if (!has) throw new Error('spawn git ENOENT');
        return preview();
      },
    });
    await screen.findByText(/Install git, then come back here/);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    has = true;
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(
      await screen.findByRole('button', { name: 'Join' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(a.calls.some((c) => c.channel === 'setup:check' && c.args[0])).toBe(
      true,
    );
  });
  it('a preview that failed can be asked again', async () => {
    let fails = true;
    open({
      'brain:previewJoin': () => {
        if (fails) throw new Error('offline');
        return preview();
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('offline');
    fails = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('button', { name: 'Join' }),
    ).toBeInTheDocument();
  });
  it('a join that ends after the person left does not take them anywhere', async () => {
    let done!: (b: ReturnType<typeof brainView>) => void;
    const { unmount } = open({
      'brain:join': () =>
        new Promise<ReturnType<typeof brainView>>((r) => (done = r)),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Join' }));
    unmount();
    useStore.setState({ screen: { kind: 'sprint' } });
    await act(async () => done(brainView()));
    expect(useStore.getState().screen).toEqual({ kind: 'sprint' });
  });
});
