/** Text a spreadsheet would run as a formula (a work item title is anyone's to write) kept as text. */
export const formulaSafe = (s: string): string =>
  /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;

/** A CSV field: text made formula-safe, quoted when it holds a comma, a quote or a line break; null is empty. */
export const csvField = (v: string | number | boolean | null): string => {
  const s =
    v === null ? '' : typeof v === 'string' ? formulaSafe(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
