import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  claudeThemeFor,
  claudeSettingsFile,
  claudeThemeSettingsFile,
  colorFgBg,
  fixedScheme,
  readClaudeTheme,
} from './claudeTheme';

describe('claudeThemeFor', () => {
  it('lets Claude Code follow the terminal for its plain themes and none set', () => {
    for (const t of [undefined, 'dark', 'light', 'auto', 42])
      expect(claudeThemeFor(t, 'light')).toBe('auto');
  });

  it('keeps a colour-blind or ANSI-only choice, in the variant for the scheme on screen', () => {
    expect(claudeThemeFor('dark-daltonized', 'light')).toBe('light-daltonized');
    expect(claudeThemeFor('light-daltonized', 'dark')).toBe('dark-daltonized');
    expect(claudeThemeFor('dark-ansi', 'light')).toBe('light-ansi');
    expect(claudeThemeFor('light-ansi', 'light')).toBe('light-ansi');
  });

  it('leaves a custom theme alone', () => {
    expect(claudeThemeFor('custom:solar', 'light')).toBeNull();
  });
});

describe('fixedScheme', () => {
  it('names the scheme of a -daltonized or -ansi variant, nothing for auto or a theme left alone', () => {
    expect(fixedScheme('light-daltonized')).toBe('light');
    expect(fixedScheme('dark-ansi')).toBe('dark');
    expect(fixedScheme('auto')).toBeNull();
    expect(fixedScheme(null)).toBeNull();
  });
});

describe('readClaudeTheme', () => {
  const dir = () => mkdtempSync(path.join(os.tmpdir(), 'shellie-ctheme-'));

  it('reads the theme from settings.json in the config dir', () => {
    const d = dir();
    writeFileSync(path.join(d, 'settings.json'), '{"theme":"dark-ansi"}');
    expect(readClaudeTheme({ CLAUDE_CONFIG_DIR: d })).toBe('dark-ansi');
  });

  it('falls back to the older global config, and to nothing', () => {
    const d = dir();
    expect(readClaudeTheme({ CLAUDE_CONFIG_DIR: d })).toBeUndefined();
    writeFileSync(path.join(d, '.claude.json'), '{"theme":"light"}');
    expect(readClaudeTheme({ CLAUDE_CONFIG_DIR: d })).toBe('light');
    writeFileSync(path.join(d, 'settings.json'), 'not json');
    expect(readClaudeTheme({ CLAUDE_CONFIG_DIR: d })).toBe('light');
  });

  it('reads a file again only when its size or mtime changed', () => {
    const d = dir();
    const file = path.join(d, 'settings.json');
    writeFileSync(file, '{"theme":"dark-ansi"}');
    utimesSync(file, 1_000_000, 1_000_000);
    expect(readClaudeTheme({ CLAUDE_CONFIG_DIR: d })).toBe('dark-ansi');
    // Same size and mtime: the kept theme, not the file.
    writeFileSync(file, '{"theme":"lite-ansi"}');
    utimesSync(file, 1_000_000, 1_000_000);
    expect(readClaudeTheme({ CLAUDE_CONFIG_DIR: d })).toBe('dark-ansi');
    utimesSync(file, 1_000_001, 1_000_001);
    expect(readClaudeTheme({ CLAUDE_CONFIG_DIR: d })).toBe('lite-ansi');
  });
});

describe('claudeThemeSettingsFile', () => {
  it('writes a settings file with only the theme and returns its path', () => {
    const d = path.join(
      mkdtempSync(path.join(os.tmpdir(), 'shellie-ctheme-')),
      'claude',
    );
    const p = claudeThemeSettingsFile(d, 'auto');
    expect(JSON.parse(readFileSync(p, 'utf8'))).toEqual({ theme: 'auto' });
    expect(claudeThemeSettingsFile(d, 'auto')).toBe(p);
    const q = claudeThemeSettingsFile(d, 'light-ansi');
    expect(q).not.toBe(p);
    expect(JSON.parse(readFileSync(q, 'utf8'))).toEqual({
      theme: 'light-ansi',
    });
  });

  it('rewrites a file that was changed', () => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'shellie-ctheme-'));
    mkdirSync(d, { recursive: true });
    const p = claudeThemeSettingsFile(d, 'auto');
    writeFileSync(p, '{}');
    claudeThemeSettingsFile(d, 'auto');
    expect(JSON.parse(readFileSync(p, 'utf8'))).toEqual({ theme: 'auto' });
  });
});

