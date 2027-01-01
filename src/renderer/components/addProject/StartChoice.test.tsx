import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { useStore } from '../../store';
import { project } from '../../test-helpers/addProjectFixture';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { StartChoice } from './StartChoice';

function open(from?: 'get-started') {
  useStore.setState({ screen: { kind: 'add-project' }, connections: [] });
  installFakeApi({});
  render(<StartChoice from={from} />);
}
const field = () => screen.getByLabelText('Link from a colleague');
async function paste(text: string) {
  await userEvent.clear(field());
  await userEvent.click(field());
  await userEvent.paste(text);
}
const button = (name: string) => screen.getByRole('button', { name });
const primaries = () =>
  screen
    .getAllByRole('button')
    .filter((b) => b.className.includes('btn-primary'))
    .map((b) => b.textContent);

it('has nothing blue until a link is there, and then it is Join', async () => {
  open();
  expect(primaries()).toEqual([]);
  expect(button('Join')).toBeDisabled();
  const link =
    'shellie://join?url=https%3A%2F%2Fgithub.com%2Facme%2Fwebshop-brain';
  await paste(link);
  expect(screen.getByRole('status')).toHaveTextContent(
    'A project of acme on GitHub.',
  );
  expect(primaries()).toEqual(['Join']);
  await userEvent.click(button('Join'));
  // One sign-in opens the brain and makes the project.
  expect(useStore.getState().screen).toEqual({
    kind: 'add-project',
    step: 'join',
    link,
  });
});

it('goes straight to the join when a project of that owner is signed in already', async () => {
  open();
  useStore.setState({ connections: [project()] });
  const link = 'shellie://join?url=https%3A%2F%2Fgithub.com%2FAnna%2Fx-brain';
  await paste(link);
  await userEvent.click(button('Join'));
  expect(useStore.getState().screen).toEqual({ kind: 'brain-join', link });
});

it('goes on inside first-run setup', async () => {
  open('get-started');
  await paste(
    'shellie://join?org=https%3A%2F%2Fdev.azure.com%2Fcontoso&project=Shop&repo=1',
  );
  expect(screen.getByRole('status')).toHaveTextContent(
    'A project of contoso on Azure DevOps.',
  );
  await userEvent.click(button('Join'));
  expect(useStore.getState().screen).toMatchObject({
    kind: 'brain-join',
    from: 'get-started',
  });
});

it('takes the address of a repository to the list, looked up', async () => {
  open();
  await paste('https://github.com/acme/orders-api');
  expect(screen.getByRole('status')).toHaveTextContent(
    'A repository of acme on GitHub.',
  );
  expect(primaries()).toEqual(['Go on']);
  await userEvent.click(button('Go on'));
  expect(useStore.getState().screen).toMatchObject({
    kind: 'add-project',
    step: 'choose',
    link: 'https://github.com/acme/orders-api',
  });
});

it('takes an address on Azure DevOps to its own page', async () => {
  open();
  await paste('https://dev.azure.com/contoso/Webshop/_git/web');
  await userEvent.click(button('Go on'));
  expect(useStore.getState().screen).toMatchObject({
    kind: 'connect',
    provider: 'azure-devops',
    organizationUrl: 'https://dev.azure.com/contoso',
  });
});

it('says what does work when a link leads nowhere', async () => {
  open();
  await paste('https://acme.atlassian.net/wiki/home');
  expect(screen.getByRole('status')).toHaveTextContent(
    'This is not a link Shellie knows. Paste a colleague’s link, or a repository’s address.',
  );
  expect(button('Join')).toBeDisabled();
  expect(primaries()).toEqual([]);
});

it('looks for the team’s project, or starts with repositories', async () => {
  open();
  await userEvent.click(button('Find my team’s project'));
  expect(useStore.getState().screen).toMatchObject({
    kind: 'add-project',
    step: 'find',
  });
  await userEvent.click(button('Choose repositories'));
  expect(useStore.getState().screen).toMatchObject({
    kind: 'add-project',
    step: 'choose',
  });
});
