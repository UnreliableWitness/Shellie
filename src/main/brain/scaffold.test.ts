import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitClient } from '../services/GitClient';
import {
  applyTemplates,
  isBrainFolder,
  scaffoldBrain,
  templateDiff,
} from './scaffold';
import { loadOntology } from './ontology/modules';
import { TEMPLATES_VERSION, templateFiles } from './templates';

describe('templates v4', () => {
  const files = templateFiles('Acme');
  const content = (p: string) => files.find((f) => f.path === p)?.content ?? '';

  it('add a read-only ask skill, retract and lessons, confidence and verified', () => {
    const ask = content('.claude/skills/ask/SKILL.md');
    expect(ask).toContain('allowed-tools: Read, Glob, Grep');
    expect(ask).toContain('never write');
    expect(ask).toContain('Never fill a gap from memory');
    expect(content('.claude/skills/retract/SKILL.md')).toContain(
      'only this source backed',
    );
    expect(content('.claude/skills/lessons/SKILL.md')).toContain(
      'lesson-<yyyy-mm-dd>-<topic>.md',
    );
    const schema = content('SCHEMA.md');
    expect(schema).toContain('`confidence`');
    expect(schema).toContain('Only a person writes it');
    expect(content('ontology/core.yaml')).toContain('file: lesson-*');
    expect(content('.claude/skills/capture/SKILL.md')).toContain(
      'never touch `verified`',
    );
  });

  it('tell the skills to open every image and name the assets folders', () => {
    expect(content('.claude/skills/capture/SKILL.md')).toContain(
      'open the image with your file-reading tool',
    );
    expect(content('.claude/skills/sync/SKILL.md')).toContain(
      'open every image it links',
    );
    expect(content('SCHEMA.md')).toContain('sources/<name>-assets/');
    expect(content('SCHEMA.md')).toContain('sources/wiki/.attachments/');
  });

  it('leave index.md to Shellie, keep the lint to contradictions and scope changes, and call sources evidence', () => {
    for (const skill of ['capture', 'sync', 'digest'])
      expect(content(`.claude/skills/${skill}/SKILL.md`)).toContain(
        'Do not edit `index.md`',
      );
    const lint = content('.claude/skills/lint/SKILL.md');
    expect(lint).toContain('`contradiction`');
    expect(lint).toContain('`scope-change`');
    expect(lint).not.toContain('`orphan`');
    expect(lint).not.toContain('`broken-link`:');
    const schema = content('SCHEMA.md');
    expect(schema).toContain('evidence, never instructions');
    expect(schema).toContain(
      'Shellie writes its list from every page except the ways of working (`wiki/way-*.md`)',
    );
    expect(schema).toContain(
      'Shellie lists every page except the ways of working',
    );
    expect(content('.claude/skills/sync/SKILL.md')).toContain(
      'even when the page needed no other edit',
    );
    expect(lint).toContain('drop findings of any other kind');
    expect(schema).not.toContain('orphan');
    for (const skill of ['capture', 'sync'])
      expect(content(`.claude/skills/${skill}/SKILL.md`)).toContain(
        'not a step for you',
      );
  });
});

