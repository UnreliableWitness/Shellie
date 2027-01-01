import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { TeamBrains } from '../../../shared/addProject';
import { useStore } from '../../store';
import {
  answer,
  project,
  repository,
  teamBrain,
} from '../../test-helpers/addProjectFixture';
import { brainView } from '../../test-helpers/brainFixture';
import { installFakeApi, type FakeHandlers } from '../../test-helpers/fakeApi';
import { FindTeam } from './FindTeam';

const WEBSHOP = teamBrain('Webshop', [
  ['api', 'work'],
  ['web', 'work'],
  ['docs', 'reference'],
]);
const INVOICES = teamBrain('Invoices', [['invoice-service', 'work']]);

function open(
  brains: (fresh?: boolean) => TeamBrains,
  over: FakeHandlers = {},
  connections = [project()],
) {
  useStore.setState({
    screen: { kind: 'add-project', step: 'find' },
    connections,
    notices: [],
  });
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn(async () => undefined) },
  });
  const fake = installFakeApi({
    'addProject:sources': () =>
      connections.map((c) => ({
        connectionId: c.id,
        login: 'anna',
        host: 'github' as const,
      })),
    'addProject:repositories': () =>
      answer([
        repository('webshop-brain', { brain: true }),
        repository('web'),
        repository('notes', { owner: 'anna', ownerKind: 'user' }),
      ]),
    'addProject:brains': (_a, _o, _k, fresh) => brains(fresh),
    'brain:list': () => [],
    'github:connect:cancel': () => undefined,
    ...over,
  });
  render(<FindTeam onBack={() => undefined} />);
  return fake;
}
const press = async (name: string) =>
  userEvent.click(await screen.findByRole('button', { name }));

it('lists the team’s projects by name; the only one is the main button', async () => {
  const { calls } = open(() => ({ brains: [WEBSHOP], unread: 0 }));
  const join = await screen.findByRole('button', { name: 'Join Webshop' });
  expect(join).toHaveClass('btn-primary');
  expect(screen.getByText('acme · api, web and docs')).toBeVisible();
  // Only the owner that has a brain is asked.
  expect(
    calls
      .filter((c) => c.channel === 'addProject:brains')
      .map((c) => c.args[1]),
  ).toEqual(['acme']);
  await userEvent.click(join);
  expect(useStore.getState().screen).toMatchObject({
    kind: 'brain-join',
    link: WEBSHOP.joinLink,
  });
});

it('has no main button when there are several', async () => {
  open(() => ({ brains: [WEBSHOP, INVOICES], unread: 0 }));
  expect(
    await screen.findByRole('button', { name: 'Join Webshop' }),
  ).not.toHaveClass('btn-primary');
  expect(screen.getByRole('button', { name: 'Join Invoices' })).toBeVisible();
});

it('opens one that is on this computer already', async () => {
  open(() => ({ brains: [WEBSHOP], unread: 0 }), {
    'brain:list': () => [
      brainView({
        id: 'b1',
        connectionId: 'c1',
        sharing: {
          remoteUrl: 'https://github.com/acme/webshop-brain',
        } as never,
      }),
    ],
  });
  await press('Open Webshop');
  expect(useStore.getState()).toMatchObject({
    connectionId: 'c1',
    screen: { kind: 'project' },
  });
});

it('none found: the message for a colleague, and a box for the link', async () => {
  open(() => ({ brains: [], unread: 0 }));
  expect(
    await screen.findByRole('heading', {
      name: 'Shellie did not find your team’s project',
    }),
  ).toBeVisible();
  expect(screen.getByText(/It looked in acme and anna\./)).toBeVisible();
  await press('Copy message');
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
    'Can you send me the Shellie link of our project? You find it in Shellie, in the settings of the project’s brain.',
  );
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeVisible();
  const link = 'shellie://join?url=https%3A%2F%2Fgithub.com%2Facme%2Fx-brain';
  await userEvent.click(screen.getByLabelText('Link from a colleague'));
  await userEvent.paste(link);
  await press('Join');
  expect(useStore.getState().screen).toMatchObject({
    kind: 'brain-join',
    link,
  });
});

it('goes on to start the project yourself', async () => {
  open(() => ({ brains: [], unread: 0 }));
  await screen.findByRole('heading', { name: /did not find/ });
  await press('Start the project yourself');
  expect(useStore.getState().screen).toMatchObject({
    kind: 'add-project',
    step: 'choose',
  });
});

it('says that it could not look, and looks again', async () => {
  open((fresh) =>
    fresh ? { brains: [WEBSHOP], unread: 0 } : { brains: [], unread: 1 },
  );
  expect(
    await screen.findByText('Shellie could not look everywhere'),
  ).toBeVisible();
  expect(screen.queryByText(/did not find/)).toBeNull();
  await press('Try again');
  expect(
    await screen.findByRole('button', { name: 'Join Webshop' }),
  ).toBeVisible();
});

it('asks for a sign-in first', async () => {
  const { emit } = open(() => ({ brains: [WEBSHOP], unread: 0 }), {}, []);
  expect(
    await screen.findByRole('heading', {
      name: 'Sign in to find your team’s projects',
    }),
  ).toBeVisible();
  act(() =>
    emit('github:connect:state', {
      state: 'signed-in',
      login: 'anna',
      message: null,
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Join Webshop' })).toBeVisible(),
  );
});

it('goes on with the sign-in made a page ago, and comes back here from the join', async () => {
  open(
    () => ({ brains: [WEBSHOP], unread: 0 }),
    { 'github:connect:held': () => 'anna' },
    [],
  );
  await press('Join Webshop');
  expect(useStore.getState().screen).toMatchObject({
    kind: 'brain-join',
    back: { kind: 'add-project', step: 'find' },
  });
});

it('says that an organization hides its projects, and how to ask', async () => {
  open(() => ({ brains: [], unread: 0 }), {
    'addProject:repositories': () => ({
      ...answer([repository('notes', { owner: 'anna', ownerKind: 'user' })]),
      blocked: [{ owner: 'acme', why: 'approval', url: null }],
    }),
  });
  await screen.findByText('Shellie did not find your team’s project');
  expect(screen.queryByText(/without being shared with you/)).toBeNull();
  await press('acme has not approved Shellie. See how to ask');
  await press('Back');
  expect(
    await screen.findByText('Shellie did not find your team’s project'),
  ).toBeVisible();
});
