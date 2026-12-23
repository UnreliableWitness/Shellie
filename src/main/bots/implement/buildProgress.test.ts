import { describe, expect, it } from 'vitest';
import { agentSaid, STEP_MAX } from './buildProgress';

const hide = (t: string) => t.replaceAll('/w/shop', 'shop');
/** What a line does; null for one that does nothing. */
const buildStepOf = (l: string, worktrees: string[]) =>
  agentSaid(l, worktrees, hide).find((x) => x.kind === 'did')?.text ?? null;

const line = (name: string, input: Record<string, unknown>) =>
  JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id: 't', name, input }] },
  });
const step = (name: string, input: Record<string, unknown>) =>
  buildStepOf(line(name, input), ['/w/shop', 'C:\\w\\api']);
const runs = (command: string) => step('Bash', { command });

describe('what the builder is doing, in words', () => {
  it('names a file by its place in the worktree, and no other', () => {
    expect(step('Edit', { file_path: '/w/shop/basket/discount.ts' })).toBe(
      'Editing basket/discount.ts',
    );
    expect(step('Read', { file_path: 'C:\\w\\api\\src\\a.cs' })).toBe(
      'Reading src/a.cs',
    );
    expect(step('Read', { file_path: '/Users/x/private.txt' })).toBe(
      'Reading a file outside the worktrees',
    );
    expect(step('Read', { file_path: '/w/shop/../../etc/x' })).toBe(
      'Reading a file outside the worktrees',
    );
    expect(step('Read', { file_path: '/w/shopping/a.ts' })).toBe(
      'Reading a file outside the worktrees',
    );
    expect(step('Write', { file_path: '/out/report.json' })).toBe(
      'Writing a file outside the worktrees',
    );
    expect(step('Grep', { pattern: 'password' })).toBe('Searching the code');
  });

  it.each([
    ['npm test', 'Running npm test'],
    [
      'cd /w/shop && npm run build -- --watch=false',
      'Running cd shop && npm run build -- --watch=false',
    ],
    ['git commit -m "Keep the code"', 'Running git commit -m "Keep the code"'],
    ['\n  npm   test \n', 'Running npm test'],
    ['cat <<EOF > a.txt\r\nsome text\r\nEOF', 'Running cat <<EOF > a.txt …'],
    ['', 'Running a command'],
    [`echo ${'x'.repeat(500)}`, `Running echo ${'x'.repeat(194)}…`],
  ])('shows the first line of `%s`, without the folders', (command, words) => {
    expect(runs(command)).toBe(words);
  });

  it('tells of an OpenCode tool when it starts, not again when it is done', () => {
    const tool = (name: string, status: string, input: unknown) =>
      buildStepOf(
        JSON.stringify({
          type: 'tool_use',
          part: {
            tool: name,
            state: { status, input, title: 'mysql -phunter2' },
          },
        }),
        ['/w/shop'],
      );
    const file = { filePath: '/w/shop/a.ts' };
    expect(tool('read', 'running', file)).toBe('Reading a.ts');
    expect(tool('apply_patch', 'running', file)).toBe('Editing a.ts');
    expect(tool('bash', 'running', { command: 'mysql -h db' })).toBe(
      'Running mysql -h db',
    );
    expect(tool('read', 'completed', file)).toBeNull();
  });

  it('is never longer than a page has room for', () => {
    const long = `/w/shop/${'deep/'.repeat(60)}a.ts`;
    expect(step('Edit', { file_path: long })!.length).toBeLessThanOrEqual(
      STEP_MAX,
    );
  });

  it('says nothing for a line that starts nothing', () => {
    expect(buildStepOf('not json', [])).toBeNull();
    expect(buildStepOf('null', [])).toBeNull();
    expect(buildStepOf('{"type":"result"}', [])).toBeNull();
  });

  it('has the agent’s own words, in the order they came, and not its report', () => {
    const message = (...content: unknown[]) =>
      agentSaid(
        JSON.stringify({ type: 'assistant', message: { content } }),
        ['/w/shop'],
        hide,
      );
    expect(
      message(
        { type: 'thinking', thinking: 'secret thoughts' },
        { type: 'text', text: 'The code is in\n/w/shop/a.ts.' },
        {
          type: 'tool_use',
          name: 'Read',
          input: { file_path: '/w/shop/a.ts' },
        },
        { type: 'tool_use', name: 'Bash', input: { command: 'npm test' } },
      ),
    ).toEqual([
      { kind: 'said', text: 'The code is in shop/a.ts.' },
      { kind: 'did', text: 'Reading a.ts' },
      { kind: 'did', text: 'Running npm test' },
    ]);
    expect(
      message({ type: 'text', text: '```json\n{"result":"done"}' }),
    ).toEqual([]);
    expect(
      message({ type: 'text', text: 'word '.repeat(500) })[0].text,
    ).toHaveLength(400);
    expect(message(null)).toEqual([]);
    expect(
      agentSaid(
        JSON.stringify({
          type: 'text',
          part: { text: 'I look at the basket.' },
        }),
        [],
      ),
    ).toEqual([{ kind: 'said', text: 'I look at the basket.' }]);
  });
});
