import { expect, it } from 'vitest';
import { ITEM_TEXT_MAX, ITEM_TITLE_MAX } from '../../shared/workItemForm';
import { itemPrompt, readItemDraft } from './itemDraft';

it('reads the title from the first line and the text below it', () => {
  expect(
    readItemDraft(
      '# Title: Show the **delivery** date\n\nThe page says when.\n\n- A',
    ),
  ).toEqual({
    title: 'Show the delivery date',
    text: 'The page says when.\n\n- A',
  });
  expect(readItemDraft('```markdown\nFix it\n\nBecause.\n```')).toEqual({
    title: 'Fix it',
    text: 'Because.',
  });
});

it('gives nothing for a reply without a title or a text, and keeps within what a tracker takes', () => {
  expect(readItemDraft('  ')).toBeNull();
  expect(readItemDraft('Only a title')).toBeNull();
  const long = readItemDraft(`${'word '.repeat(200)}\n\n${'x '.repeat(9000)}`)!;
  expect(long.title.length).toBeLessThanOrEqual(ITEM_TITLE_MAX);
  expect(long.text.length).toBeLessThanOrEqual(ITEM_TEXT_MAX);
});

it('asks with what was said and done, and works before anything was', () => {
  const c = { name: 'heisenbug', brief: 'My note', turns: [], changes: null };
  expect(itemPrompt(c)).toContain('My note');
  expect(itemPrompt(c)).toContain('(none)');
  const full = itemPrompt({
    ...c,
    turns: [{ who: 'Developer', text: 'Show the date' } as never],
    changes: { log: 'Add the date', stat: 'a.ts | 2', diff: '+date' },
  });
  for (const part of ['Show the date', 'Add the date', '+date'])
    expect(full).toContain(part);
});
