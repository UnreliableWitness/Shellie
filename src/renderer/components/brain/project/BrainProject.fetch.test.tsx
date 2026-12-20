import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchState } from '../../../../shared/projectFetch';
import type { ProjectView } from '../../../../shared/projectView';
import type { Repo, TaskView } from '../../../../shared/types';
import { useStore } from '../../../store';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import {
  projectView,
  repoFacts,
  viewRepo,
} from '../../../test-helpers/projectViewFixture';
import { BrainProject } from './BrainProject';

const API = 'dev.azure.com/acme/shop/api';
const WEB = 'dev.azure.com/acme/shop/web';

const notHere = viewRepo({ here: 'not-here' });
const web = viewRepo({
  name: 'web',
  path: 'wiki/shellie-repo-web.md',
  facts: repoFacts({ address: 'https://dev.azure.com/acme/Shop/_git/web' }),
  here: 'added',
  repoId: 'r-web',
});
const ownRepo = (over: Partial<Repo> = {}): Repo =>
  ({
    id: 'r-web',
    name: 'web',
    path: '/code/web',
    managed: false,
    connectionId: 'c1',
    ...over,
  }) as Repo;

afterEach(() => useStore.setState({ repos: [], tasks: [] }));

function setup(
  view: ProjectView,
  handlers: FakeHandlers = {},
  connectionId: string | null = 'c1',
) {
  let states: Record<string, FetchState> = {};
  let reads = 0;
  const fake = installFakeApi({
    'brain:project:get': () => {
      reads += 1;
      return view;
    },
    'project:fetchStates': () => states,
    ...handlers,
  });
  render(
    <BrainProject
      brainId="b1"
      connectionId={connectionId}
      templatesVersion={20}
      onOpenPage={vi.fn()}
      onUpdateSkills={vi.fn()}
    />,
  );
  /** Main says the fetches changed. */
  const push = async (next: Record<string, FetchState>) => {
    states = next;
    await act(async () => {
      fake.emit('project:fetchChanged', { connectionId: 'c1' });
      await Promise.resolve();
    });
  };
  const actions = () =>
    fake.tracked
      .filter((t) => t.type === 'event' && t.name === 'brain.screen.action')
      .map((t) => (t as { props?: { action?: string } }).props?.action);
  return { fake, push, reads: () => reads, actions };
}
const card = (name: string) =>
  screen.findByRole('region', { name: `Repository ${name}` });
const callsOf = (fake: ReturnType<typeof installFakeApi>, channel: string) =>
  fake.calls.filter((c) => c.channel === channel).map((c) => c.args);

