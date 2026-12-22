import type { AdoServer, Recorded, Reply } from './adoServer';

/** A work item as the stand-in keeps it. */
export type FakeItem = {
  id: number;
  rev: number;
  fields: Record<string, unknown>;
  comments: { text: string; by: string; at: string }[];
};

/**
 * Work items in memory behind a stand-in Azure DevOps server, behaving as the real one was seen to on 2026-12-05
 * (`tools/ado/bot-claim-check.mjs`): a json-patch whose `test /rev` fails gets 412 `VS403351`, every change and
 * every comment moves the revision, a tag query matches whole tags. Enough for a bot's claim, look and post.
 */
export function adoItems(
  server: AdoServer,
  o: {
    org: string;
    project: string;
    by?: string;
    /** The time changes are stamped with; without it a clock of its own that starts 2026-12-05 08:00 UTC. */
    now?: () => number;
  },
) {
  const items = new Map<number, FakeItem>();
  let clock = Date.parse('2026-12-05T08:00:00Z');
  const tick = () => new Date(o.now ? o.now() : (clock += 1000)).toISOString();
  const by = o.by ?? 'Dries';
  /** Set to answer the next matching request differently, once. */
  const once: { match: (r: Recorded) => boolean; reply: Reply }[] = [];

  const tagsOf = (i: FakeItem) =>
    String(i.fields['System.Tags'] ?? '')
      .split(';')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
  const raw = (i: FakeItem) => ({
    id: i.id,
    rev: i.rev,
    fields: i.fields,
    _links: { html: { href: `https://ado.example/_workitems/edit/${i.id}` } },
  });
  const moved = (i: FakeItem, wanted: unknown): Reply => ({
    status: 412,
    body: {
      message: `VS403351: Test Operation for path /rev failed, value ${i.rev} was not equal to test value ${String(wanted)}.`,
      typeKey: 'TestPatchOperationFailedException',
    },
  });

  let conflicts = 0;
  const conflict = (): Reply => ({
    status: 409,
    body: {
      message:
        'TF26071: This work item has been changed by someone else since you opened it.  You will need to refresh it and discard your changes.',
      typeKey: 'WorkItemRevisionMismatchException',
    },
  });

  const intercept =
    (handler: (r: Recorded) => Reply) =>
    (r: Recorded): Reply => {
      const at = once.findIndex((x) => x.match(r));
      if (at >= 0) return once.splice(at, 1)[0].reply;
      return handler(r);
    };

  // One work item by id (read or patch), or a batch by ids.
  server.route(
    'GET',
    `${o.org}/_apis/wit/workitems`,
    intercept((r) => {
      const batch = /workitems\?ids=([\d,]*)/.exec(r.path);
      if (batch)
        return {
          body: {
            value: batch[1]
              .split(',')
              .filter(Boolean)
              .flatMap((id) => {
                const i = items.get(Number(id));
                return i ? [raw(i)] : [];
              }),
          },
        };
      const one = items.get(Number(/workitems\/(\d+)/.exec(r.path)?.[1]));
      return one ? { body: raw(one) } : { status: 404, body: {} };
    }),
  );
  server.route(
    'PATCH',
    `${o.org}/_apis/wit/workitems/`,
    intercept((r) => {
      const item = items.get(Number(/workitems\/(\d+)/.exec(r.path)?.[1]));
      if (!item) return { status: 404, body: {} };
      const ops = JSON.parse(r.body) as {
        op: string;
        path: string;
        value: unknown;
      }[];
      const test = ops.find((x) => x.op === 'test' && x.path === '/rev');
      if (test && test.value !== item.rev) {
        // Seen on the real Azure DevOps (2026-12-05, 5 of 59 races): of two patches sent at the same moment with
        // the same values, the second can be answered 200 as "nothing to change" although its revision test is
        // stale. Here that is what always happens, so a claim that looks the same from two computers fails a test.
        const nothing = ops.every(
          (x) =>
            x.op === 'test' ||
            (x.path.startsWith('/fields/') &&
              item.fields[x.path.slice('/fields/'.length)] === x.value),
        );
        if (nothing) return { body: raw(item) };
        // The loser of a real race is told 409 TF26071 more often than 412 VS403351; a late patch always 412.
        return (conflicts += 1) % 2 ? conflict() : moved(item, test.value);
      }
      let changed = false;
      for (const x of ops)
        if (
          (x.op === 'add' || x.op === 'replace') &&
          x.path.startsWith('/fields/')
        ) {
          const name = x.path.slice('/fields/'.length);
          // Seen on the real Azure DevOps (2026-12-05): `add` on the tags only ever adds. The tags that are there
          // stay, so with an empty value nothing changes; `replace` is what takes a tag off.
          let value = x.value;
          if (x.op === 'add' && name === 'System.Tags') {
            const have = String(item.fields[name] ?? '')
              .split(';')
              .map((t) => t.trim())
              .filter(Boolean);
            const lower = new Set(have.map((t) => t.toLowerCase()));
            const more = String(x.value)
              .split(';')
              .map((t) => t.trim())
              .filter((t) => t && !lower.has(t.toLowerCase()));
            value = [...have, ...more].join('; ');
          }
          if (item.fields[name] !== value) changed = true;
          item.fields[name] = value;
        }
      // Azure DevOps makes no new revision for a patch that changes nothing.
      if (changed) {
        item.rev += 1;
        item.fields['System.ChangedDate'] = tick();
        item.fields['System.ChangedBy'] = { displayName: by };
      }
      return { body: raw(item) };
    }),
  );
  const comments = `${o.org}/${o.project}/_apis/wit/workItems/`;
  server.route(
    'GET',
    comments,
    intercept((r) => {
      const item = items.get(Number(/workItems\/(\d+)/.exec(r.path)?.[1]));
      if (!item) return { status: 404, body: {} };
      return {
        body: {
          comments: [...item.comments].reverse().map((c) => ({
            text: c.text,
            format: 'markdown',
            createdBy: { displayName: c.by },
            createdDate: c.at,
          })),
        },
      };
    }),
  );
  server.route(
    'POST',
    comments,
    intercept((r) => {
      const item = items.get(Number(/workItems\/(\d+)/.exec(r.path)?.[1]));
      if (!item) return { status: 404, body: {} };
      item.comments.push({
        text: (JSON.parse(r.body) as { text: string }).text,
        by,
        at: tick(),
      });
      item.rev += 1;
      item.fields['System.ChangedDate'] = tick();
      return { body: { id: item.comments.length } };
    }),
  );
  server.route(
    'POST',
    `${o.org}/${o.project}/_apis/wit/wiql`,
    intercept((r) => {
      const query = (JSON.parse(r.body) as { query: string }).query;
      const excluded = new Set(
        (/\[System\.Id\] NOT IN \(([\d, ]+)\)/.exec(query)?.[1] ?? '')
          .split(',')
          .map((x) => Number(x.trim())),
      );
      const open = (i: FakeItem) =>
        !['Closed', 'Removed', 'Done', 'Resolved'].includes(
          String(i.fields['System.State']),
        );
      let found = [...items.values()];
      if (query.includes("NOT [System.Tags] CONTAINS 'triaged'"))
        found = found.filter(
          (i) =>
            open(i) &&
            !excluded.has(i.id) &&
            !tagsOf(i).some((t) =>
              ['triaged', 'triaging', 'triage-failed'].includes(t),
            ),
        );
      else if (query.includes("[System.Tags] CONTAINS 'triaging'"))
        found = found.filter((i) => open(i) && tagsOf(i).includes('triaging'));
      else {
        found = found.filter((i) => !excluded.has(i.id));
        found.sort((a, b) =>
          String(b.fields['System.ChangedDate']).localeCompare(
            String(a.fields['System.ChangedDate']),
          ),
        );
      }
      return { body: { workItems: found.map((i) => ({ id: i.id })) } };
    }),
  );

  return {
    items,
    /** Adds an open, untagged Issue; `fields` override. */
    add(id: number, fields: Record<string, unknown> = {}): FakeItem {
      const at = tick();
      const item: FakeItem = {
        id,
        rev: 1,
        fields: {
          'System.TeamProject': o.project,
          'System.WorkItemType': 'Issue',
          'System.Title': `Item ${id}`,
          'System.State': 'To Do',
          'System.CreatedDate': at,
          'System.ChangedDate': at,
          'System.ChangedBy': { displayName: 'Anna' },
          ...fields,
        },
        comments: [],
      };
      items.set(id, item);
      return item;
    },
    tags: (id: number) => tagsOf(items.get(id)!),
    comments: (id: number) => items.get(id)!.comments.map((c) => c.text),
    /** A person (or another computer) changes the item's tags. */
    retag(id: number, tags: string): void {
      const item = items.get(id)!;
      item.fields['System.Tags'] = tags;
      item.rev += 1;
      item.fields['System.ChangedDate'] = tick();
    },
    /** Answers the next request that matches differently, once. */
    nextReply(match: (r: Recorded) => boolean, reply: Reply): void {
      once.push({ match, reply });
    },
    /** Runs `fn` just before the next matching request is answered normally. */
    before(match: (r: Recorded) => boolean, fn: () => void): void {
      const entry = {
        match: (r: Recorded) => {
          if (!match(r)) return false;
          once.splice(once.indexOf(entry), 1);
          fn();
          return false;
        },
        reply: {},
      };
      once.push(entry);
    },
  };
}
export type AdoItems = ReturnType<typeof adoItems>;
