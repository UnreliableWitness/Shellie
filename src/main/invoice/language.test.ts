import { describe, expect, it } from 'vitest';
import { readProjectPage, writeProjectPage } from '../../shared/projectPages';
import type { ProjectSave } from '../../shared/projectView';
import { testTask } from '../test-helpers/task';
import { createInvoiceLanguage, languageOfTag } from './language';

const facts = {
  name: 'Shop',
  tracker: { kind: 'azure-devops' as const, organization: 'o', project: 'p' },
  signIns: [],
  bots: [],
};
const page = (invoiceLanguage?: string) =>
  writeProjectPage(
    { ...facts, ...(invoiceLanguage && { invoiceLanguage }) },
    { summary: 'The shop.', body: '# Shop\n\nA note.\n', today: '2027-01-02' },
  );

function setup(text: string | null, connection?: string) {
  const saves: ProjectSave[] = [];
  const conn: { id: string; invoiceLanguage?: string } = {
    id: 'c1',
    invoiceLanguage: connection,
  };
  const language = createInvoiceLanguage({
    brainOf: () => (text === null ? null : { id: 'b1' }),
    page: async () => text,
    savePages: async (_id, s) => void saves.push(s),
    connectionOf: () => conn,
    patchConnection: async (_id, p) => void Object.assign(conn, p),
    locale: () => 'nl-BE',
  });
  return { language, saves, conn };
}
const task = testTask();

describe('the language of a project', () => {
  it('is the page’s, else the connection’s, else the computer’s', async () => {
    expect(await setup(page('French'), 'German').language.of(task)).toBe(
      'French',
    );
    expect(await setup(page(), 'German').language.of(task)).toBe('German');
    expect(await setup(null).language.of(task)).toBe('Dutch');
    expect(await setup('no page', 'German').language.of(task)).toBe('German');
  });

  it('is saved on the page, with what the page had', async () => {
    const s = setup(page());
    await s.language.set(task, 'French');
    expect(s.saves).toEqual([
      {
        project: {
          facts: { ...facts, invoiceLanguage: 'French' },
          base: facts,
        },
        repositories: [],
      },
    ]);
    expect(s.conn.invoiceLanguage).toBeUndefined();
    const same = setup(page('French'));
    await same.language.set(task, 'French');
    expect(same.saves).toEqual([]);
  });

  it('is kept with the connection where no page can hold it', async () => {
    for (const text of [null, 'no page']) {
      const s = setup(text);
      await s.language.set(task, 'French');
      expect(s.saves).toEqual([]);
      expect(s.conn.invoiceLanguage).toBe('French');
    }
  });

  it.each([
    ['nl-BE', 'Dutch'],
    ['en-GB', 'English'],
    ['fr', 'French'],
    ['', 'English'],
    ['??', 'English'],
  ])('of a computer on %j is %s', (tag, name) => {
    expect(languageOfTag(tag)).toBe(name);
  });
});

describe('the project page', () => {
  it('keeps the language when facts without it are saved, and is the same without one', () => {
    const was = page('French');
    const o = {
      summary: 'The shop.',
      body: '# Shop\n\nA note.\n',
      today: '2027-02-02',
    };
    const next = writeProjectPage(
      { ...facts, signIns: ['GitHub'] },
      { ...o, existing: was },
    );
    const read = readProjectPage(next);
    expect(read.ok && read.facts.invoiceLanguage).toBe('French');
    expect(page()).not.toContain('invoiceLanguage');
    expect(writeProjectPage(facts, { ...o, existing: page() })).toBe(page());
  });

  it('is read when the language in it is none', () => {
    const read = readProjectPage(
      page('French').replace('invoiceLanguage: French', 'invoiceLanguage: 7'),
    );
    expect(read.ok && read.facts).toEqual(facts);
  });
});
