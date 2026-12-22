import type { SkyFocus } from './SkyScene';
import { partThreads, type Sky } from './skyLayout';

/** A line's end: a star by its index, or a part as -1 - its index. */
export type End = number;
export const partEnd = (part: number): End => -1 - part;

/** How bright a star of a chapter that does not go with the part in focus stays. */
const FADED = 0.22;

/** What is lit with all it goes with, as a line's end: the open page or part, else the one under the pointer. */
export function focusedEnd(sky: Sky, focus: SkyFocus): End | null {
  const { selected, hovered, selectedPart, hoveredPart } = focus;
  const { stars, parts } = sky;
  if (selected !== null && stars[selected]) return selected;
  if (selectedPart !== null && parts[selectedPart])
    return partEnd(selectedPart);
  if (hovered !== null && stars[hovered]) return hovered;
  if (hoveredPart !== null && parts[hoveredPart]) return partEnd(hoveredPart);
  return null;
}

/** What an end goes with: a star its stars and parts, a part its pages and the parts it relates to. */
export function linksOf(sky: Sky, end: End): End[] {
  const { stars, parts } = sky;
  if (end >= 0) return [...stars[end].links, ...stars[end].parts.map(partEnd)];
  const part = -1 - end;
  return [...parts[part].links, ...relatedParts(sky, part)];
}

const relatedParts = (sky: Sky, part: number): End[] =>
  sky.partLinks.flatMap(([a, b]) =>
    a === part ? [partEnd(b)] : b === part ? [partEnd(a)] : [],
  );

/** With a part in focus: per chapter, how many of its pages go with that part. Null with anything else in focus, or for a part without pages. */
export function chapterLights(sky: Sky, focus: SkyFocus): number[] | null {
  if (focus.matches) return null;
  const at = focusedEnd(sky, focus);
  if (at === null || at >= 0) return null;
  const counts = sky.clusters.map(() => 0);
  const threads = partThreads(sky, -1 - at);
  // A part no page is about yet: fading the whole sky would only look broken.
  if (threads.length === 0) return null;
  for (const { cluster, pages } of threads) counts[cluster] = pages;
  return counts;
}

/** How lit each star is: 1 is as it is at rest. */
export function starLights(sky: Sky, focus: SkyFocus): number[] {
  const { stars } = sky;
  const { hovered, matches } = focus;
  const at = focusedEnd(sky, focus);
  const chosen = focus.selected !== null || focus.selectedPart !== null;
  const chapters = chapterLights(sky, focus);
  const near = new Set(at === null || chapters ? [] : linksOf(sky, at));
  return stars.map((star, i) => {
    let v = 1;
    if (matches) v = matches.has(i) ? 1.7 : 0.1;
    // A part lights the chapters it is in, whole, so they read as places and not as loose stars.
    else if (chapters) v = chapters[star.cluster] > 0 ? 1 : FADED;
    // A star lights itself and what it goes with; a part lights chapters, above, and none for a part without pages.
    else if (at !== null && at >= 0)
      v = i === at ? 1.9 : near.has(i) ? 1.35 : chosen ? 0.2 : 0.5;
    if (i === hovered) v = Math.max(v, 1.9);
    return v;
  });
}

/**
 * The lit lines, as pairs of ends: a star to all it links with; a part only to the parts it relates to, as its pages
 * are told by the threads to their chapters. None at rest or while searching.
 */
export function hotEnds(sky: Sky, focus: SkyFocus): End[] {
  const at = focusedEnd(sky, focus);
  if (at === null || focus.matches) return [];
  const ends = at >= 0 ? linksOf(sky, at) : relatedParts(sky, -1 - at);
  return ends.flatMap((end) => [at, end]);
}

/** Over this many lines between pages each is drawn fainter. */
const MANY_THREADS = 700;

/**
 * How strong the lines between pages (`base`) and inside chapters (`inner`) are drawn. Around parts only a chapter's
 * own constellation is drawn, so nothing crosses the middle; without parts the lines between pages stay as they were.
 */
export function lineOpacity(
  sky: Sky,
  focus: SkyFocus,
): { base: number; inner: number } {
  const at = focusedEnd(sky, focus);
  const chosen = focus.selected !== null || focus.selectedPart !== null;
  if (sky.parts.length === 0) {
    const thin = Math.min(1, MANY_THREADS / Math.max(1, sky.links.length));
    return {
      base:
        thin *
        (focus.matches ? 0.06 : at === null ? 0.38 : chosen ? 0.07 : 0.18),
      inner: 0,
    };
  }
  return {
    base: 0,
    inner: focus.matches
      ? 0.1
      : at === null
        ? 0.38
        : at < 0
          ? 0.15
          : chosen
            ? 0.1
            : 0.18,
  };
}
