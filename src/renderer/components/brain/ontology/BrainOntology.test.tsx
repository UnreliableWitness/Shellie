import type { ComponentProps } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { BrainJob } from '../../../../shared/brain';
import type { OntologyMap } from '../../../../shared/brainOntologyMap';
import { brainJob } from '../../../test-helpers/brainFixture';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { sample } from '../../../test-helpers/ontologySample';
import {
  answerWords,
  BrainOntology,
  ONTOLOGY_HELP,
  scrollToShow,
} from './BrainOntology';
import { useOntologyMap } from './useOntologyMap';

function setup(
  map: OntologyMap | null = sample(),
  over: Partial<ComponentProps<typeof BrainOntology>> = {},
  handlers: FakeHandlers = {},
) {
  const fake = installFakeApi(handlers);
  const props = {
    brainId: 'b1',
    jobs: [] as BrainJob[],
    onChanged: vi.fn(),
    templatesVersion: 18,
    map,
    failed: false,
    onRetry: vi.fn(),
    onOpenPage: vi.fn(),
    onUpdateSkills: vi.fn(),
    ...over,
  };
  render(<BrainOntology {...props} />);
  return { ...props, fake };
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
        'Pages · core, in every brain · lesson, glossary and digest not shown',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('This brain’s own · erp-sync')).toBeInTheDocument();
    expect(heading()).toHaveTextContent('Ontology');
  });

  it('the questions row stands in the map’s scroll area above the canvas, so it can wrap to the width the map shows', () => {
    // At 960 × 600 the row on the canvas was wider than the map: the third question and the answer were cut off.
    setup();
    const row = screen
      .getByRole('group', { name: 'This brain answers' })
      .closest('.brain-ontology-questions')!;
    expect(row.parentElement).toHaveClass('brain-system-map');
    expect(row.closest('.brain-system-canvas')).toBeNull();
    expect(row.nextElementSibling).toHaveClass('brain-system-canvas');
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
    expect(
      screen.getByText('15 of 23 mapping items have no decidedBy'),
    ).toBeInTheDocument();
    expect(card('risk')).toHaveClass('is-faded');
    expect(card('mapping')).not.toHaveClass('is-faded');
    // A second click lets it go.
    await userEvent.click(buttons[0]);
    expect(
      screen.queryByText('15 of 23 mapping items have no decidedBy'),
    ).not.toBeInTheDocument();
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
    expect(screen.getByText('decision · 8 pages')).toBeInTheDocument();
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
    expect(screen.queryByText(/Pages · core/)).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Update skills' }),
    );
    expect(props.onUpdateSkills).toHaveBeenCalled();
  });

  it('says while the map loads', async () => {
    setup(null);
    expect(await screen.findByText('Reading…')).toBeInTheDocument();
    expect(screen.queryByText(/Pages · core/)).not.toBeInTheDocument();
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

/** The mock's proposal (Proposal.dc.html): the sample's own kinds proposed, not written yet, with what Shellie found. */
function proposal(): OntologyMap {
  const m = sample();
  const found: Record<string, string[]> = {
    gap: [
      'Tessera has no credit limit',
      'No canonical field for the SAP sales area',
    ],
    mapping: [
      'customerId to KLIENT.EXT_REF',
      'vatNumber to DFKKBPTAXNUM-TAXNUM',
    ],
    field: ['CustTable.AccountNum', 'customerId', 'KLIENT.EXT_REF'],
  };
  for (const k of m.kinds)
    if (k.own) {
      k.module = 'proposal';
      k.proposed = true;
      k.missing = 0;
      k.issues = [];
      k.inside = [];
      k.examples = found[k.name].map((text) => ({ page: 'wiki/x.md', text }));
    }
  m.lines = m.lines.map((l) =>
    ['gap', 'mapping', 'field'].includes(l.from) ? { ...l, proposed: true } : l,
  );
  m.questions = [];
  m.proposal = {
    id: 'p1',
    at: '2026-12-14T09:00:00.000Z',
    pagesRead: 21,
  };
  return m;
}
const accept = () =>
  screen.getByRole('button', { name: /^Accept/ }) as HTMLButtonElement;
const choice = (name: string) =>
  within(details()).getByRole('button', { name });

describe('BrainOntology, a proposal', () => {
  it('says what Shellie read and proposes in place of the questions row, its kinds dashed in a dashed frame', () => {
    setup(proposal());
    expect(
      screen.getByText(
        'Shellie read 21 pages and proposes 3 kinds of its own for this brain.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Nothing changes until you accept.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: 'This brain answers' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Proposed for this brain')).toBeInTheDocument();
    expect(card('mapping')).toHaveTextContent('about 23 found');
    expect(card('mapping')).toHaveClass('is-dashed');
    expect(card('decision')).not.toHaveClass('is-dashed');
    expect(screen.getByText('a proposal is waiting')).toBeInTheDocument();
    expect(screen.getByText('dashed card: proposed')).toBeInTheDocument();
    expect(
      screen.queryByText('icon colour: pages, facts, this brain’s own'),
    ).not.toBeInTheDocument();
  });

  it('a proposal that arrives while the tab is open replaces the selection with its first candidate', async () => {
    // In the app `decision` stayed selected when the proposal came: the details bar showed no Keep or Drop.
    const props = {
      brainId: 'b1',
      jobs: [] as BrainJob[],
      onChanged: vi.fn(),
      templatesVersion: 18,
      failed: false,
      onRetry: vi.fn(),
      onOpenPage: vi.fn(),
      onUpdateSkills: vi.fn(),
    };
    installFakeApi({});
    const core = sample();
    core.kinds = core.kinds.filter((k) => !k.own);
    core.lines = [];
    core.questions = [];
    const { rerender } = render(<BrainOntology {...props} map={core} />);
    await userEvent.click(card('decision'));
    expect(card('decision')).toHaveAttribute('aria-pressed', 'true');
    const m = proposal();
    rerender(<BrainOntology {...props} map={m} />);
    const first = m.kinds.find((k) => k.proposed)!.name;
    expect(card(first)).toHaveAttribute('aria-pressed', 'true');
    expect(card('decision')).toHaveAttribute('aria-pressed', 'false');
    expect(details()).toHaveTextContent('Shellie found:');
    expect(choice('Keep')).toBeInTheDocument();
    expect(choice('Drop')).toBeInTheDocument();
  });

  it('the details bar shows what Shellie found with Keep and Drop; Same as only with a kind it looks like', async () => {
    const m = proposal();
    m.kinds.find((k) => k.name === 'field')!.sameAs = 'request';
    setup(m);
    await userEvent.click(card('mapping'));
    expect(details()).toHaveTextContent(
      'Shellie found: "customerId to KLIENT.EXT_REF" · "vatNumber to DFKKBPTAXNUM-TAXNUM"',
    );
    expect(details()).toHaveTextContent('proposed, not written yet');
    expect(choice('Keep')).toHaveAttribute('aria-pressed', 'true');
    expect(choice('Drop')).toHaveAttribute('aria-pressed', 'false');
    expect(
      within(details()).queryByRole('button', { name: /^Same as/ }),
    ).not.toBeInTheDocument();
    // A candidate that looks like a kind already there starts as the same.
    await userEvent.click(card('field'));
    expect(choice('Same as request')).toHaveAttribute('aria-pressed', 'true');
    expect(card('field')).toHaveTextContent('same as request');
    expect(accept()).toHaveTextContent('Accept 2');
  });

  it('Drop fades the card and counts one less on Accept; Accept is disabled at none', async () => {
    setup(proposal());
    expect(accept()).toHaveTextContent('Accept 3');
    await userEvent.click(card('gap'));
    await userEvent.click(choice('Drop'));
    expect(card('gap')).toHaveClass('is-faded');
    expect(card('gap')).toHaveTextContent('dropped');
    expect(accept()).toHaveTextContent('Accept 2');
    for (const name of ['mapping', 'field']) {
      await userEvent.click(card(name));
      await userEvent.click(choice('Drop'));
    }
    expect(accept()).toHaveTextContent('Accept 0');
    expect(accept()).toBeDisabled();
    await userEvent.click(choice('Keep'));
    expect(accept()).toBeEnabled();
  });

  it.each(['queued', 'running', 'paused'] as const)(
    'while a new proposal is %s, the waiting one stays on the map with its review locked',
    (status) => {
      setup(proposal(), {
        jobs: [brainJob({ kind: 'ontology', status, target: 'propose' })],
      });
      expect(card('mapping')).toHaveClass('is-dashed');
      expect(
        screen.getByText(/^Shellie read 21 pages and proposes/),
      ).toBeInTheDocument();
      expect(accept()).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Dismiss' })).toBeDisabled();
      expect(choice('Keep')).toBeDisabled();
      expect(choice('Drop')).toBeDisabled();
      expect(
        screen.getByRole('button', { name: 'Propose again' }),
      ).toBeDisabled();
      expect(
        screen
          .getAllByRole('status')
          .some((s) => /Reading the pages/.test(s.textContent ?? '')),
      ).toBe(true);
    },
  );

  it('Keep and Drop are reached by keyboard', async () => {
    setup(proposal());
    await userEvent.click(card('gap'));
    choice('Keep').focus();
    await userEvent.tab();
    expect(choice('Drop')).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(choice('Drop')).toHaveAttribute('aria-pressed', 'true');
  });

  it('Accept sends the choices, says what was left out, reads the map again and puts the focus on the heading', async () => {
    const m = proposal();
    m.kinds.find((k) => k.name === 'field')!.sameAs = 'request';
    const p = setup(
      m,
      {},
      {
        'brain:ontology:accept': () => ({
          skipped: [{ name: 'gap', reason: 'a kind of that name exists' }],
        }),
      },
    );
    await userEvent.click(card('mapping'));
    await userEvent.click(choice('Drop'));
    await userEvent.click(accept());
    expect(
      p.fake.calls.filter((c) => c.channel === 'brain:ontology:accept'),
    ).toEqual([
      {
        channel: 'brain:ontology:accept',
        args: ['b1', { gap: 'keep', mapping: 'drop', field: 'same' }, 'p1'],
      },
    ]);
    expect(
      await screen.findByText('Left out: gap (a kind of that name exists)'),
    ).toBeInTheDocument();
    expect(p.onChanged).toHaveBeenCalled();
    expect(heading()).toHaveFocus();
    expect(
      screen
        .getByText('Left out: gap (a kind of that name exists)')
        .closest('[role="status"]'),
    ).not.toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.queryByText(/^Left out:/)).not.toBeInTheDocument();
    expect(heading()).toHaveFocus();
  });

  it('Accept and Dismiss stay locked once done until the map no longer has that proposal', async () => {
    const m = proposal();
    let accepted = 0;
    installFakeApi({
      'brain:ontology:accept': () => {
        accepted++;
        return { skipped: [{ name: 'gap', reason: 'it exists' }] };
      },
    });
    const props = {
      brainId: 'b1',
      jobs: [] as BrainJob[],
      onChanged: vi.fn(),
      templatesVersion: 18,
      failed: false,
      onRetry: vi.fn(),
      onOpenPage: vi.fn(),
      onUpdateSkills: vi.fn(),
    };
    const { rerender } = render(<BrainOntology {...props} map={m} />);
    await userEvent.click(accept());
    await screen.findByText('Left out: gap (it exists)');
    expect(accept()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeDisabled();
    await userEvent.click(accept());
    expect(accepted).toBe(1);
    expect(screen.getByText('Left out: gap (it exists)')).toBeInTheDocument();
    // A new proposal arrives: its buttons work again.
    rerender(
      <BrainOntology
        {...props}
        map={{
          ...m,
          proposal: {
            id: 'p2',
            at: '2026-12-15T09:00:00.000Z',
            pagesRead: 30,
          },
        }}
      />,
    );
    expect(accept()).toBeEnabled();
  });

  it('a proposal that changed under the person is refused in place and the map is read again', async () => {
    const p = setup(
      proposal(),
      {},
      {
        'brain:ontology:accept': () => {
          throw new Error(
            'The proposal changed. Look at it again before you accept.',
          );
        },
      },
    );
    await userEvent.click(accept());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The proposal changed. Look at it again before you accept.',
    );
    expect(p.onChanged).toHaveBeenCalled();
    expect(accept()).toBeEnabled();
  });

  it('a refused Accept says why in place, never as a dialog', async () => {
    setup(
      proposal(),
      {},
      {
        'brain:ontology:accept': () => {
          throw new Error('Nothing you kept can be added.');
        },
      },
    );
    await userEvent.click(accept());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Nothing you kept can be added.',
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Dismiss removes the proposal', async () => {
    const p = setup(
      proposal(),
      {},
      {
        'brain:ontology:dismiss': () => undefined,
      },
    );
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(
      p.fake.calls.filter((c) => c.channel === 'brain:ontology:dismiss'),
    ).toEqual([{ channel: 'brain:ontology:dismiss', args: ['b1'] }]);
    await waitFor(() => expect(p.onChanged).toHaveBeenCalled());
  });

  it('Propose again asks with the questions, one per line', async () => {
    const p = setup(
      proposal(),
      {},
      {
        'brain:ontology:proposeAgain': () => undefined,
      },
    );
    const open = screen.getByRole('button', { name: 'Propose again' });
    await userEvent.click(open);
    expect(open).toHaveAttribute('aria-expanded', 'true');
    const box = screen.getByRole('textbox', {
      name: 'Questions this brain should answer',
    });
    await userEvent.type(
      box,
      'Which mappings have no decision?{Enter}{Enter}Which fields does nothing map?',
    );
    const form = screen.getByRole('form', { name: 'Propose again' });
    await userEvent.click(
      within(form).getByRole('button', { name: 'Propose again' }),
    );
    expect(
      p.fake.calls.filter((c) => c.channel === 'brain:ontology:proposeAgain'),
    ).toEqual([
      {
        channel: 'brain:ontology:proposeAgain',
        args: [
          'b1',
          [
            'Which mappings have no decision?',
            'Which fields does nothing map?',
          ],
        ],
      },
    ]);
    await waitFor(() => expect(p.onChanged).toHaveBeenCalled());
    expect(
      screen.queryByRole('form', { name: 'Propose again' }),
    ).not.toBeInTheDocument();
  });

  it('the questions editor keeps 5 lines of 200 characters and refuses a backtick or @ with a reason', async () => {
    setup(sample(), {}, {});
    await userEvent.click(
      screen.getByRole('button', { name: 'Propose again' }),
    );
    const box = screen.getByRole('textbox', {
      name: 'Questions this brain should answer',
    }) as HTMLTextAreaElement;
    // The module's questions are there to start from.
    expect(box.value.split('\n')).toEqual([
      'Which mappings have no decision?',
      'Which fields does nothing map?',
      'Which risks have no owner?',
    ]);
    await userEvent.clear(box);
    await userEvent.type(
      box,
      `${'x'.repeat(210)}{Enter}{Enter}b{Enter}  {Enter}c{Enter}d{Enter}e{Enter}f`,
    );
    // Blank lines cost nothing; a sixth question is cut.
    const lines = box.value.split('\n');
    expect(lines.filter((l) => l.trim())).toEqual([
      'x'.repeat(200),
      'b',
      'c',
      'd',
      'e',
    ]);
    expect(lines.slice(0, 4)).toEqual(['x'.repeat(200), '', 'b', '  ']);
    await userEvent.clear(box);
    await userEvent.type(box, 'Which `field` is it?');
    expect(box).toHaveAttribute('aria-invalid', 'true');
    await userEvent.clear(box);
    await userEvent.type(box, 'Who owns @this?');
    const form = screen.getByRole('form', { name: 'Propose again' });
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(form).toHaveTextContent(
      'Line 1 has a backtick or @, which Shellie cannot pass on.',
    );
    expect(
      within(form).getByRole('button', { name: 'Propose again' }),
    ).toBeDisabled();
  });

  it('a refused Propose again (the brain is kept elsewhere) says so in the editor', async () => {
    setup(
      proposal(),
      {},
      {
        'brain:ontology:proposeAgain': () => {
          throw new Error(
            "Ann's Shellie keeps this brain and proposes its ontology; ask there.",
          );
        },
      },
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Propose again' }),
    );
    const form = screen.getByRole('form', { name: 'Propose again' });
    await userEvent.click(
      within(form).getByRole('button', { name: 'Propose again' }),
    );
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      "Ann's Shellie keeps this brain and proposes its ontology; ask there.",
    );
  });

  it('a proposal that cannot be used says why, with Propose again and no review', async () => {
    const m = sample();
    m.proposalInvalid = 'The proposal Shellie wrote could not be read.';
    setup(m);
    expect(
      screen.getByText('The proposal Shellie wrote could not be read.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^Accept/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'Propose again' }),
    ).toHaveLength(1);
  });

  it('after Shellie gave up proposing by itself, says so in place, beside Propose again', () => {
    const m = sample();
    m.proposeGaveUp = true;
    setup(m);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Shellie could not propose an ontology. Propose again when you want it to try.',
    );
    expect(
      screen.getByRole('button', { name: 'Propose again' }),
    ).toBeInTheDocument();
  });

  it('says nothing of giving up while a proposal is being made', () => {
    const m = sample();
    m.proposeGaveUp = true;
    setup(m, {
      jobs: [
        brainJob({ kind: 'ontology', status: 'running', target: 'propose' }),
      ],
    });
    expect(
      screen.queryByText(/Shellie could not propose an ontology/),
    ).not.toBeInTheDocument();
  });

  it('while a proposal is made, the busy bar says Shellie reads the pages', () => {
    setup(sample(), {
      jobs: [
        brainJob({ kind: 'ontology', status: 'running', target: 'propose' }),
      ],
    });
    expect(screen.getByRole('status')).toHaveTextContent('Reading the pages…');
  });

  it('a proposal queued but not started yet shows as busy as well', () => {
    setup(sample(), {
      jobs: [
        brainJob({ kind: 'ontology', status: 'queued', target: 'propose' }),
      ],
    });
    expect(screen.getByRole('status')).toHaveTextContent('Reading the pages…');
  });

  it('a tagging batch queued here shows the tagging line, and no Continue', () => {
    const m = sample();
    m.backfill = {
      running: false,
      waitingUntil: null,
      offered: 30,
      total: 120,
      unsure: [],
    };
    setup(m, {
      jobs: [brainJob({ kind: 'ontology', status: 'queued', target: 'apply' })],
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Tagging pages, 30 of 120',
    );
    expect(
      screen.queryByRole('button', { name: 'Continue' }),
    ).not.toBeInTheDocument();
  });

  it('a batch paused at the daily token cap says so, not busy', () => {
    // In the app the proposal alone used the day's 500,000 tokens: the first batch waited while the bar moved on.
    const m = sample();
    m.backfill = {
      running: true,
      waitingUntil: null,
      offered: 0,
      total: 21,
      unsure: [],
    };
    setup(m, {
      jobs: [brainJob({ kind: 'ontology', status: 'paused', target: 'apply' })],
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Tagging pages, 0 of 21 · paused: this brain reached its daily token cap',
    );
    expect(document.querySelector('.brain-share-bar.is-busy')).toBeNull();
  });

  it('a proposal paused at the daily token cap says so', () => {
    setup(sample(), {
      jobs: [
        brainJob({ kind: 'ontology', status: 'paused', target: 'propose' }),
      ],
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Reading the pages · paused: this brain reached its daily token cap',
    );
  });

  it('a refused Continue is said even when the line is gone after the map is read again', async () => {
    const m = sample();
    m.backfill = {
      running: false,
      waitingUntil: null,
      offered: 30,
      total: 120,
      unsure: [],
    };
    installFakeApi({
      'brain:ontology:continue': () => {
        throw new Error(
          'Shellie is working on the ontology; try again when that is done.',
        );
      },
    });
    const props = {
      brainId: 'b1',
      jobs: [] as BrainJob[],
      onChanged: vi.fn(),
      templatesVersion: 18,
      failed: false,
      onRetry: vi.fn(),
      onOpenPage: vi.fn(),
      onUpdateSkills: vi.fn(),
    };
    const { rerender } = render(<BrainOntology {...props} map={m} />);
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('alert');
    rerender(
      <BrainOntology
        {...props}
        map={{ ...m, backfill: { ...m.backfill!, running: true } }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Shellie is working on the ontology',
    );
  });

  it('while the pages are tagged, the busy bar counts them and there is nothing to continue', () => {
    const m = sample();
    m.backfill = {
      running: true,
      waitingUntil: null,
      offered: 30,
      total: 120,
      unsure: [],
    };
    setup(m);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Tagging pages, 30 of 120',
    );
    expect(
      screen.queryByRole('button', { name: 'Continue' }),
    ).not.toBeInTheDocument();
  });

  describe('after a failed batch, during the day’s wait', () => {
    const waiting = (over: Partial<OntologyMap> = {}) => {
      const m = sample();
      m.backfill = {
        running: false,
        waitingUntil: '2026-12-16T08:00:00.000Z',
        offered: 30,
        total: 120,
        unsure: [],
      };
      return { ...m, ...over };
    };

    it('says tagging stopped, still, with Continue, which asks for the next batch', async () => {
      const p = setup(
        waiting(),
        {},
        { 'brain:ontology:continue': () => undefined },
      );
      expect(screen.getByRole('status')).toHaveTextContent(
        'Tagging stopped after a problem. Shellie tries again tomorrow.',
      );
      expect(document.querySelector('.brain-share-bar.is-busy')).toBeNull();
      expect(
        screen.queryByText(/pages are not tagged yet/),
      ).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
      expect(
        p.fake.calls.filter((c) => c.channel === 'brain:ontology:continue'),
      ).toHaveLength(1);
    });

    it('on a member’s machine names whose Shellie keeps the brain, and offers no Continue', () => {
      setup(waiting({ keptHere: false, keeper: 'Ann' }));
      expect(screen.getByRole('status')).toHaveTextContent(
        'Tagging stopped after a problem. Ann’s Shellie keeps this brain and tries again tomorrow.',
      );
      expect(
        screen.queryByRole('button', { name: 'Continue' }),
      ).not.toBeInTheDocument();
    });

    it('on a member’s machine with the keeper unknown says the Shellie that keeps it', () => {
      setup(waiting({ keptHere: false, keeper: null }));
      expect(screen.getByRole('status')).toHaveTextContent(
        'Tagging stopped after a problem. The Shellie that keeps this brain tries again tomorrow.',
      );
    });
  });

  it('a back-fill that stopped says how many pages wait, and Continue picks it up', async () => {
    const m = sample();
    m.backfill = {
      running: false,
      waitingUntil: null,
      offered: 30,
      total: 120,
      unsure: [],
    };
    const p = setup(m, {}, { 'brain:ontology:continue': () => undefined });
    expect(
      screen.getByText('90 pages are not tagged yet.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      p.fake.calls.filter((c) => c.channel === 'brain:ontology:continue'),
    ).toEqual([{ channel: 'brain:ontology:continue', args: ['b1'] }]);
    await waitFor(() => expect(p.onChanged).toHaveBeenCalled());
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

describe('answerWords', () => {
  const m = sample();
  const q = (over: Partial<OntologyMap['questions'][number]>) => ({
    ...m.questions[0],
    ...over,
  });
  it('says what the figure counts, from the question’s rule', () => {
    expect(answerWords(m, q({}))).toBe(
      '15 of 23 mapping items have no decidedBy',
    );
    expect(answerWords(m, m.questions[1])).toBe(
      '9 of 58 field items have none',
    );
    expect(
      answerWords(m, q({ kinds: ['decision'], total: 8, failing: 6 })),
    ).toBe('6 of 8 decision pages have no decidedBy');
  });
  it('agrees in number', () => {
    expect(answerWords(m, q({ failing: 1 }))).toBe(
      '1 of 23 mapping items has no decidedBy',
    );
    expect(answerWords(m, q({ total: 1, failing: 1 }))).toBe(
      '1 of 1 mapping item has no decidedBy',
    );
  });
  it('with none failing says all have one; with none at all, none yet', () => {
    expect(answerWords(m, q({ total: 5, failing: 0 }))).toBe(
      'All 5 mapping items have one.',
    );
    expect(
      answerWords(m, q({ kinds: ['decision'], total: 1, failing: 0 })),
    ).toBe('The one decision page has one.');
    expect(answerWords(m, q({ total: 0, failing: 0 }))).toBe(
      'No mapping items yet',
    );
  });
});

describe('BrainOntology, plain words and states', () => {
  it('the help tip says what the map shows without file names or front matter', () => {
    expect(ONTOLOGY_HELP).not.toMatch(/module|front matter|yaml|ontology\//i);
    expect(ONTOLOGY_HELP).toContain('no AI runs to draw it');
  });

  it('lets a camel-case kind name wrap between its words', () => {
    const m = sample();
    m.kinds.find((k) => k.name === 'mapping')!.name = 'fieldMapping';
    setup(m);
    expect(screen.getByText('fieldMapping').innerHTML).toBe(
      'field<wbr>Mapping',
    );
  });

  it('frame labels are words, put in capitals by the style only', () => {
    setup();
    const label = screen.getByText('Facts inside pages · core');
    expect(label).toHaveClass('brain-system-frame-label');
    expect(label.closest('.brain-ontology')).not.toBeNull();
  });

  it('a brain whose ontology cannot be read is offered Update skills', async () => {
    const m = sample();
    m.kinds = [];
    const p = setup(m);
    expect(
      screen.getByText('This brain has no ontology Shellie could read.'),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Update skills' }),
    );
    expect(p.onUpdateSkills).toHaveBeenCalled();
  });

  it('before any proposal and with no kinds of its own: Propose an ontology, and when Shellie proposes by itself', () => {
    const m = sample();
    m.kinds = m.kinds.filter((k) => !k.own);
    m.questions = [];
    m.proposedBefore = false;
    setup(m);
    expect(
      screen.getByRole('button', { name: 'Propose an ontology' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Propose again' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Shellie proposes kinds of its own once this brain has 20 pages.',
      ),
    ).toBeInTheDocument();
  });

  it('after a proposal was made, Propose again and no such line', () => {
    const m = sample();
    m.kinds = m.kinds.filter((k) => !k.own);
    m.proposedBefore = true;
    setup(m);
    expect(
      screen.getByRole('button', { name: 'Propose again' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Shellie proposes kinds of its own once/),
    ).not.toBeInTheDocument();
  });

  it('a proposal that cannot be used, on a machine that does not keep the brain, says who can propose again', () => {
    const m = sample();
    m.proposalInvalid =
      'The proposal Shellie wrote cannot be read. Propose again.';
    m.keptHere = false;
    m.keeper = 'Ann';
    setup(m);
    const note = screen.getByRole('status');
    expect(note).toHaveTextContent(
      'The proposal Shellie wrote cannot be read. Ann’s Shellie keeps this brain and can propose again.',
    );
    expect(
      within(note).queryByRole('button', { name: 'Propose again' }),
    ).not.toBeInTheDocument();
  });

  it('a proposal that cannot be used says so as a status', () => {
    const m = sample();
    m.proposalInvalid =
      'The proposal Shellie wrote cannot be read. Propose again.';
    setup(m);
    expect(screen.getByRole('status')).toHaveTextContent(
      'The proposal Shellie wrote cannot be read.',
    );
  });

  it('the not-tagged line is a status, and Continue puts the focus on the heading', async () => {
    const m = sample();
    m.backfill = {
      running: false,
      waitingUntil: null,
      offered: 30,
      total: 120,
      unsure: [],
    };
    setup(m, {}, { 'brain:ontology:continue': () => undefined });
    expect(screen.getByRole('status')).toHaveTextContent(
      '90 pages are not tagged yet.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it('a disabled Accept 0 says why in plain words', async () => {
    setup(proposal());
    for (const name of ['gap', 'mapping', 'field']) {
      await userEvent.click(card(name));
      await userEvent.click(choice('Drop'));
    }
    expect(accept()).toBeDisabled();
    expect(screen.getByText('Keep at least one kind')).toBeInTheDocument();
    await userEvent.click(choice('Keep'));
    expect(
      screen.queryByText('Keep at least one kind'),
    ).not.toBeInTheDocument();
  });

  it('a map read again does not scroll back to the proposed frame once it was brought into view', async () => {
    const props = {
      brainId: 'b1',
      jobs: [] as BrainJob[],
      onChanged: vi.fn(),
      templatesVersion: 18,
      failed: false,
      onRetry: vi.fn(),
      onOpenPage: vi.fn(),
      onUpdateSkills: vi.fn(),
    };
    installFakeApi({});
    const { rerender } = render(<BrainOntology {...props} map={proposal()} />);
    const scroller = document.querySelector<HTMLElement>('.brain-system-map')!;
    const sets: number[] = [];
    let top = 0;
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        sets.push(v);
        top = v;
      },
    });
    Object.defineProperty(scroller, 'clientHeight', {
      configurable: true,
      get: () => 100,
    });
    // The first layout brings the frame in.
    rerender(<BrainOntology {...props} map={proposal()} />);
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    const before = sets.length;
    // The person scrolls away; the map is read again (same proposal).
    top = 0;
    rerender(<BrainOntology {...props} map={proposal()} />);
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    expect(sets.length).toBe(before);
  });
});

describe('scrollToShow', () => {
  it('leaves a box in view alone, brings one below up to its bottom, and a tall one to its top', () => {
    expect(scrollToShow(100, 150, 50, 300)).toBe(50);
    // The proposed frame below a 280px map at 960 × 600: its bottom just in view.
    expect(scrollToShow(560, 150, 0, 280)).toBe(446);
    expect(scrollToShow(560, 400, 0, 280)).toBe(544);
    expect(scrollToShow(0, 100, 300, 280)).toBe(0);
  });
});
