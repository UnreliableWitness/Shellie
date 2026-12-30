import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tracker } from '../trackers/Tracker';
import { createOutbound, guarded, SOURCES_UNREAD } from './outbound';

const SAID = 'we will drop the old portal before the end of march';
const mail = `---\ntitle: Portal\ncontent_type: mail\n---\n\nHi, ${SAID}, says ann@acme.example.\n`;

describe('what a bot writes, on its way out', () => {
  let brain: string;
  const put = async (rel: string, text: string) => {
    const p = path.join(brain, 'sources', rel);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, text);
  };
  beforeEach(async () => {
    brain = await fs.mkdtemp(path.join(os.tmpdir(), 'outbound-'));
    await put('mails/m.md', mail);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(brain, { recursive: true, force: true });
  });

  it('takes out what was copied from a mail, and its addresses', async () => {
    const text = await createOutbound(brain)(
      `Small. We will drop the old portal before the end of March. Ask Ann@acme.example or bob@other.example.`,
    );
    expect(text).toBe('Small. …. Ask … or bob@other.example.');
  });
  it('does the same for a source Shellie does not know', async () => {
    await put(
      'tickets/t.md',
      'the red button on the second page does nothing at all\n',
    );
    expect(
      await createOutbound(brain)(
        'See: the red button on the second page does nothing at all',
      ),
    ).toBe('See: …');
  });
  it('leaves what may be said, and what is told in other words', async () => {
    const wiki = 'run the export again after the nightly job has ended';
    await put('wiki/Home.md', `${wiki}\n`);
    for (const text of [wiki, 'The old portal goes away in spring.'])
      expect(await createOutbound(brain)(text)).toBe(text);
  });
  it('leaves what stands on the item already, and asks for it only then', async () => {
    const open = vi.fn(async () => `${SAID} ann@acme.example`);
    const clean = createOutbound(brain);
    expect(await clean('Nothing of it.', open)).toBe('Nothing of it.');
    expect(open).not.toHaveBeenCalled();
    const text = `${SAID} (ann@acme.example)`;
    expect(await clean(text, open)).toBe(text);
    // When the item cannot be read, nothing of it is known to be open.
    expect(
      await clean(text, async () => {
        throw new Error('offline');
      }),
    ).toBe('… (…)');
  });
  it('lets nothing out when the sources cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await fs.rm(path.join(brain, 'sources'), { recursive: true });
    await fs.writeFile(path.join(brain, 'sources'), 'not a folder');
    await expect(
      createOutbound(brain)('one two three four five six seven eight'),
    ).rejects.toThrow(SOURCES_UNREAD);
  });
  it('changes nothing without a brain', async () => {
    expect(await createOutbound(null)(SAID)).toBe(SAID);
  });

  it('stands before everything a bot writes for people, and nothing else', async () => {
    const said: string[] = [];
    const item = {
      title: 'T',
      texts: [],
      comments: [],
    };
    const t = {
      items: {
        details: async () => item,
        addComment: async (_: unknown, text: string) => {
          said.push(text);
          return { id: 1 };
        },
        create: async (_: unknown, o: { text: string }) => {
          said.push(o.text);
          return { id: 1, place: 'p' };
        },
      },
      pulls: {
        answer: async (...a: unknown[]) => void said.push(a[4] as string),
        addThread: async (...a: unknown[]) => {
          said.push((a[3] as { content: string }).content);
          return 1;
        },
        createForBot: async (...a: unknown[]) => {
          const o = a[2] as { title: string; description: string };
          said.push(o.title, o.description);
          return {};
        },
      },
      wiki: {
        wikiPage: async () => ({ content: SAID }),
        saveWikiPage: async (...a: unknown[]) => {
          said.push(a[3] as string);
          return { saved: true, url: null };
        },
      },
    } as unknown as Tracker;
    const g = guarded(t, createOutbound(brain));
    await g.items.addComment({ place: 'p', id: 1 }, SAID);
    await g.pulls.answer('p', 'r', 1, null, SAID);
    await g.pulls.addThread('p', 'r', 1, { content: SAID } as never);
    await g.pulls.createForBot('p', 'r', {
      title: SAID,
      description: SAID,
    } as never);
    expect(said).toEqual(['…', '…', '…', '…', '…']);
    await g.wiki.saveWikiPage(
      'p',
      'w',
      '/Home',
      `${SAID}\n\nAsk ann@acme.example`,
      { etag: null, comment: 'c' },
    );
    // The team's own words on that page stay.
    expect(said.at(-1)).toBe(`${SAID}\n\nAsk …`);
    // A person read and changed this text before it goes.
    await g.items.create('p', { text: SAID } as never);
    expect(said.at(-1)).toBe(SAID);
  });
});
