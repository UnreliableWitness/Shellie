import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { repoFacts, viewRepo } from '../../../test-helpers/projectViewFixture';
import { fitGroups, PartDetail } from './PartDetail';
import type { Link } from './partLinks';

const P = 'wiki/shellie-repo-p.md';
const name = (path: string) =>
  path.replace('wiki/shellie-repo-', '').replace('.md', '');
const p = (x: string) => `wiki/shellie-repo-${x}.md`;
const link = (from: string, relation: Link['relation'], to: string): Link => ({
  from: p(from),
  relation,
  to: p(to),
});

function show(
  links: { ins: Link[]; outs: Link[] },
  onPick = vi.fn(),
  extra: Partial<Parameters<typeof PartDetail>[0]> = {},
) {
  render(
    <PartDetail
      part={viewRepo({ name: 'p', path: P, facts: repoFacts() })}
      chosen
      flag={null}
      form={null}
      links={links}
      nameOf={name}
      onPick={onPick}
      onOpenPage={vi.fn()}
      onOpenOwnPage={vi.fn()}
      {...extra}
    />,
  );
  return onPick;
}

const fits = () => screen.getByRole('group', { name: 'How it fits' });

describe('PartDetail', () => {
  it('groups how it fits', async () => {
    const onPick = show({
      outs: [
        link('p', 'callsRepository', 'a'),
        link('p', 'dependsOnRepository', 'b'),
        link('p', 'usesRepositoryAsReference', 'c'),
        link('p', 'showsHowToUseRepository', 'e'),
      ],
      ins: [
        link('d', 'callsRepository', 'p'),
        link('e', 'showsHowToUseRepository', 'p'),
      ],
    });
    const f = within(fits());
    const items = (title: string) =>
      within(f.getByRole('group', { name: title }))
        .getAllByRole('listitem')
        .map((li) => li.textContent);
    expect(items('Needs to work')).toEqual([
      'Gets its data from a',
      'Cannot work without b',
    ]);
    expect(items('Looks things up in')).toEqual(['c']);
    expect(items('Others that use it')).toEqual(['d gets its data from it.']);
    expect(items('Examples')).toEqual(['p and e show how to use each other.']);
    await userEvent.click(f.getByRole('button', { name: 'e' }));
    expect(onPick).toHaveBeenCalledWith(p('e'));
  });

  it('says each example one way', () => {
    expect(
      fitGroups(
        { ins: [], outs: [link('p', 'showsHowToUseRepository', 'e')] },
        name,
        'p',
      )
        .find((g) => g.title === 'Examples')
        ?.items.map((i) => i.before + i.name + i.after),
    ).toEqual(['Shows how to use e.']);
    expect(
      fitGroups(
        { outs: [], ins: [link('e', 'showsHowToUseRepository', 'p')] },
        name,
        'p',
      )
        .find((g) => g.title === 'Examples')
        ?.items.map((i) => i.before + i.name + i.after),
    ).toEqual(['e shows how to use it.']);
  });

  it('shows no empty group and says when nothing is written', () => {
    show({ ins: [], outs: [link('p', 'callsRepository', 'a')] });
    expect(screen.queryByText('Looks things up in')).toBeNull();
    expect(screen.queryByText('Examples')).toBeNull();
  });

  it('says nothing is written down', () => {
    show({ ins: [], outs: [] });
    expect(within(fits()).getByText('Nothing written down yet.')).toBeVisible();
  });

  it('has three labelled columns, whether it is here in the third, above its actions', () => {
    show({ ins: [], outs: [] }, vi.fn(), { actions: <p>the actions</p> });
    const about = screen.getByRole('group', { name: 'About it' });
    expect(within(about).getByText('What we do')).toBeVisible();
    expect(within(about).getByText('Main branch')).toBeVisible();
    expect(within(about).queryByText('Here')).toBeNull();
    expect(
      within(about).getByRole('button', { name: 'Open its page' }),
    ).toBeVisible();
    const here = screen.getByRole('group', { name: 'On this computer' });
    expect(
      within(here).getByRole('heading', { name: 'On this computer' }),
    ).toBeVisible();
    expect(here.textContent).toBe(
      'On this computerOn this computerthe actions',
    );
    expect(fits()).toBeVisible();
  });

  it('keeps the third column with its heading when there is nothing to do there', () => {
    show({ ins: [], outs: [] }, vi.fn(), {
      part: viewRepo({
        name: 'p',
        path: P,
        facts: repoFacts(),
        here: 'not-here',
      }),
    });
    const here = screen.getByRole('group', { name: 'On this computer' });
    expect(within(here).getByText('Not on this computer')).toBeVisible();
  });

  it('a page that does not fit its form: says what is wrong, that how it fits is not known, and opens the page', async () => {
    const onOpenOwnPage = vi.fn();
    show({ ins: [], outs: [] }, vi.fn(), {
      part: viewRepo({
        name: 'p',
        path: P,
        state: 'broken',
        facts: null,
        problems: [{ field: 'address', message: 'The address is missing.' }],
      }),
      onOpenOwnPage,
    });
    expect(screen.getByText('The address is missing.')).toBeVisible();
    expect(screen.queryByText('What we do')).toBeNull();
    expect(
      within(fits()).getByText(
        'Its page does not fit its form, so how it fits is not known.',
      ),
    ).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Open its page' }),
    );
    expect(onOpenOwnPage).toHaveBeenCalled();
  });

  it('a part related both ways says it under Needs and under Others that use it', () => {
    show({
      outs: [link('p', 'callsRepository', 'a')],
      ins: [link('a', 'dependsOnRepository', 'p')],
    });
    const f = within(fits());
    expect(
      within(f.getByRole('group', { name: 'Needs to work' })).getByRole(
        'listitem',
      ).textContent,
    ).toBe('Gets its data from a');
    expect(
      within(f.getByRole('group', { name: 'Others that use it' })).getByRole(
        'listitem',
      ).textContent,
    ).toBe('a cannot work without it.');
  });
});
