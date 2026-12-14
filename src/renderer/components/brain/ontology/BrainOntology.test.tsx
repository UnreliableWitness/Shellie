import type { ComponentProps } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { OntologyMap } from '../../../../shared/brainOntologyMap';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { sample } from '../../../test-helpers/ontologySample';
import { BrainOntology } from './BrainOntology';
import { useOntologyMap } from './useOntologyMap';

function setup(
  map: OntologyMap | null = sample(),
  over: Partial<ComponentProps<typeof BrainOntology>> = {},
) {
  installFakeApi({});
  const props = {
    templatesVersion: 18,
    map,
    failed: false,
    onRetry: vi.fn(),
    onOpenPage: vi.fn(),
    onUpdateSkills: vi.fn(),
    ...over,
  };
  render(<BrainOntology {...props} />);
  return props;
}

const card = (name: string) =>
  screen
    .getAllByRole('button')
    .find(
      (b) =>
        b.classList.contains('brain-system-card') &&
        b.querySelector('b')?.textContent === name,
    )!;
const details = () => screen.getByRole('region', { name: 'Details' });
const heading = () => screen.getByRole('heading', { level: 2 });

describe('BrainOntology', () => {
  it('draws a card per kind and names the hidden core kinds in the first frame', () => {
    setup();
    expect(card('decision')).toHaveTextContent('8 pages');
    expect(card('mapping')).toHaveTextContent('23 on 3 pages');
    expect(card('mapping')).toHaveTextContent('3 missing');
    expect(
      screen.getByText(
        'PAGES · CORE, IN EVERY BRAIN · LESSON, GLOSSARY AND DIGEST NOT SHOWN',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('THIS BRAIN’S OWN · ERP-SYNC')).toBeInTheDocument();
    expect(heading()).toHaveTextContent('Ontology');
  });

  it('shows one button per question, and the answer of the one chosen', async () => {
    setup();
    const row = screen.getByRole('group', { name: 'This brain answers' });
    const buttons = within(row).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual([
      'Which mappings have no decision?',
      'Which fields does nothing map?',
      'Which risks have no owner?',
    ]);
    await userEvent.click(buttons[0]);
    expect(buttons[0]).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/^15 of 23 /)).toBeInTheDocument();
    expect(card('risk')).toHaveClass('is-faded');
    expect(card('mapping')).not.toHaveClass('is-faded');
    // A second click lets it go.
    await userEvent.click(buttons[0]);
    expect(screen.queryByText(/^15 of 23 /)).not.toBeInTheDocument();
    expect(card('risk')).not.toHaveClass('is-faded');
  });

  it('the details bar says what a kind is, its module file, its relations and what is missing', async () => {
    setup();
    await userEvent.click(card('decision'));
    expect(card('decision')).toHaveAttribute('aria-pressed', 'true');
    const d = details();
    expect(d).toHaveTextContent('decision');
    expect(d).toHaveTextContent('a kind of page · core');
    expect(d).toHaveTextContent('ontology/core.yaml');
    expect(d).toHaveTextContent('decided in meeting');
    expect(d).toHaveTextContent('about component');
    expect(d).toHaveTextContent('question answered by this');
    expect(d).toHaveTextContent('Everything of this kind fits.');

    await userEvent.click(card('mapping'));
    expect(details()).toHaveTextContent('ontology/erp-sync.yaml');
    expect(details()).toHaveTextContent(
      'a kind of fact inside a page · this brain’s own',
    );
    const missing = within(details()).getByText(/^Missing: /);
    expect(missing).toHaveTextContent(
      'Missing: 3 point at a field that does not exist',
    );
    expect(missing).toHaveClass('is-missing');
  });

  it('a kind without a description starts its facts with its relations, not a separator', async () => {
    const m = sample();
    m.kinds.find((k) => k.name === 'decision')!.description = '';
    setup(m);
    await userEvent.click(card('decision'));
    const facts = details().querySelector('.brain-system-strip-facts');
    expect(facts?.textContent).toMatch(
      /^decided in meeting {2}· {2}about component/,
    );
  });

  it('a second click on a selected kind goes inside; the trail and Back one level return', async () => {
    setup();
    await userEvent.click(card('decision'));
    await userEvent.click(card('decision'));
    expect(heading()).toHaveTextContent('decision');
    const trail = screen.getByRole('navigation', { name: 'Where you are' });
    expect(
      within(trail).getByRole('button', { name: 'Ontology' }),
    ).toBeInTheDocument();
    expect(trail).toHaveTextContent('Ontology›');
    expect(screen.getByText('DECISION · 8 PAGES')).toBeInTheDocument();
    expect(card('AX is master')).toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: 'This brain answers' }),
    ).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Back one level' }),
    );
    expect(heading()).toHaveTextContent('Ontology');
    expect(card('decision')).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(
      within(details()).getByRole('button', { name: 'Look inside' }),
    );
    await userEvent.click(
      within(
        screen.getByRole('navigation', { name: 'Where you are' }),
      ).getByRole('button', { name: 'Ontology' }),
    );
    expect(heading()).toHaveTextContent('Ontology');
  });

  it('a page card inside a kind opens in the brain', async () => {
    const props = setup();
    await userEvent.click(card('mapping'));
    await userEvent.click(card('mapping'));
    await userEvent.click(card('Tessera'));
    const d = details();
    expect(d).toHaveTextContent('wiki/tessera.md');
    expect(within(d).getByText(/^Missing: /)).toHaveTextContent(
      'Missing: 2 of them do not meet a rule',
    );
    await userEvent.click(
      within(d).getByRole('button', { name: 'Open in the brain' }),
    );
    expect(props.onOpenPage).toHaveBeenCalledWith('wiki/tessera.md');
  });

  it('Escape goes one level back', async () => {
    setup();
    await userEvent.click(card('decision'));
    await userEvent.click(card('decision'));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(heading()).toHaveTextContent('Ontology'));
  });

  it('a brain below templates 18 gets the way to update its skills instead of a map', async () => {
    const props = setup(sample(), { templatesVersion: 17 });
    expect(
      screen.getByText('Update skills to get the ontology'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/PAGES · CORE/)).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Update skills' }),
    );
    expect(props.onUpdateSkills).toHaveBeenCalled();
  });

  it('says while the map loads', async () => {
    setup(null);
    expect(await screen.findByText('Reading…')).toBeInTheDocument();
    expect(screen.queryByText(/PAGES · CORE/)).not.toBeInTheDocument();
    expect(
      screen.queryByText('The Ontology map could not be read.'),
    ).not.toBeInTheDocument();
  });

  it('says when the map could not be read', () => {
    setup(null, { failed: true });
    expect(
      screen.getByText('The Ontology map could not be read.'),
    ).toBeInTheDocument();
  });
});

describe('useOntologyMap', () => {
  function Probe({ on = true }: { on?: boolean }) {
    const { map, failed } = useOntologyMap('b1', on);
    return (
      <span>
        {failed ? 'failed' : map ? `${map.kinds.length} kinds` : 'none'}
      </span>
    );
  }

  it('asks brain:ontology:map for the brain', async () => {
    const fake = installFakeApi({ 'brain:ontology:map': () => sample() });
    render(<Probe />);
    expect(await screen.findByText('13 kinds')).toBeInTheDocument();
    expect(
      fake.calls.filter((c) => c.channel === 'brain:ontology:map'),
    ).toEqual([{ channel: 'brain:ontology:map', args: ['b1'] }]);
  });

  it('asks nothing while it is off', async () => {
    const fake = installFakeApi({ 'brain:ontology:map': () => sample() });
    render(<Probe on={false} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(
      fake.calls.filter((c) => c.channel === 'brain:ontology:map'),
    ).toEqual([]);
  });
});
