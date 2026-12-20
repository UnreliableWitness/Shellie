import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { JoinPreview } from '../../../../shared/brainShare';
import type { SetupReport, SetupState } from '../../../../shared/setup';
import { defaultSettings } from '../../../../shared/usage';
import { BrainJoinScreen } from '../../../screens/BrainJoinScreen';
import { useStore } from '../../../store';
import { brainView, listedBrain } from '../../../test-helpers/brainFixture';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { forgetJoins } from './joinRun';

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

beforeEach(() => {
  forgetJoins();
  useStore.setState({
    notices: [],
    screen: { kind: 'brain-join', link: 'l' },
    previous: null,
    settings: defaultSettings(),
  });
});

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
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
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
  it('a join under way holds its place: Leave, and it is there on return', async () => {
    let done!: (b: ReturnType<typeof brainView>) => void;
    const over: FakeHandlers = {
      'brain:previewJoin': (_l, pat) => (pat ? preview() : needsToken),
      'brain:join': () =>
        new Promise<ReturnType<typeof brainView>>((r) => (done = r)),
    };
    const { a, unmount } = open(over);
    await userEvent.type(await screen.findByLabelText('Token'), 'secret-pat');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Join' }));
    expect(screen.getByText(/Downloading the brain/)).toBeInTheDocument();
    expect(screen.getByText('The join goes on.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(useStore.getState().screen).toEqual({ kind: 'home' });
    unmount();
    const { container } = render(<BrainJoinScreen link="l" />);
    expect(screen.getByText(/Downloading the brain/)).toBeInTheDocument();
    await act(async () => undefined);
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
    expect(screen.queryByLabelText('Token')).toBeNull();
    expect(container.innerHTML).not.toContain('secret-pat');
    await act(async () => done(brainView({ id: 'joined' })));
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'joined',
    });
    expect(a.calls.filter((c) => c.channel === 'brain:join')).toHaveLength(1);
    expect(useStore.getState().notices).toEqual([]);
  });
  it('a join that fails after the person left says so once on return', async () => {
    let fail!: (e: Error) => void;
    const { unmount } = open({
      'brain:join': () => new Promise<never>((_, no) => (fail = no)),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Join' }));
    unmount();
    await act(async () => fail(new Error('Access denied')));
    const back = render(<BrainJoinScreen link="l" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Access denied');
    expect(
      await screen.findByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument();
    back.unmount();
    render(<BrainJoinScreen link="l" />);
    await screen.findByRole('button', { name: 'Join' });
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('after a failed join, the refusal of a token typed next is the one shown', async () => {
    let fail!: (e: Error) => void;
    const { unmount } = open({
      'brain:join': () => new Promise<never>((_, no) => (fail = no)),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Join' }));
    unmount();
    await act(async () => fail(new Error('Access denied')));
    open({
      'brain:previewJoin': (_l, pat) => {
        if (pat) throw new Error('Token refused');
        return needsToken;
      },
    });
    await userEvent.type(await screen.findByLabelText('Token'), 'pat');
    expect(screen.getByRole('alert')).toHaveTextContent('Access denied');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Token refused'),
    );
  });
  it("main's refusal of a second join is shown as the running one", async () => {
    let mine: ReturnType<typeof listedBrain>[] = [];
    const { a } = open({
      'brain:list': () => mine,
      'brain:join': () => {
        throw new Error('This brain is being joined already');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Join' }));
    expect(screen.getByText(/Downloading the brain/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    mine = [listedBrain({ id: 'theirs' })];
    await act(async () => a.emit('brain:changed', { brainId: 'theirs' }));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'brain',
        brainId: 'theirs',
      }),
    );
  });
  it.each([
    ['of the same project', 'Shellie', true],
    ['of another project', 'Webshop', false],
  ])(
    'a join it waits for, %s, that fails here ends the wait: %s',
    async (_, project, ends) => {
      let fail!: (e: Error) => void;
      const { unmount } = open({
        'brain:previewJoin': (l) =>
          preview(l === 'l' ? {} : { project: String(project) }),
        'brain:join': (l) => {
          if (l !== 'l') throw new Error('This brain is being joined already');
          return new Promise<never>((_yes, no) => (fail = no));
        },
      });
      await userEvent.click(
        await screen.findByRole('button', { name: 'Join' }),
      );
      unmount();
      render(<BrainJoinScreen link="other" />);
      await userEvent.click(
        await screen.findByRole('button', { name: 'Join' }),
      );
      expect(screen.getByText(/Downloading the brain/)).toBeInTheDocument();
      await act(async () => fail(new Error('Access denied')));
      if (ends) {
        expect(screen.getByRole('alert')).toHaveTextContent(
          'That join did not finish. Try again.',
        );
        expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
      } else
        expect(screen.getByText(/Downloading the brain/)).toBeInTheDocument();
    },
  );
  it('a brain of their own: says how to make room, with the way there', async () => {
    open({ 'brain:previewJoin': () => preview({ alreadyHave: true }) });
    expect(
      await screen.findByText('You already have a brain for this project.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "To use your team's, archive your own first (Settings › Shellie › Brains), then join.",
      ),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: "Open the project's brains" }),
    );
    expect(useStore.getState().screen).toMatchObject({
      kind: 'settings',
      connectionId: 'c1',
      section: 'project-brains',
    });
  });
  it.each([
    [
      'the same repository',
      'shellie://join?org=https%3A%2F%2Fdev.azure.com%2Facme&project=P&repo=R-1',
      { repositoryId: 'r-1', remoteUrl: 'https://dev.azure.com/acme/P/_git/x' },
    ],
    [
      'the same address',
      'https://github.com/Acme/brain',
      { repositoryId: '', remoteUrl: 'git@github.com:acme/brain.git' },
    ],
  ])('the very brain they have (%s) is joined', async (_, link, home) => {
    installFakeApi({
      'brain:previewJoin': () => preview({ alreadyHave: true }),
      'brain:list': () => [
        listedBrain({
          id: 'mine',
          sharing: {
            home: 'customer',
            homeOrganizationUrl: '',
            homeProject: '',
            joinedAt: '',
            lastPullAt: null,
            lastPushAt: null,
            status: 'ok',
            heldFile: null,
            ...home,
          },
        }),
      ],
    });
    render(<BrainJoinScreen link={link} />);
    expect(
      await screen.findByText('You have joined this brain.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/You already have a brain/)).toBeNull();
    // No step says, as if unfinished, that the project has a brain already: it is this one.
    expect(screen.queryByText(/has a brain already/)).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Open the brain' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'mine',
    });
  });
  it('a repo that opened proves git, before the setup report is in', async () => {
    open({
      'setup:check': () => new Promise(() => undefined),
      'brain:previewJoin': () => preview({ own: true }),
    });
    await screen.findByRole('button', { name: 'Join' });
    expect(state('Git is installed')).toContain('Done');
  });
  it('another link does not wait for the report, nor ticks git; only a missing git blocks', async () => {
    const { a } = open({ 'setup:check': () => new Promise(() => undefined) });
    await screen.findByRole('button', { name: 'Join' });
    expect(screen.getByText('Looking…')).toBeInTheDocument();
    expect(state('Git')).not.toContain('Done');
    act(() => a.emit('setup:changed', report('missing', null)));
    expect(state("Git isn't installed")).toContain('Needs you');
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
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
    expect(useStore.getState().notices.map((n) => n.message)).toEqual([
      'You have joined the Acme brain.',
    ]);
  });
});
