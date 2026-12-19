import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { wikiPages } from './hooks';
import { readPages } from '../pages';
import { validateOntology } from './validate';
import { GitClient } from '../../services/GitClient';
import { brainActivity } from '../activity';
import { isPersonFree, ONTOLOGY_EDITED_MESSAGE } from '../brainCommits';
import { scaffoldBrain } from '../scaffold';
import { canTakeBackOntology, takeBackOntology } from '../takeBack';
import {
  checkDraft,
  ontologyTextOf,
  saveOntologyText,
  saveOntologyYaml,
} from './edit';
import {
  EMPTY_RECORD,
  PROPOSAL_FILE,
  readRecord,
  type ProposalRead,
} from './proposal';

// Counted, so a check can be held to one read of the pages and one validation of the draft.
vi.mock('../pages', async (actual) => {
  const m = await actual<typeof import('../pages')>();
  return { ...m, readPages: vi.fn(m.readPages) };
});
vi.mock('./validate', async (actual) => {
  const m = await actual<typeof import('./validate')>();
  return { ...m, validateOntology: vi.fn(m.validateOntology) };
});

// The names here are fixtures, as the project's rule allows.
const git = new GitClient();
const NOW = new Date('2026-12-16T09:00:00.000Z');
const STATE = {
  proposal: { status: 'none' } as ProposalRead,
  record: EMPTY_RECORD,
  canTakeBack: false,
};
const OWN = 'ontology/acme-corp.yaml';
let dir: string;

const write = async (rel: string, text: string) => {
  const abs = path.join(dir, ...rel.split('/'));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, text);
};
const read = (rel: string) =>
  fs.readFile(path.join(dir, ...rel.split('/')), 'utf8');
const commitAll = async (message: string) => {
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', message]);
};
const head = async () =>
  (await git.run(dir, ['log', '-1', '--format=%s'])).trim();
const status = async () =>
  (await git.run(dir, ['status', '--porcelain'])).trim();
const page = (title: string, extra = '') =>
  `---\ntitle: ${title}\nsummary: S.\nsources: []\nlast_updated: 2026-11-01\nconfidence: medium\n${extra}---\n\n# ${title}\n`;

const TEXT = [
  'A mapping is a page, in files named mapping-*.',
  '  How one field becomes another.',
  '  It must have a source.',
].join('\n');

beforeEach(async () => {
  dir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'ontology-edit-')),
  );
  await scaffoldBrain(git, dir, 'Acme Corp');
  await write('wiki/mapping-a.md', page('A', 'source: x\n'));
  await write('wiki/mapping-b.md', page('B'));
  await write('wiki/mapping-c.md', page('C'));
  await commitAll('Brain: capture sources/a.md');
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('ontologyTextOf', () => {
  it('has no text of its own on a fresh brain, and the built-in module to read', async () => {
    const t = await ontologyTextOf(dir, 'Acme Corp');
    expect(t.own).toBe('');
    expect(t.ownFile).toBe(OWN);
    expect(t.sayable).toBe(true);
    expect(t.builtIn).toContain(
      'A decision is a page, in files named decision-*.',
    );
  });

  it('gives a saved module back as the sentences that made it', async () => {
    await saveOntologyText(dir, git, 'Acme Corp', TEXT, NOW);
    const t = await ontologyTextOf(dir, 'Acme Corp');
    expect(t.own).toBe(TEXT);
    expect(t.version).toBe(1);
    expect(t.yaml).toContain('mapping:');
  });

  it('says a module it cannot write as sentences is not sayable', async () => {
    await write(
      OWN,
      'module: acme-corp\nversion: 1\ntypes:\n  a: { kind: page, description: "x", fields: { URL: {} } }\n',
    );
    expect((await ontologyTextOf(dir, 'Acme Corp')).sayable).toBe(false);
  });
});