describe('claudeSettingsFile', () => {
  const dir = () => mkdtempSync(path.join(os.tmpdir(), 'shellie-csf-'));

  it('is the theme file itself when nothing is denied', () => {
    const d = dir();
    expect(claudeSettingsFile(d, { theme: 'auto', deny: [] })).toBe(
      claudeThemeSettingsFile(d, 'auto'),
    );
    expect(
      readFileSync(claudeSettingsFile(d, { theme: 'auto' })!, 'utf8'),
    ).toBe('{"theme":"auto"}\n');
  });

  it('adds a bot’s environment, in a file of its own', () => {
    const d = dir();
    const deny = ['Read(./.env)'];
    const p = claudeSettingsFile(d, { theme: 'auto', deny, env: { A: '1' } })!;
    expect(JSON.parse(readFileSync(p, 'utf8'))).toEqual({
      theme: 'auto',
      env: { A: '1' },
      permissions: { deny },
    });
    expect(claudeSettingsFile(d, { theme: 'auto', deny })).not.toBe(p);
    expect(
      claudeSettingsFile(d, { theme: 'auto', deny, env: { A: '2' } }),
    ).not.toBe(p);
  });

  it('adds permissions.deny next to the theme, in a file of its own', () => {
    const d = dir();
    const p = claudeSettingsFile(d, { theme: 'auto', deny: ['Read(./.env)'] })!;
    expect(p).not.toBe(claudeThemeSettingsFile(d, 'auto'));
    expect(JSON.parse(readFileSync(p, 'utf8'))).toEqual({
      theme: 'auto',
      permissions: { deny: ['Read(./.env)'] },
    });
    // Same rules, same file; other rules, another file.
    expect(
      claudeSettingsFile(d, { theme: 'auto', deny: ['Read(./.env)'] }),
    ).toBe(p);
    expect(
      claudeSettingsFile(d, { theme: 'auto', deny: ['Read(./x)'] }),
    ).not.toBe(p);
  });

  it('adds permissions.additionalDirectories in a file of its own, the old file name kept without them', () => {
    const d = dir();
    const onlyDeny = claudeSettingsFile(d, {
      theme: 'auto',
      deny: ['Read(./.env)'],
    })!;
    const p = claudeSettingsFile(d, {
      theme: 'auto',
      deny: ['Read(./.env)'],
      additionalDirectories: ['/data/p/tasks/t'],
    })!;
    expect(p).not.toBe(onlyDeny);
    expect(JSON.parse(readFileSync(p, 'utf8'))).toEqual({
      theme: 'auto',
      permissions: {
        deny: ['Read(./.env)'],
        additionalDirectories: ['/data/p/tasks/t'],
      },
    });
    expect(
      JSON.parse(
        readFileSync(
          claudeSettingsFile(d, {
            theme: 'auto',
            additionalDirectories: ['/data/p/tasks/t'],
          })!,
          'utf8',
        ),
      ),
    ).toEqual({
      theme: 'auto',
      permissions: { additionalDirectories: ['/data/p/tasks/t'] },
    });
  });

  it('removes deny files older than a week when it writes a new one, and only those', () => {
    const d = dir();
    const old = path.join(d, 'claude-settings-auto-aaaaaaaaaa.json');
    const fresh = path.join(d, 'claude-settings-auto-bbbbbbbbbb.json');
    const themeFile = claudeThemeSettingsFile(d, 'auto');
    writeFileSync(old, '{}');
    writeFileSync(fresh, '{}');
    const eightDays = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    utimesSync(old, eightDays, eightDays);
    utimesSync(themeFile, eightDays, eightDays);
    claudeSettingsFile(d, { theme: 'auto', deny: ['Read(./.env)'] });
    expect(existsSync(old)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
    expect(existsSync(themeFile)).toBe(true);
  });

  it('touches a deny file each time it is used, so a long task never looks stale', () => {
    const d = dir();
    const deny = ['Read(./.env)'];
    const p = claudeSettingsFile(d, { theme: 'auto', deny })!;
    const old = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    utimesSync(p, old, old);
    claudeSettingsFile(d, { theme: 'auto', deny });
    expect(Date.now() - statSync(p).mtimeMs).toBeLessThan(60_000);
    // So a write of another task's file leaves it alone.
    claudeSettingsFile(d, { theme: 'auto', deny: ['Read(./x)'] });
    expect(existsSync(p)).toBe(true);
  });

  it('writes only the deny rules for a custom theme, and nothing when both are absent', () => {
    const d = dir();
    const p = claudeSettingsFile(d, { theme: null, deny: ['Read(./.env)'] })!;
    expect(JSON.parse(readFileSync(p, 'utf8'))).toEqual({
      permissions: { deny: ['Read(./.env)'] },
    });
    expect(claudeSettingsFile(d, { theme: null, deny: [] })).toBeNull();
  });
});

describe('colorFgBg', () => {
  it('says dark text on a light ground in light, the other way round in dark', () => {
    expect(colorFgBg('light')).toBe('0;15');
    expect(colorFgBg('dark')).toBe('15;0');
  });
});
