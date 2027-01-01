// The public documentation (docs/wiki, published to the GitHub wiki by .github/workflows/wiki.yml): every link in it
// goes somewhere, and the sidebar names every page. `node tools/wiki/check.mjs` tells what is wrong.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OURS =
  /^https:\/\/(?:github\.com\/UnreliableWitness\/Shellie\/(?:blob|tree)|raw\.githubusercontent\.com\/UnreliableWitness\/Shellie)\/main\/([^#?]+)/;

/** @param {string} text */
const withoutFences = (text) => text.replace(/^```.*?^```/gms, '');

/** A heading's anchor, as GitHub makes it. @param {string} heading */
const anchor = (heading) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\- ]/gu, '')
    .replaceAll(' ', '-');

/**
 * What is wrong with the pages, a line each.
 * @param {Record<string, string>} pages text by page name
 * @param {(path: string) => boolean} exists whether this repository has the file
 */
export function checkWiki(pages, exists) {
  /** @type {string[]} */
  const wrong = [];
  /** @type {Record<string, Set<string>>} */
  const linked = {};
  for (const [name, text] of Object.entries(pages)) {
    linked[name] = new Set();
    const prose = withoutFences(text).replace(/`[^`\n]*`/g, '');
    for (const [, url] of prose.matchAll(/\]\(([^)\s]+)\)/g)) {
      const file = OURS.exec(url)?.[1];
      if (file && !exists(file)) wrong.push(`${name}: no file ${file}`);
      if (/^[a-z]+:/i.test(url)) continue;
      const [to, heading] = url.split('#');
      const page = to || name;
      linked[name].add(page);
      if (pages[page] === undefined) wrong.push(`${name}: no page ${page}`);
      else if (
        heading &&
        ![...withoutFences(pages[page]).matchAll(/^#{1,6} (.+)$/gm)].some(
          (m) => anchor(m[1]) === heading,
        )
      )
        wrong.push(`${name}: no heading #${heading} on ${page}`);
    }
  }
  for (const name of Object.keys(pages))
    if (!name.startsWith('_') && !linked._Sidebar?.has(name))
      wrong.push(`_Sidebar: ${name} is missing`);
  return wrong;
}

/** The pages in docs/wiki, and how to look up a file of this repository. */
export function readWiki() {
  const dir = path.join(ROOT, 'docs', 'wiki');
  return {
    pages: Object.fromEntries(
      readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .map((f) => [
          f.slice(0, -3),
          readFileSync(path.join(dir, f), 'utf8').replaceAll('\r\n', '\n'),
        ]),
    ),
    /** @param {string} file */
    exists: (file) => existsSync(path.join(ROOT, file)),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { pages, exists } = readWiki();
  const wrong = checkWiki(pages, exists);
  for (const line of wrong) console.error(line);
  process.exitCode = wrong.length ? 1 : 0;
}
