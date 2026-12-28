import { describe, expect, it } from 'vitest';
import {
  branchName,
  classifyPaths,
  countChangedLines,
  isTestFile,
  prBody,
  prTitle,
  validateImplementResult,
  verifyBundle,
} from './publish-checks.mjs';

describe('branchName', () => {
  it('makes agent/issues/<n>-<slug> from the title', () => {
    expect(branchName(132, 'Opening release notes fails!')).toBe(
      'agent/issues/132-opening-release-notes-fails',
    );
  });
  it('cuts long titles at 40 characters without a trailing dash, and copes with no letters', () => {
    const b = branchName(
      7,
      'A very long title about the thing that breaks in the editor menu',
    );
    expect(b.length).toBeLessThanOrEqual('agent/issues/7-'.length + 40);
    expect(b.endsWith('-')).toBe(false);
    expect(branchName(8, '!!!')).toBe('agent/issues/8-fix');
  });
});

describe('isTestFile', () => {
  it('is true for test files and test helpers', () => {
    for (const f of [
      'src/main/secrets/RunHub.test.ts',
      'a/b.test.tsx',
      'tools/x.test.mjs',
      'src/main/test-helpers/ptyHost.ts',
    ])
      expect(isTestFile(f)).toBe(true);
  });
  it('is false for everything else', () => {
    for (const f of [
      'src/main/secrets/RunHub.ts',
      'package.json',
      'src/latest.ts',
    ])
      expect(isTestFile(f)).toBe(false);
  });
});

describe('classifyPaths', () => {
  it('splits the test files out of the owner-only paths', () => {
    const r = classifyPaths([
      'src/main/secrets/RunHub.test.ts',
      'package.json',
    ]);
    expect(r.ownerOnly).toEqual([
      'src/main/secrets/RunHub.test.ts',
      'package.json',
    ]);
    expect(r.ownerOnlyTests).toEqual(['src/main/secrets/RunHub.test.ts']);
  });
  it('counts an owner-only test file as a test only under src/', () => {
    const outside = [
      '.claude/skills/test-helpers/SKILL.md',
      'scripts/test-helpers/a.mjs',
      'scripts/x.test.mjs',
    ];
    const inside = [
      'src/main/secrets/RunHub.test.ts',
      'src/main/secrets/test-helpers/x.ts',
    ];
    const r = classifyPaths([...outside, ...inside]);
    expect(r.ownerOnly).toEqual([...outside, ...inside]);
    expect(r.ownerOnlyTests).toEqual(inside);
  });
  it('finds denied and owner-only paths', () => {
    const r = classifyPaths([
      '.github/workflows/ci.yml',
      '.github/agents/trusted.yml',
      '.github/CODEOWNERS',
      '.claude/skills/sdlc-triage/SKILL.md',
      'tools/agents/x.mjs',
      'tools/release/next-version.mjs',
      'src/main/secrets/a/b.ts',
      'package.json',
      'forge.config.mts',
      'src/main/x.ts',
      '.github/ISSUE_TEMPLATE/bug.yml',
    ]);
    expect(r.denied).toEqual([
      '.github/workflows/ci.yml',
      '.github/agents/trusted.yml',
      '.github/CODEOWNERS',
      '.claude/skills/sdlc-triage/SKILL.md',
      'tools/agents/x.mjs',
      'tools/release/next-version.mjs',
    ]);
    expect(r.ownerOnly).toEqual([
      'src/main/secrets/a/b.ts',
      'package.json',
      'forge.config.mts',
    ]);
  });
});

