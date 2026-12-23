#!/usr/bin/env node
// node tools/confluence/seed-test-space.mjs <siteUrl> <email> <keychain-service> [spaceKey]
// Creates the space "Shellie Test" with sample pages for the Confluence wiki reader: nesting, a folder, macros, tables,
// pictures, page links, two titles that make the same file name, and a view-restricted page with a child. Idempotent:
// skips titles that already exist. Touches no other space.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [siteUrl, email, service, spaceKey = 'SHELLIETEST'] =
  process.argv.slice(2);
if (!siteUrl || !email || !service) {
  console.error(
    'Usage: node tools/confluence/seed-test-space.mjs <siteUrl> <email> <keychain-service> [spaceKey]',
  );
  process.exit(64);
}
const token = execFileSync(
  'security',
  ['find-generic-password', '-a', 'shellie', '-s', service, '-w'],
  { encoding: 'utf8' },
).trim();
const authorization = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
const api = async (path, { json, ...init } = {}) => {
  const res = await fetch(`${siteUrl}/wiki${path}`, {
    ...init,
    headers: {
      authorization,
      accept: 'application/json',
      ...(json ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    },
    body: json ? JSON.stringify(json) : init.body,
  });
  const text = await res.text();
  if (!res.ok)
    throw new Error(
      `${res.status} ${init.method ?? 'GET'} ${path.split('?')[0]}: ${text.slice(0, 300)}`,
    );
  return text ? JSON.parse(text) : null;
};

const found = await api(`/api/v2/spaces?keys=${spaceKey}`);
let space = found.results[0];
if (!space) {
  const made = await api('/rest/api/space', {
    method: 'POST',
    json: { key: spaceKey, name: 'Shellie Test' },
  });
  space = { id: String(made.id), homepageId: String(made.homepage?.id ?? '') };
  console.log(`created space ${spaceKey} (${space.id})`);
}

const have = new Map();
let next = `/api/v2/spaces/${space.id}/pages?limit=250`;
while (next) {
  const list = await api(next);
  for (const p of list.results) have.set(p.title, p.id);
  next = list._links?.next?.replace(/^\/wiki/, '');
}

/** Creates a page or folder unless its title exists; returns its id. */
const page = async (title, parentId, value) => {
  if (have.has(title)) return have.get(title);
  const made = await api('/api/v2/pages', {
    method: 'POST',
    json: {
      spaceId: space.id,
      status: 'current',
      title,
      parentId,
      body: { representation: 'storage', value },
    },
  });
  console.log(`created page ${title} (${made.id})`);
  have.set(title, made.id);
  return made.id;
};

const macro = (name, params, body) =>
  `<ac:structured-macro ac:name="${name}" ac:schema-version="1">${Object.entries(
    params,
  )
    .map(([k, v]) => `<ac:parameter ac:name="${k}">${v}</ac:parameter>`)
    .join('')}${body ?? ''}</ac:structured-macro>`;
const rich = (html) => `<ac:rich-text-body>${html}</ac:rich-text-body>`;
const pageLink = (title, text) =>
  `<ac:link><ri:page ri:content-title="${title}" /><ac:link-body>${text}</ac:link-body></ac:link>`;

const me = (await api('/rest/api/user/current')).accountId;
const handbook = await page(
  'Handbook',
  space.homepageId || undefined,
  `<p>Start here. See ${pageLink('Architecture', 'how it is built')}.</p>${macro('children', {})}`,
);
const architecture = await page(
  'Architecture',
  handbook,
  `<h1>Overview</h1><p>The shop has a <strong>web</strong> part and an <em>API</em>. Back to ${pageLink('Handbook', 'the handbook')}.</p>
<ul><li><p>Web</p><ul><li><p>React</p></li></ul></li><li><p>API</p></li></ul><ol start="1"><li><p>First</p></li><li><p>Second</p></li></ol>`,
);
await page(
  'Every macro',
  architecture,
  [
    macro('toc', {}),
    '<h2>Code</h2>',
    macro(
      'code',
      { language: 'typescript', title: 'pay.ts' },
      '<ac:plain-text-body><![CDATA[const a = 1 < 2 && "x";\n\n// ]] keeps\nexport default a;]]></ac:plain-text-body>',
    ),
    '<h2>Panels</h2>',
    ...['info', 'note', 'tip', 'warning'].map((k) =>
      macro(k, {}, rich(`<p>This is ${k}.</p>`)),
    ),
    macro(
      'panel',
      { title: 'Custom' },
      rich(
        '<p>A panel with a <a href="https://example.com/?a=1&amp;b=2">link</a>.</p>',
      ),
    ),
    macro('expand', { title: 'More' }, rich('<p>Hidden text.</p>')),
    '<h2>Status and people</h2>',
    `<p>${macro('status', { title: 'IN PROGRESS', colour: 'Blue' })} by <ac:link><ri:user ri:account-id="${me}" /></ac:link> on <time datetime="2026-12-23" />. &eacute;&nbsp;&mdash; <ac:emoticon ac:name="smile" ac:emoji-shortname=":slight_smile:" ac:emoji-id="1f642" ac:emoji-fallback="🙂" /></p>`,
    '<h2>Tasks</h2>',
    '<ac:task-list><ac:task><ac:task-id>1</ac:task-id><ac:task-status>incomplete</ac:task-status><ac:task-body>Write tests</ac:task-body></ac:task><ac:task><ac:task-id>2</ac:task-id><ac:task-status>complete</ac:task-status><ac:task-body>Draw plan</ac:task-body></ac:task></ac:task-list>',
    '<h2>Table</h2>',
    '<table><tbody><tr><th><p>Name</p></th><th><p>Port</p></th></tr><tr><td><p>API</p></td><td><p>8080 | tcp</p></td></tr><tr><td colspan="2"><p>Merged</p></td></tr></tbody></table>',
    '<h2>Layout</h2>',
    '<ac:layout><ac:layout-section ac:type="two_equal"><ac:layout-cell><p>Left column.</p></ac:layout-cell><ac:layout-cell><p>Right column.</p></ac:layout-cell></ac:layout-section></ac:layout>',
    '<h2>Not copied</h2>',
    macro('jira', { key: 'ABC-1' }),
    macro('excerpt', {}, rich('<p>An excerpt with text.</p>')),
  ].join(''),
);
const pictures = await page(
  'Pictures',
  architecture,
  '<p>Attached:</p><ac:image ac:alt="Shellie" ac:width="200"><ri:attachment ri:filename="angler one.png" /></ac:image><p>Elsewhere:</p><ac:image><ri:url ri:value="https://www.atlassian.com/favicon.ico" /></ac:image><p><ac:link><ri:attachment ri:filename="angler one.png" /><ac:plain-text-link-body><![CDATA[the file]]></ac:plain-text-link-body></ac:link></p>',
);
const attached = await api(`/api/v2/pages/${pictures}/attachments`);
if (!attached.results.length) {
  const form = new FormData();
  form.append(
    'file',
    new Blob(
      [readFileSync(new URL('../../assets/bots/angler.png', import.meta.url))],
      {
        type: 'image/png',
      },
    ),
    'angler one.png',
  );
  await api(`/rest/api/content/${pictures}/child/attachment`, {
    method: 'POST',
    headers: { 'x-atlassian-token': 'no-check' },
    body: form,
  });
  console.log('attached angler one.png');
}
if (!have.has('In a folder')) {
  const folder = await api('/api/v2/folders', {
    method: 'POST',
    json: { spaceId: space.id, title: 'Guides', parentId: handbook },
  });
  console.log(`created folder Guides (${folder.id})`);
  await page('In a folder', folder.id, '<p>My parent is a folder.</p>');
}
if (!have.has('Live doc'))
  await api('/api/v2/pages', {
    method: 'POST',
    json: {
      spaceId: space.id,
      status: 'current',
      subtype: 'live',
      title: 'Live doc',
      parentId: handbook,
      body: { representation: 'storage', value: '<p>two</p>' },
    },
  });
// What the current editor saves: it sends its own format, which Confluence turns into storage format.
const text = (t, ...marks) => ({
  type: 'text',
  text: t,
  ...(marks.length ? { marks } : {}),
});
const para = (...content) => ({ type: 'paragraph', content });
if (!have.has('Written in the editor'))
  await api('/api/v2/pages', {
    method: 'POST',
    json: {
      spaceId: space.id,
      status: 'current',
      title: 'Written in the editor',
      parentId: architecture,
      body: {
        representation: 'atlas_doc_format',
        value: JSON.stringify({
          version: 1,
          type: 'doc',
          content: [
            {
              type: 'panel',
              attrs: {
                panelType: 'custom',
                panelColor: '#E6FCFF',
                panelIcon: ':bulb:',
                panelIconText: '💡',
              },
              content: [para(text('custom panel'))],
            },
            {
              type: 'panel',
              attrs: { panelType: 'success' },
              content: [para(text('success panel'))],
            },
            {
              type: 'decisionList',
              attrs: { localId: 'd' },
              content: [
                {
                  type: 'decisionItem',
                  attrs: { localId: 'd1', state: 'DECIDED' },
                  content: [text('we decided')],
                },
              ],
            },
            {
              type: 'codeBlock',
              attrs: { language: 'sql' },
              content: [text('select 1')],
            },
            {
              type: 'expand',
              attrs: { title: 'Exp' },
              content: [para(text('inside'))],
            },
            para(
              text('abs', {
                type: 'link',
                attrs: {
                  href: `${siteUrl}/wiki/spaces/${spaceKey}/pages/${architecture}/Architecture`,
                },
              }),
            ),
          ],
        }),
      },
    },
  });
await page('Release: 1/2?', handbook, '<p>First of two alike file names.</p>');
await page('Release_ 1_2_', handbook, '<p>Second of two alike file names.</p>');
const secret = await page('Restricted', handbook, '<p>Only for me.</p>');
await page('Under restricted', secret, '<p>Inherits the restriction.</p>');
try {
  await api(`/rest/api/content/${secret}/restriction`, {
    method: 'PUT',
    json: [
      {
        operation: 'read',
        restrictions: { user: [{ type: 'known', accountId: me }], group: [] },
      },
    ],
  });
  console.log('restricted page Restricted');
} catch (e) {
  console.warn(`Restricted could not be restricted: ${e.message}`);
}
