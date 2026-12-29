import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { ServicesView } from '../../../shared/running';
import { brainView } from '../../test-helpers/brainFixture';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { ServiceRepositories } from './ServiceRepositories';

const service = (name: string, over: object = {}) => ({
  page: `wiki/shellie-service-${name}.md`,
  name,
  environments: ['dev', 'production'],
  suggestion: null,
  answer: null,
  ...over,
});
const REPO = 'wiki/shellie-repo-shop.md';

function show(view: ServicesView, version = 33) {
  const saved: Record<string, string>[] = [];
  let now = view;
  installFakeApi({
    'brain:services:list': () => now,
    'brain:services:answer': (_id, answers) => {
      saved.push(answers);
      now = {
        ...now,
        services: now.services.map((s) => ({
          ...s,
          answer: answers[s.page] ?? s.answer,
        })),
      };
      return now;
    },
  });
  render(
    <ServiceRepositories brain={brainView({ templatesVersion: version })} />,
  );
  return saved;
}

describe('ServiceRepositories', () => {
  const view: ServicesView = {
    services: [
      service('files'),
      service('shop', { suggestion: REPO }),
      service('mail', { answer: 'not-ours' }),
    ],
    repositories: [
      { page: 'wiki/shellie-repo-docs.md', name: 'docs' },
      { page: REPO, name: 'shop' },
    ],
  };

  it('saves the suggestion and what was picked in one go, and leaves the rest', async () => {
    const saved = show(view);
    const shop = await screen.findByLabelText('Repository of shop');
    expect(shop).toHaveValue(REPO);
    expect(screen.getByText(/suggested by its name/)).toBeVisible();
    expect(screen.getByLabelText('Repository of files')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Save 1 answer' })).toBeEnabled();
    await userEvent.selectOptions(
      screen.getByLabelText('Repository of files'),
      'Not ours',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Save 2 answers' }),
    );
    expect(saved).toEqual([
      {
        'wiki/shellie-service-files.md': 'not-ours',
        'wiki/shellie-service-shop.md': REPO,
      },
    ]);
    expect(await screen.findByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('shows nothing without services, or on older skills', async () => {
    show({ services: [], repositories: [] });
    show(view, 32);
    await Promise.resolve();
    expect(screen.queryByText(/Services and their code/)).toBeNull();
  });
});
