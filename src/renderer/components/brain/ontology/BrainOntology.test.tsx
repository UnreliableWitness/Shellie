import type { ComponentProps } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrainJob } from '../../../../shared/brain';
import type {
  OntologyMap,
  OntologyStatus,
} from '../../../../shared/brainOntologyMap';
import { brainJob } from '../../../test-helpers/brainFixture';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { kind, sample, sampleText } from '../../../test-helpers/ontologySample';
import { BrainOntology } from './BrainOntology';
import { answerWords } from './ontologyInfo';
import { useOntologyMap } from './useOntologyMap';
import { useOntologyStatus } from './useOntologyStatus';

vi.mock('../../../review/loadMonaco', () => ({
  loadMonaco: () => new Promise(() => {}),
}));

function setup(
  map: OntologyMap | null = sample(),
  over: Partial<ComponentProps<typeof BrainOntology>> = {},
  handlers: FakeHandlers = {},
) {
  const fake = installFakeApi({
    'brain:ontology:text': () => sampleText(),
    'brain:ontology:check': () => ({ map: sample(), stopFitting: 0 }),
    'brain:ontology:save': () => undefined,
    'brain:ontology:tag': () => undefined,
    ...handlers,
  });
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
const called = (fake: ReturnType<typeof installFakeApi>, channel: string) =>
  fake.calls.filter((c) => c.channel === channel).map((c) => c.args);
const ownBox = () => screen.findByLabelText('This brain’s own ontology');
const steps = () =>
  screen.getByRole('list', { name: 'How the ontology works' });
const meaning = () =>
  screen.getByRole('region', { name: 'What Shellie makes of it' });
const kinds = () =>
  screen.getByRole('navigation', { name: 'Kinds in this brain' });
/** Types into the own text and lets the 400 ms of quiet pass. */
async function type(text: string) {
  fireEvent.change(await ownBox(), { target: { value: text } });
  await act(() => new Promise((r) => setTimeout(r, 450)));
}
const withProposal = (): OntologyMap => {
  const m = sample();
  m.proposal = { id: 'p1', at: '2026-12-14T10:00:00Z', pagesRead: 22 };
  m.kinds.push(
    kind('vendor', {
      proposed: true,
      module: 'proposal',
      own: true,
      count: 3,
      pages: 2,
      sentences: 'A vendor is a page, in files named vendor-*.',
      examples: [{ page: 'wiki/sap.md', text: 'Vendor: Acme' }],
    }),
    kind('hazard', {
      proposed: true,
      module: 'proposal',
      own: true,
      sameAs: 'risk',
      sentences: 'A hazard is a fact inside any page, in its hazards list.',
    }),
  );
  return m;
};

/** The sample with kinds of its own whose pages were all offered: nothing waits, tagging can be asked for. */
const tagged = (): OntologyMap => ({
  ...sample(),
  backfill: {
    running: false,
    waitingUntil: null,
    offered: 21,
    total: 21,
    unsure: [],
  },
});

afterEach(() => vi.unstubAllGlobals());

describe('BrainOntology', () => {
  it('always shows the three steps with where the brain is, each with its information', async () => {
    setup();
    const s = steps();
    expect(within(s).getByText('1 · Describe')).toBeInTheDocument();
    expect(within(s).getByText('2 · Check')).toBeInTheDocument();
    expect(within(s).getByText('3 · Tag')).toBeInTheDocument();
    // decision-sap-number, tessera and sap have something that does not fit.
    expect(s).toHaveTextContent('3 pages don’t fit');
    for (const label of [
      'Help: what Describe does',
      'Help: what Check does',
      'Help: what Tag does and costs',
    ])
      expect(
        within(s).getByRole('button', { name: label }),
      ).toBeInTheDocument();
    await ownBox();
  });

  it('says all pages fit, the tagging progress, and the wait for the token cap', async () => {
    const fits = sample();
    for (const k of fits.kinds)
      for (const p of k.inside) Object.assign(p, { missing: 0, issues: [] });
    fits.backfill = {
      running: true,
      waitingUntil: null,
      offered: 19,
      total: 21,
      unsure: [],
    };
    setup(fits);
    expect(steps()).toHaveTextContent('All pages fit');
    expect(steps()).toHaveTextContent('19 of 21 pages done');
    await ownBox();
  });

  it('waits for the daily token cap when the tagging job is paused', async () => {
    setup(sample(), {
      jobs: [brainJob({ kind: 'ontology', target: 'apply', status: 'paused' })],
    });
    expect(steps()).toHaveTextContent('Waiting for the daily token cap');
    await ownBox();
  });

  it('lists the kinds once: used ones with tag and count, the rest and the relations folded', async () => {
    setup();
    const nav = kinds();
    const decision = within(nav).getByRole('button', { name: /^decision/ });
    expect(decision).toHaveTextContent('built in');
    expect(decision).toHaveTextContent('8');
    const mapping = within(nav).getByRole('button', { name: /^mapping/ });
    expect(mapping).toHaveTextContent('yours, a fact');
    expect(mapping).toHaveTextContent('3 don’t fit');
    expect(
      within(nav).getByRole('button', { name: /^action/ }),
    ).toHaveTextContent('fact in a page');
    const unused = within(nav).getByText('Built in, not used here yet · 1');
    expect(unused.closest('details')).not.toHaveAttribute('open');
    const relations = within(nav).getByText('Relations · 2');
    expect(relations.closest('details')).not.toHaveAttribute('open');
    expect(relations.closest('details')).toHaveTextContent(
      'A decision is decided in at most one meeting.',
    );
    await ownBox();
  });

  it('choosing a kind shows its text tab and what it means for the pages, each page opening', async () => {
    const { onOpenPage } = setup();
    await ownBox();
    await userEvent.click(
      within(kinds()).getByRole('button', { name: /^decision/ }),
    );
    // A built-in kind: the Built in tab, read only.
    expect(screen.getByRole('tab', { name: /Built in/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByLabelText('The built-in ontology')).toHaveAttribute(
      'readonly',
    );
    const m = meaning();
    expect(m).toHaveTextContent('In this brain now');
    expect(m).toHaveTextContent('8 pages of this kind. All fit.');
    expect(
      within(m).getByRole('button', { name: /AX is master/ }),
    ).toHaveTextContent('fits');
    const bad = within(m).getByRole('button', { name: /SAP customer number/ });
    expect(bad).toHaveTextContent('It has no decided in.');
    await userEvent.click(bad);
    expect(onOpenPage).toHaveBeenCalledWith('wiki/decision-sap-number.md');

    await userEvent.click(
      within(kinds()).getByRole('button', { name: /^mapping/ }),
    );
    expect(
      screen.getByRole('tab', { name: /This brain’s own/ }),
    ).toHaveAttribute('aria-selected', 'true');
    expect(meaning()).toHaveTextContent(
      '23 facts of this kind, in 3 pages. 3 do not fit yet.',
    );
  });

  it('opens on the kind it is given', async () => {
    setup(sample(), { kind: 'decision' });
    expect(meaning()).toHaveTextContent('8 pages of this kind.');
    await ownBox();
  });

  it('checks a draft after a pause, shows its problems and keeps Save off', async () => {
    const { fake } = setup(
      sample(),
      {},
      {
        'brain:ontology:check': () => ({
          problems: [{ line: 2, text: 'It sometimes.', hint: 'Say how many.' }],
        }),
      },
    );
    expect(await ownBox()).toHaveValue(sampleText().own);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await type('A gap is a page.\nIt sometimes.');
    expect(called(fake, 'brain:ontology:check')).toEqual([
      ['b1', 'A gap is a page.\nIt sometimes.', false],
    ]);
    expect(
      screen.getByRole('button', { name: 'Line 2: Say how many.' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('shows the draft’s result before saving, and saves', async () => {
    const after = sample();
    after.kinds.find((k) => k.name === 'mapping')!.count = 99;
    const { fake, onChanged } = setup(
      sample(),
      {},
      {
        'brain:ontology:check': () => ({ map: after, stopFitting: 0 }),
      },
    );
    await ownBox();
    await userEvent.click(
      within(kinds()).getByRole('button', { name: /^mapping/ }),
    );
    await type('A mapping is a page.');
    expect(meaning()).toHaveTextContent('As it would be after saving');
    expect(meaning()).toHaveTextContent('99 facts of this kind');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(called(fake, 'brain:ontology:save')).toEqual([
        ['b1', 'A mapping is a page.', false, 2],
      ]),
    );
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });

  it('asks first when pages will stop fitting, and says a refusal', async () => {
    const { fake } = setup(
      sample(),
      {},
      {
        'brain:ontology:check': () => ({ map: sample(), stopFitting: 3 }),
        'brain:ontology:save': () => {
          throw new Error('Nothing changed.');
        },
      },
    );
    await type('A mapping is a page.');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      screen.getByText('3 pages will stop fitting. Save anyway?'),
    ).toBeInTheDocument();
    expect(called(fake, 'brain:ontology:save')).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByText('3 pages will stop fitting. Save anyway?'),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save anyway' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Nothing changed.',
    );
  });

  it('offers tagging of the pages that do not fit, or all, where this computer keeps the brain', async () => {
    const { fake } = setup(tagged());
    await ownBox();
    await userEvent.click(
      within(steps()).getByRole('button', { name: 'Tag pages' }),
    );
    expect(
      screen.getByRole('button', {
        name: 'Help: what tagging the pages that don’t fit reads',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'Help: what tagging all pages reads',
      }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'The 3 pages that don’t fit' }),
    );
    await waitFor(() =>
      expect(called(fake, 'brain:ontology:tag')).toEqual([['b1', 'unfit']]),
    );
  });

  it('offers no tagging where another computer keeps the brain', async () => {
    const m = tagged();
    m.keptHere = false;
    m.keeper = 'Ann';
    setup(m);
    await ownBox();
    expect(
      within(steps()).queryByRole('button', { name: 'Tag pages' }),
    ).not.toBeInTheDocument();
    expect(steps()).toHaveTextContent(
      'Ann’s Shellie keeps this brain and tags its pages.',
    );
  });

  it('shows the file read only on request', async () => {
    setup();
    await ownBox();
    await userEvent.click(
      screen.getByRole('button', { name: 'Show the file' }),
    );
    const file = screen.getByLabelText('ontology/erp-sync.yaml');
    expect(file).toHaveValue(sampleText().yaml);
    expect(file).toHaveAttribute('readonly');
  });

  it('edits the file itself when it holds what sentences cannot say', async () => {
    const { fake } = setup(
      sample(),
      {},
      {
        'brain:ontology:text': () => sampleText({ sayable: false, own: '' }),
      },
    );
    const file = await screen.findByLabelText('ontology/erp-sync.yaml');
    expect(file).not.toHaveAttribute('readonly');
    expect(
      screen.getByText(
        'Some of this file cannot be written as sentences yet, so it is edited as it is.',
      ),
    ).toBeInTheDocument();
    fireEvent.change(file, {
      target: { value: 'module: erp-sync\nversion: 3\n' },
    });
    await act(() => new Promise((r) => setTimeout(r, 450)));
    // The file is checked like the sentences, so the question before a save that unfits pages is asked here too.
    expect(called(fake, 'brain:ontology:check')).toEqual([
      ['b1', 'module: erp-sync\nversion: 3\n', true],
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(called(fake, 'brain:ontology:save')).toEqual([
        ['b1', 'module: erp-sync\nversion: 3\n', true, 2],
      ]),
    );
  });

  it('offers no tagging on a brain with only the built-in kinds', async () => {
    setup();
    await ownBox();
    expect(
      within(steps()).queryByRole('button', { name: 'Tag pages' }),
    ).not.toBeInTheDocument();
  });

  it('says so when the ontology changes under a draft, and keeps the draft', async () => {
    let own = sampleText().own;
    const first = own;
    const { fake } = setup(
      sample(),
      {},
      {
        'brain:ontology:text': () =>
          sampleText({ own, version: own === first ? 2 : 3 }),
        'brain:ontology:save': () => {
          throw new Error('The ontology changed since you started editing.');
        },
      },
    );
    await type('A mapping is a page.');
    own = 'A gap is a page.';
    act(() => fake.emit('brain:changed', { brainId: 'b1' }));
    expect(
      await screen.findByText(/The ontology changed while you were editing\./),
    ).toBeInTheDocument();
    expect(await ownBox()).toHaveValue('A mapping is a page.');
    // A save still names the version the draft started from, so main refuses it.
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(called(fake, 'brain:ontology:save')).toEqual([
        ['b1', 'A mapping is a page.', false, 2],
      ]),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Load the new text' }),
    );
    expect(await ownBox()).toHaveValue('A gap is a page.');
  });

  it('shows a proposal as text with Keep and Drop, and accepts the choices', async () => {
    const { fake } = setup(
      withProposal(),
      {},
      {
        'brain:ontology:accept': () => ({ skipped: [] }),
      },
    );
    expect(
      screen.getByText(/Shellie read 22 pages and proposes these kinds/),
    ).toBeInTheDocument();
    expect(await ownBox()).toHaveAttribute('readonly');
    expect(
      screen.getByText('Accept or dismiss the proposal to edit.'),
    ).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Proposed kinds' });
    expect(list).toHaveTextContent(
      'A vendor is a page, in files named vendor-*.',
    );
    await userEvent.click(
      within(list).getByRole('button', { name: 'Proposed kind vendor' }),
    );
    expect(meaning()).toHaveTextContent('Shellie found');
    expect(meaning()).toHaveTextContent('“Vendor: Acme”');
    const hazard = within(list).getByRole('group', {
      name: 'What to do with hazard',
    });
    expect(
      within(hazard).getByRole('button', { name: 'Same as risk' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(hazard).getByRole('button', { name: 'Drop' }));
    await userEvent.click(screen.getByRole('button', { name: 'Accept 1' }));
    await waitFor(() =>
      expect(called(fake, 'brain:ontology:accept')).toEqual([
        ['b1', { vendor: 'keep', hazard: 'drop' }, 'p1'],
      ]),
    );
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Propose again' }),
    ).toBeInTheDocument();
  });

  it('answers the brain’s questions above the text', async () => {
    setup();
    await ownBox();
    await userEvent.click(
      screen.getByRole('button', { name: 'Which mappings have no decision?' }),
    );
    expect(
      screen.getByText('15 of 23 mapping items have no decided by'),
    ).toBeInTheDocument();
    expect(answerWords(sample(), sample().questions[1])).toBe(
      '9 of 58 field items have none',
    );
  });

  it('puts the right column below the text in a narrow window', async () => {
    let width = 1300;
    const resized: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(onResize: () => void) {
          resized.push(onResize);
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(
      () => width,
    );
    setup();
    await ownBox();
    const page = steps().closest('.brain-ontology')!;
    expect(page).not.toHaveClass('brain-ontology--narrow');
    width = 1000;
    act(() => resized.forEach((r) => r()));
    expect(page).toHaveClass('brain-ontology--narrow');
    vi.restoreAllMocks();
  });

  it('says it is saving while the save runs', async () => {
    let done = () => {};
    setup(
      sample(),
      {},
      {
        'brain:ontology:save': () => new Promise<void>((r) => (done = r)),
      },
    );
    await type('A mapping is a page.');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saving…')).toBeInTheDocument();
    await act(async () => done());
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('says how to start when the brain has nothing of its own', async () => {
    setup(
      sample(),
      {},
      {
        'brain:ontology:text': () => sampleText({ own: '', yaml: '' }),
      },
    );
    expect(
      await screen.findByText(/Nothing of this brain’s own yet\./),
    ).toBeInTheDocument();
  });

  it('asks to update skills on a brain older than the ontology', () => {
    const { onUpdateSkills } = setup(sample(), { templatesVersion: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Update skills' }));
    expect(onUpdateSkills).toHaveBeenCalled();
  });
});

describe('a built-in kind the brain adds to', () => {
  const extendedMap = () => {
    const m = sample();
    m.kinds = m.kinds.map((k) =>
      k.own ? k : { ...k, extended: k.name === m.kinds[0].name },
    );
    return m;
  };

  it('is marked in the list', async () => {
    const m = extendedMap();
    setup(m);
    await ownBox();
    const row = within(
      screen.getByRole('navigation', { name: 'Kinds in this brain' }),
    ).getByRole('button', { name: new RegExp(`^${m.kinds[0].name}`, 'i') });
    expect(row).toHaveTextContent('built in, added to');
  });

  it('offers to add to a built-in kind, which writes the sentence in the own text', async () => {
    setup();
    const box = (await ownBox()) as HTMLTextAreaElement;
    await userEvent.click(
      within(
        screen.getByRole('navigation', { name: 'Kinds in this brain' }),
      ).getByRole('button', { name: /^account/i }),
    );
    await userEvent.click(
      within(meaning()).getByRole('button', { name: 'Add to this kind' }),
    );
    expect(((await ownBox()) as HTMLTextAreaElement).value).toBe(
      `${box.value}\n\nAn account must also have a new field.`,
    );
  });

  it('does not offer it for a kind of the brain’s own', async () => {
    const m = sample();
    setup(m);
    await ownBox();
    await userEvent.click(
      within(
        screen.getByRole('navigation', { name: 'Kinds in this brain' }),
      ).getByRole('button', {
        name: new RegExp(`^${m.kinds.find((k) => k.own)!.name}`, 'i'),
      }),
    );
    expect(
      within(meaning()).queryByRole('button', { name: 'Add to this kind' }),
    ).toBeNull();
  });

  it('opens a kind the brain added to on what the brain added, in its own text', async () => {
    const m = sample();
    m.kinds = m.kinds.map((k) =>
      k.name === 'decision' ? { ...k, extended: true } : k,
    );
    setup(
      m,
      {},
      {
        'brain:ontology:text': () =>
          sampleText({
            own: `${sampleText().own}\n\nA decision must also have an owner.`,
          }),
      },
    );
    await ownBox();
    await userEvent.click(
      within(kinds()).getByRole('button', { name: /^decision/ }),
    );
    expect(
      screen.getByRole('tab', { name: /This brain’s own/ }),
    ).toHaveAttribute('aria-selected', 'true');
  });

  it('counts in the first step when the brain has no kind of its own', async () => {
    const m = extendedMap();
    m.kinds = m.kinds.filter((k) => !k.own);
    setup(m);
    await ownBox();
    expect(steps()).toHaveTextContent('1 built-in kind added to');
  });
});

describe('useOntologyMap', () => {
  function Map({ brainId, enabled }: { brainId: string; enabled: boolean }) {
    const { map, failed } = useOntologyMap(brainId, enabled);
    return (
      <span data-testid="map">
        {map ? map.kinds.map((k) => k.name).join(',') : 'none'}
        {failed ? ' failed' : ''}
      </span>
    );
  }
  const asks = (calls: { channel: string }[]) =>
    calls.filter((c) => c.channel === 'brain:ontology:map').length;

  it('asks on mount and when its brain changes; a failed ask keeps the map and says so', async () => {
    let fail = false;
    const { calls, emit } = installFakeApi({
      'brain:ontology:map': () =>
        fail ? Promise.reject(new Error('no')) : sample(),
    });
    render(<Map brainId="b1" enabled />);
    await waitFor(() =>
      expect(screen.getByTestId('map')).toHaveTextContent('account'),
    );
    emit('brain:changed', { brainId: 'b2' } as never);
    fail = true;
    emit('brain:changed', { brainId: 'b1' } as never);
    await waitFor(() =>
      expect(screen.getByTestId('map')).toHaveTextContent('failed'),
    );
    expect(screen.getByTestId('map')).toHaveTextContent('account');
    expect(asks(calls)).toBe(2);
  });

  it('asks nothing while disabled, and keeps the map shown while the tab is hidden', async () => {
    const { calls, emit } = installFakeApi({
      'brain:ontology:map': () => sample(),
    });
    const { rerender } = render(<Map brainId="b1" enabled={false} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(asks(calls)).toBe(0);
    rerender(<Map brainId="b1" enabled />);
    await waitFor(() =>
      expect(screen.getByTestId('map')).toHaveTextContent('account'),
    );
    rerender(<Map brainId="b1" enabled={false} />);
    emit('brain:changed', { brainId: 'b1' } as never);
    await new Promise((r) => setTimeout(r, 250));
    expect(asks(calls)).toBe(1);
    expect(screen.getByTestId('map')).toHaveTextContent('account');
    rerender(<Map brainId="b2" enabled={false} />);
    expect(screen.getByTestId('map')).toHaveTextContent('none');
  });
});

describe('useOntologyStatus', () => {
  const status = (proposalWaits: boolean): OntologyStatus => ({
    proposalWaits,
    proposalInvalid: null,
    canTakeBack: false,
    backfill: null,
    proposeGaveUp: false,
  });
  function Status({ enabled }: { enabled: boolean }) {
    const { status } = useOntologyStatus('b1', enabled);
    return (
      <span data-testid="status">
        {status ? (status.proposalWaits ? 'waits' : 'quiet') : 'none'}
      </span>
    );
  }
  const asks = (calls: { channel: string }[]) =>
    calls.filter((c) => c.channel === 'brain:ontology:status').length;

  it('asks on mount and again when its brain changes', async () => {
    let waits = false;
    const { calls, emit } = installFakeApi({
      'brain:ontology:status': () => status(waits),
    });
    render(<Status enabled />);
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('quiet'),
    );
    waits = true;
    emit('brain:changed', { brainId: 'b2' } as never);
    emit('brain:changed', { brainId: 'b1' } as never);
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('waits'),
    );
    expect(asks(calls)).toBe(2);
  });

  it('asks nothing while disabled', async () => {
    const { calls, emit } = installFakeApi({
      'brain:ontology:status': () => status(true),
    });
    render(<Status enabled={false} />);
    emit('brain:changed', { brainId: 'b1' } as never);
    await new Promise((r) => setTimeout(r, 250));
    expect(asks(calls)).toBe(0);
    expect(screen.getByTestId('status')).toHaveTextContent('none');
  });
});
