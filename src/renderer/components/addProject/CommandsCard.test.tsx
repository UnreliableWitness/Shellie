import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { CommandsReview } from '../../../shared/commandsReview';
import type { Repo } from '../../../shared/types';
import { useStore } from '../../store';
import { installFakeApi, type FakeHandlers } from '../../test-helpers/fakeApi';
import { CommandsCard } from './CommandsCard';

const review = (name: string, setup: string[], over = {}): CommandsReview => ({
  name,
  state: 'never',
  old: null,
  next: { setup, run: null, apm: null, ...over },
});
const API = review('api', ['dotnet restore']);
const WEB = review('web', ['npm ci']);

function open(
  reviews: Record<string, CommandsReview | null>,
  ids: string[],
  over: FakeHandlers = {},
  brainId: string | null = null,
) {
  useStore.setState({
    repos: ['r1', 'r2'].map(
      (id) => ({ id, name: id, path: `/${id}`, connectionId: 'c1' }) as Repo,
    ),
    notices: [],
  });
  const fake = installFakeApi({
    'project:commands': (id) => reviews[id] ?? null,
    'project:acceptCommands': () => ({ ok: true }),
    'repos:inspect': (folder) => ({
      folder,
      remote: null,
      baseBranch: 'main',
      facts: {
        lockfile: folder === '/r2' ? 'npm' : null,
        dotnet: [],
        devScript: null,
        apm: false,
        envFiles: [],
        existing: null,
      },
      proposal: null,
    }),
    ...over,
  });
  const onSettled = vi.fn();
  const at = (list: string[]) => (
    <CommandsCard
      repositories={list.map((repoId) => ({ repoId, connectionId: 'c1' }))}
      brainId={brainId}
      onSettled={onSettled}
    />
  );
  const view = render(at(ids));
  const sent = (channel: string) =>
    fake.calls.filter((c) => c.channel === channel).map((c) => c.args);
  const accepted = () => sent('project:acceptCommands');
  return {
    onSettled,
    sent,
    accepted,
    more: (l: string[]) => view.rerender(at(l)),
  };
}
const yes = () => screen.findByRole('button', { name: 'Yes, use these' });

it('asks once for several repositories, and accepts exactly what was shown', async () => {
  const { accepted, onSettled } = open({ r1: API, r2: WEB }, ['r1', 'r2']);
  await screen.findByText('npm ci');
  expect(screen.getByText('dotnet restore')).toBeVisible();
  expect(await screen.findByText('because of package-lock.json')).toBeVisible();
  await userEvent.click(await yes());
  await waitFor(() =>
    expect(accepted()).toEqual([
      ['r1', API.next, undefined],
      ['r2', WEB.next, undefined],
    ]),
  );
  await waitFor(() => expect(onSettled).toHaveBeenCalledWith('r2'));
  expect(onSettled).toHaveBeenCalledWith('r1');
  expect(screen.queryByText('npm ci')).toBeNull();
});

it('shows one that changed meanwhile anew, and accepts the other', async () => {
  let now = API;
  const { accepted, onSettled } = open({}, ['r1', 'r2'], {
    'project:commands': (id) => (id === 'r1' ? now : WEB),
    'project:acceptCommands': (id, seen) => {
      if (id === 'r1' && seen.setup?.[0] !== 'make') {
        now = review('api', ['make']);
        return { ok: false, reason: "The project's commands changed again." };
      }
      return { ok: true };
    },
  });
  await screen.findByText('npm ci');
  await userEvent.click(await yes());
  expect(await screen.findByText('make')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('changed again');
  expect(onSettled).toHaveBeenCalledWith('r2');
  expect(onSettled).not.toHaveBeenCalledWith('r1');
  await userEvent.click(await yes());
  await waitFor(() => expect(onSettled).toHaveBeenCalledWith('r1'));
  expect(accepted()).toHaveLength(3);
});

it('a repository that comes later was not accepted by an earlier press', async () => {
  const { accepted, more } = open({ r1: API, r2: WEB }, ['r1']);
  await userEvent.click(await yes());
  await waitFor(() => expect(accepted()).toHaveLength(1));
  more(['r1', 'r2']);
  expect(await screen.findByText('npm ci')).toBeVisible();
  expect(accepted()).toHaveLength(1);
});

it('is not there when nothing waits, and Not now puts it off', async () => {
  const { onSettled, accepted, more } = open({ r1: null, r2: WEB }, ['r1']);
  await waitFor(() => expect(onSettled).toHaveBeenCalledWith('r1'));
  expect(screen.queryByRole('button')).toBeNull();
  more(['r1', 'r2']);
  await userEvent.click(await screen.findByRole('button', { name: 'Not now' }));
  expect(onSettled).toHaveBeenCalledWith('r2');
  expect(accepted()).toEqual([]);
  expect(screen.queryByText('npm ci')).toBeNull();
});

it('shows packages and run commands, and Change opens that repository', async () => {
  open(
    {
      r1: {
        ...review('api', [], {
          run: { dev: 'dotnet watch' },
          apm: ['acme/skills'],
        }),
        packages: true,
      },
    },
    ['r1'],
  );
  expect(await screen.findByText('dotnet watch')).toBeVisible();
  expect(screen.getByText('acme/skills')).toBeVisible();
  expect(screen.getByText(/agent packages in its apm.yml/)).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Change api' }));
  expect(useStore.getState().screen).toMatchObject({
    kind: 'settings',
    scope: 'repo',
    repoId: 'r1',
  });
});

const inBrain: FakeHandlers = {
  'repos:inspect': (folder) => ({
    folder,
    remote: null,
    baseBranch: 'main',
    facts: {
      lockfile: 'npm',
      dotnet: [],
      devScript: null,
      apm: false,
      envFiles: [],
      existing: null,
    },
    proposal: 'base: "main"\nsetup:\n  - npm ci\n',
  }),
  'brain:project:get': () =>
    ({
      repositories: [{ repoId: 'r2', state: 'page', name: 'web' }],
      notProposed: [],
    }) as never,
  'project:saveSettings': () => ({ ok: true }) as never,
};

it('writes what was accepted in the brain, for everyone', async () => {
  const { sent, onSettled } = open({ r2: WEB }, ['r2'], inBrain, 'b1');
  await userEvent.click(await yes());
  await waitFor(() => expect(onSettled).toHaveBeenCalledWith('r2'));
  expect(sent('project:saveSettings')[0][3]).toMatchObject({
    setupCommands: ['npm ci'],
  });
});

it('writes nothing when the yes is refused', async () => {
  const { sent } = open(
    { r2: WEB },
    ['r2'],
    {
      ...inBrain,
      'project:acceptCommands': () => ({ ok: false, reason: 'Look again.' }),
    },
    'b1',
  );
  await userEvent.click(await yes());
  expect(await screen.findByText('Look again.')).toBeVisible();
  expect(sent('project:saveSettings')).toEqual([]);
});

it('a look that fails can be tried again, and does not hold the person up', async () => {
  let fails = true;
  const { onSettled } = open({}, ['r2'], {
    'project:commands': () => {
      if (fails) throw new Error('The folder is gone.');
      return WEB;
    },
  });
  expect(await screen.findByText('The folder is gone.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Yes, use these' })).toBeNull();
  fails = false;
  await userEvent.click(screen.getByRole('button', { name: 'Look again' }));
  expect(await screen.findByText('npm ci')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
  expect(onSettled).toHaveBeenCalledWith('r2');
});
