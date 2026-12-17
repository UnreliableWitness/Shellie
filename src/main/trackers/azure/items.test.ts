import { describe, expect, it, vi } from 'vitest';
import type { AdoClient } from '../../services/AdoClient';
import { azureItems } from './items';

const ORG = 'https://dev.azure.com/acme';

function setup() {
  const client = {
    workItemDetails: vi.fn(),
    addComment: vi.fn().mockResolvedValue({ id: 1 }),
    workItemForStart: vi.fn().mockResolvedValue('start'),
    updateWorkItem: vi.fn().mockResolvedValue(undefined),
    workItemEstimate: vi.fn().mockResolvedValue('estimate'),
    workItemComments: vi.fn().mockResolvedValue([]),
    searchWorkItems: vi.fn().mockResolvedValue([]),
  };
  return { client, items: azureItems(client as unknown as AdoClient, ORG) };
}

describe('azureItems', () => {
  it('passes the id on and ignores the place where Azure DevOps needs none', async () => {
    const { client, items } = setup();
    client.workItemDetails.mockResolvedValue({
      fields: {},
      url: null,
      links: [],
      comments: [],
    });
    await items.details({ place: 'Shellie', id: 42 });
    expect(client.workItemDetails).toHaveBeenCalledWith(42);
    await items.forStart({ place: 'Shellie', id: 42 });
    expect(client.workItemForStart).toHaveBeenCalledWith(42);
    await items.update({ place: 'Shellie', id: 42 }, { state: 'Active' });
    expect(client.updateWorkItem).toHaveBeenCalledWith(42, { state: 'Active' });
    await items.estimate({ place: 'Shellie', id: 42 });
    expect(client.workItemEstimate).toHaveBeenCalledWith(42);
  });

  it('passes place and id where Azure DevOps needs both', async () => {
    const { client, items } = setup();
    await items.addComment({ place: 'Shellie', id: 42 }, 'hi');
    expect(client.addComment).toHaveBeenCalledWith('Shellie', 42, 'hi');
    await items.comments({ place: 'Shellie', id: 42 }, { strict: true });
    expect(client.workItemComments).toHaveBeenCalledWith('Shellie', 42, {
      strict: true,
    });
  });

  it('searches by place as the project', async () => {
    const { client, items } = setup();
    await items.search({
      place: 'Shellie',
      scope: 'mine',
      text: 'x',
      iterationPath: null,
    });
    expect(client.searchWorkItems).toHaveBeenCalledWith({
      project: 'Shellie',
      scope: 'mine',
      text: 'x',
      iterationPath: null,
    });
  });

  it('gives details as text', async () => {
    const { client, items } = setup();
    client.workItemDetails.mockResolvedValue({
      fields: { 'System.Title': 'T' },
      url: null,
      links: [],
      comments: [],
    });
    expect((await items.details({ place: 'Shellie', id: 42 })).title).toBe('T');
  });

  it('links to the work item page', () => {
    const { items } = setup();
    expect(items.link({ place: 'My Project', id: 42 })).toBe(
      'https://dev.azure.com/acme/My%20Project/_workitems/edit/42',
    );
  });
});
