import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { useStore } from '../../store';
import { brainView } from '../../test-helpers/brainFixture';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { ProjectsHere } from './ProjectsHere';

it('says per project with a brain what this computer still needs, with the way there', async () => {
  useStore.setState({
    connections: [
      { id: 'c1', name: 'acme', project: 'Shop' },
      { id: 'c2', name: 'acme', project: 'Loose' },
    ] as never,
  });
  installFakeApi({
    'brain:list': () => [
      brainView({
        id: 'b1',
        connectionId: 'c1',
        project: 'Shop',
        templatesVersion: 999,
      }),
    ],
    'project:report': () => ({
      connectionId: 'c1',
      brainId: 'b1',
      at: '2026-12-25T10:00:00Z',
      lines: [],
      summary: { text: '2 things missing', open: true, toLookAt: true },
    }),
  });
  render(<ProjectsHere />);
  const row = (
    await screen.findByText('This computer: 2 things missing')
  ).closest('li')!;
  expect(row).toHaveTextContent('Shop');
  expect(screen.queryByText('Loose')).toBeNull();
  await userEvent.click(
    within(row).getByRole('button', { name: 'See what is missing' }),
  );
  expect(useStore.getState().screen).toEqual({
    kind: 'brain',
    brainId: 'b1',
    focus: 'project',
  });
});
