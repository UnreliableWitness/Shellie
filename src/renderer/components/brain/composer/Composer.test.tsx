import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddSourceResult, BrainView } from '../../../../shared/brain';
import { useStore } from '../../../store';
import { brainView } from '../../../test-helpers/brainFixture';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { dateTime } from '../../../format';
import { Composer } from './Composer';
import { EMPTY_DRAFT } from './draftStorage';
import { useComposer } from './useComposer';

vi.mock('../../../review/loadMonaco', () => ({
  loadMonaco: () => new Promise<never>(() => undefined),
}));

const file = (name: string, body = 'x', bytes?: number) => {
  const f = Object.assign(new File([body], name), { path: `/dl/${name}` });
  if (bytes !== undefined) Object.defineProperty(f, 'size', { value: bytes });
  return f;
};
const ok = (path: string): AddSourceResult => ({
  ok: true,
  path,
  images: 0,
  dropped: 0,
  warnings: [],
  contents: '',
});

function Host({ brain = brainView() }: { brain?: BrainView }) {
  const c = useComposer(brain);
  const [expanded, setExpanded] = useState(true);
  return (
    <Composer
      brain={brain}
      composer={c}
      expanded={expanded}
      onExpand={() => setExpanded(true)}
      onAdded={() => setExpanded(false)}
      dropping={null}
    />
  );
}

const text = () => screen.getByRole('textbox', { name: 'Text' });
const attach = (...files: File[]) =>
  fireEvent.change(screen.getByLabelText('Attach files'), {
    target: { files },
  });
const calls = (a: ReturnType<typeof installFakeApi>, channel: string) =>
  a.calls.filter((c) => c.channel === channel).map((c) => c.args);

beforeEach(() => {
  localStorage.clear();
  useStore.setState({ notices: [], brainDrafts: {} });
});
afterEach(cleanup);

