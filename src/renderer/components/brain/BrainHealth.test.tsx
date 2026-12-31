import { NEWER_AGENT_WORDS } from '../../../shared/brain';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrainFinding, BrainView } from '../../../shared/brain';
import type { OntologyStatus } from '../../../shared/brainOntologyMap';
import { useStore } from '../../store';
import { brainJob, brainView } from '../../test-helpers/brainFixture';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { BrainHealth } from './BrainHealth';

const at = '2026-12-10T10:00:00.000Z';
const bare = (n: number): BrainFinding => ({
  kind: 'frontmatter',
  page: `wiki/component-${n}.md`,
  detail: 'no frontmatter',
  at,
});
const link: BrainFinding = {
  kind: 'broken-link',
  page: 'wiki/order-flow.md',
  detail: 'ax-mapping.md does not exist',
  at,
};

/** A brain on skills v11 with `fixable` waiting for a tidy and nothing else in Health. */
const brainWith = (
  over: Partial<NonNullable<BrainView['health']>['tidy']> = {},
  findings: BrainFinding[] = [],
): BrainView => {
  const b = brainView();
  b.templatesVersion = 11;
  b.health = {
    ...b.health!,
    findings,
    tidy: { fixable: [], setAside: [], last: null, ...over },
  };
  return b;
};
const health = () => screen.getByRole('region', { name: 'Health' });
const calls = (a: ReturnType<typeof installFakeApi>, channel: string) =>
  a.calls.filter((c) => c.channel === channel).map((c) => c.args);

beforeEach(() => {
  useStore.setState({ notices: [] });
});

