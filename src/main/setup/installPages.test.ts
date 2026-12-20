import { describe, expect, it } from 'vitest';
import { KNOWN_TOOLS } from '../../shared/projectNeeds';
import { isInstallPage } from './installPages';
import { MANUAL_URLS } from './recipes';

describe('isInstallPage', () => {
  it('is every page of both tables, so a tool added to either is never forgotten', () => {
    const pages = [
      ...KNOWN_TOOLS.map((t) => t.installUrl),
      ...Object.values(MANUAL_URLS),
    ];
    expect(pages.length).toBeGreaterThan(8);
    for (const url of pages) {
      expect(isInstallPage(url), url).toBe(true);
      expect(url.startsWith('https://'), url).toBe(true);
    }
  });

  it('is nothing else: not a page beside one, not one with more to it', () => {
    for (const url of [
      'https://nodejs.org/en/download?x=1',
      'https://nodejs.org/en/download/',
      'https://nodejs.org/',
      'http://nodejs.org/en/download',
      'https://evil.example/',
      'https://user@nodejs.org/en/download',
      '',
    ])
      expect(isInstallPage(url), url).toBe(false);
  });
});