describe('checkDraft', () => {
  it('gives the lines it cannot read', async () => {
    const r = await checkDraft(
      dir,
      'Acme Corp',
      `${TEXT}\nIt usually has an owner.`,
      STATE,
    );
    expect('problems' in r && r.problems.map((p) => p.line)).toEqual([4]);
  });

  it('says how many pages would stop fitting, and draws the draft', async () => {
    const r = await checkDraft(dir, 'Acme Corp', TEXT, STATE);
    if (!('map' in r)) throw new Error('problems');
    expect(r.stopFitting).toBe(2);
    const kind = r.map.kinds.find((k) => k.name === 'mapping')!;
    expect(kind).toMatchObject({ count: 3, missing: 2, own: true, used: true });
    expect(kind.sentences).toBe(TEXT);
    expect(
      kind.inside.find((p) => p.page === 'wiki/mapping-b.md')!.issues,
    ).toEqual(['The field "source" is required for "mapping" and missing.']);
    expect(await status()).toBe('');
  });

  it('reads the pages once and validates the draft once; the saved ontology is validated only when not known', async () => {
    vi.mocked(readPages).mockClear();
    vi.mocked(validateOntology).mockClear();
    const known: { unfit?: ReadonlySet<string> } = {};
    const first = await checkDraft(dir, 'Acme Corp', TEXT, STATE, false, known);
    expect(readPages).toHaveBeenCalledTimes(1);
    // The draft, and the saved ontology once to know what fits now.
    expect(validateOntology).toHaveBeenCalledTimes(2);
    expect(known.unfit).toBeDefined();

    vi.mocked(readPages).mockClear();
    vi.mocked(validateOntology).mockClear();
    const again = await checkDraft(dir, 'Acme Corp', TEXT, STATE, false, known);
    expect(readPages).toHaveBeenCalledTimes(1);
    expect(validateOntology).toHaveBeenCalledTimes(1);
    expect(again).toEqual(first);
    if (!('map' in again)) throw new Error('problems');
    expect(again.stopFitting).toBe(2);
  });
});

describe('saveOntologyText', () => {
  it('writes the module in one commit that starts a new generation', async () => {
    await saveOntologyText(dir, git, 'Acme Corp', TEXT, NOW);
    expect(await head()).toBe(ONTOLOGY_EDITED_MESSAGE);
    expect(parse(await read(OWN))).toMatchObject({
      module: 'acme-corp',
      version: 1,
      types: { mapping: { kind: 'page', file: 'mapping-*' } },
    });
    expect(await readRecord(dir)).toMatchObject({
      acceptedAt: NOW.toISOString(),
      backfill: false,
    });
    // Nothing is waiting to be tagged after a hand edit: every page counts as offered until a person asks.
    expect((await readRecord(dir)).offered.sort()).toEqual(
      (await wikiPages(dir)).sort(),
    );
    expect((await readRecord(dir)).offered.length).toBeGreaterThan(0);
    expect(await status()).toBe('');
    await saveOntologyText(
      dir,
      git,
      'Acme Corp',
      `${TEXT}\nIt may have a note.`,
      NOW,
    );
    expect(parse(await read(OWN)).version).toBe(2);
  });

  it('refuses, nothing changed, a text with a problem, an uncommitted module, a waiting proposal and no change', async () => {
    await expect(
      saveOntologyText(dir, git, 'Acme Corp', 'It must have a x.', NOW),
    ).rejects.toThrow('Line 1 cannot be read');
    expect(await status()).toBe('');

    await saveOntologyText(dir, git, 'Acme Corp', TEXT, NOW);
    await expect(
      saveOntologyText(dir, git, 'Acme Corp', TEXT, NOW),
    ).rejects.toThrow('Nothing changed.');

    const was = await read(OWN);
    await write(OWN, `${was}# mine\n`);
    await expect(
      saveOntologyText(
        dir,
        git,
        'Acme Corp',
        `${TEXT}\nIt may have a note.`,
        NOW,
      ),
    ).rejects.toThrow('has a change that is not committed');
    expect(await read(OWN)).toBe(`${was}# mine\n`);
    await write(OWN, was);

    await write(PROPOSAL_FILE, '{}\n');
    await expect(
      saveOntologyText(
        dir,
        git,
        'Acme Corp',
        `${TEXT}\nIt may have a note.`,
        NOW,
      ),
    ).rejects.toThrow('Accept or dismiss the waiting proposal first.');
    expect(await read(OWN)).toBe(was);
  });

  it('keeps the file, with no kinds, when the text is emptied', async () => {
    await saveOntologyText(dir, git, 'Acme Corp', TEXT, NOW);
    await saveOntologyText(dir, git, 'Acme Corp', '', NOW);
    expect(parse(await read(OWN))).toMatchObject({ version: 2, types: {} });
  });

  it('refuses a save made against an older version of the module', async () => {
    await saveOntologyText(dir, git, 'Acme Corp', TEXT, NOW, 0);
    await expect(
      saveOntologyText(
        dir,
        git,
        'Acme Corp',
        `${TEXT}\nIt may have a note.`,
        NOW,
        0,
      ),
    ).rejects.toThrow('The ontology changed since you started editing.');
    expect(parse(await read(OWN)).version).toBe(1);
    await saveOntologyText(
      dir,
      git,
      'Acme Corp',
      `${TEXT}\nIt may have a note.`,
      NOW,
      1,
    );
    expect(parse(await read(OWN)).version).toBe(2);
  });

  it('after taking back an edit that leaves a module, nothing waits to be tagged', async () => {
    await saveOntologyText(dir, git, 'Acme Corp', TEXT, NOW);
    await saveOntologyText(
      dir,
      git,
      'Acme Corp',
      `${TEXT}\nIt may have a note.`,
      NOW,
    );
    expect(await takeBackOntology(git, dir, NOW)).toMatchObject({ ok: true });
    expect(parse(await read(OWN)).version).toBe(1);
    expect((await readRecord(dir)).offered.sort()).toEqual(
      (await wikiPages(dir)).sort(),
    );
  });

  it('checks a module edited as its file the same way', async () => {
    const yaml = (extra: string) =>
      `module: acme-corp\nversion: 1\ntypes:\n  mapping:\n    kind: page\n    description: ''\n    file: mapping-*\n${extra}`;
    const r = await checkDraft(
      dir,
      'Acme Corp',
      yaml('    fields:\n      source: { required: true }\n'),
      STATE,
      true,
    );
    if (!('map' in r)) throw new Error('problems');
    expect(r.stopFitting).toBe(2);
    const bad = await checkDraft(dir, 'Acme Corp', 'types: [', STATE, true);
    expect('problems' in bad && bad.problems[0].hint).toBe(
      'The file is not valid YAML.',
    );
  });

  it('is a person’s commit, shown in History and taken back like an accept', async () => {
    expect(isPersonFree(ONTOLOGY_EDITED_MESSAGE)).toBe(false);
    expect(isPersonFree('Brain: ontology record')).toBe(true);
    await saveOntologyText(dir, git, 'Acme Corp', TEXT, NOW);
    const rows = await brainActivity(git, dir, { installId: null });
    expect(rows[0]).toMatchObject({ kind: 'ontologyEdited' });

    await write('wiki/mapping-b.md', page('B', 'source: y\n'));
    await commitAll('Brain: ontology apply (1 page)');
    expect(await canTakeBackOntology(git, dir)).toBe(true);
    expect(await takeBackOntology(git, dir, NOW)).toMatchObject({ ok: true });
    await expect(read(OWN)).rejects.toThrow();
    expect(await read('wiki/mapping-b.md')).toBe(page('B'));
    expect(await canTakeBackOntology(git, dir)).toBe(false);
  });
});

