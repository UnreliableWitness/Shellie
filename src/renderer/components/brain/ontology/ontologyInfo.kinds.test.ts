import { describe, expect, it } from 'vitest';
import { kindLabel, kindWords } from './ontologyInfo';

describe('kindLabel', () => {
  it("shows Shellie's own kinds by their plain names; the sentences keep the module's", () => {
    expect(kindLabel('shellieRepository')).toBe('Repository');
    expect(kindLabel('shellieProject')).toBe('Project');
    expect(kindWords('shellieRepository')).toBe('shellie repository');
    expect(kindLabel('customerMeeting')).toBe(kindWords('customerMeeting'));
  });
});
