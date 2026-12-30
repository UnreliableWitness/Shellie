/** What the Ontology tab asks: the brain's map, a person's edits of its module, and the proposals. */
import { z } from 'zod';
import { ontologyReady, type Brain } from '../../../shared/brain';
import { isShellieModule } from '../../../shared/brainOntology';
import { errorMessage } from '../../../shared/errors';
import type { Handlers } from '../../../shared/ipc';
import type { BrainHandlerDeps } from '../brainHandlers';
import { ontologyAcceptProps } from '../brainTelemetry';
import { isAutomatic, keeperOf } from '../share/keeper';
import { canTakeBackOntology, takeBackOntology } from '../takeBack';
import { acceptProposal, cleanQuestions, dismissProposal } from './accept';
import {
  checkDraft,
  ontologyTextOf,
  saveOntologyText,
  saveOntologyYaml,
} from './edit';
import { pagesAddedSince, saveRecord } from './hooks';
import {
  ontologyMapOf,
  ontologyStatusOf,
  type BackfillHere,
  type MapState,
} from './map';
import { loadOntology } from './modules';
import { ontologyJobPending } from './pass';
import { readProposal, readRecord } from './proposal';

export type OntologyChannels =
  | 'brain:ontology:map'
  | 'brain:ontology:status'
  | 'brain:ontology:text'
  | 'brain:ontology:check'
  | 'brain:ontology:save'
  | 'brain:ontology:tag'
  | 'brain:ontology:accept'
  | 'brain:ontology:dismiss'
  | 'brain:ontology:proposeAgain'
  | 'brain:ontology:takeBack'
  | 'brain:ontology:continue';

const ONTOLOGY_WAITED =
  'Shellie’s own work on the ontology waited for tomorrow. It starts now; try again when it is done.';
const ONTOLOGY_BUSY =
  'Shellie is working on the ontology; try again when that is done.';
const DecisionsSchema = z.record(z.string(), z.enum(['keep', 'drop', 'same']));