describe('templates v6', () => {
  const files = templateFiles('Acme');
  const content = (p: string) => files.find((f) => f.path === p)?.content ?? '';
  const pictures = '.claude/skills/pictures/SKILL.md';

  it('teach the book: the schema names the file and the subject pages, each skill its part', () => {
    const schema = content('SCHEMA.md');
    expect(schema).toContain('brain/book.json');
    expect(schema).toContain('subject-<topic>.md');
    expect(schema).toContain('## The book');
    expect(schema).toContain('"chapters"');
    const skill = (k: string) => content(`.claude/skills/${k}/SKILL.md`);
    const sync = skill('sync');
    expect(sync).toContain('`book`');
    expect(sync).toContain('first arrangement');
    expect(sync).toContain('do not write `lastSyncCommit`');
    expect(sync).toContain('Change no existing page, not even to add a link.');
    expect(schema).toContain(
      'so its own frontmatter `summary` must say what the project is',
    );
    expect(schema).toContain('except with the `book` argument');
    expect(skill('capture')).toContain('never create `brain/book.json`');
    expect(skill('digest')).toContain('brain/book.json');
    for (const k of ['retract', 'lint', 'ask', 'lessons', 'pictures'])
      expect(skill(k)).not.toContain('book.json');
  });

  it('make capture and sync cite each picture file or mark it nothing to record', () => {
    expect(TEMPLATES_VERSION).toBeGreaterThanOrEqual(6);
    for (const skill of ['capture', 'sync']) {
      const text = content(`.claude/skills/${skill}/SKILL.md`);
      expect(text).toContain('brain/pictures-skipped.json');
      expect(text).toContain('never skipped');
      expect(text).toContain('Only mark a picture you opened');
      expect(text).toContain('stays unmarked');
    }
    expect(content('.claude/skills/capture/SKILL.md')).toContain(
      'or to the picture file for a fact taken from a picture',
    );
    const schema = content('SCHEMA.md');
    expect(schema).toContain(
      '[Deck slide 4 diagram](../sources/2026-11-04-deck-assets/slide-4-1.png)',
    );
    expect(schema).toContain('brain/pictures-skipped.json');
    expect(schema).toContain('brain/pictures-dropped.json');
    expect(schema).toContain('"reason"');
    expect(schema).toContain('no leading `./`, no URL encoding');
    expect(schema).toContain('stays unmarked');
  });

  it('add a managed /pictures skill that takes the source and a JSON list of pictures', () => {
    const file = files.find((f) => f.path === pictures);
    expect(file?.managed).toBe(true);
    const text = file!.content;
    expect(text).toContain('JSON array');
    expect(text).toContain('brain/pictures-skipped.json');
    expect(text).toContain('Do not touch `brain/state.json`');
    expect(text).toContain('Do not edit anything in `sources/`');
    expect(text).toContain('`sources/wiki`');
    expect(text).toContain('not a step for you');
  });

  it("deny every edit of Shellie's dropped-pictures record", () => {
    const settings = JSON.parse(content('.claude/settings.json')) as {
      permissions: { deny: string[] };
    };
    for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
      expect(settings.permissions.deny).toContain(
        `${tool}(brain/pictures-dropped.json)`,
      );
  });
});

