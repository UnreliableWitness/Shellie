/** A work item a person makes in Shellie: of a finding of the Security auditor, and of a task that has none. */

/** The most both trackers take for a title. */
export const ITEM_TITLE_MAX = 255;
export const ITEM_TEXT_MAX = 5000;

/** A field of a new work item beside its title and text. `values`: what it can be, empty when anything can be typed. */
export type ItemField = {
  id: string;
  name: string;
  /** The project always asks for it and fills nothing in by itself. */
  required: boolean;
  values: string[];
};
export const ITEM_FIELD_MAX = 255;
/** The fields a tracker's refusal is about: a project can ask for one only in some cases, which the field does not say. */
export const refusedFields = (why: string, fields: ItemField[]): ItemField[] =>
  fields.filter((f) => why.includes(`Rule Error for field ${f.name}.`));

/** Types that hold other work or are no work on code. */
const NO_FIX =
  /^(epic|feature|initiative|impediment|test |shared |code review|feedback )/i;
/** The types a fix can be, and the one it is unless a person says otherwise: a bug where there is one. */
export const fixTypes = (all: string[]) =>
  typesFor(all, ['bug', 'issue', 'task']);
/** The same types for work a person did: seldom a bug. */
export const workTypes = (all: string[]) =>
  typesFor(all, [
    'issue',
    'user story',
    'product backlog item',
    'requirement',
    'task',
  ]);

function typesFor(
  all: string[],
  first: string[],
): { types: string[]; type: string } {
  const fit = all.filter((t) => !NO_FIX.test(t));
  const types = fit.length ? fit : all;
  const type =
    first
      .map((want) => types.find((t) => t.toLowerCase() === want))
      .find((t) => t !== undefined) ?? types[0];
  return { types, type: type ?? '' };
}

/** What a person asks for, before the tracker has it. `publicOk`: they know that everyone can read it. */
export type ItemAsked = {
  title: string;
  text: string;
  type: string;
  repo: string | null;
  publicOk: boolean;
  /** By `ItemField.id`. */
  fields?: Record<string, string>;
};

/** What they choose from. */
export type ItemPlaces = {
  types: string[];
  type: string;
  /** Where it can be: GitHub's repositories, or one without a name. `isPublic`: null when the tracker does not say. */
  places: { repo: string | null; isPublic: boolean | null }[];
  repo: string | null;
};
