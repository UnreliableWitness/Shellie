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
    expect(items('Examples')).toEqual(['It and e show how to use each other.']);
    await userEvent.click(f.getByRole('button', { name: 'e' }));
    expect(onPick).toHaveBeenCalledWith(p('e'));
  });

  it('says each example one way', () => {
    expect(
      fitGroups(
        { ins: [], outs: [link('p', 'showsHowToUseRepository', 'e')] },
        name,
      )
        .find((g) => g.title === 'Examples')
        ?.items.map((i) => i.before + i.name + i.after),
    ).toEqual(['Shows how to use e.']);
    expect(
      fitGroups(
        { outs: [], ins: [link('e', 'showsHowToUseRepository', 'p')] },
        name,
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

  it('has three labelled columns', () => {
    show({ ins: [], outs: [] }, vi.fn(), { actions: <p>the actions</p> });
    const about = screen.getByRole('group', { name: 'About it' });
    expect(within(about).getByText('What we do')).toBeVisible();
    expect(
      within(about).getByRole('button', { name: 'Open its page' }),
    ).toBeVisible();
    const here = screen.getByRole('group', { name: 'On this computer' });
    expect(within(here).getByText('the actions')).toBeVisible();
    expect(fits()).toBeVisible();
  });
});