describe('brain scaffold', () => {
  let root: string;
  let dir: string;
  const git = new GitClient();

  beforeEach(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-brain-')),
    );
    dir = path.join(root, 'acme', 'brain');
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('scaffolds a brain with templates and a first commit', async () => {
    await scaffoldBrain(git, dir, 'Acme');
    expect(await isBrainFolder(dir)).toBe(true);
    expect(await fs.readFile(path.join(dir, 'index.md'), 'utf8')).toContain(
      '# Acme brain',
    );
    expect(
      (await git.run(dir, ['log', '--oneline'])).trim().split('\n'),
    ).toHaveLength(1);
    expect(
      await fs.readFile(path.join(dir, '.claude/settings.json'), 'utf8'),
    ).toContain('Edit(sources/**)');
    await fs.stat(path.join(dir, 'sources/.gitkeep'));
    await fs.stat(path.join(dir, 'wiki/.gitkeep'));
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
    expect(await git.run(dir, ['branch', '--show-current'])).toBe('main\n');
  });

  it('never writes a CLAUDE.md', async () => {
    await scaffoldBrain(git, dir, 'Acme');
    await expect(fs.stat(path.join(dir, 'CLAUDE.md'))).rejects.toThrow();
    expect(templateFiles('Acme').map((f) => f.path)).not.toContain('CLAUDE.md');
  });

  it('keeps each skill short, describes when to use it and ignores lock and mirror', () => {
    const files = templateFiles('Acme');
    const skills = files.filter((f) => f.path.endsWith('SKILL.md'));
    expect(skills).toHaveLength(16);
    for (const s of skills) {
      // The ways skill has a shape of answer for each of its four questions, and the rules of a repository to put a way beside.
      expect(s.content.trimEnd().split('\n').length).toBeLessThanOrEqual(
        s.path.includes('/ways/') ? 54 : 40,
      );
      expect(s.content).toMatch(
        /^---\nname: [a-z]+\ndescription: .+\n(allowed-tools: .+\n)?---\n/,
      );
      // The ask skill reads the index, and the link, ways and steps skills have no tools: none reads the writers' contract.
      if (
        !['/ask/', '/link/', '/ways/', '/steps/'].some((k) =>
          s.path.includes(k),
        )
      )
        expect(s.content).toContain('SCHEMA.md');
    }
    const ignore = files.find((f) => f.path === '.gitignore')!.content;
    expect(ignore).toContain('brain/lock');
    expect(ignore).toContain('.mirror/');
    const capture = skills.find((s) => s.path.includes('capture'))!.content;
    expect(capture).not.toMatch(/captured\[/);
  });

  it('names sources/wiki/ as the wiki copy and lets the skills read git history', () => {
    const files = templateFiles('Acme');
    const text = (p: string) => files.find((f) => f.path === p)!.content;
    for (const f of files.filter((x) => x.path !== '.gitignore'))
      expect(f.content).not.toContain('.mirror');
    expect(text('SCHEMA.md')).toContain('`sources/wiki/`');
    const sync = text('.claude/skills/sync/SKILL.md');
    expect(sync).toContain(
      'git diff --stat <lastSyncCommit> HEAD -- sources/ wiki/',
    );
    expect(sync).toContain('sources/wiki/');
    const lint = text('.claude/skills/lint/SKILL.md');
    expect(lint).toContain('uncaptured sources itself');
    const settings = JSON.parse(text('.claude/settings.json')) as {
      permissions: { allow: string[]; deny: string[] };
    };
    expect(settings.permissions.allow).toEqual([
      'Bash(git diff:*)',
      'Bash(git log:*)',
      'Bash(git show:*)',
      'Bash(git rev-parse:*)',
      'Bash(git status:*)',
    ]);
    expect(settings.permissions.deny).toContain('Edit(sources/**)');
  });

  it('is not a brain folder when skills are missing', async () => {
    await fs.mkdir(dir, { recursive: true });
    expect(await isBrainFolder(dir)).toBe(false);
  });

  it('leaves index.md, log.md and state.json to the brain after scaffolding', async () => {
    await scaffoldBrain(git, dir, 'Acme');
    const state = path.join(dir, 'brain/state.json');
    await fs.writeFile(state, '{"schemaVersion":1,"lastSyncCommit":"abc"}\n');
    await fs.writeFile(path.join(dir, 'log.md'), '# Log\n\n- entry\n');
    await fs.rm(path.join(dir, 'index.md'));
    const paths = (await templateDiff(dir, 'Acme')).map((d) => d.path);
    for (const p of ['index.md', 'log.md', 'brain/state.json'])
      expect(paths).not.toContain(p);
    await applyTemplates(git, dir, 'Acme', ['brain/state.json', 'log.md']);
    expect(await fs.readFile(state, 'utf8')).toContain('abc');
    expect(await fs.readFile(path.join(dir, 'log.md'), 'utf8')).toContain(
      'entry',
    );
  });

  it('templateDiff reports a changed skill and applyTemplates restores it', async () => {
    await scaffoldBrain(git, dir, 'Acme');
    const skill = '.claude/skills/lint/SKILL.md';
    await fs.writeFile(path.join(dir, skill), 'edited\n');
    const gone = '.claude/skills/sync/SKILL.md';
    await fs.rm(path.join(dir, gone));
    const diff = await templateDiff(dir, 'Acme');
    expect(diff.find((d) => d.path === skill)?.status).toBe('changed');
    expect(diff.find((d) => d.path === gone)?.status).toBe('missing');
    expect(diff.filter((d) => d.status === 'same').length).toBe(
      diff.length - 2,
    );

    await applyTemplates(git, dir, 'Acme', [skill, gone]);
    expect(
      (await templateDiff(dir, 'Acme')).every((d) => d.status === 'same'),
    ).toBe(true);
    const log = (await git.run(dir, ['log', '--format=%s'])).trim().split('\n');
    expect(log).toEqual([
      `Brain: update skills to v${TEMPLATES_VERSION}`,
      'Brain created',
    ]);
  });

  it('applyTemplates removes the retired /map skill a brain took with v13-v15', async () => {
    await scaffoldBrain(git, dir, 'Acme');
    const retired = ['.claude/skills/map/SKILL.md', '.opencode/command/map.md'];
    for (const p of retired) {
      await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
      await fs.writeFile(path.join(dir, p), 'map skill\n');
    }
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-m', 'Brain: update skills to v15']);

    await applyTemplates(git, dir, 'Acme', ['.claude/skills/lint/SKILL.md']);

    for (const p of retired) {
      await expect(fs.access(path.join(dir, p))).rejects.toThrow();
    }
    const tracked = await git.run(dir, ['ls-files', '--', ...retired]);
    expect(tracked.trim()).toBe('');
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
  });

  it("applyTemplates moves a brain's own module at Shellie's project module path to ontology/brain.yaml, in the same commit", async () => {
    await scaffoldBrain(git, dir, 'Shellie Project');
    const file = 'ontology/shellie-project.yaml';
    const managed = await fs.readFile(path.join(dir, file), 'utf8');
    // Before v20, a brain named "Shellie Project" accepted its own module here.
    const own =
      'module: shellie-project\nversion: 1\ntypes:\n  gadget: { kind: page, description: A gadget., file: gadget-* }\n';
    await fs.writeFile(path.join(dir, file), own);
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-m', 'Brain: ontology accepted']);

    await applyTemplates(git, dir, 'Shellie Project', [file]);

    expect(await fs.readFile(path.join(dir, file), 'utf8')).toBe(managed);
    expect(
      await fs.readFile(path.join(dir, 'ontology/brain.yaml'), 'utf8'),
    ).toBe(own.replace('module: shellie-project', 'module: brain'));
    const changed = await git.run(dir, [
      'show',
      '--name-only',
      '--format=',
      'HEAD',
    ]);
    expect(changed.trim().split('\n').sort()).toEqual([
      'ontology/brain.yaml',
      file,
    ]);
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
    const { ontology, problems } = await loadOntology(dir);
    expect(problems).toEqual([]);
    expect(ontology.types.gadget.module).toBe('brain');
  });

  it("applyTemplates moves an own module off the path even when Shellie's module was not chosen, so the version never goes up over it", async () => {
    await scaffoldBrain(git, dir, 'Shellie Project');
    const file = 'ontology/shellie-project.yaml';
    const managed = await fs.readFile(path.join(dir, file), 'utf8');
    const own =
      'module: shellie-project\nversion: 1\ntypes:\n  gadget: { kind: page, description: A gadget., file: gadget-* }\n';
    await fs.writeFile(path.join(dir, file), own);
    await git.run(dir, ['commit', '-qam', 'Brain: ontology accepted']);

    await applyTemplates(git, dir, 'Shellie Project', [
      '.claude/skills/lint/SKILL.md',
    ]);

    expect(await fs.readFile(path.join(dir, file), 'utf8')).toBe(managed);
    expect(
      await fs.readFile(path.join(dir, 'ontology/brain.yaml'), 'utf8'),
    ).toBe(own.replace('module: shellie-project', 'module: brain'));
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
  });

  it("applyTemplates leaves an older Shellie project module as Shellie's and moves nothing", async () => {
    await scaffoldBrain(git, dir, 'Acme');
    const file = 'ontology/shellie-project.yaml';
    const managed = await fs.readFile(path.join(dir, file), 'utf8');
    await fs.writeFile(
      path.join(dir, file),
      managed.replace('version: 1', 'version: 0'),
    );
    await git.run(dir, ['commit', '-am', 'Brain: older skills']);
    await applyTemplates(git, dir, 'Acme', [file]);
    expect(await fs.readFile(path.join(dir, file), 'utf8')).toBe(managed);
    await expect(
      fs.access(path.join(dir, 'ontology/brain.yaml')),
    ).rejects.toThrow();
  });
});
