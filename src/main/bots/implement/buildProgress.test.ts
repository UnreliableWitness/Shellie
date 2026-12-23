import { describe, expect, it } from 'vitest';
import { buildStepOf, STEP_MAX } from './buildProgress';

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
    expect(step('Read', { file_path: '/Users/x/private.txt' })).toBe('Reading');
    expect(step('Read', { file_path: '/w/shop/../../etc/x' })).toBe('Reading');
    expect(step('Read', { file_path: '/w/shopping/a.ts' })).toBe('Reading');
    expect(step('Write', { file_path: '/out/report.json' })).toBe('Writing');
    expect(step('Grep', { pattern: 'password' })).toBe('Searching the code');
  });

  it.each([
    ['npm test', 'Running npm test'],
    ['cd /w/shop && npm run build -- --token abc', 'Running npm run build'],
    ['DB_PASSWORD=hunter2 npm test', 'Running npm test'],
    ['npx vitest run src/a.test.ts', 'Running npx vitest run'],
    ['./gradlew test | tee out', 'Running gradlew test'],
    ['git commit -m "Token abc"', 'Running git commit'],
    ['curl -H "Authorization: Bearer abc" https://x', 'Running curl'],
    ['mysql hunter', 'Running mysql'],
    ['API_KEY=abc', 'Running a command'],
    ['PASS="correct horse battery" npm test', 'Running npm test'],
    ["PASS='correct horse' ./run.sh", 'Running run.sh'],
    ['A=1 PASS="x; horse" && npm test', 'Running npm test'],
    ['export PASS="correct horse"; npm test', 'Running npm test'],
    ['cd "/w/my shop" 2>&1 && npm test', 'Running npm test'],
    ['PASS=correct" horse battery" npm test', 'Running npm test'],
    ['PASS="correct horse', 'Running a command'],
    ['PASS="correct \\" horse" npm test', 'Running a command'],
    ['PASS=correct\\ horse npm test', 'Running a command'],
    ['PASS=$(pass show horse) npm test', 'Running a command'],
    ['PASS=(correct horse) npm test', 'Running a command'],
    ['PASS= horse npm test', 'Running a command'],
    ['"correct horse" npm', 'Running a command'],
    ['npm "horse" test', 'Running npm'],
    ['$env:PASS = "correct horse"; npm test', 'Running a command'],
    ['$(cat x)', 'Running a command'],
    ["PASS=$'a\\' correct horse' npm test", 'Running a command'],
    ["PASS=$'a\\' horse '; correct horse", 'Running a command'],
    ['PASS=$"correct horse" npm test', 'Running a command'],
    ["npm run $'a\\' horse '", 'Running npm run'],
    ['cat <<EOF\ncorrect horse\nEOF', 'Running cat'],
    ['cd /w <<EOF\ncorrect horse\nEOF', 'Running a command'],
    ['A=1 <<-EOF\ncorrect horse\nEOF', 'Running a command'],
    ['export A <<<horse; correct horse', 'Running a command'],
    ['npm<<EOF run\ncorrect horse\nEOF', 'Running a command'],
  ])('tells of `%s` only what holds no secret', (command, words) => {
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
    expect(tool('bash', 'running', { command: 'mysql -phunter2' })).toBe(
      'Running mysql',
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
});