export function createOntologyHandlers(
  d: Pick<BrainHandlerDeps, 'git' | 'runner' | 'ontology' | 'event'> & {
    /** The brain, or an error; `live` also refuses an archived one. */
    brainOf: (id: string) => Brain;
    live: (id: string) => Brain;
    /** This computer's install id. */
    myInstall: () => Promise<string>;
    /** The window is told that the brain changed. */
    changed: (id: string) => void;
    now: () => Date;
  },
): Pick<Handlers, OntologyChannels> {
  const { brainOf, live, myInstall, changed, now } = d;
  /** Whether an ontology job of the brain is queued, running or paused here. */
  const ontologyPending = (id: string) => ontologyJobPending(d.runner.jobs(id));
  /** Lets the ontology jobs go that wait for a budget or tomorrow; whether there were any. */
  const goOnWithOntology = (id: string): boolean => {
    const held = d.runner
      .jobs(id)
      .filter(
        (j) => j.kind === 'ontology' && j.status === 'queued' && j.waitsFor,
      );
    for (const j of held) d.runner.markByHand(id, j.id);
    return held.length > 0;
  };
  const refuseWhileOntologyRuns = (id: string): void => {
    if (!ontologyPending(id)) return;
    throw new Error(goOnWithOntology(id) ? ONTOLOGY_WAITED : ONTOLOGY_BUSY);
  };
  /** What only this machine knows of a brain's back-fill: its apply jobs here, and who keeps the brain. */
  const backfillHere = async (b: Brain): Promise<BackfillHere> => {
    const keptHere = isAutomatic(b, await myInstall());
    return {
      applyPending: ontologyJobPending(d.runner.jobs(b.id), 'apply'),
      keptHere,
      keeper: keptHere
        ? null
        : ((await keeperOf(b.path, await myInstall()).catch(() => null))
            ?.name ?? null),
      now: now().getTime(),
    };
  };
  /** What the ontology's map and status are made from, beside the modules and the pages. */
  const ontologyFacts = async (b: Brain) => {
    const [proposal, record, canTakeBack, here] = await Promise.all([
      readProposal(b.path),
      readRecord(b.path),
      canTakeBackOntology(d.git, b.path),
      backfillHere(b),
    ]);
    return { proposal, record, canTakeBack, ...here };
  };
  /**
   * What a draft check takes from the saved map, per brain: the answers that cost git, and the pages that do not fit
   * the saved ontology. Kept from each map read (the tab reads the map again whenever the brain changes).
   */
  const draftBase = new Map<
    string,
    Pick<MapState, 'canTakeBack' | 'addedAfterAccept'> & {
      unfit?: ReadonlySet<string>;
    }
  >();
  return {
    'brain:ontology:map': async (id) => {
      const b = brainOf(id);
      const dir = b.path;
      const facts = await ontologyFacts(b);
      const addedAfterAccept = await pagesAddedSince(
        d.git,
        dir,
        facts.record.acceptedAt,
      );
      draftBase.set(id, { canTakeBack: facts.canTakeBack, addedAfterAccept });
      return ontologyMapOf(dir, { ...facts, addedAfterAccept });
    },
    'brain:ontology:status': async (id) => {
      const b = brainOf(id);
      return ontologyStatusOf(b.path, await ontologyFacts(b));
    },
    'brain:ontology:text': async (id) => {
      const b = brainOf(id);
      return ontologyTextOf(b.path, b.name);
    },
    'brain:ontology:check': async (id, text, asYaml) => {
      const b = brainOf(id);
      if (typeof text !== 'string')
        throw new Error('The text could not be read.');
      const dir = b.path;
      const [proposal, record, here] = await Promise.all([
        readProposal(dir),
        readRecord(dir),
        backfillHere(b),
      ]);
      let base = draftBase.get(id);
      if (!base) {
        base = {
          canTakeBack: await canTakeBackOntology(d.git, dir),
          addedAfterAccept: await pagesAddedSince(
            d.git,
            dir,
            record.acceptedAt,
          ),
        };
        draftBase.set(id, base);
      }
      return checkDraft(
        dir,
        b.name,
        text,
        {
          proposal,
          record,
          canTakeBack: base.canTakeBack,
          addedAfterAccept: base.addedAfterAccept,
          ...here,
        },
        asYaml === true,
        base,
      );
    },
    'brain:ontology:save': async (id, text, asYaml, version) => {
      const b = live(id);
      if (typeof text !== 'string')
        throw new Error('The text could not be read.');
      // A batch running here would tag its pages against the module as it was.
      refuseWhileOntologyRuns(id);
      await (asYaml === true ? saveOntologyYaml : saveOntologyText)(
        b.path,
        d.git,
        b.name,
        text,
        now(),
        typeof version === 'number' ? version : undefined,
      );
      const { ontology } = await loadOntology(b.path);
      const own = (x: { module: string }) => !isShellieModule(x.module);
      d.event('brain.ontology', {
        action: 'edited',
        kinds: Object.values(ontology.types).filter(own).length,
        relations: Object.values(ontology.relations).filter(own).length,
      });
      changed(id);
    },
    'brain:ontology:tag': async (id, which) => {
      live(id);
      if (which !== 'unfit' && which !== 'all')
        throw new Error('The choice could not be read.');
      refuseWhileOntologyRuns(id);
      const pages = (await d.ontology?.queueTagging(id, which)) ?? 0;
      if (pages === 0)
        throw new Error(
          'There is nothing to tag: this brain has no kinds of its own, or the pages were written after the ontology last changed, so the agent followed it already.',
        );
      d.event('brain.ontology', { action: 'tagAsked', which });
      changed(id);
    },
    'brain:ontology:accept': async (id, decisions, proposalId) => {
      const b = live(id);
      const parsed = DecisionsSchema.safeParse(decisions);
      if (!parsed.success) throw new Error('The choices could not be read.');
      if (typeof proposalId !== 'string')
        throw new Error('The choices could not be read.');
      // A batch running here would tag its pages against the module as it was and count them as offered under the
      // new one; a proposal running would land on top of the decision. Only this computer's jobs are seen: a shared
      // brain's keeper may be running one: its batch counts under the older accept, so the merge keeps the newer lists and
      // those pages are offered again.
      refuseWhileOntologyRuns(id);
      const { skipped } = await acceptProposal(
        b.path,
        d.git,
        b.name,
        parsed.data,
        proposalId,
        now(),
      );
      d.event('brain.ontology', ontologyAcceptProps(parsed.data, skipped));
      changed(id);
      // The module is committed whatever happens next: the back-fill can be continued by hand.
      await d.ontology
        ?.queueBackfill(id)
        .catch((e: unknown) =>
          console.error('[brain] ontology back-fill', errorMessage(e)),
        );
      return { skipped };
    },
    'brain:ontology:dismiss': async (id) => {
      const b = live(id);
      // A proposal being made would land on top of the dismissal.
      refuseWhileOntologyRuns(id);
      await dismissProposal(b.path, d.git, now());
      d.event('brain.ontology', { action: 'dismissed' });
      changed(id);
    },
    'brain:ontology:proposeAgain': async (id, questions) => {
      const b = live(id);
      const asked = cleanQuestions(questions);
      if (!ontologyReady(b))
        throw new Error('Update skills to propose an ontology');
      if (b.sharing && !isAutomatic(b, await myInstall())) {
        const keeper = await keeperOf(b.path, await myInstall());
        throw new Error(
          keeper
            ? `${keeper.name}'s Shellie keeps this brain and proposes its ontology; ask there.`
            : 'The Shellie that keeps this brain proposes its ontology; ask there.',
        );
      }
      refuseWhileOntologyRuns(id);
      // The waiting proposal stays until the new job writes its own: one that fails, is stopped or is refused puts
      // the file back as it was (the propose guard), so nothing a person was reviewing is lost.
      // A person asked: Shellie may propose by itself again after this.
      if ((await readRecord(b.path)).proposeFailures)
        await saveRecord(d.git, b.path, (r) => ({ ...r, proposeFailures: 0 }));
      d.runner.enqueue(id, 'ontology', null, {
        target: 'propose',
        ...(asked.length ? { input: JSON.stringify(asked) } : {}),
        byHand: true,
      });
      changed(id);
    },
    'brain:ontology:takeBack': async (id) => {
      const b = live(id);
      refuseWhileOntologyRuns(id);
      const r = await takeBackOntology(d.git, b.path, now());
      if (!r.ok) throw new Error(r.reason);
      d.event('brain.ontology', {
        action: 'takenBack',
        pages: r.pages.length,
      });
      changed(id);
    },
    'brain:ontology:continue': async (id) => {
      const b = live(id);
      // By hand: the day's wait after a failed batch ends here (the keeper's wait is the keeper's to end).
      if (
        isAutomatic(b, await myInstall()) &&
        (await readRecord(b.path)).failedAt !== null
      )
        await saveRecord(d.git, b.path, (r) => ({ ...r, failedAt: null }));
      if (!goOnWithOntology(id)) await d.ontology?.queueBackfill(id);
      changed(id);
    },
  };
}
