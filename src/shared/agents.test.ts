import { describe, expect, it } from 'vitest';
import { whyNoOpencode } from './agents';

const at = (version: string | null) =>
  whyNoOpencode({ found: true, version, path: '/bin/opencode' });

describe('whether the OpenCode of this computer can build', () => {
  it('goes by its version, number by number', () => {
    for (const v of ['1.17.20', '1.17.20+a1', '1.19.3', '2.0.0', '1.18.0-beta'])
      expect(at(v), v).toBeNull();
    for (const v of ['1.17.19', '1.17.20-beta.1', '1.16.2', '1.4.17', '0.99.0'])
      expect(at(v), v).toBe(
        `Building needs OpenCode 1.17.20 or later, and this computer has ${v}.`,
      );
    expect(at(null)).toContain('cannot tell which version');
    expect(at('nonsense')).toContain('this computer has nonsense');
  });

  it('says so when it is not there, or not known', () => {
    const none = { found: false, version: null, path: null };
    expect(whyNoOpencode(null)).toContain('still looking');
    expect(whyNoOpencode(none)).toBe('OpenCode is not on this computer.');
    expect(whyNoOpencode({ ...none, timedOut: true })).toContain(
      'could not find out',
    );
  });
});
