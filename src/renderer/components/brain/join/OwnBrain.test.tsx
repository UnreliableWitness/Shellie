import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import type {
  JoinPreview,
  JoinProject,
  JoinProjectRepository,
} from '../../../../shared/brainShare';
import { defaultSettings } from '../../../../shared/usage';
import { BrainJoinScreen } from '../../../screens/BrainJoinScreen';
import { useStore } from '../../../store';
import { brainView } from '../../../test-helpers/brainFixture';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { forgetJoins } from './joinRun';

const repo = (name: string, here = false): JoinProjectRepository => ({
  identity: `github.com/acme/${name}`,
  name,
  role: name === 'docs' ? 'reference' : 'work',
  address: `https://github.com/acme/${name}`,
  defaultBranch: 'main',
  here,
  problems: [],
});
const preview = (over: Partial<JoinProject> = {}): JoinPreview => ({
  name: 'Webshop brain',
  organizationUrl: 'https://github.com/acme',
  project: 'web',
  connectionId: 'c1',
  needsToken: false,
  alreadyHave: true,
  joinKey: 'k1',
  projectPage: {
    facts: {
      name: 'Webshop',
      tracker: { kind: 'github', owner: 'acme', board: null },
      signIns: [],
      bots: [],
    },
    problems: [],
    connection: { state: 'there', connectionId: 'c1' },
    repositories: [repo('api'), repo('web', true), repo('docs')],
    bots: 0,
    differs: null,
    ownBrain: { id: 'own', name: 'web brain', project: 'web', shared: false },
    alsoHere: [],
    seen: 's',
    ...over,
  },
});
const open = (p: JoinPreview, over: FakeHandlers = {}) => {
  const fake = installFakeApi({
    'brain:previewJoin': () => p,
    'brain:join': () => brainView({ id: 'joined', connectionId: 'c1' }),
    ...over,
  });
  render(<BrainJoinScreen link="l" />);
  return (channel: string) =>
    fake.calls.filter((c) => c.channel === channel).map((c) => c.args);
};

beforeEach(() => {
  forgetJoins();
  useStore.setState({
    notices: [],
    screen: { kind: 'brain-join', link: 'l' },
    previous: null,
    settings: defaultSettings(),
  });
});

it('says what stays, what changes and what is archived before anything happens', async () => {
  const sent = open(preview());
  expect(
    await screen.findByRole('heading', {
      name: 'Switch to your team’s project?',
    }),
  ).toBeVisible();
  const said = (term: string) =>
    screen.getByText(term, { selector: 'dt' }).nextElementSibling;
  expect(said('Stays')).toHaveTextContent('Your tasks, hours and costs.');
  expect(said('Changes')).toHaveTextContent(
    'The name becomes Webshop, and you get api and docs too. Your tasks use the team’s brain.',
  );
  expect(said('Archived')).toHaveTextContent(
    'Your own brain. Your team does not see it, and you can restore it.',
  );
  expect(screen.getByRole('img', { name: /Webshop/ })).toBeVisible();
  expect(sent('brain:join')).toEqual([]);
});

it('switches: the team’s brain takes the place of the own one', async () => {
  const sent = open(preview());
  await userEvent.click(
    await screen.findByRole('button', { name: 'Switch to Webshop' }),
  );
  await waitFor(() => expect(sent('brain:join')).toHaveLength(1));
  expect(sent('brain:join')[0][3]).toMatchObject({
    replaces: 'own',
    fetch: ['github.com/acme/api', 'github.com/acme/docs'],
    seen: 's',
    joinKey: 'k1',
  });
});

it('keeping the own one changes nothing', async () => {
  const sent = open(preview());
  await userEvent.click(
    await screen.findByRole('button', { name: 'Keep my own' }),
  );
  expect(useStore.getState().screen.kind).not.toBe('brain-join');
  expect(sent('brain:join')).toEqual([]);
});

it('a switch that fails says why, and can be tried again', async () => {
  open(preview(), {
    'brain:join': () => {
      throw new Error('GitHub did not answer.');
    },
  });
  await userEvent.click(
    await screen.findByRole('button', { name: 'Switch to Webshop' }),
  );
  expect(await screen.findByText('GitHub did not answer.')).toBeVisible();
  expect(
    await screen.findByRole('button', { name: 'Switch to Webshop' }),
  ).toBeEnabled();
});

it('names another project with a repository of it, which stays as it is', async () => {
  open(preview({ alsoHere: ['api tests'] }));
  expect(
    await screen.findByText(
      'Your project api tests has a repository of Webshop too. It stays as it is.',
    ),
  ).toBeVisible();
});

it('a brain shared with others is not replaced', async () => {
  open(
    preview({
      ownBrain: { id: 'own', name: 'web brain', project: 'web', shared: true },
    }),
  );
  expect(
    await screen.findByText(/already has a brain that is shared with others/),
  ).toBeVisible();
  expect(screen.queryByRole('button', { name: /Switch/ })).toBeNull();
});

it('with several projects it asks again about the one that was picked', async () => {
  const several = preview({
    connection: {
      state: 'several',
      connections: [
        { id: 'c1', name: 'web' },
        { id: 'c2', name: 'api' },
      ],
    },
    ownBrain: null,
  });
  const sent = open(
    { ...several, alreadyHave: false },
    {
      'brain:previewJoin': (_l, _p, _s, _k, connectionId) =>
        connectionId ? preview() : { ...several, alreadyHave: false },
    },
  );
  await userEvent.click(await screen.findByRole('radio', { name: 'web' }));
  await userEvent.click(
    await screen.findByRole('button', { name: 'Switch to Webshop' }),
  );
  expect(sent('brain:previewJoin').at(-1)?.[4]).toBe('c1');
  await waitFor(() =>
    expect(sent('brain:join')[0]?.[3]).toMatchObject({
      connectionId: 'c1',
      replaces: 'own',
    }),
  );
});
