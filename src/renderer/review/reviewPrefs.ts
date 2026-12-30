import { asRecord } from '../../shared/guards';
import { readJson, writeStored } from '../localStorage';

export type ReviewPrefs = {
  sideBySide: boolean;
  ignoreWhitespace: boolean;
  hideUnchanged: boolean;
  /** The Files panel as a folder tree or a flat list. */
  fileView: 'tree' | 'list';
};
const KEY = 'shellie.review.prefs';
const DEFAULT: ReviewPrefs = {
  sideBySide: true,
  ignoreWhitespace: false,
  hideUnchanged: true,
  fileView: 'tree',
};

export function readReviewPrefs(): ReviewPrefs {
  const v = asRecord(readJson(KEY));
  const flag = (k: 'sideBySide' | 'ignoreWhitespace' | 'hideUnchanged') => {
    const kept = v?.[k];
    return typeof kept === 'boolean' ? kept : DEFAULT[k];
  };
  return {
    sideBySide: flag('sideBySide'),
    ignoreWhitespace: flag('ignoreWhitespace'),
    hideUnchanged: flag('hideUnchanged'),
    fileView:
      v?.fileView === 'list' || v?.fileView === 'tree'
        ? v.fileView
        : DEFAULT.fileView,
  };
}

export const writeReviewPrefs = (p: ReviewPrefs): void =>
  writeStored(KEY, JSON.stringify(p));
