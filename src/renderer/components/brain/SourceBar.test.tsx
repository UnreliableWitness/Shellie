import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SourceBar } from './SourceBar';

const warning = 'This brain is shared. It stays there.';
describe('SourceBar', () => {
  it('warns on a shared brain when removing', async () => {
    render(
      <SourceBar
        path="sources/a.md"
        sharedWarning={warning}
        onRemove={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Remove…' }));
    expect(screen.getByText(warning, { exact: false })).toBeInTheDocument();
  });
  it('does not warn on a local brain', async () => {
    render(<SourceBar path="sources/a.md" onRemove={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove…' }));
    expect(
      screen.queryByText(warning, { exact: false }),
    ).not.toBeInTheDocument();
  });
});
