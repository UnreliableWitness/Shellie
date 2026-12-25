import { useEffect } from 'react';
import { projectBrainOf } from '../../shared/brain';
import { DreamsLoading } from '../components/dreams/DreamsLoading';
import { DreamsOverview } from '../components/dreams/DreamsOverview';
import { useDreamsState } from '../components/dreams/useDreams';
import { PageHeader } from '../components/ui';
import { useActiveBrainsLoaded } from '../hooks/useBrains';
import { activeConnection, useStore } from '../store';

/**
 * Where "Dreams" leads: the Dreams tab of the project's brain. A project without a brain has no dreaming any more; this
 * page then says so, with what was dreamt before still to look at.
 */
export function DreamsScreen() {
  const { view, failed, retry, project } = useDreamsState();
  const connection = useStore(activeConnection);
  const go = useStore((s) => s.go);
  const { brains, loaded } = useActiveBrainsLoaded();
  const brainId =
    projectBrainOf(brains, project, connection?.project)?.id ?? null;
  useEffect(() => {
    if (brainId) go({ kind: 'brain', brainId, focus: 'dreams' });
  }, [brainId, go]);
  if (project === null)
    return (
      <DreamsLoading
        title="Dreams"
        message="Dreams belong to a project. Add a project first."
        failed
        retry={retry}
      />
    );
  if (view === null || !loaded || brainId)
    return (
      <DreamsLoading
        title="Dreams"
        message="Dreams could not be loaded"
        failed={failed}
        retry={retry}
      />
    );
  return (
    <div className="page">
      <PageHeader title="Dreams" />
      <div className="page-body">
        <DreamsOverview view={view} project={project} brainless />
      </div>
    </div>
  );
}
