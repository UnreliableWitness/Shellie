import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../../../store';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import {
  allOk,
  missing,
  pages,
  reportOf,
  webFetching,
} from '../../../test-helpers/projectReportFixture';
import { ComputerSummary } from './ComputerSummary';

afterEach(() => useStore.setState({ connectionId: null }));

describe('ComputerSummary', () => {
  it('shows the summary and See what is missing, which opens the Project view', async () => {
    const user = userEvent.setup();
    const fake = installFakeApi({ 'project:report': () => missing });
    const go = vi.fn();
    useStore.setState({ go });
    render(<ComputerSummary connectionId="c1" brainId="b1" seeMissing />);
    expect(
      await screen.findByText(
        'This computer: 3 things need you. 1 thing to check yourself.',
      ),
    ).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'See what is missing' }),
    );
    expect(go).toHaveBeenCalledWith({
      kind: 'brain',
      brainId: 'b1',
      focus: 'project',
    });
    expect(
      fake.tracked.some(
        (t) =>
          t.type === 'event' &&
          (t as { props?: { action?: string } }).props?.action ===
            'project-computer-open',
      ),
    ).toBe(true);
  });

  it('asks for its own brain’s report, and offers nothing to see for repositories only being fetched', async () => {
    const fake = installFakeApi({
      'project:report': () => reportOf([pages, webFetching]),
    });
    render(<ComputerSummary connectionId="c1" brainId="b1" seeMissing />);
    expect(
      await screen.findByText('This computer: 1 repository is being fetched.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(
      fake.calls
        .filter((c) => c.channel === 'project:report')
        .map((c) => c.args),
    ).toEqual([['c1', { brainId: 'b1' }]]);
  });

  it('shows another brain’s report as none of its own', async () => {
    installFakeApi({
      'project:report': () => ({ ...missing, brainId: 'b2' }),
    });
    render(<ComputerSummary connectionId="c1" brainId="b1" seeMissing />);
    expect(
      await screen.findByText(
        'Once the project page is in the brain, Shellie checks what this computer needs for it.',
      ),
    ).toBeTruthy();
  });

  it('offers nothing to see when the computer is ready', async () => {
    installFakeApi({ 'project:report': () => allOk });
    render(<ComputerSummary connectionId="c1" brainId="b1" seeMissing />);
    expect(
      await screen.findByText('This computer: Ready to work on this project.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says one quiet sentence without a project page, and when the report could not be read', async () => {
    installFakeApi({ 'project:report': () => null });
    const { unmount } = render(
      <ComputerSummary connectionId="c1" brainId="b1" />,
    );
    expect(
      await screen.findByText(
        'Once the project page is in the brain, Shellie checks what this computer needs for it.',
      ),
    ).toBeTruthy();
    unmount();
    installFakeApi({
      'project:report': () => {
        throw new Error('no');
      },
    });
    render(<ComputerSummary connectionId="c1" brainId="b1" />);
    expect(
      await screen.findByText('This computer could not be checked.'),
    ).toBeTruthy();
  });
});
