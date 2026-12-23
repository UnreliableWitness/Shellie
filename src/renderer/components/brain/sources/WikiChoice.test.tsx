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

  const confluence = {
    'confluence:sites': () => [
      { siteUrl: 'https://acme.atlassian.net', email: 'ann@acme.example' },
    ],
    'confluence:spaces': () => [{ id: '1', key: 'HB', name: 'Handbook' }],
    'confluence:pages': () => [],
  };
  const COPIED =
    'Everyone who shares this brain can read what is copied. Pages only some people may view in Confluence are left out.';
  const UPDATE =
    'Colleagues need the latest Shellie to see this wiki in Sources.';

  it('offers Confluence next to the wikis of an Azure DevOps project', async () => {
    const update = vi.fn((..._args: unknown[]) => brainView());
    const { calls, tracked } = setup({
      ...confluence,
      'brain:update': update as never,
    });
    render(<WikiChoice brain={brain} />);
    await choose();
    expect(screen.queryByText(COPIED)).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'Confluence' }));
    // The other kind's choice does not stay behind.
    expect(follow()).toBeDisabled();
    expect(screen.queryByLabelText('Wiki')).toBeNull();
    expect(screen.getByText(COPIED)).toBeInTheDocument();
    expect(screen.queryByText(UPDATE)).toBeNull();
    await userEvent.click(
      await screen.findByRole('option', { name: /Handbook/ }),
    );
    await userEvent.click(follow());
    await waitFor(() =>
      expect(calls.map((c) => c.channel)).toContain('brain:refresh'),
    );
    expect(update).toHaveBeenCalledWith(brain.id, {
      wiki: {
        kind: 'confluence',
        siteUrl: 'https://acme.atlassian.net',
        spaceId: '1',
        spaceKey: 'HB',
        spaceName: 'Handbook',
        rootPageId: null,
        rootTitle: null,
      },
    });
    expect(tracked).toContainEqual(
      expect.objectContaining({
        props: {
          action: 'sources-action',
          step: 'choose-wiki',
          source: 'wiki',
          wiki: 'confluence',
        },
      }),
    );
  });

  it('offers a GitHub project Confluence alone', async () => {
    useStore.setState({
      connections: [{ ...connection, provider: 'github' } as Connection],
    });
    const { calls } = setup(confluence);
    render(<WikiChoice brain={brain} />);
    expect(
      await screen.findByRole('option', { name: /Handbook/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(calls.some((c) => c.channel === 'brain:wikis')).toBe(false);
  });

  it('leaves Confluence to the keeper of a shared brain', async () => {
    const shared = {
      ...brain,
      sharing: { home: 'company' } as never,
      keeper: { installId: 'i2', name: 'Anna', me: false, members: [] },
    };
    const only = 'Only Anna can choose Confluence for this brain.';
    const { calls } = setup(confluence);
    const { unmount } = render(<WikiChoice brain={shared} />);
    expect(screen.getByRole('radio', { name: 'Confluence' })).toBeDisabled();
    expect(screen.getByText(only)).toBeInTheDocument();
    await choose();
    expect(follow()).toBeEnabled();
    unmount();

    useStore.setState({
      connections: [{ ...connection, provider: 'github' } as Connection],
    });
    render(<WikiChoice brain={shared} />);
    expect(screen.getByText(only)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    expect(calls.some((c) => c.channel === 'confluence:sites')).toBe(false);
  });

  it('tells the keeper of a shared brain that colleagues need to update', async () => {
    setup(confluence);
    render(
      <WikiChoice
        brain={{
          ...brain,
          sharing: { home: 'company' } as never,
          keeper: { installId: 'i1', name: 'Ann', me: true, members: [] },
        }}
      />,
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Confluence' }));
    expect(screen.getByText(UPDATE)).toBeInTheDocument();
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
