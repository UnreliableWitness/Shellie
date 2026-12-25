import { isSecretValue } from '../../brain/azure/clean';

const HIDDEN = '(hidden)';
const GUID = /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi;
const MAIL =
  /[\p{L}\p{N}._%+'-]+(?:@|%40)[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/giu;
const IPV4 = /\b\d{1,3}(?:\.\d{1,3}){3}\b/g;
const IPV6 = /(?<![\w:])(?:[0-9a-f]{0,4}:){3,7}[0-9a-f]{0,4}(?![\w:])/gi;
/** Phone, account and card numbers, with the signs people write between the digits. */
const LONG_NUMBER = /(?<![\w.])\+?\d(?:[ ./-]?\d){6,}(?!\w)/g;
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g;
const QUERY = /(https?:\/\/[^\s?#"'<>]*|\/[^\s?#"'<>]*)[?#][^\s"'<>]*/gi;
/** The folder of a person on a computer: its name is mostly theirs. */
const HOME =
  /((?:^|[^\w])(?:[A-Z]:)?[\\/]+(?:Users|home)[\\/]+)[^\\/\s:"'<>|]+/gi;
/** What stands in quotes in a log is mostly a value. A name of the code (`Order.Total`, `customerId`) stays. */
const QUOTED = /(['"`])([^'"`\n]{1,200})\1/g;
const CODE_NAME = /^[A-Za-z_][\w.[\]<>:$]*$/;

/**
 * One text of a log, for an agent: without mail addresses, numbers that are somebody's, addresses of computers, ids,
 * secrets and what stands behind the `?` of an address. A name in free text cannot be told from other words.
 */
export function cleanLine(text: string, max = 300): string {
  const said = text
    // Characters that do not show can hide words from a person who reads along.
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(HOME, '$1(name)')
    .replace(QUERY, '$1')
    .replace(GUID, '(id)')
    .replace(MAIL, '(mail address)')
    .replace(IBAN, '(number)')
    .replace(IPV6, '(address)')
    .replace(IPV4, '(address)')
    .replace(LONG_NUMBER, '(number)')
    .replace(QUOTED, (all, q: string, inner: string) =>
      CODE_NAME.test(inner) || /^\([a-z ]+\)$/.test(inner)
        ? all
        : `${q}(value)${q}`,
    )
    .split(/(\s+)/)
    .map((word) => (isSecretValue(word) ? HIDDEN : word))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  // `password = abc` is one secret over more than one word.
  if (isSecretValue(said)) return HIDDEN;
  return said.length > max ? `${said.slice(0, max - 1)}…` : said;
}
