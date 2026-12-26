import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { WayDone } from '../../../../shared/ways';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { WaysByItself } from './WaysByItself';

const done = (id: string, over: Partial<WayDone> = {}): WayDone => ({
  id,
  at: '2026-12-26T10:00:00.000Z',
  kind: 'new',
  page: `wiki/way-${id}.md`,
  when: `it is ${id}`,
  others: [],
  ...over,
});

it('says in one line what Shellie did, and takes one back', async () => {
  const undo = vi.fn();
  installFakeApi({ 'brain:ways:undo': undo });
  const reread = vi.fn(async () => undefined);
  render(
    <WaysByItself
      brainId="b1"
      done={[
        done('a'),
        done('b'),
        done('c', { kind: 'merge', others: ['x', 'y'] }),
      ]}
      waits={0}
      onLook={() => undefined}
      reread={reread}
    />,
  );
  await userEvent.click(
    screen.getByText(
      'This week Shellie added 2 ways and merged 2 into others.',
    ),
  );
  await userEvent.click(
    screen.getByRole('button', { name: 'Take back: When it is b' }),
  );
  expect(undo).toHaveBeenCalledWith('b1', 'b');
  expect(reread).toHaveBeenCalled();
});

it('says how many wait without asking, and shows them when asked', async () => {
  installFakeApi({});
  const onLook = vi.fn();
  const { rerender } = render(
    <WaysByItself
      brainId="b1"
      done={[]}
      waits={2}
      onLook={onLook}
      reread={async () => undefined}
    />,
  );
  expect(screen.getByText('2 new ways wait on this computer.')).toBeVisible();
  await userEvent.click(
    screen.getByRole('button', { name: 'Look at them now' }),
  );
  expect(onLook).toHaveBeenCalled();
  rerender(
    <WaysByItself
      brainId="b1"
      done={[]}
      waits={0}
      onLook={onLook}
      reread={async () => undefined}
    />,
  );
  expect(screen.queryByRole('region')).toBeNull();
});
