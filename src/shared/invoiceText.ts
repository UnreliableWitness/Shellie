import { z } from 'zod';
import { capital } from './text';

/** What a customer reads about a task on an invoice: one or two sentences, without a line break. */
export const INVOICE_TEXT_MAX = 400;

/** The languages offered; another one can be typed. */
export const INVOICE_LANGUAGES = [
  'English',
  'Dutch',
  'French',
  'German',
] as const;

export const InvoiceTextSchema = z.object({
  /** Empty while there is none. */
  text: z.string(),
  /** A person saw it: on the page when they pressed Finish, or after it. Only these are exported. */
  read: z.boolean(),
  /** A person wrote or changed it: no draft is put over it. */
  typed: z.boolean(),
  /** A person wants none for this task. */
  none: z.literal(true).optional(),
  /** What the last draft was written from (`invoiceMaterial`); '' without one. */
  basis: z.string(),
  /** The language the text was drafted in; '' when it was not. */
  language: z.string(),
  /** Why there is no draft, in words for a person. */
  failed: z.string().optional(),
});
export type InvoiceText = z.infer<typeof InvoiceTextSchema>;

/** A language as a person typed it; null when it cannot be one (it goes into a prompt). */
export function languageName(raw: string): string | null {
  const name = raw.trim();
  return /^\p{L}[\p{L} -]{0,39}$/u.test(name) ? capital(name) : null;
}

/** The text of a task as the windows show it. */
export type InvoiceView = {
  /** False for a task of no project: it has no customer. */
  asked: boolean;
  text: string;
  /** `failed` and `empty`: there is no text. While `writing` the earlier one may still be there. */
  state: 'writing' | 'drafted' | 'typed' | 'none' | 'empty' | 'failed';
  read: boolean;
  /** Why the last draft failed; null when it did not. */
  why: string | null;
  /** The project's language for these texts. */
  language: string;
  /** The agents whose conversation in this task Shellie cannot read. */
  notRead: string[];
};

/** A finished task whose text is not in the Work items export yet. */
export type UnreadText = {
  taskId: string;
  /** Its work item's title, else its own name. */
  name: string;
  /** False: it has none yet. */
  hasText: boolean;
};
