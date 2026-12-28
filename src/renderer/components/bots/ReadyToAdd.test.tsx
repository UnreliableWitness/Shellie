import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { botsView } from '../../test-helpers/botFixtures';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { ReadyToAdd } from './ReadyToAdd';

it('says of the Security auditor where it runs and who sees what it finds, and of no other bot', () => {
  installFakeApi({});
  render(
    <ReadyToAdd
      project="p"
      view={botsView({ addable: ['security-auditor', 'keeper'] })}
      onOpen={() => undefined}
    />,
  );
  const says = 'It runs on your computer, and only you see what it finds.';
  const [auditor, keeper] = screen.getAllByRole('listitem');
  expect(within(auditor).getByText(says)).toBeVisible();
  expect(within(keeper).queryByText(says)).toBeNull();
});

it('does not say that the Security auditor practises', () => {
  installFakeApi({});
  render(
    <ReadyToAdd
      project="p"
      view={botsView({ addable: ['security-auditor'] })}
      onOpen={() => undefined}
    />,
  );
  expect(screen.getByText(/for the whole team\./)).toBeVisible();
  expect(screen.queryByText(/practising/)).toBeNull();
});