describe('BrainProject: fetching', () => {
  it('fetches a repository that is not here, shows its progress with Cancel, a failure with Try again, and reads the view again when done', async () => {
    const user = userEvent.setup();
    const t = setup(projectView({ repositories: [notHere] }));
    const api = await card('api');
    await user.click(within(api).getByRole('button', { name: 'Fetch api' }));
    expect(callsOf(t.fake, 'project:fetch')).toEqual([['c1', [API]]]);

    await t.push({
      [API]: { state: 'fetching', step: 'receiving', percent: 40 },
    });
    expect(await within(api).findByText('Downloading 40%')).toBeTruthy();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Fetching 1 repository',
    );
    await user.click(
      within(api).getByRole('button', { name: 'Cancel fetching api' }),
    );
    expect(callsOf(t.fake, 'project:fetchCancel')).toEqual([['c1', API]]);

    await t.push({
      [API]: {
        state: 'failed',
        reason: 'unauthorized',
        message: 'The sign-in cannot read api.',
      },
    });
    expect(
      await within(api).findByText('The sign-in cannot read api.'),
    ).toBeTruthy();
    expect(screen.queryByText(/Fetching \d/)).toBeNull();
    await user.click(
      within(api).getByRole('button', { name: 'Try again to fetch api' }),
    );
    expect(callsOf(t.fake, 'project:fetch')).toHaveLength(2);

    const before = t.reads();
    await t.push({
      [API]: {
        state: 'done',
        repoId: 'r1',
        note: 'The default branch main is gone; Shellie took develop.',
      },
    });
    await waitFor(() => expect(t.reads()).toBe(before + 1));
    expect(
      within(api).getByText(
        'The default branch main is gone; Shellie took develop.',
      ),
    ).toBeTruthy();
    expect(t.actions()).toEqual([
      'project-fetch',
      'project-fetch-cancel',
      'project-fetch-again',
    ]);
  });

  it('counts the fetches that wait or run in one quiet line', async () => {
    const t = setup(
      projectView({
        repositories: [
          notHere,
          { ...web, here: 'not-here', repoId: undefined },
        ],
      }),
    );
    await card('api');
    await t.push({
      [API]: { state: 'waiting' },
      [WEB]: { state: 'fetching', step: 'connecting', percent: null },
    });
    expect(await screen.findByText('Fetching 2 repositories')).toBeTruthy();
    expect(screen.getByText('Waiting to fetch')).toBeTruthy();
    expect(screen.getByText('Connecting')).toBeTruthy();
  });

  it('lets Shellie keep the person’s own repository: asks in place naming the work its copy will not have, then keeps it', async () => {
    const user = userEvent.setup();
    useStore.setState({ repos: [ownRepo()], tasks: [] });
    const t = setup(projectView({ repositories: [web] }), {
      'project:keepCheck': () => ({
        refusal: null,
        folder: '/code/web',
        work: { uncommitted: 2, unpushed: ['feature/x'], stashes: 0 },
      }),
    });
    const w = await card('web');
    expect(within(w).queryByRole('button', { name: 'Fetch web' })).toBeNull();
    await user.click(
      within(w).getByRole('button', { name: 'Let Shellie keep it' }),
    );
    const ask = await within(w).findByRole('alertdialog');
    expect(ask).toHaveTextContent('Let Shellie keep its own copy of web?');
    expect(ask).toHaveTextContent(
      '2 files have changes that are not committed.',
    );
    expect(ask).toHaveTextContent(
      'Branch feature/x has commits that are not pushed.',
    );
    // Never a path in the question.
    expect(ask.textContent).not.toContain('/code/web');
    await waitFor(() =>
      expect(
        within(ask).getByRole('button', { name: 'Let Shellie keep it' }),
      ).toBeEnabled(),
    );
    await user.click(
      within(ask).getByRole('button', { name: 'Let Shellie keep it' }),
    );
    expect(callsOf(t.fake, 'project:keep')).toEqual([['c1', 'r-web']]);

    // A keep that failed is tried again as a keep.
    await t.push({
      [WEB]: {
        state: 'failed',
        reason: 'failed',
        message: 'web has 1 open task. Finish it first.',
      },
    });
    await user.click(
      await within(w).findByRole('button', { name: 'Try again to fetch web' }),
    );
    expect(callsOf(t.fake, 'project:keep')).toHaveLength(2);
    expect(callsOf(t.fake, 'project:fetch')).toEqual([]);

    await t.push({
      [WEB]: {
        state: 'done',
        repoId: 'r-web',
        note: 'Shellie now uses its own copy of web. Your folder /code/web is left as it was; delete it when you no longer need it.',
      },
    });
    expect(
      await within(w).findByText(/Your folder \/code\/web is left as it was/),
    ).toBeTruthy();
    expect(t.actions()).toEqual([
      'project-keep',
      'project-keep-confirm',
      'project-fetch-again',
    ]);
  });

  it('says why Shellie cannot keep it when main refuses, and cancels the question without asking', async () => {
    const user = userEvent.setup();
    useStore.setState({ repos: [ownRepo()], tasks: [] });
    let refusal: string | null = 'web has no page in the project’s brain.';
    const t = setup(projectView({ repositories: [web] }), {
      'project:keepCheck': () => ({ refusal, folder: '/code/web', work: null }),
    });
    const w = await card('web');
    await user.click(
      within(w).getByRole('button', { name: 'Let Shellie keep it' }),
    );
    expect(await within(w).findByRole('alert')).toHaveTextContent(
      'web has no page in the project’s brain.',
    );
    refusal = null;
    await user.click(
      within(w).getByRole('button', { name: 'Let Shellie keep it' }),
    );
    const ask = await within(w).findByRole('alertdialog');
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(within(w).queryByRole('alertdialog')).toBeNull();
    expect(callsOf(t.fake, 'project:keep')).toEqual([]);
  });

  it('offers nothing for Shellie’s own copy, a repository with an open task, or without a connection', async () => {
    useStore.setState({ repos: [ownRepo({ managed: true })], tasks: [] });
    const first = setup(projectView({ repositories: [web] }));
    let w = await card('web');
    expect(within(w).queryByRole('button', { name: /keep|Fetch/ })).toBeNull();
    first.fake.calls.length = 0;

    useStore.setState({
      repos: [ownRepo()],
      tasks: [{ id: 't', repoId: 'r-web', status: 'ready' } as TaskView],
    });
    document.body.innerHTML = '';
    setup(projectView({ repositories: [web] }));
    w = await card('web');
    expect(within(w).queryByRole('button', { name: /keep/ })).toBeNull();

    document.body.innerHTML = '';
    setup(projectView({ repositories: [notHere] }), {}, null);
    const api = await card('api');
    expect(within(api).queryByRole('button', { name: /Fetch/ })).toBeNull();
  });
});
