import { useEffect, useRef, useState } from 'react';
import type { BrainConflicts, BrainView } from '../../../shared/brain';
import type { OntologyStatus } from '../../../shared/brainOntologyMap';
import type { TerminalDef } from '../../../shared/types';
import { AutoRuns } from './AutoRuns';
import { BrainHealth } from './BrainHealth';
import type { BrainPages } from './BrainWiki';
import { Activity } from './composer/Activity';
import { Composer } from './composer/Composer';
import { useComposer } from './composer/useComposer';
import { RunNow } from './RunNow';
import { useFileDrop } from './useFileDrop';
import { NO_CONFLICTS } from './settle/useBrainConflicts';

/**
 * The Add view. Left, the composer (text, files, one note, one Add) and Activity (what runs, what needs you, what
 * finished). Right, what runs by itself, Run now and Health. The whole view takes dropped files.
 */
export function BrainAdd({
  brain,
  onTerminal,
  onOpenPage,
  pages,
  focusChoose = false,
  conflicts = NO_CONFLICTS,
  onSettle,
  onHistory,
  onOntology,
  ontology = null,
  onOntologyChanged,
  scrubAsk,
  handed,
}: {
  brain: BrainView;
  /** The brain's pages, sources and log, loaded once by the screen. */
  pages: BrainPages;
  onTerminal?: (def: TerminalDef) => void;
  /** Switches to Read and opens the page. */
  onOpenPage: (path: string) => void;
  /** Put the cursor on Attach files once mounted (a deep link to adding files). */
  focusChoose?: boolean;
  /** The brain's conflicts: a Needs you row, and answers kept out of the waiting sources. */
  conflicts?: BrainConflicts;
  /** Opens the Settle view, at one conflict or its list. */
  onSettle?: (id: string | null, from: 'add' | 'health') => void;
  /** Switches to History (what a tidy changed). */
  onHistory?: () => void;
  /** Switches to the Ontology tab (a Health finding on a module file). */
  onOntology?: (page?: string) => void;
  /** The ontology's status, for Health: the pages tagging was unsure about, and Take back. */
  ontology?: OntologyStatus | null;
  onOntologyChanged?: () => void;
  /** Opens Health's scrub form with the cursor in it; another number asks again. */
  scrubAsk?: number;
  /** Files dropped on another view of the brain; another `n` hands over more. */
  handed?: { files: File[]; n: number } | null;
}) {
  const composer = useComposer(brain);
  const [expanded, setExpanded] = useState(true);
  const takeFiles = (files: File[]) => {
    setExpanded(true);
    void composer.addFiles(files);
  };
  const { dropping, dropProps } = useFileDrop(takeFiles);
  const { rows, sources, log } = pages;
  // Files dropped on another view, once each time.
  const taken = useRef(0);
  useEffect(() => {
    if (!handed || handed.n === taken.current) return;
    taken.current = handed.n;
    takeFiles(handed.files);
  });
  return (
    <div className="brain-add" {...dropProps}>
      <div className="brain-add-main">
        <Composer
          brain={brain}
          composer={composer}
          expanded={expanded}
          onExpand={() => setExpanded(true)}
          onAdded={() => setExpanded(false)}
          dropping={dropping}
          focusAttach={focusChoose}
        />
        <Activity
          brain={brain}
          sources={sources}
          rows={rows}
          log={log}
          onTerminal={onTerminal}
          onOpenPage={onOpenPage}
          conflicts={conflicts.open.length}
          parkedConflicts={conflicts.parked.length}
          answers={conflicts.answers}
          onSettle={onSettle ? () => onSettle(null, 'add') : undefined}
        />
      </div>
      <div className="brain-add-side">
        <AutoRuns brain={brain} />
        <RunNow brain={brain} onTerminal={onTerminal} />
        <BrainHealth
          brain={brain}
          onOpen={onOpenPage}
          onHistory={onHistory}
          onOntology={onOntology}
          ontology={ontology}
          onOntologyChanged={onOntologyChanged}
          scrubAsk={scrubAsk}
          onSettle={onSettle ? (id) => onSettle(id, 'health') : undefined}
        />
      </div>
    </div>
  );
}