describe('saveOntologyYaml', () => {
  it('saves a module the sentences cannot say, and refuses one that is not a module', async () => {
    await saveOntologyYaml(
      dir,
      git,
      'Acme Corp',
      'module: acme-corp\nversion: 7\ntypes:\n  a: { kind: page, description: "x", fields: { URL: {} } }\n',
      NOW,
    );
    expect(await head()).toBe(ONTOLOGY_EDITED_MESSAGE);
    expect(parse(await read(OWN)).version).toBe(1);
    await expect(
      saveOntologyYaml(
        dir,
        git,
        'Acme Corp',
        'module: other\nversion: 1\n',
        NOW,
      ),
    ).rejects.toThrow('must be called "acme-corp"');
    await expect(
      saveOntologyYaml(dir, git, 'Acme Corp', 'nonsense: [', NOW),
    ).rejects.toThrow('not valid YAML');
  });
});

describe('adding to a built-in kind in the text', () => {
  const ALSO = 'A decision must also have an owner.';
  beforeEach(async () => {
    await write('wiki/decision-a.md', page('A', 'owner: cfo\n'));
    await write('wiki/decision-b.md', page('B'));
    await commitAll('Brain: capture sources/b.md');
  });

  it('counts the pages that stop fitting before anything is written', async () => {
    const r = await checkDraft(dir, 'Acme Corp', ALSO, STATE);
    if (!('map' in r)) throw new Error(JSON.stringify(r.problems));
    expect(r.stopFitting).toBe(1);
    const k = r.map.kinds.find((x) => x.name === 'decision')!;
    expect(k).toMatchObject({ own: false, extended: true, missing: 1 });
  });

  it('saves it as `extend` in the own file, gives it back as said, and leaves the built-in text alone', async () => {
    const before = (await ontologyTextOf(dir, 'Acme Corp')).builtIn;
    await saveOntologyText(dir, git, 'Acme Corp', ALSO, new Date());
    expect(await read(OWN)).toContain('extend:\n  decision:');
    expect(await read('ontology/core.yaml')).not.toContain('owner:');
    const t = await ontologyTextOf(dir, 'Acme Corp');
    expect(t.own).toBe(ALSO);
    expect(t.sayable).toBe(true);
    expect(t.builtIn).toBe(before);
  });

  it('refuses in the check what the built-in kind already has', async () => {
    const r = await checkDraft(
      dir,
      'Acme Corp',
      'An action must also have a status.',
      STATE,
    );
    expect('problems' in r && r.problems[0]).toMatchObject({ line: 1 });
    expect('problems' in r && r.problems[0].hint).toContain(
      'already has a status',
    );
    const owned = await checkDraft(
      dir,
      'Acme Corp',
      'A decision must also have a title.',
      STATE,
    );
    expect('problems' in owned && owned.problems[0].hint).toContain(
      'Shellie owns',
    );
  });
});
