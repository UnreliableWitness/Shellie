import { describe, expect, it } from 'vitest';
import { choicesOf, globMatcher, globTrails } from './glob';

describe('globMatcher', () => {
  it.each([
    ['*.ts', 'a.ts', true],
    ['*.ts', 'src/a.ts', false],
    ['./*.ts', 'a.ts', true],
    ['**/*.ts', 'a.ts', true],
    ['**/*.ts', 'src/deep/a.ts', true],
    ['src/**', 'src/deep/a.ts', true],
    ['src/**/x/*.ts', 'src/a/x/b/x/c.ts', true],
    ['src/**/x/*.ts', 'src/a/x/b/c.ts', false],
    ['**/*.{ts,tsx}', 'a.tsx', true],
    ['{src,lib}/{a,b}.ts', 'lib/b.ts', true],
    ['{a,b{c,d}}.ts', 'bd.ts', true],
    ['a?.ts', 'ab.ts', true],
    ['a?.ts', 'a.ts', false],
    ['app/[id]/*.tsx', 'app/[id]/page.tsx', true],
    ['a.ts', 'axts', false],
    ['*', '.env', true],
    // A dot at the start of a name is a letter like any other.
    ['*.pem', '.pem', true],
    ['**/.env', '.env', true],
    ['**/.env', 'a/.b/.env', true],
    ['**/.env', 'a/.env.local', false],
    ['**/.env.*', 'a/.env.local', true],
    // `**` is also no folder at all, so this closes the folder itself too.
    ['src/**', 'src', true],
    ['src/**', 'src/.git/x', true],
    ['src/**', 'src2/a', false],
    ['src/**', 'lib/src/a', false],
    ['**/{.env,*.{pem,key}}', 'a/b.key', true],
    ['**/{.env,*.{pem,key}}', '.env', true],
    // One choice is no choice: the braces are letters.
    ['{a}', '{a}', true],
    ['{a}', 'a', false],
  ])('%s and %s: %s', (pattern, file, expected) => {
    expect(globMatcher(pattern)!(file)).toBe(expected);
  });

  it('has no pattern that keeps it busy', () => {
    const start = Date.now();
    const long = 'a'.repeat(250);
    globMatcher(`${'*a'.repeat(140)}b`)!(long);
    globMatcher(`${'**/a/'.repeat(55)}b`)!('a/'.repeat(1000));
    expect(globMatcher('{1..3000000}')!('1')).toBe(false);
    expect(globMatcher('{a,b}'.repeat(50))).toBeNull();
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe('globTrails', () => {
  const names = ['a', 'b', 'ab', '.env'];
  const paths = [1, 2, 3, 4].flatMap((depth) =>
    Array.from({ length: names.length ** depth }, (_, n) =>
      Array.from(
        { length: depth },
        (_, i) => names[Math.floor(n / names.length ** i) % names.length]!,
      ),
    ),
  );

  it.each([
    'a',
    'a/b',
    'a/**',
    '**/a/b',
    '**/.env',
    'a/**/b',
    'a/**/**/b/*',
    '**/a/**/b',
    '*/a?',
    '{a,b/**}/{ab,.env}',
  ])('says of %s what globMatcher says of the path or a folder of it', (p) => {
    const isMatch = globMatcher(p)!;
    const trails = globTrails(choicesOf(p)!.map((c) => c.split('/')));
    for (const path of paths) {
      const end = path.reduce(trails.step, trails.start);
      const isAny = path.some((_, i) =>
        isMatch(path.slice(0, i + 1).join('/')),
      );
      expect(end.isHit, path.join('/')).toBe(isAny);
    }
  });
});
