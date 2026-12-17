import { describe, expect, it } from 'vitest';
import type { WorkItemDetails } from '../../../shared/types';
import { toItemDetails } from './details';

const raw: WorkItemDetails = {
  fields: {
    'System.Title': 'Login fails',
    'System.WorkItemType': 'Bug',
    'System.State': 'Active',
    'System.AssignedTo': { displayName: 'Ann' },
    'System.Tags': 'a; b',
    'System.Description': '<p>Steps<br>here</p>',
    'Microsoft.VSTS.TCM.ReproSteps': '<ul><li>one</li></ul>',
    'Custom.Zeta': 'z',
    'Custom.Alpha': 'line1\nline2',
    'System.Rev': 7,
    'System.History': 'noise',
    WEF_ABC: 'noise',
    'System.AreaLevel2': 'noise',
  },
  url: 'https://dev.azure.com/o/p/_workitems/edit/42',
  links: [],
  comments: [],
};

describe('toItemDetails', () => {
  it('names the headline fields in order and drops empty ones', () => {
    expect(toItemDetails(raw).headline).toEqual([
      { label: 'Title', value: 'Login fails' },
      { label: 'Type', value: 'Bug' },
      { label: 'State', value: 'Active' },
      { label: 'Assigned to', value: 'Ann' },
      { label: 'Tags', value: 'a; b' },
    ]);
  });
  it('gives long texts as plain text', () => {
    expect(toItemDetails(raw).texts).toEqual([
      { label: 'Description', text: 'Steps\nhere' },
      { label: 'Repro steps', text: '- one' },
    ]);
  });
  it('lists other fields by reference name, sorted, on one line, without noise', () => {
    expect(toItemDetails(raw).other).toEqual([
      { name: 'Custom.Alpha', value: 'line1 line2' },
      { name: 'Custom.Zeta', value: 'z' },
    ]);
  });
  it('has the title', () =>
    expect(toItemDetails(raw).title).toBe('Login fails'));
  it('says where the item lives, from the team project', () => {
    const d = toItemDetails({
      ...raw,
      fields: { ...raw.fields, 'System.TeamProject': 'Shellie' },
    });
    expect(d.place).toBe('Shellie');
    expect(d.other).toContainEqual({
      name: 'System.TeamProject',
      value: 'Shellie',
    });
  });
  it('has no place when the team project is missing or empty', () => {
    expect(toItemDetails(raw).place).toBeNull();
    expect(
      toItemDetails({
        ...raw,
        fields: { ...raw.fields, 'System.TeamProject': '' },
      }).place,
    ).toBeNull();
  });
  it('keeps url, links and comments', () => {
    const d = toItemDetails({
      ...raw,
      links: [{ name: 'Parent', id: '1' }],
      comments: [{ author: 'A', createdDate: 'd', text: 't', html: false }],
    });
    expect(d.url).toBe(raw.url);
    expect(d.links).toEqual([{ name: 'Parent', id: '1' }]);
    expect(d.comments).toHaveLength(1);
  });
  it('is empty for an item Azure DevOps did not return', () => {
    const d = toItemDetails({ fields: {}, url: null, links: [], comments: [] });
    expect(d.title).toBe('');
    expect(d.headline.length + d.texts.length + d.other.length).toBe(0);
  });
});
