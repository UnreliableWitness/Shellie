import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { KeptLocalFiles } from './KeptLocalFiles';

const view = (kept: { entry: string; folder: boolean }[], answer: unknown) => {
  const fake = installFakeApi({
    'project:keptFiles': () => kept,
    'project:chooseLocalFile': () => answer as null,
  });
  render(<KeptLocalFiles repoId="r1" name="api" />);
  return fake;
};

it('replaces a kept file or folder with the same picker', async () => {
  const fake = view(
    [
      { entry: '.env', folder: false },
      { entry: 'conf', folder: true },
    ],
    { ok: true, links: 0 },
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'Replace .env for api' }),
  );
  expect(await screen.findByRole('status')).toHaveTextContent(
    '.env is replaced on this computer.',
  );
  await userEvent.click(
    screen.getByRole('button', { name: 'Replace conf for api' }),
  );
  expect(
    fake.calls
      .filter((c) => c.channel === 'project:chooseLocalFile')
      .map((c) => c.args),
  ).toEqual([
    ['r1', '.env', 'file', true],
    ['r1', 'conf', 'folder', true],
  ]);
  expect(JSON.stringify(fake.tracked)).toContain('project-file-replace');
  expect(JSON.stringify(fake.tracked)).not.toContain('.env');
});

it('says why main refused', async () => {
  view([{ entry: '.env', folder: false }], { ok: false, reason: 'No.' });
  await userEvent.click(
    await screen.findByRole('button', { name: 'Replace .env for api' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('No.');
});

it('shows nothing when nothing is kept', async () => {
  const fake = view([], null);
  await act(async () => Promise.resolve());
  expect(fake.calls.some((c) => c.channel === 'project:keptFiles')).toBe(true);
  expect(document.body.textContent).toBe('');
});