describe('Composer', () => {
  it('adds text and two files in one press, with one note for all of them', async () => {
    const a = installFakeApi({
      'brain:addText': () => ok('sources/steerco.md'),
      'brain:addFiles': () => [ok('sources/a.pdf'), ok('sources/b.docx')],
    });
    render(<Host />);
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
    fireEvent.change(text(), { target: { value: '# Steerco\n\nx' } });
    attach(file('a.pdf'), file('b.docx'));
    await screen.findByText('b.docx');
    fireEvent.change(screen.getByLabelText('Note for the agent'), {
      target: { value: 'Context' },
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Add text and 2 files' }),
    );
    await waitFor(() =>
      expect(calls(a, 'brain:addFiles')).toEqual([
        [
          'b1',
          [
            { path: '/dl/a.pdf', type: 'doc', note: 'Context' },
            { path: '/dl/b.docx', type: 'doc', note: 'Context' },
          ],
        ],
      ]),
    );
    expect(calls(a, 'brain:addText')).toEqual([
      ['b1', '# Steerco\n\nx', 'Steerco', 'note', 'Context'],
    ]);
    expect(
      await screen.findByText(/Added Steerco and 2 files\. Capturing now/),
    ).toBeInTheDocument();
    expect(useStore.getState().brainDrafts.b1.files).toEqual([]);
  });

  it('an Own note replaces the shared note for that file only', async () => {
    const a = installFakeApi({
      'brain:addFiles': () => [ok('sources/a.pdf'), ok('sources/b.pdf')],
    });
    render(<Host />);
    attach(file('a.pdf'), file('b.pdf'));
    await userEvent.click(
      within(await screen.findByRole('group', { name: 'a.pdf' })).getByRole(
        'button',
        { name: 'Own note' },
      ),
    );
    fireEvent.change(screen.getByLabelText('Own note for a.pdf'), {
      target: { value: 'Only section 4' },
    });
    fireEvent.change(screen.getByLabelText('Note for the agent'), {
      target: { value: 'Shared' },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Add 2 files' }));
    await waitFor(() =>
      expect(calls(a, 'brain:addFiles')[0]?.[1]).toEqual([
        { path: '/dl/a.pdf', type: 'doc', note: 'Only section 4' },
        { path: '/dl/b.pdf', type: 'doc', note: 'Shared' },
      ]),
    );
  });

  it('Capture with sends the model for this add only, then is back on the brain default', async () => {
    const a = installFakeApi({
      'brain:addText': () => ok('sources/t.md'),
      'brain:addFiles': () => [ok('sources/a.pdf')],
    });
    render(<Host />);
    const picker = screen.getByRole('combobox', { name: 'Capture with' });
    expect(picker).toHaveDisplayValue('Sonnet (brain default)');
    fireEvent.change(text(), { target: { value: 'notes' } });
    attach(file('a.pdf'));
    await screen.findByText('a.pdf');
    fireEvent.change(picker, { target: { value: 'opus' } });
    await userEvent.click(
      screen.getByRole('button', { name: 'Add text and 1 file' }),
    );
    await waitFor(() =>
      expect(calls(a, 'brain:addFiles')).toEqual([
        ['b1', [{ path: '/dl/a.pdf', type: 'doc' }], 'opus'],
      ]),
    );
    expect(calls(a, 'brain:addText')).toEqual([
      ['b1', 'notes', 'notes', 'note', undefined, 'opus'],
    ]);
    await waitFor(() =>
      expect(useStore.getState().brainDrafts.b1.model).toBeNull(),
    );
    // The composer folds after the add; used again, it is back on the brain's model.
    fireEvent.focus(screen.getByRole('textbox', { name: 'Write or paste' }));
    expect(
      screen.getByRole('combobox', { name: 'Capture with' }),
    ).toHaveDisplayValue('Sonnet (brain default)');
  });

  it("an OpenCode brain offers OpenCode's models, the brain's first, and no hint", async () => {
    installFakeApi({
      'agents:opencodeModels': () => ['openai/gpt-5', 'opencode/big-pickle'],
    });
    render(
      <Host
        brain={brainView({
          options: {
            ...brainView().options,
            agent: 'opencode',
            opencodeModel: 'opencode/big-pickle',
          },
        })}
      />,
    );
    const picker = screen.getByRole('combobox', { name: 'Capture with' });
    await waitFor(() =>
      expect(
        within(picker)
          .getAllByRole('option')
          .map((o) => o.textContent),
      ).toEqual(['opencode/big-pickle (brain default)', 'openai/gpt-5']),
    );
    attach(file('deck.pptx'));
    await screen.findByText('deck.pptx');
    expect(screen.queryByText(/may capture/)).toBeNull();
  });

  it('a Codex brain offers what Codex lists, for one capture', async () => {
    const a = installFakeApi({
      'agents:codexModels': () => ['gpt-6.3-astra', 'gpt-5.6-luna'],
      'brain:addText': () => ok('sources/t.md'),
    });
    render(
      <Host
        brain={brainView({
          options: { ...brainView().options, agent: 'codex' },
        })}
      />,
    );
    const picker = screen.getByRole('combobox', { name: 'Capture with' });
    await waitFor(() =>
      expect(
        within(picker)
          .getAllByRole('option')
          .map((o) => o.textContent),
      ).toEqual([
        'The first model Codex lists (brain default)',
        'gpt-6.3-astra',
        'gpt-5.6-luna',
      ]),
    );
    fireEvent.change(text(), { target: { value: 'notes' } });
    fireEvent.change(picker, { target: { value: 'gpt-5.6-luna' } });
    await userEvent.click(screen.getByRole('button', { name: 'Add text' }));
    await waitFor(() =>
      expect(calls(a, 'brain:addText')).toEqual([
        ['b1', 'notes', 'notes', 'note', undefined, 'gpt-5.6-luna'],
      ]),
    );
  });

  it.each([
    ['gpt-5.6-luna', 'claude', 'Sonnet (brain default)'],
    ['opus', 'opencode', 'OpenCode default (brain default)'],
    ['zai/glm-5', 'codex', 'The first model Codex lists (brain default)'],
  ] as const)(
    'a draft with %s is on the brain’s model once that runs on %s',
    async (model, agent, shown) => {
      const a = installFakeApi({ 'brain:addText': () => ok('sources/t.md') });
      useStore.setState({
        brainDrafts: { b1: { ...EMPTY_DRAFT, text: 'notes', model } },
      });
      render(
        <Host
          brain={brainView({ options: { ...brainView().options, agent } })}
        />,
      );
      const picker = screen.getByRole('combobox', { name: 'Capture with' });
      expect(picker).toHaveDisplayValue(shown);
      await userEvent.click(screen.getByRole('button', { name: 'Add text' }));
      await waitFor(() =>
        expect(calls(a, 'brain:addText')).toEqual([
          ['b1', 'notes', 'notes', 'note'],
        ]),
      );
    },
  );

  const on = (agent: 'codex' | 'opencode') =>
    brainView({ options: { ...brainView().options, agent } });
  const names = () =>
    within(screen.getByRole('combobox', { name: 'Capture with' }))
      .getAllByRole('option')
      .map((o) => o.textContent);

  it('offers no model of the agent the brain came from', async () => {
    installFakeApi({
      'agents:codexModels': () => ['gpt-6.3-astra'],
      'agents:opencodeModels': () => new Promise<never>(() => undefined),
    });
    const { rerender } = render(<Host brain={on('codex')} />);
    await waitFor(() => expect(names()).toContain('gpt-6.3-astra'));
    rerender(<Host brain={on('opencode')} />);
    expect(names()).toEqual(['OpenCode default (brain default)']);
  });

  const NO_LIST = 'Open Codex once, so that it lists its models';
  const codexHere = (version: string | null) => ({
    'agents:detect': () =>
      ({
        agents: {
          claude: { found: true },
          opencode: { found: true },
          codex: { found: version !== null, version },
        },
      }) as never,
  });

  it('says so when Codex lists no models, until it does', async () => {
    let list: string[] | null = null;
    installFakeApi({
      ...codexHere('0.180.0'),
      'agents:codexModels': () => list,
    });
    render(<Host brain={on('codex')} />);
    expect(await screen.findByText(NO_LIST)).toBeVisible();
    list = ['gpt-6.3-astra'];
    fireEvent.focus(window);
    await waitFor(() => expect(names()).toContain('gpt-6.3-astra'));
    expect(screen.queryByText(NO_LIST)).toBeNull();
  });

  it.each(['0.179.0', null])(
    'does not ask to open a Codex that is %s',
    async (version) => {
      const a = installFakeApi({
        ...codexHere(version),
        'agents:codexModels': () => null,
      });
      render(<Host brain={on('codex')} />);
      await waitFor(() => expect(calls(a, 'agents:detect')).not.toEqual([]));
      await waitFor(() => expect(screen.queryByText(NO_LIST)).toBeNull());
    },
  );

  it('suggests Opus for a deck, never switches by itself, and the hint goes on Opus', async () => {
    installFakeApi();
    render(<Host />);
    attach(file('deck.pptx'));
    expect(
      await screen.findByText('Opus may capture the deck better'),
    ).toBeInTheDocument();
    const picker = screen.getByRole('combobox', { name: 'Capture with' });
    expect(picker).toHaveDisplayValue('Sonnet (brain default)');
    expect(screen.getByLabelText('Type of deck.pptx')).toHaveValue('deck');
    fireEvent.change(picker, { target: { value: 'opus' } });
    expect(screen.queryByText(/may capture/)).toBeNull();
  });

  it('keeps only what failed, with its problem, after a partial failure', async () => {
    installFakeApi({
      'brain:addFiles': () => [
        ok('sources/a.pdf'),
        {
          ok: false,
          reason: 'error',
          message: 'b.pdf: not a file on disk',
        } as AddSourceResult,
      ],
    });
    render(<Host />);
    attach(file('a.pdf'), file('b.pdf'));
    await screen.findByText('b.pdf');
    fireEvent.change(screen.getByLabelText('Note for the agent'), {
      target: { value: 'Shared' },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Add 2 files' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'b.pdf: not a file on disk',
    );
    expect(screen.queryByText('a.pdf')).toBeNull();
    expect(screen.getByText('b.pdf')).toBeInTheDocument();
    expect(screen.getByLabelText('Note for the agent')).toHaveValue('Shared');
    // What did go in is said, and the composer stays open on what did not.
    expect(
      screen.getByText(/^Added 1 file\. Capturing now/),
    ).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Text' })).toBeInTheDocument();
  });

  it('after a partial add the model is back on the brain default, and a refusal names its file', async () => {
    installFakeApi({
      'brain:addFiles': () => [
        ok('sources/a.pdf'),
        { ok: false, reason: 'error', message: 'Not a valid .pdf file' },
      ],
    });
    render(<Host />);
    attach(file('a.pdf'), file('b.pdf'));
    await screen.findByText('b.pdf');
    fireEvent.change(screen.getByRole('combobox', { name: 'Capture with' }), {
      target: { value: 'opus' },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Add 2 files' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'b.pdf: Not a valid .pdf file',
    );
    expect(
      screen.getByRole('combobox', { name: 'Capture with' }),
    ).toHaveDisplayValue('Sonnet (brain default)');
  });

  it('keeps a file attached and text typed while an add runs, and adds once on a double click', async () => {
    let finish: (r: AddSourceResult[]) => void = () => undefined;
    const a = installFakeApi({
      'brain:addFiles': () =>
        new Promise<AddSourceResult[]>((r) => (finish = r)),
    });
    render(<Host />);
    attach(file('a.pdf'));
    await screen.findByText('a.pdf');
    const add = screen.getByRole('button', { name: 'Add 1 file' });
    fireEvent.click(add);
    fireEvent.click(add);
    attach(file('late.pdf'));
    await screen.findByText('late.pdf');
    fireEvent.change(text(), { target: { value: 'typed meanwhile' } });
    finish([ok('sources/a.pdf')]);
    await waitFor(() => expect(screen.queryByText('a.pdf')).toBeNull());
    expect(screen.getByText('late.pdf')).toBeInTheDocument();
    expect(text()).toHaveValue('typed meanwhile');
    expect(calls(a, 'brain:addFiles')).toHaveLength(1);
  });

  it('opening the folded composer puts the cursor in the editor after what was typed', async () => {
    installFakeApi({ 'brain:addText': () => ok('sources/t.md') });
    render(<Host />);
    fireEvent.change(text(), { target: { value: 'first' } });
    await userEvent.click(screen.getByRole('button', { name: 'Add text' }));
    const folded = await screen.findByRole('textbox', {
      name: 'Write or paste',
    });
    fireEvent.change(folded, { target: { value: 'n' } });
    expect(document.activeElement).toBe(text());
    expect(text()).toHaveValue('n');
  });

  it('a Markdown file opens in the empty editor; the next one is attached', async () => {
    installFakeApi();
    render(<Host />);
    attach(file('notes.md', '# Hi'), file('more.md', '# More'));
    await waitFor(() => expect(text()).toHaveValue('# Hi'));
    expect(screen.getByLabelText('Title')).toHaveValue('notes');
    expect(screen.getByLabelText('Text goes in as')).toHaveValue('doc');
    expect(screen.getByRole('group', { name: 'more.md' })).toBeInTheDocument();
  });

  it('asks before discarding a long draft, and Keep keeps it', async () => {
    installFakeApi();
    render(<Host />);
    fireEvent.change(text(), { target: { value: 'word '.repeat(30) } });
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByText('Discard this draft?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(text()).toHaveValue('word '.repeat(30));
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Discard draft' }),
    );
    expect(text()).toHaveValue('');
  });

  describe('a mail', () => {
    const SENT = '2026-12-01T09:30:00.000Z';
    const peeked = {
      ok: true as const,
      from: 'Ann Example <ann@customer.example>',
      to: ['team@example.com'],
      cc: [],
      sent: SENT,
      subject: 'Q3 numbers for the steering committee',
      attachments: [
        { name: 'q3.pdf', bytes: 2048, ticked: true },
        { name: 'plan.xlsx', bytes: 4096, ticked: true },
        {
          name: 'photo.png',
          bytes: 90000,
          ticked: false,
          reason: "Pictures can't go in on their own yet",
        },
      ],
    };
    const mailOk = (path: string, n: number) => [
      ok(path),
      ...Array.from({ length: n }, (_, i) => ok(`sources/att-${i}.md`)),
    ];

    it('shows its subject, sender, date and attachments, and adds the ticked ones', async () => {
      const a = installFakeApi({
        'brain:mailPeek': () => peeked,
        'brain:addFiles': () => mailOk('sources/q3.md', 2),
      });
      render(<Host />);
      attach(file('q3.eml', 'x', 900));
      const card = await screen.findByRole('group', { name: 'q3.eml' });
      expect(
        await within(card).findByText('Q3 numbers for the steering committee'),
      ).toBeInTheDocument();
      // As dates read everywhere in the app (Health's Last check): "1 Dec 2026, 10:30" in local time.
      const when = dateTime(SENT);
      expect(when).toMatch(/^\d{1,2} Dec 2026, \d{2}:\d{2}$/);
      const from = within(card).getByText('From Ann Example');
      expect(from).toHaveAttribute(
        'title',
        'Ann Example <ann@customer.example>',
      );
      expect(from.parentElement).toHaveTextContent(
        `From Ann Example · ${when} · 900 B · Own note`,
      );
      expect(
        within(card).getByText('Attachments · 2 of 3 go in'),
      ).toBeInTheDocument();
      expect(
        within(card).getByRole('checkbox', { name: 'q3.pdf' }),
      ).toBeChecked();
      expect(
        within(card).getByRole('checkbox', { name: 'plan.xlsx' }),
      ).toBeChecked();
      const photo = within(card).getByRole('checkbox', { name: 'photo.png' });
      expect(photo).toBeDisabled();
      expect(photo).not.toBeChecked();
      // The reason is on the screen, not only in a tooltip.
      expect(
        within(card).getByText("Pictures can't go in on their own yet"),
      ).toBeVisible();
      expect(photo).toHaveAccessibleDescription(
        "Pictures can't go in on their own yet",
      );
      // A mail has no type to pick: it goes in as a mail.
      expect(within(card).queryByRole('combobox')).toBeNull();
      await userEvent.click(
        screen.getByRole('button', { name: 'Add 1 mail and 2 attachments' }),
      );
      await waitFor(() =>
        expect(calls(a, 'brain:addFiles')).toEqual([
          [
            'b1',
            [
              {
                path: '/dl/q3.eml',
                type: 'mail',
                attachments: ['q3.pdf', 'plan.xlsx'],
              },
            ],
          ],
        ]),
      );
      expect(
        await screen.findByText(
          /^Added 1 mail and 2 attachments\. Capturing now/,
        ),
      ).toBeInTheDocument();
      expect(useStore.getState().brainDrafts.b1.files).toEqual([]);
    });

    it('unticking an attachment changes the label and what is sent', async () => {
      const a = installFakeApi({
        'brain:mailPeek': () => peeked,
        'brain:addFiles': (_id, rows) =>
          rows[0]?.path.endsWith('.eml')
            ? mailOk('sources/q3.md', 1)
            : rows.map((r) => ok(`sources/${r.path.slice(4)}`)),
        'brain:addText': () => ok('sources/t.md'),
      });
      render(<Host />);
      attach(file('q3.eml'), file('a.pdf'));
      const plan = await screen.findByRole('checkbox', { name: 'plan.xlsx' });
      await userEvent.click(plan);
      expect(plan).not.toBeChecked();
      expect(
        screen.getByText('Attachments · 1 of 3 go in'),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Add 1 mail and 2 files' }),
      ).toBeInTheDocument();
      fireEvent.change(text(), { target: { value: 'notes' } });
      fireEvent.change(screen.getByLabelText('Note for the agent'), {
        target: { value: 'Context' },
      });
      await userEvent.click(
        screen.getByRole('button', { name: 'Add text, 1 mail and 2 files' }),
      );
      // The other files go together, each mail in a call of its own (its attachments' results follow it).
      await waitFor(() =>
        expect(calls(a, 'brain:addFiles')).toEqual([
          ['b1', [{ path: '/dl/a.pdf', type: 'doc', note: 'Context' }]],
          [
            'b1',
            [
              {
                path: '/dl/q3.eml',
                type: 'mail',
                note: 'Context',
                attachments: ['q3.pdf'],
              },
            ],
          ],
        ]),
      );
      expect(
        await screen.findByText(/^Added notes, 1 mail and 2 files\./),
      ).toBeInTheDocument();
    });

    it('an attachment already in the brain is told as information beside what was added', async () => {
      installFakeApi({
        'brain:mailPeek': () => peeked,
        'brain:addFiles': () => [
          ok('sources/q3.md'),
          {
            ok: false,
            reason: 'duplicate',
            message:
              'q3.pdf (in q3.eml): Already in the brain as sources/q3-pdf.md',
            existing: 'sources/q3-pdf.md',
          },
          {
            ok: false,
            reason: 'secret',
            message: 'plan.xlsx (in q3.eml): looks like it holds a password',
          },
        ],
      });
      render(<Host />);
      attach(file('q3.eml'));
      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Add 1 mail and 2 attachments',
        }),
      );
      const status = await screen.findByRole('status');
      expect(status).toHaveTextContent(
        'q3.pdf (in q3.eml): Already in the brain as sources/q3-pdf.md',
      );
      expect(status).not.toHaveTextContent('plan.xlsx');
    });

    it('a mail that cannot be read shows why, and Add leaves it', async () => {
      const a = installFakeApi({
        'brain:mailPeek': () => ({
          ok: false,
          message: 'This file is not a mail Shellie can read.',
        }),
        'brain:addFiles': () => [ok('sources/a.pdf')],
      });
      render(<Host />);
      attach(file('broken.msg'));
      const card = await screen.findByRole('group', { name: 'broken.msg' });
      expect(
        await within(card).findByText(
          'This file is not a mail Shellie can read.',
        ),
      ).toBeInTheDocument();
      expect(card).toHaveAccessibleDescription(
        'This file is not a mail Shellie can read.',
      );
      expect(
        within(card).getByRole('button', { name: 'Remove broken.msg' }),
      ).toHaveAccessibleDescription(
        'This file is not a mail Shellie can read.',
      );
      expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
      attach(file('a.pdf'));
      await userEvent.click(
        await screen.findByRole('button', { name: 'Add 1 file' }),
      );
      await waitFor(() =>
        expect(calls(a, 'brain:addFiles')).toEqual([
          ['b1', [{ path: '/dl/a.pdf', type: 'doc' }]],
        ]),
      );
      expect(
        screen.getByRole('group', { name: 'broken.msg' }),
      ).toBeInTheDocument();
    });

    it('a mail still being read says so and goes with the ticks Shellie offers', async () => {
      const a = installFakeApi({
        'brain:mailPeek': () => new Promise<never>(() => undefined),
        'brain:addFiles': () => [ok('sources/q3.md')],
      });
      render(<Host />);
      attach(file('q3.eml'));
      const card = await screen.findByRole('group', { name: 'q3.eml' });
      expect(within(card).getByText('Reading the mail…')).toBeInTheDocument();
      expect(within(card).getByText('q3.eml')).toBeInTheDocument();
      // Its attachments are not counted yet: the label does not say there are none.
      await userEvent.click(
        screen.getByRole('button', { name: 'Add 1 mail…' }),
      );
      await waitFor(() =>
        expect(calls(a, 'brain:addFiles')).toEqual([
          ['b1', [{ path: '/dl/q3.eml', type: 'mail' }]],
        ]),
      );
    });

    it('a mail kept in a draft with another type goes in as a mail', async () => {
      localStorage.setItem(
        'shellie.brain.draft.b1',
        JSON.stringify({
          title: '',
          text: '',
          textType: 'note',
          note: '',
          files: [
            {
              name: 'q3.eml',
              path: '/dl/q3.eml',
              bytes: 10,
              type: 'doc',
              ownNote: null,
            },
          ],
        }),
      );
      const a = installFakeApi({
        'brain:mailPeek': () => peeked,
        'brain:addFiles': () => mailOk('sources/q3.md', 2),
      });
      render(<Host />);
      await userEvent.click(
        await screen.findByRole('button', {
          name: 'Add 1 mail and 2 attachments',
        }),
      );
      await waitFor(() =>
        expect(calls(a, 'brain:addFiles')[0]?.[1]).toEqual([
          {
            path: '/dl/q3.eml',
            type: 'mail',
            attachments: ['q3.pdf', 'plan.xlsx'],
          },
        ]),
      );
    });

    it('a mail in a draft kept before mails is read again', async () => {
      localStorage.setItem(
        'shellie.brain.draft.b1',
        JSON.stringify({
          title: '',
          text: '',
          textType: 'note',
          note: '',
          files: [
            {
              name: 'q3.eml',
              path: '/dl/q3.eml',
              bytes: 10,
              type: 'mail',
              ownNote: null,
            },
          ],
        }),
      );
      const a = installFakeApi({ 'brain:mailPeek': () => peeked });
      render(<Host />);
      expect(
        await screen.findByText('Q3 numbers for the steering committee'),
      ).toBeInTheDocument();
      expect(calls(a, 'brain:mailPeek')).toEqual([['/dl/q3.eml']]);
    });
  });

  it('names no agent outside the model choice', () => {
    installFakeApi();
    const { container } = render(<Host />);
    const picker = screen.getByRole('combobox', { name: 'Capture with' });
    picker.remove();
    expect(container.textContent).not.toMatch(/claude/i);
  });
});
