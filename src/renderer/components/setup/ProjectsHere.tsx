import { projectBrainOf, projectReady } from '../../../shared/brain';
import type { Connection } from '../../../shared/types';
import { useActiveBrains } from '../../hooks/useBrains';
import { useStore } from '../../store';
import { ComputerSummary } from '../brain/project/ComputerSummary';

/** Under the check of this computer: what each project, as its brain describes it, still needs here. */
export function ProjectsHere() {
  const connections = useStore((s) => s.connections);
  const brains = useActiveBrains();
  const described = connections.flatMap((c: Connection) => {
    const brain = projectBrainOf(brains, c.id, c.project);
    return brain && projectReady(brain) ? [{ c, brainId: brain.id }] : [];
  });
  if (described.length === 0) return null;
  return (
    <section className="setup-projects" aria-label="What your projects need">
      <h3>What your projects need</h3>
      <ul>
        {described.map(({ c, brainId }) => (
          <li key={c.id}>
            <strong>{c.project}</strong>
            <ComputerSummary connectionId={c.id} brainId={brainId} seeMissing />
          </li>
        ))}
      </ul>
    </section>
  );
}
