import { render, waitFor } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { UserScope } from '../screens/settings/UserScope';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { rank } from './match';
import { SETTINGS_PLACES, settingsCommands } from './settings';

beforeEach(() =>
  useStore.setState({ connections: [], repos: [], notices: [] }),
);

it('knows every row of Settings › User, and no other', async () => {
  installFakeApi();
  const { container } = render(<UserScope />);
  const rows = () =>
    [...container.querySelectorAll('.setting-row')].map((r) => r.id);
  // A place of its own in the list.
  const elsewhere = /^user-about-get-started$/;
  const places = SETTINGS_PLACES.filter(
    (p) => !p.elsewhere && !p.section.startsWith('project-'),
  )
    .map((p) => p.section)
    .sort();
  await waitFor(() =>
    expect(
      rows()
        .filter((id) => !elsewhere.test(id))
        .sort(),
    ).toEqual(places),
  );
});

it.each([
  ['theme', 'Theme'],
  ['phone', 'Read on your phone'],
  ['rates', 'List prices'],
  ['dark', 'Theme'],
  ['editor', 'Default editor'],
  ['codex', 'Coding agents'],
  ['claude monthly', 'Claude monthly budget'],
])('%s finds %s', (query, title) => {
  const found = rank(
    query,
    settingsCommands(() => undefined, true),
  );
  expect(found.map((c) => c.title)).toContain(title);
});
