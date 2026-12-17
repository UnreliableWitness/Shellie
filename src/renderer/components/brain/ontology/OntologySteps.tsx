import type { ReactNode } from 'react';
import { HelpTip } from '../../ui';
import { CHECK_HELP, DESCRIBE_HELP, TAG_HELP } from './ontologyInfo';

/**
 * The three steps of an ontology, always shown with where the brain is in each: Describe (the text), Check (Shellie
 * compares the pages with it) and Tag (the agent fills in what pages lack).
 */
export function OntologySteps({
  describe,
  check,
  checkWarn,
  tag,
  tagAction,
}: {
  describe: string;
  check: string;
  /** The check found pages that do not fit. */
  checkWarn: boolean;
  tag: string;
  tagAction?: ReactNode;
}) {
  return (
    <ol className="ontology-steps" aria-label="How the ontology works">
      <li>
        <span className="ontology-step-name">
          1 · Describe
          <HelpTip label="what Describe does">{DESCRIBE_HELP}</HelpTip>
        </span>
        <span className="ontology-step-state">{describe}</span>
        <span className="ontology-step-what">
          You write in plain sentences which kinds of things this brain holds
          and how they connect.
        </span>
      </li>
      <li>
        <span className="ontology-step-name">
          2 · Check
          <HelpTip label="what Check does">{CHECK_HELP}</HelpTip>
        </span>
        <span
          className={`ontology-step-state${checkWarn ? ' is-missing' : ''}`}
        >
          {check}
        </span>
        <span className="ontology-step-what">
          Shellie compares every page with the text. No AI, instant.
        </span>
      </li>
      <li>
        <span className="ontology-step-name">
          3 · Tag
          <HelpTip label="what Tag does and costs">{TAG_HELP}</HelpTip>
        </span>
        <span className="ontology-step-state">{tag}</span>
        <span className="ontology-step-what">
          The agent fills in what pages lack. From then on it writes new pages
          this way.
        </span>
        {tagAction}
      </li>
    </ol>
  );
}
