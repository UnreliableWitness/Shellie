import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectReport } from '../../../../shared/projectReport';
import { useStore } from '../../../store';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { setupSection } from '../../../test-helpers/projectComputerHarness';
import {
  allOk,
  apiMaven,
  apiNode,
  botsOn,
  botsWait,
  missing,
  pages,
  reportOf,
  signIn,
  webFetching,
  webMissing,
} from '../../../test-helpers/projectReportFixture';
import { ComputerSummary, ProjectComputer } from './ProjectComputer';

afterEach(() => useStore.setState({ connectionId: null }));

const lineOf = (s: HTMLElement, text: string) =>
  within(s).getByText(text).closest('li')!;

describe('ProjectComputer', () => {
  it('folds to its summary when everything is ready, and opens on request', async () => {
    const user = userEvent.setup();
    const t = setupSection(allOk);
    const s = await t.section();
    expect(
      await within(s).findByText('Ready to work on this project.'),
    ).toBeTruthy();
    expect(within(s).queryByText('api is here.')).toBeNull();
    const show = within(s).getByRole('button', {
      name: 'Show what was checked',
    });
    expect(show).toHaveAttribute('aria-expanded', 'false');
    const controls = show.getAttribute('aria-controls')!;
    expect(document.getElementById(controls)).not.toBeNull();
    await user.click(show);
    expect(within(s).getByText('api is here.')).toBeTruthy();
    expect(
      within(s).getByText(
        "Shellie checks the tracker's sign-in, repositories and the tools it knows. It runs nothing a page names.",
      ),
    ).toBeTruthy();
    await user.click(
      within(s).getByRole('button', { name: 'Hide what was checked' }),
    );
    expect(within(s).queryByText('api is here.')).toBeNull();
  });

  it('opens when something needs the person, with the lines grouped, marked and their state in words', async () => {
    const t = setupSection(missing);
    const s = await t.section();
    expect(
      await within(s).findByText(
        '3 things need you. 1 thing to check yourself.',
      ),
    ).toBeTruthy();
    expect(
      within(s)
        .getAllByRole('group')
        .map((g) => g.getAttribute('aria-label')),
    ).toEqual(['Project', 'Repositories', 'Agent', 'Bots']);
    const repos = within(s).getByRole('group', { name: 'Repositories' });
    expect(
      within(repos)
        .getAllByRole('listitem')
        .filter((li) => li.classList.contains('setup-line'))
        // What a screen reader hears: the state word, then the sentence once (the shown text is hidden from it).
        .map(
          (li) =>
            li.querySelector('.setup-line-body .visually-hidden')?.textContent,
        ),
    ).toEqual([
      'Ready: api is here.',
      `Missing: ${apiNode.text}`,
      'Missing: api needs Go 1.22 or newer. Go is not on this computer.',
      'To check yourself: maven 3.9.',
      'Missing: web is not on this computer.',
    ]);
    const mark = (text: string) =>
      lineOf(s, text).querySelector('.setup-mark')!;
    expect(mark('api is here.').className).toContain('is-ok');
    expect(mark(apiNode.text).className).toContain('is-problem');
    expect(mark(apiMaven.text).className).toContain('is-self');
    expect(mark(apiMaven.text).className).not.toContain('is-problem');
  });

  it('never ticks a bots line that waits for the person; ticks it when every bot is on', async () => {
    const t = setupSection(reportOf([pages, botsWait]));
    let s = await t.section();
    await t.rebuilt(reportOf([pages, botsWait]));
    await userEvent.click(
      await within(s).findByRole('button', { name: 'Show what was checked' }),
    );
    const wait = lineOf(s, botsWait.text);
    expect(wait.querySelector('.setup-mark')!.className).toBe(
      'setup-mark is-self',
    );
    expect(wait.querySelector('.setup-mark')!.textContent).toBe('');
    expect(within(wait).getByText(/^Yours to look at: /)).toBeTruthy();
    t.view.unmount();

    setupSection(reportOf([pages, botsOn]));
    s = await screen.findByRole('region', { name: 'This computer' });
    await userEvent.click(
      await within(s).findByRole('button', { name: 'Show what was checked' }),
    );
    expect(
      lineOf(s, botsOn.text).querySelector('.setup-mark')!.className,
    ).toContain('is-ok');
  });

  it('a fold made while all was ready gives way when something needs the person; one made over problems stays', async () => {
    const user = userEvent.setup();
    const t = setupSection(allOk);
    const s = await t.section();
    await user.click(
      await within(s).findByRole('button', { name: 'Show what was checked' }),
    );
    await user.click(
      within(s).getByRole('button', { name: 'Hide what was checked' }),
    );
    await t.rebuilt(missing);
    expect(await within(s).findByText(apiNode.text)).toBeTruthy();
    // Folded now, over problems: a rebuild with other problems keeps it folded.
    await user.click(
      within(s).getByRole('button', { name: 'Hide what was checked' }),
    );
    await t.rebuilt(reportOf([pages, apiNode, webMissing]));
    expect(within(s).queryByText(apiNode.text)).toBeNull();
  });

  it('can be folded while something needs the person', async () => {
    const user = userEvent.setup();
    const t = setupSection(missing);
    const s = await t.section();
    await within(s).findByText(apiNode.text);
    await user.click(
      within(s).getByRole('button', { name: 'Hide what was checked' }),
    );
    expect(within(s).queryByText(apiNode.text)).toBeNull();
    expect(
      within(s).getByText('3 things need you. 1 thing to check yourself.'),
    ).toBeTruthy();
  });

  it('marks a line that could not be checked with the quiet ring, and opens for it', async () => {
    const t = setupSection(
      reportOf([pages, { ...signIn, state: 'unknown', text: 'Not read.' }]),
    );
    const s = await t.section();
    expect(
      await within(s).findByText('1 thing could not be checked.'),
    ).toBeTruthy();
    const l = lineOf(s, 'Not read.');
    expect(l.querySelector('.setup-mark')!.className).toBe('setup-mark');
    expect(within(l).getByText(/^Not checked: /)).toBeTruthy();
  });

  it('Check again asks for a fresh report, says it is checking and keeps the old lines meanwhile', async () => {
    const user = userEvent.setup();
    let answer!: (r: ProjectReport) => void;
    const t = setupSection(missing, {
      'project:report': (_id, o) =>
        o?.fresh ? new Promise<ProjectReport>((r) => (answer = r)) : missing,
    });
    const s = await t.section();
    await within(s).findByText(apiNode.text);
    await user.click(within(s).getByRole('button', { name: 'Check again' }));
    expect(t.calls('project:report').at(-1)).toEqual([
      'c1',
      { fresh: true, brainId: 'b1' },
    ]);
    expect(within(s).getByRole('button', { name: 'Checking…' })).toBeDisabled();
    expect(within(s).getByText(apiNode.text)).toBeTruthy();
    await act(async () => answer(allOk));
    expect(
      await within(s).findByRole('button', { name: 'Check again' }),
    ).toBeEnabled();
    expect(
      within(s).queryByText(
        'The check could not be finished. These are the last answers.',
      ),
    ).toBeNull();
    expect(t.actions()).toContainEqual({ action: 'project-computer-again' });
  });

  it('a failed Check again says so and keeps the last answers', async () => {
    const user = userEvent.setup();
    const t = setupSection(missing, {
      'project:report': (_id, o) => {
        if (o?.fresh) throw new Error('no');
        return missing;
      },
    });
    const s = await t.section();
    await within(s).findByText(apiNode.text);
    await user.click(within(s).getByRole('button', { name: 'Check again' }));
    expect(
      await within(s).findByText(
        'The check could not be finished. These are the last answers.',
      ),
    ).toBeTruthy();
    expect(within(s).getByText(apiNode.text)).toBeTruthy();
  });

  it('starts anew for another connection: no Checking… and no fold carried over', async () => {
    const user = userEvent.setup();
    const t = setupSection(missing, {
      'project:report': (_id, o) =>
        o?.fresh ? new Promise<ProjectReport>(() => undefined) : missing,
    });
    const s = await t.section();
    await within(s).findByText(apiNode.text);
    await user.click(
      within(s).getByRole('button', { name: 'Hide what was checked' }),
    );
    await user.click(within(s).getByRole('button', { name: 'Check again' }));
    t.view.rerender(<ProjectComputer {...t.props} connectionId="c2" />);
    const s2 = await t.section();
    expect(
      await within(s2).findByRole('button', { name: 'Check again' }),
    ).toBeEnabled();
    expect(within(s2).getByText(apiNode.text)).toBeTruthy();
  });

  it('follows a rebuilt report', async () => {
    const t = setupSection(missing);
    const s = await t.section();
    await within(s).findByText('3 things need you. 1 thing to check yourself.');
    await t.rebuilt(allOk);
    expect(
      await within(s).findByText('Ready to work on this project.'),
    ).toBeTruthy();
  });

  it('says one quiet sentence when the project has no page', async () => {
    setupSection(null);
    expect(
      await screen.findByText(
        'Once the project page is in the brain, Shellie checks what this computer needs for it.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'This computer' })).toBeNull();
  });

  it('says when the report could not be read, with Check again', async () => {
    setupSection(null, {
      'project:report': () => {
        throw new Error('no');
      },
    });
    expect(
      await screen.findByText('This computer could not be checked.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
  });

  it('reads nothing without a connection', () => {
    const fake = installFakeApi({});
    const { container } = render(
      <ProjectComputer connectionId={null} brainId="b1" fetches={{}} />,
    );
    expect(container.textContent).toBe('');
    expect(fake.calls.some((c) => c.channel === 'project:report')).toBe(false);
  });
});

describe('ComputerSummary', () => {
  it('shows the summary and See what is missing, which opens the Project view', async () => {
    const user = userEvent.setup();
    const fake = installFakeApi({ 'project:report': () => missing });
    const go = vi.fn();
    useStore.setState({ go });
    render(<ComputerSummary connectionId="c1" brainId="b1" seeMissing />);
    expect(
      await screen.findByText(
        'This computer: 3 things need you. 1 thing to check yourself.',
      ),
    ).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'See what is missing' }),
    );
    expect(go).toHaveBeenCalledWith({
      kind: 'brain',
      brainId: 'b1',
      focus: 'project',
    });
    expect(
      fake.tracked.some(
        (t) =>
          t.type === 'event' &&
          (t as { props?: { action?: string } }).props?.action ===
            'project-computer-open',
      ),
    ).toBe(true);
  });

  it('asks for its own brain’s report, and offers nothing to see for repositories only being fetched', async () => {
    const fake = installFakeApi({
      'project:report': () => reportOf([pages, webFetching]),
    });
    render(<ComputerSummary connectionId="c1" brainId="b1" seeMissing />);
    expect(
      await screen.findByText('This computer: 1 repository is being fetched.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(
      fake.calls
        .filter((c) => c.channel === 'project:report')
        .map((c) => c.args),
    ).toEqual([['c1', { brainId: 'b1' }]]);
  });

  it('shows another brain’s report as none of its own', async () => {
    installFakeApi({
      'project:report': () => ({ ...missing, brainId: 'b2' }),
    });
    render(<ComputerSummary connectionId="c1" brainId="b1" seeMissing />);
    expect(
      await screen.findByText(
        'Once the project page is in the brain, Shellie checks what this computer needs for it.',
      ),
    ).toBeTruthy();
  });

  it('offers nothing to see when the computer is ready', async () => {
    installFakeApi({ 'project:report': () => allOk });
    render(<ComputerSummary connectionId="c1" brainId="b1" seeMissing />);
    expect(
      await screen.findByText('This computer: Ready to work on this project.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says one quiet sentence without a project page, and when the report could not be read', async () => {
    installFakeApi({ 'project:report': () => null });
    const { unmount } = render(
      <ComputerSummary connectionId="c1" brainId="b1" />,
    );
    expect(
      await screen.findByText(
        'Once the project page is in the brain, Shellie checks what this computer needs for it.',
      ),
    ).toBeTruthy();
    unmount();
    installFakeApi({
      'project:report': () => {
        throw new Error('no');
      },
    });
    render(<ComputerSummary connectionId="c1" brainId="b1" />);
    expect(
      await screen.findByText('This computer could not be checked.'),
    ).toBeTruthy();
  });
});
