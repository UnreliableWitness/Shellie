import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdoWiki } from '../../../../shared/brain';
import type { Connection } from '../../../../shared/types';
import { useStore } from '../../../store';
import { brainView } from '../../../test-helpers/brainFixture';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { WikiChoice } from './WikiChoice';

const wiki: AdoWiki = {
  id: 'w1',
  name: 'Shop.wiki',
  type: 'projectWiki',
  repositoryId: 'r1',
  gitUrl: 'https://dev.azure.com/acme/Shop/_git/Shop.wiki',
  version: 'wikiMaster',
  mappedPath: '/',
};
const brain = brainView({ wiki: null });
const connection = {
  id: brain.connectionId,
  organizationUrl: 'https://dev.azure.com/acme',
  provider: 'azure-devops',
} as Connection;

beforeEach(() => {
  useStore.setState({ connections: [connection] });
});

const setup = (over: Parameters<typeof installFakeApi>[0] = {}) =>
  installFakeApi({
    'brain:wikis': () => [wiki],
    'brain:wikiPages': () => [],
    'brain:update': () => brainView(),
    'brain:refresh': () => ({
      ok: true,
      added: 2,
      changed: 0,
      removed: 0,
      pages: 2,
      attachments: 0,
    }),
    ...over,
  });

const choose = async () => {
  await screen.findByRole('option', { name: /Shop\.wiki/ });
  await userEvent.selectOptions(screen.getByLabelText('Wiki'), 'w1');
};
const follow = () => screen.getByRole('button', { name: 'Follow this wiki' });

describe('WikiChoice', () => {
  it('follows the chosen wiki and reads it at once', async () => {
    const calls: string[] = [];
    const update = vi.fn((..._args: unknown[]) => {
      calls.push('update');
      return brainView();
    });
    setup({
      'brain:update': update as never,
      'brain:refresh': (() => {
        calls.push('refresh');
        return {
          ok: true,
          added: 2,
          changed: 0,
          removed: 0,
          pages: 2,
          attachments: 0,
        };
      }) as never,
    });
    render(<WikiChoice brain={brain} />);
    expect(follow()).toBeDisabled();
    await choose();
    await userEvent.click(follow());
    await waitFor(() => expect(calls).toEqual(['update', 'refresh']));
    expect(update).toHaveBeenCalledWith(brain.id, {
      wiki: {
        wikiId: 'w1',
        wikiName: 'Shop.wiki',
        type: 'projectWiki',
        repositoryId: 'r1',
        gitUrl: wiki.gitUrl,
        version: 'wikiMaster',
        mappedPath: '/',
        rootPath: '/',
      },
    });
  });

  it('leaves the reading to the colleague whose computer does the work', async () => {
    const refresh = vi.fn();
    const notify = vi.fn();
    useStore.setState({ notify });
    setup({ 'brain:refresh': refresh as never });
    render(
      <WikiChoice
        brain={{
          ...brain,
          keeper: { installId: 'i2', name: 'Anna', me: false, members: [] },
        }}
      />,
    );
    await choose();
    await userEvent.click(follow());
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        'info',
        "This brain follows the wiki now. Anna's Shellie reads it, the next time it is open.",
      ),
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it('keeps the choice and starts no refresh when saving fails', async () => {
    const refresh = vi.fn();
    setup({
      'brain:update': (() => {
        throw new Error('The brain is being changed by a colleague');
      }) as never,
      'brain:refresh': refresh as never,
    });
    render(<WikiChoice brain={brain} />);
    await choose();
    await userEvent.click(follow());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The brain is being changed by a colleague',
    );
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Wiki')).toHaveValue('w1');
    expect(follow()).toBeEnabled();
  });

  it('offers no list for a GitHub project', () => {
    useStore.setState({
      connections: [{ ...connection, provider: 'github' } as Connection],
    });
    setup();
    render(<WikiChoice brain={brain} />);
    expect(
      screen.getByText(
        'A wiki can be read into a brain for Azure DevOps projects only.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Wiki')).toBeNull();
  });

  it('says so when the project is not connected here', () => {
    useStore.setState({ connections: [] });
    setup();
    render(<WikiChoice brain={brain} />);
    expect(
      screen.getByText(
        "This brain's project is not connected on this computer, so its wikis cannot be listed.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Wiki')).toBeNull();
  });
});
