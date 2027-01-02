import {
  fixTypes,
  ITEM_FIELD_MAX,
  ITEM_TEXT_MAX,
  ITEM_TITLE_MAX,
  type ItemAsked,
  type ItemPlaces,
} from '../../shared/workItemForm';
import { sameName } from '../../shared/text';
import { refuseSecret } from '../brain/lessons/lessonPages';
import type { ItemsPart, ReposPart } from './Tracker';

/** A project's tracker as making an item needs it, with the place its items are in. */
export type ItemMaker = {
  place: string;
  items: Pick<ItemsPart, 'types' | 'newIn' | 'create' | 'link' | 'fields'>;
  repos: Pick<ReposPart, 'isPublic'>;
};

const words = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** A work item as a person wrote it, as it may be made; throws why it may not. */
export function checkItem(
  o: Partial<Record<keyof ItemAsked, unknown>>,
): ItemAsked {
  const [title, text] = [words(o?.title), words(o?.text)];
  if (title === '' || text === '')
    throw new Error('The work item needs a title and a text.');
  if (title.length > ITEM_TITLE_MAX || /[\r\n]/.test(title))
    throw new Error(
      `The title must be one line of at most ${ITEM_TITLE_MAX} characters.`,
    );
  if (text.length > ITEM_TEXT_MAX)
    throw new Error(
      `The text is too long: ${ITEM_TEXT_MAX} characters at most.`,
    );
  const fields = Object.entries(o.fields ?? {})
    .map(([id, v]) => [id, words(v)] as const)
    .filter(([, v]) => v !== '');
  if (fields.some(([, v]) => v.length > ITEM_FIELD_MAX))
    throw new Error(`A field can hold ${ITEM_FIELD_MAX} characters at most.`);
  refuseSecret([title, text, ...fields.map(([, v]) => v)].join('\n'));
  return {
    title,
    text,
    ...(fields.length ? { fields: Object.fromEntries(fields) } : {}),
    type: words(o.type),
    repo: words(o.repo) || null,
    publicOk: o.publicOk === true,
  };
}

const typesOf = async (t: ItemMaker) =>
  fixTypes((await t.items.types(t.place)).map((x) => x.name));

/** Null when the tracker does not say, or does not answer. */
const isPublic = (t: ItemMaker, repo: string | null) =>
  t.repos.isPublic(t.place, repo ?? '').catch(() => null);

/** What an item can be and where; `repo`: the repository it is about, by the tracker's name. */
export async function itemPlaces(
  t: ItemMaker,
  repo: string,
): Promise<ItemPlaces> {
  const [types, repos] = await Promise.all([typesOf(t), t.items.newIn()]);
  return {
    ...types,
    places: await Promise.all(
      (repos ?? [null]).map(async (r) => ({
        repo: r,
        isPublic: await isPublic(t, r),
      })),
    ),
    repo: repos?.find((r) => sameName(r, repo)) ?? null,
  };
}

/** Makes an item `checkItem` let through, once its type, its repository and who can read it are right. */
export async function makeChecked(
  t: ItemMaker,
  { publicOk, ...o }: ItemAsked,
  who: { assignTo?: string } = {},
): Promise<{ id: number; place: string; repo: string | null; url: string }> {
  const repos = await t.items.newIn();
  const repo = repos?.find((r) => sameName(r, o.repo ?? '')) ?? null;
  if (repos && repo === null) throw new Error('Choose a repository for it.');
  const [{ types }, seenByAll] = await Promise.all([
    typesOf(t),
    publicOk ? null : isPublic(t, repo),
  ]);
  if (!types.includes(o.type))
    throw new Error('The project has no such type of work item.');
  if (seenByAll === true)
    throw new Error(
      'Everyone on the internet can read it there. Say that this is all right first.',
    );
  const made = await t.items.create(t.place, { ...o, repo, ...who });
  return { ...made, repo, url: t.items.link(made) };
}
