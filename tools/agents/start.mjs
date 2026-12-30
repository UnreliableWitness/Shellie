// What the agent scripts read and write when they run by themselves: the repository, the owner's settings, and the
// lines of the run's summary page.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { parseConfig, parseTrusted } from './config.mjs';

export const REPOSITORY =
  process.env.GITHUB_REPOSITORY ?? 'UnreliableWitness/Shellie';

const settingsFile = (name) =>
  readFileSync(
    new URL(`../../.github/agents/${name}`, import.meta.url),
    'utf8',
  );
export const loadConfig = () => parseConfig(settingsFile('config.yml'));
export const loadTrusted = () => parseTrusted(settingsFile('trusted.yml'));

const summaryFile = process.env.GITHUB_STEP_SUMMARY;
/** One line in the log and on the run's summary page. @param {string} line */
export const summary = (line) => {
  console.log(line);
  if (summaryFile) appendFileSync(summaryFile, `- ${line}\n`);
};

/** A JSON file's value; null when there is no such file. @param {string} file @returns {any} */
export const readJson = (file) =>
  existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
