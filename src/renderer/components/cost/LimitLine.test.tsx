import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LimitLine } from './LimitLine';

describe('LimitLine', () => {
  const limit = { kind: 'tokens', perDay: 500_000 } as const;
  it('says what was used once it is known, and never that it is nothing before', () => {
    const { rerender } = render(<LimitLine limit={limit} used={null} />);
    expect(screen.getByText('500 000 tokens a day')).toBeVisible();
    rerender(<LimitLine limit={limit} used={{ tokens: 1200, eur: 0 }} />);
    expect(
      screen.getByText('1 200 of 500 000 tokens used today'),
    ).toBeVisible();
  });
});