describe('files that run in the release and agent jobs', () => {
  it('refuses the build, packaging and signing scripts', () => {
    const files = [
      'tools/ci/make-mac.sh',
      'tools/ci/retried.mjs',
      'tools/forge/smoke.mjs',
      'tools/forge/packageFilter.mjs',
      'tools/windows-sign/sign.cjs',
    ];
    expect(classifyPaths(files).denied).toEqual(files);
  });
  it('leaves a config that a tool would pick up by its name to the owner, also a new one', () => {
    const files = [
      'forge.config.js',
      'vite.config.ts',
      'vitest.config.mts',
      'postcss.config.mjs',
      '.postcssrc.json',
      'npm-shrinkwrap.json',
      'binding.gyp',
    ];
    expect(classifyPaths(files).ownerOnly).toEqual(files);
  });
  it('sees a path in other capitals: Windows and macOS write it to the same file', () => {
    expect(classifyPaths(['Tools/CI/make-mac.sh']).denied).toHaveLength(1);
    expect(classifyPaths(['Package.json']).ownerOnly).toHaveLength(1);
  });
  it('refuses a node_modules at any depth, a link by that name too', () => {
    const files = [
      'node_modules/a/index.js',
      'src/node_modules/a/index.js',
      'tools/agents/node_modules/yaml/index.js',
      'reader/site/x/node_modules/@a/b/package.json',
      'src/main/node_modules',
      'node_modules',
    ];
    expect(classifyPaths(files).denied).toEqual(files);
    expect(classifyPaths(['src/node_modules.ts']).denied).toEqual([]);
  });
  it('leaves the lint and format configs to the owner, in every folder', () => {
    const files = [
      '.oxlintrc.json',
      'src/.oxlintrc.jsonc',
      'oxlint.config.ts',
      'src/main/oxlint.config.mts',
      '.oxfmtrc.json',
      'src/.oxfmtrc.jsonc',
      'oxfmt.config.ts',
      'src/oxfmt.config.mts',
    ];
    expect(classifyPaths(files).ownerOnly).toEqual(files);
  });
  it('leaves app code to the agents', () => {
    const files = ['src/main/x.ts', 'src/renderer/App.tsx', 'docs/agents.md'];
    expect(classifyPaths(files)).toEqual({
      denied: [],
      ownerOnly: [],
      ownerOnlyTests: [],
    });
  });
});

describe('countChangedLines', () => {
  it('adds additions and deletions, skipping the lock file, CLAUDE.md and binaries', () => {
    const numstat = [
      '10\t2\tsrc/a.ts',
      '500\t300\tpackage-lock.json',
      '3\t0\tCLAUDE.md',
      '-\t-\tassets/x.png',
      '1\t1\tsrc/b.ts',
    ].join('\n');
    expect(countChangedLines(numstat)).toBe(14);
    expect(countChangedLines('')).toBe(0);
  });
});

describe('verifyBundle', () => {
  const good = {
    heads: ['refs/heads/agent/issues/1-x'],
    branch: 'agent/issues/1-x',
    isAncestor: true,
    commitCount: 2,
  };
  it('accepts one head on the base with 1-50 commits', () => {
    expect(verifyBundle(good)).toEqual({ ok: true });
  });
  it('refuses extra heads, a wrong name, a foreign base and empty or huge histories', () => {
    expect(
      verifyBundle({ ...good, heads: [...good.heads, 'refs/heads/main'] }).ok,
    ).toBe(false);
    expect(verifyBundle({ ...good, heads: ['refs/heads/main'] }).ok).toBe(
      false,
    );
    expect(verifyBundle({ ...good, isAncestor: false }).ok).toBe(false);
    expect(verifyBundle({ ...good, commitCount: 0 }).ok).toBe(false);
    expect(verifyBundle({ ...good, commitCount: 51 }).ok).toBe(false);
  });
});

describe('validateImplementResult', () => {
  it('accepts done and blocked', () => {
    expect(
      validateImplementResult({
        status: 'done',
        prTitle: 'Fix it',
        prBody: 'body',
        risk: 'low',
      }).ok,
    ).toBe(true);
    expect(
      validateImplementResult({ status: 'blocked', reason: 'needs a decision' })
        .ok,
    ).toBe(true);
  });
  it('refuses multi-line or long titles, empty bodies, bad risk and unknown statuses', () => {
    expect(
      validateImplementResult({
        status: 'done',
        prTitle: 'a\nb',
        prBody: 'x',
        risk: 'low',
      }).ok,
    ).toBe(false);
    expect(
      validateImplementResult({
        status: 'done',
        prTitle: 'a'.repeat(121),
        prBody: 'x',
        risk: 'low',
      }).ok,
    ).toBe(false);
    expect(
      validateImplementResult({
        status: 'done',
        prTitle: 'a',
        prBody: '',
        risk: 'low',
      }).ok,
    ).toBe(false);
    expect(
      validateImplementResult({
        status: 'done',
        prTitle: 'a',
        prBody: 'x',
        risk: 'none',
      }).ok,
    ).toBe(false);
    expect(validateImplementResult({ status: 'blocked' }).ok).toBe(false);
    expect(validateImplementResult(null).ok).toBe(false);
  });
});

