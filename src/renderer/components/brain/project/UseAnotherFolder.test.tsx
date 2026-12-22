import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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

const web = viewRepo({
  name: 'web',
  path: 'wiki/shellie-repo-web.md',
  facts: repoFacts({ address: 'https://dev.azure.com/acme/Shop/_git/web' }),
  here: 'added',
  repoId: 'r-web',
});
const notHere = viewRepo({ name: 'api', here: 'not-here' });

function setup(handlers: FakeHandlers, repositories = [web]) {
  const fake = installFakeApi({
    'brain:project:get': () => projectView({ repositories }),
    ...handlers,
  });
  render(
    <BrainProject
      brainId="b1"
      connectionId="c1"
      templatesVersion={20}
      onOpenPage={vi.fn()}
      onUpdateSkills={vi.fn()}
    />,
  );
  return fake;
}
const calls = (f: ReturnType<typeof installFakeApi>, channel: string) =>
  f.calls.filter((c) => c.channel === channel).map((c) => c.args);

describe('Use another folder', () => {
  it('picks a folder and points the repository at it', async () => {
    const user = userEvent.setup();
    const fake = setup({ 'repos:pickFolder': () => '/code/web2' });
    const card = await screen.findByRole('region', { name: 'Repository web' });
    await user.click(
      within(card).getByRole('button', { name: 'Use another folder for web' }),
    );
    await waitFor(() =>
      expect(calls(fake, 'repos:usePath')).toEqual([
        ['r-web', '/code/web2', undefined],
      ]),
    );
    expect(
      await within(card).findByText('web now uses that folder.'),
    ).toBeTruthy();
  });

  it('says where the local files of Shellie’s own copy stay', async () => {
    const user = userEvent.setup();
    setup({
      'repos:pickFolder': () => '/code/web2',
      'repos:usePath': () => ({
        ok: true,
        kept: { folder: '/d/local/web', files: ['.env', 'certs/a.pem'] },
      }),
    });
    const card = await screen.findByRole('region', { name: 'Repository web' });
    await user.click(
      within(card).getByRole('button', { name: 'Use another folder for web' }),
    );
    expect(
      await within(card).findByText(
        'web now uses that folder. The local files Shellie kept for its own copy (.env, certs/a.pem) stay in /d/local/web.',
      ),
    ).toBeTruthy();
  });

  it('says main’s sentence when it refuses, and does nothing when no folder is picked', async () => {
    const user = userEvent.setup();
    const fake = setup({
      'repos:pickFolder': vi
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValue('/code/web2'),
      'repos:usePath': () => ({
        ok: false,
        reason: 'web is used by open tasks: Fix login. Finish them first.',
      }),
    });
    const card = await screen.findByRole('region', { name: 'Repository web' });
    const button = within(card).getByRole('button', {
      name: 'Use another folder for web',
    });
    await user.click(button);
    expect(calls(fake, 'repos:usePath')).toEqual([]);
    await user.click(button);
    expect(
      await within(card).findByText(
        'web is used by open tasks: Fix login. Finish them first.',
      ),
    ).toBeTruthy();
  });

  it('a fork asks: the sentence with Use it anyway, which answers with that address', async () => {
    const user = userEvent.setup();
    const usePath = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        reason:
          'That folder has the address github.com/me/web, not github.com/acme/web.',
        fork: 'github.com/me/web',
      })
      .mockResolvedValue({ ok: true });
    const fake = setup({
      'repos:pickFolder': () => '/code/fork',
      'repos:usePath': usePath,
    });
    const card = await screen.findByRole('region', { name: 'Repository web' });
    await user.click(
      within(card).getByRole('button', { name: 'Use another folder for web' }),
    );
    await user.click(
      await within(card).findByRole('button', { name: 'Use it anyway' }),
    );
    expect(calls(fake, 'repos:usePath')).toEqual([
      ['r-web', '/code/fork', undefined],
      ['r-web', '/code/fork', { acceptFork: 'github.com/me/web' }],
    ]);
    expect(
      await within(card).findByText('web now uses that folder.'),
    ).toBeTruthy();
    expect(
      within(card).queryByRole('button', { name: 'Use it anyway' }),
    ).toBeNull();
  });

  it('is a bordered button, not a ghost one', async () => {
    setup({});
    const card = await screen.findByRole('region', { name: 'Repository web' });
    const button = within(card).getByRole('button', {
      name: 'Use another folder for web',
    });
    expect(button.className).toBe('btn btn-sm');
  });

  it('is not offered for a repository that is not here', async () => {
    setup({}, [notHere]);
    const card = await screen.findByRole('region', { name: 'Repository api' });
    expect(
      within(card).queryByRole('button', { name: /Use another folder/ }),
    ).toBeNull();
  });
});
