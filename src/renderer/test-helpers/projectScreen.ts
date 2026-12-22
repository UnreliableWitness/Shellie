import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/** The Project screen's map of parts. */
export const partMap = () =>
  screen.findByRole('region', { name: 'How the parts fit together' });

/**
 * Chooses a part on the map and gives its detail beside it; `change` (the default) opens its form with Change when it
 * has one closed, as the repository cards were before the map.
 */
export async function partOf(
  name: string,
  { change = true }: { change?: boolean } = {},
): Promise<HTMLElement> {
  const card = within(await partMap()).getByRole('button', { name });
  if (card.getAttribute('aria-pressed') !== 'true') await userEvent.click(card);
  const part = await screen.findByRole('region', { name: `Part ${name}` });
  const open = within(part).queryByRole('button', { name: 'Change' });
  if (change && open) await userEvent.click(open);
  return part;
}

/** The project's form, opened with Change these under the map. */
export async function projectForm(): Promise<HTMLElement> {
  const good = await screen.findByRole('region', { name: 'Good to know' });
  const opened = screen.queryByRole('region', { name: 'Project' });
  if (opened) return opened;
  await userEvent.click(
    within(good).getByRole('button', { name: 'Change these' }),
  );
  return screen.getByRole('region', { name: 'Project' });
}

/** Opens the fold "How Shellie runs it" of a part's detail. */
export async function runsIt(part: HTMLElement): Promise<void> {
  const fold = within(part).getByRole('button', {
    name: 'How Shellie runs it',
  });
  if (fold.getAttribute('aria-expanded') !== 'true')
    await userEvent.click(fold);
}

/** The selected option's words of a select. */
const chosenText = (s: HTMLSelectElement) =>
  s.options[s.selectedIndex]?.textContent ?? '';

/** A part form's relation lines as "phrase part", such as "gets its data from web". */
export function linesIn(form: HTMLElement): string[] {
  const how = within(form).queryAllByRole('combobox', {
    name: /uses the other part, line \d+$/,
  }) as HTMLSelectElement[];
  const to = within(form).queryAllByRole('combobox', {
    name: /^The other part, line \d+$/,
  }) as HTMLSelectElement[];
  return how.map((h, i) => `${chosenText(h)} ${chosenText(to[i])}`);
}

/** Adds a relation line in a part's form: Add a line, then its phrase and its part, when given. */
export async function addLine(
  form: HTMLElement,
  phrase?: string,
  part?: string,
): Promise<void> {
  await userEvent.click(
    within(form).getByRole('button', { name: 'Add a line' }),
  );
  const n = within(form).getAllByRole('combobox', {
    name: /^The other part, line \d+$/,
  }).length;
  if (phrase)
    await userEvent.selectOptions(
      within(form).getByRole('combobox', {
        name: new RegExp(`uses the other part, line ${n}$`),
      }),
      phrase,
    );
  if (part)
    await userEvent.selectOptions(
      within(form).getByRole('combobox', { name: `The other part, line ${n}` }),
      part,
    );
}