describe('prTitle and prBody', () => {
  it('adds the issue number once', () => {
    expect(prTitle('Open release notes', 132)).toBe(
      'Open release notes (#132)',
    );
    expect(prTitle('Open release notes (#132)', 132)).toBe(
      'Open release notes (#132)',
    );
  });
  it('ends with Fixes and the Claude Code line, with the agent checks in between', () => {
    const b = prBody('What changed', 132, ['npm test failed']);
    expect(b.startsWith('What changed')).toBe(true);
    expect(b).toContain('### Agent checks\n\n- npm test failed');
    expect(b).toContain('Fixes #132');
    expect(
      b
        .trimEnd()
        .endsWith(
          '🤖 Generated with [Claude Code](https://claude.com/claude-code)',
        ),
    ).toBe(true);
    expect(prBody('x', 1, [])).not.toContain('Agent checks');
  });

  describe('closing keywords in agent text', () => {
    it('cannot make the PR close another issue', () => {
      const b = prBody('This fixes #42 and Closes: #43; resolves #44', 132, []);
      expect(b).not.toMatch(
        /\b(fix(es|ed)?|close[sd]?|resolve[sd]?):?\s+#4[234]\b/i,
      );
      expect(b).toContain('refs #42');
      expect(b).toContain('Fixes #132');
    });
  });
});

describe('stage 3 path rules', () => {
  it('makes config, scripts and the lock file owner-only', () => {
    const r = classifyPaths([
      '.claude/settings.json',
      'scripts/fix-node-pty-perms.mjs',
      '.npmrc',
      '.mcp.json',
      'vite.main.config.mts',
      'vitest.config.mts',
      'package-lock.json',
      'src/x.ts',
    ]);
    expect(r.ownerOnly).toEqual([
      '.claude/settings.json',
      'scripts/fix-node-pty-perms.mjs',
      '.npmrc',
      '.mcp.json',
      'vite.main.config.mts',
      'vitest.config.mts',
      'package-lock.json',
    ]);
  });
  it('makes any CLAUDE.md change owner-only: change notes go to docs/changes/', () => {
    expect(classifyPaths(['CLAUDE.md']).ownerOnly).toEqual(['CLAUDE.md']);
    expect(
      classifyPaths(['docs/changes/2026-10-26-135-apm-targets.md']).ownerOnly,
    ).toEqual([]);
    expect(classifyPaths(['.claude/skills/sdlc-x/SKILL.md']).denied).toEqual([
      '.claude/skills/sdlc-x/SKILL.md',
    ]);
  });
  it('does not count docs/changes/ notes toward the size limit', () => {
    expect(
      countChangedLines(
        '3\t0\tdocs/changes/2026-10-26-x.md\0' + '2\t1\tsrc/a.ts\0',
      ),
    ).toBe(3);
  });
});

describe('prBody: attribution once, check output', () => {
  it('drops an attribution line the agent already wrote', () => {
    const b = prBody(
      'Text\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)',
      1,
      [],
    );
    expect(b.match(/Generated with \[Claude Code\]/g)).toHaveLength(1);
  });
  it('shows failing check output folded, limited in size', () => {
    const b = prBody('Text', 1, ['`npm test` failed'], {
      test: 'FAIL src/x.test.ts\n' + 'x'.repeat(9000),
    });
    expect(b).toContain('<details><summary>npm test output</summary>');
    expect(b).toContain('FAIL src/x.test.ts');
    expect(b.length).toBeLessThan(6000);
  });
});