describe('BrainHealth', () => {
  it('says "Nothing to do" when nothing is', () => {
    installFakeApi({});
    render(<BrainHealth brain={brainWith()} />);
    expect(health()).toHaveTextContent('Nothing to do');
    expect(within(health()).queryByText('Tidying')).not.toBeInTheDocument();
    expect(within(health()).queryByText(/Needs you/)).not.toBeInTheDocument();
  });

  it('never sends anyone to a terminal, and speaks no file language', () => {
    installFakeApi({});
    render(
      <BrainHealth
        brain={brainWith({ fixable: [bare(1), link], setAside: [bare(2)] }, [
          {
            kind: 'orphan',
            page: 'wiki/a.md',
            detail: 'nothing links here',
            at,
          },
        ])}
      />,
    );
    expect(
      screen.queryByRole('button', { name: /terminal/i }),
    ).not.toBeInTheDocument();
    expect(health().textContent).not.toMatch(/frontmatter|wiki\/|Last lint/);
    expect(health()).toHaveTextContent('Last check');
  });

  it('what waits for a tidy: the count, that Shellie does it by itself, and the things in plain words', async () => {
    installFakeApi({});
    render(<BrainHealth brain={brainWith({ fixable: [bare(1), link] })} />);
    expect(health()).toHaveTextContent(
      '2 small things to tidy · Shellie does this by itself, within a quarter of an hour',
    );
    expect(
      screen.queryByRole('button', { name: 'Tidy now' }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByText('Show them'));
    expect(health()).toHaveTextContent('component-1 has no title or summary');
    expect(health()).toHaveTextContent(
      'order-flow links to a page that does not exist (ax-mapping.md)',
    );
  });

  it('a tidy that runs: what it is fixing, and Stop', async () => {
    const a = installFakeApi({ 'brain:stopJob': () => true });
    const b = brainWith({ fixable: [bare(1), bare(2), bare(3)] });
    b.jobs = [brainJob({ id: 'j9', kind: 'tidy', status: 'running' })];
    render(<BrainHealth brain={b} />);
    expect(health()).toHaveTextContent('Shellie is fixing 3 small things');
    await userEvent.click(
      screen.getByRole('button', { name: 'Stop the tidy' }),
    );
    await waitFor(() =>
      expect(calls(a, 'brain:stopJob')).toEqual([['b1', 'j9']]),
    );
  });

  it('a tidy that waits its turn says so; one held by the cap says why', () => {
    installFakeApi({});
    const b = brainWith({ fixable: [bare(1)] });
    b.jobs = [brainJob({ kind: 'tidy', status: 'queued' })];
    const { unmount } = render(<BrainHealth brain={b} />);
    expect(health()).toHaveTextContent(
      '1 small thing to tidy · waiting its turn',
    );
    unmount();
    b.jobs = [brainJob({ kind: 'tidy', status: 'paused' })];
    render(<BrainHealth brain={b} />);
    expect(health()).toHaveTextContent(
      '1 small thing to tidy · paused: daily limit',
    );
  });

  it('with the switch off there is Tidy now', async () => {
    const a = installFakeApi({ 'brain:tidy': () => undefined });
    const b = brainWith({ fixable: [bare(1)] });
    b.options = { ...b.options, tidyByItself: false };
    render(<BrainHealth brain={b} />);
    expect(health()).not.toHaveTextContent('by itself');
    await userEvent.click(screen.getByRole('button', { name: 'Tidy now' }));
    await waitFor(() => expect(calls(a, 'brain:tidy')).toEqual([['b1']]));
    expect(a.tracked).toContainEqual(
      expect.objectContaining({ props: { action: 'tidy' } }),
    );
  });

  it("on a colleague's shared brain the keeper's Shellie tidies, and Tidy now still works", () => {
    installFakeApi({});
    const b = brainWith({ fixable: [bare(1)] });
    b.keeper = { installId: 'i2', me: false, name: 'Ann', members: [] };
    render(<BrainHealth brain={b} />);
    expect(health()).toHaveTextContent(
      "1 small thing to tidy · Ann's Shellie does this by itself",
    );
    expect(screen.getByRole('button', { name: 'Tidy now' })).toBeEnabled();
  });

  it('on skills from before the tidy: one button updates them and tidies', async () => {
    const a = installFakeApi({ 'brain:tidy': () => undefined });
    const b = brainWith({ fixable: [bare(1), bare(2)] });
    b.templatesVersion = 10;
    render(<BrainHealth brain={b} />);
    expect(health()).toHaveTextContent('2 small things Shellie can fix');
    await userEvent.click(
      screen.getByRole('button', { name: 'Update skills and tidy' }),
    );
    await waitFor(() => expect(calls(a, 'brain:tidy')).toEqual([['b1']]));
  });

  it('a brain held for a newer agent does not ask for a skills update', () => {
    installFakeApi({});
    const b = brainWith({});
    b.health!.queueHeld = NEWER_AGENT_WORDS;
    render(<BrainHealth brain={b} />);
    expect(health()).toHaveTextContent(NEWER_AGENT_WORDS);
    expect(health()).not.toHaveTextContent('Update skills');
  });

  it('a brain whose skills a newer Shellie wrote offers no update', () => {
    installFakeApi({});
    const b = brainWith({ fixable: [bare(1)] });
    b.templatesVersion = 10;
    b.newerShellie = true;
    render(<BrainHealth brain={b} />);
    expect(
      screen.queryByRole('button', { name: /tidy/i }),
    ).not.toBeInTheDocument();
    expect(health()).toHaveTextContent('Update Shellie to tidy this brain');
  });

  it('a tidy that failed says why and offers Try again', async () => {
    const a = installFakeApi({ 'brain:tidy': () => undefined });
    const b = brainWith({ fixable: [bare(1)] });
    b.jobs = [
      brainJob({
        kind: 'tidy',
        status: 'failed',
        error: 'Claude Code (claude) was not found',
        failedIn: 'agent',
        reason: 'not-installed',
      }),
    ];
    render(<BrainHealth brain={b} />);
    expect(health()).toHaveTextContent(
      'The last tidy did not finish. Claude Code is not installed on this computer. Install on This computer',
    );
    expect(health()).not.toHaveTextContent('(claude)');
    await userEvent.click(
      screen.getByRole('button', { name: 'Try the tidy again' }),
    );
    await waitFor(() => expect(calls(a, 'brain:tidy')).toEqual([['b1']]));
  });

  it('after a tidy: when, What changed, and Take back', async () => {
    const a = installFakeApi({ 'brain:tidyTakeBack': () => undefined });
    const onHistory = vi.fn();
    render(
      <BrainHealth
        brain={brainWith({ last: { commit: 'abc', at } })}
        onHistory={onHistory}
      />,
    );
    expect(health()).toHaveTextContent(/Tidied .*10 Dec/);
    expect(health()).not.toHaveTextContent('Nothing to do');
    await userEvent.click(screen.getByRole('button', { name: 'What changed' }));
    expect(onHistory).toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Take the tidy back' }),
    );
    await waitFor(() =>
      expect(calls(a, 'brain:tidyTakeBack')).toEqual([['b1', 'abc']]),
    );
  });

  it('a take back that cannot be done says why', async () => {
    installFakeApi({
      'brain:tidyTakeBack': () => {
        throw new Error('These pages changed since: order');
      },
    });
    render(<BrainHealth brain={brainWith({ last: { commit: 'abc', at } })} />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Take the tidy back' }),
    );
    await waitFor(() =>
      expect(useStore.getState().notices.map((n) => n.message)).toContainEqual(
        expect.stringContaining('These pages changed since: order'),
      ),
    );
  });

  it('what Shellie left as it is: folded, in plain words, with one Try again', async () => {
    const a = installFakeApi({ 'brain:tidyRetry': () => undefined });
    render(<BrainHealth brain={brainWith({ setAside: [bare(1), link] })} />);
    expect(health()).toHaveTextContent('Shellie left 2 things as they are');
    expect(health()).not.toHaveTextContent('Nothing to do');
    expect(within(health()).queryByText(/Needs you/)).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Try again on what was left' }),
    );
    await waitFor(() => expect(calls(a, 'brain:tidyRetry')).toEqual([['b1']]));
  });

  it('Needs you counts and lists only what a person acts on', () => {
    installFakeApi({});
    render(
      <BrainHealth
        brain={brainWith({ fixable: [bare(1)], setAside: [bare(2)] }, [
          {
            kind: 'uncaptured',
            page: 'sources/2026-12-01-workshop-notes.md',
            detail: 'not captured',
            at,
          },
          {
            kind: 'contradiction',
            page: 'wiki/a.md',
            detail: 'dates differ',
            at,
            conflict: { id: 'c1', question: 'When does it ship?' },
          },
        ])}
        onSettle={() => undefined}
      />,
    );
    const needs = screen.getByRole('list', { name: 'Health: needs you' });
    expect(health()).toHaveTextContent('Needs you · 2');
    expect(within(needs).getAllByRole('listitem')).toHaveLength(2);
    expect(needs).toHaveTextContent('When does it ship?');
    expect(needs).toHaveTextContent(
      '2026-12-01-workshop-notes has not been read yet',
    );
    expect(
      within(needs).getByRole('button', { name: /^Settle/ }),
    ).toBeInTheDocument();
    expect(
      within(needs).getByRole('button', { name: /^Capture/ }),
    ).toBeInTheDocument();
  });

  describe('ontology findings', () => {
    const onto = (page: string, detail: string): BrainFinding => ({
      kind: 'ontology',
      page,
      detail,
      at,
    });
    const withOntology = (found: BrainFinding[], version = 18): BrainView => {
      const b = brainWith();
      b.templatesVersion = version;
      b.health = { ...b.health!, ontology: found };
      return b;
    };
    const three = [
      onto('wiki/a.md', 'no type called "x"'),
      onto('wiki/a.md', 'f1: missing text'),
      onto('ontology/core.yaml', 'a name is defined twice'),
    ];

    it('shows its own section with a row per page and the details under it, and opens the page on a click', async () => {
      installFakeApi({});
      const onOpen = vi.fn();
      render(
        <BrainHealth
          brain={withOntology(three)}
          onOpen={onOpen}
          onOntology={() => undefined}
        />,
      );
      expect(
        within(health()).getByText("Doesn't fit the ontology · 3"),
      ).toBeInTheDocument();
      const list = within(health()).getByRole('list', {
        name: "Health: doesn't fit the ontology",
      });
      expect(list).toHaveTextContent('f1: missing text');
      expect(list).toHaveTextContent('a name is defined twice');
      expect(within(health()).queryByText(/Needs you/)).not.toBeInTheDocument();
      await userEvent.click(
        within(list).getByRole('button', { name: 'Open wiki/a.md' }),
      );
      expect(onOpen).toHaveBeenCalledWith('wiki/a.md');
      expect(
        within(list).getAllByRole('button', { name: /^Open / }),
      ).toHaveLength(3);
    });

    it("titles a finding on one of Shellie's own pages by the title Health gives, never its file name", () => {
      installFakeApi({});
      render(
        <BrainHealth
          brain={withOntology(
            [
              {
                ...onto('wiki/shellie-repo-acme-web.md', 'Role must be work.'),
                title: 'A repository page',
              },
            ],
            20,
          )}
          onOpen={() => undefined}
        />,
      );
      expect(health()).toHaveTextContent('A repository page');
      expect(health()).not.toHaveTextContent('shellie-repo');
    });

    it('a page row opens its kind on the Ontology tab', async () => {
      installFakeApi({});
      const onOntology = vi.fn();
      render(
        <BrainHealth
          brain={withOntology(three)}
          onOpen={() => undefined}
          onOntology={onOntology}
        />,
      );
      await userEvent.click(
        within(health()).getByRole('button', {
          name: 'Open the kind of wiki/a.md',
        }),
      );
      expect(onOntology).toHaveBeenCalledWith('wiki/a.md');
    });

    it('a module file row opens the Ontology tab, not Read', async () => {
      installFakeApi({});
      const onOpen = vi.fn();
      const onOntology = vi.fn();
      render(
        <BrainHealth
          brain={withOntology(three)}
          onOpen={onOpen}
          onOntology={onOntology}
        />,
      );
      const list = within(health()).getByRole('list', {
        name: "Health: doesn't fit the ontology",
      });
      await userEvent.click(
        within(list).getByRole('button', { name: 'Open ontology/core.yaml' }),
      );
      expect(onOntology).toHaveBeenCalledTimes(1);
      expect(onOpen).not.toHaveBeenCalled();
    });

    it('shows no section when there are none', () => {
      installFakeApi({});
      render(<BrainHealth brain={withOntology([])} />);
      expect(health()).not.toHaveTextContent("Doesn't fit the ontology");
    });

    it('shows no section on a brain below templates 18', () => {
      installFakeApi({});
      render(<BrainHealth brain={withOntology(three, 17)} />);
      expect(health()).not.toHaveTextContent("Doesn't fit the ontology");
    });
  });
  describe('the ontology Shellie tagged pages for', () => {
    const ready = () => {
      const b = brainWith();
      b.templatesVersion = 18;
      return b;
    };
    const tagged = (over: { canTakeBack?: boolean } = {}): OntologyStatus => ({
      proposalWaits: false,
      proposalInvalid: null,
      canTakeBack: over.canTakeBack ?? false,
      proposeGaveUp: false,
      backfill: {
        running: false,
        waitingUntil: null,
        unsure: [
          { page: 'wiki/tessera.md', reason: 'it names two systems' },
          { page: 'wiki/kickoff.md', reason: 'no field it could place' },
        ],
      },
    });

    it('lists the pages Shellie was unsure about with why, each opening its page', async () => {
      installFakeApi({});
      const onOpen = vi.fn();
      render(
        <BrainHealth brain={ready()} ontology={tagged()} onOpen={onOpen} />,
      );
      const list = within(health()).getByRole('list', {
        name: 'Health: not tagged, Shellie was unsure',
      });
      expect(health()).toHaveTextContent('Not tagged, Shellie was unsure · 2');
      expect(list).toHaveTextContent('it names two systems');
      expect(list).toHaveTextContent('no field it could place');
      expect(health()).not.toHaveTextContent('Nothing to do');
      await userEvent.click(
        within(list).getByRole('button', { name: 'Open wiki/tessera.md' }),
      );
      expect(onOpen).toHaveBeenCalledWith('wiki/tessera.md');
      // Nothing to take back.
      expect(
        within(health()).queryByRole('button', { name: /Take back/ }),
      ).not.toBeInTheDocument();
    });

    it('Take back asks once in place; Keep leaves it, Take back puts it back', async () => {
      const a = installFakeApi({ 'brain:ontology:takeBack': () => undefined });
      const changed = vi.fn();
      render(
        <BrainHealth
          brain={ready()}
          ontology={tagged({ canTakeBack: true })}
          onOntologyChanged={changed}
        />,
      );
      await userEvent.click(
        within(health()).getByRole('button', {
          name: 'Take back the ontology',
        }),
      );
      expect(health()).toHaveTextContent(
        'Take back the ontology and the tags Shellie added?',
      );
      await userEvent.click(
        within(health()).getByRole('button', { name: 'Keep' }),
      );
      expect(health()).not.toHaveTextContent('and the tags Shellie added?');
      expect(calls(a, 'brain:ontology:takeBack')).toEqual([]);

      await userEvent.click(
        within(health()).getByRole('button', {
          name: 'Take back the ontology',
        }),
      );
      await userEvent.click(
        within(health()).getByRole('button', { name: 'Take back' }),
      );
      expect(calls(a, 'brain:ontology:takeBack')).toEqual([['b1']]);
      await waitFor(() => expect(changed).toHaveBeenCalled());
    });

    it('an accepted ontology that can be taken back is no finding: Health still says Nothing to do', () => {
      installFakeApi({});
      const t = tagged({ canTakeBack: true });
      t.backfill = { ...t.backfill!, unsure: [] };
      render(<BrainHealth brain={ready()} ontology={t} />);
      expect(health()).toHaveTextContent('Nothing to do');
      expect(
        within(health()).getByRole('button', {
          name: 'Take back the ontology',
        }),
      ).toBeInTheDocument();
    });

    it('moves the focus with each step of Take back', async () => {
      installFakeApi({ 'brain:ontology:takeBack': () => undefined });
      render(
        <BrainHealth
          brain={ready()}
          ontology={tagged({ canTakeBack: true })}
        />,
      );
      await userEvent.click(
        within(health()).getByRole('button', {
          name: 'Take back the ontology',
        }),
      );
      // Asked: the focus is on the answer that takes it back.
      expect(
        within(health()).getByRole('button', { name: 'Take back' }),
      ).toHaveFocus();
      await userEvent.click(
        within(health()).getByRole('button', { name: 'Keep' }),
      );
      // Kept: back on the button that asked.
      expect(
        within(health()).getByRole('button', {
          name: 'Take back the ontology',
        }),
      ).toHaveFocus();
      await userEvent.click(
        within(health()).getByRole('button', {
          name: 'Take back the ontology',
        }),
      );
      await userEvent.click(
        within(health()).getByRole('button', { name: 'Take back' }),
      );
      // Done: the line goes once the status is read again; the focus is on Health's heading.
      await waitFor(() =>
        expect(screen.getByRole('heading', { name: 'Health' })).toHaveFocus(),
      );
    });

    it('a refused Take back says why in place', async () => {
      installFakeApi({
        'brain:ontology:takeBack': () => {
          throw new Error('A colleague changed the module since.');
        },
      });
      render(
        <BrainHealth
          brain={ready()}
          ontology={tagged({ canTakeBack: true })}
        />,
      );
      await userEvent.click(
        within(health()).getByRole('button', {
          name: 'Take back the ontology',
        }),
      );
      await userEvent.click(
        within(health()).getByRole('button', { name: 'Take back' }),
      );
      expect(await within(health()).findByRole('alert')).toHaveTextContent(
        'A colleague changed the module since.',
      );
    });

    it('shows nothing of it below templates 18', () => {
      installFakeApi({});
      const b = brainWith();
      b.templatesVersion = 17;
      render(
        <BrainHealth brain={b} ontology={tagged({ canTakeBack: true })} />,
      );
      expect(health()).not.toHaveTextContent('Shellie was unsure');
      expect(
        within(health()).queryByRole('button', { name: /Take back/ }),
      ).not.toBeInTheDocument();
    });
  });
});
