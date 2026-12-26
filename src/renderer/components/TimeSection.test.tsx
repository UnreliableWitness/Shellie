import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultSettings } from '../../shared/usage';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { TimeSection } from './TimeSection';

beforeEach(() => useStore.setState({ notices: [] }));

describe('TimeSection', () => {
  it('refuses working hours that end before they start', async () => {
    const { calls } = installFakeApi({ 'settings:save': (s) => s });
    render(<TimeSection />);
    const end = await screen.findByLabelText('Working hours end');
    await userEvent.clear(end);
    await userEvent.type(end, '08:00');
    await userEvent.tab();
    await userEvent.click(document.body);
    expect(await screen.findByRole('alert')).toHaveTextContent(/after/);
    expect(calls.some((c) => c.channel === 'settings:save')).toBe(false);
  });

  it('saves new hours together, and a day at once', async () => {
    let settings = defaultSettings();
    installFakeApi({
      'settings:get': () => settings,
      'settings:save': (s) => (settings = s),
    });
    render(<TimeSection />);
    const start = await screen.findByLabelText('Working hours start');
    fireEvent.change(start, { target: { value: '18:00' } });
    // Going on to the end is not leaving: 18:00 is only right with its new end.
    fireEvent.blur(start, {
      relatedTarget: screen.getByLabelText('Working hours end'),
    });
    expect(screen.queryByRole('alert')).toBeNull();
    const end = screen.getByLabelText('Working hours end');
    fireEvent.change(end, { target: { value: '23:00' } });
    fireEvent.blur(end);
    await userEvent.click(screen.getByLabelText('Sat'));
    await waitFor(() =>
      expect(settings.workHours).toEqual({
        start: '18:00',
        end: '23:00',
        days: [1, 2, 3, 4, 5, 6],
      }),
    );
  });
});
