import { describe, expect, it } from 'vitest';
import { senderLabel, sentLabel } from './MailCard';

describe('senderLabel', () => {
  it('shows the name, else the address', () => {
    expect(senderLabel('Ann Example <ann@customer.example>')).toBe(
      'Ann Example',
    );
    expect(senderLabel('"Example, Ann" <ann@customer.example>')).toBe(
      'Example, Ann',
    );
    expect(senderLabel('<ann@customer.example>')).toBe('ann@customer.example');
    expect(senderLabel('ann@customer.example')).toBe('ann@customer.example');
  });
});

describe('sentLabel', () => {
  it('leaves out a missing or unreadable date', () => {
    expect(sentLabel(null)).toBeNull();
    expect(sentLabel('not a date')).toBeNull();
    expect(sentLabel('2026-12-01T12:30:00.000Z')).toMatch(
      /^\d{1,2} Dec 2026, \d{2}:\d{2}$/,
    );
  });
});
