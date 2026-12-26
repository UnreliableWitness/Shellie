import type { Connection } from '../../../shared/types';
import { BrainsCategory } from './project/BrainsCategory';
import { ConnectionCategory } from './project/ConnectionCategory';
import { DangerCategory } from './project/DangerCategory';
import { ProjectHead } from './project/ProjectHead';
import { ReposCategory } from './project/ReposCategory';
import { SharingCategory } from './project/SharingCategory';
import { WorkItemsCategory } from './project/WorkItemsCategory';
import { DreamingSection } from './DreamingSection';
import type { SettingsCategoryInfo } from './UserScope';

/** The Project scope's categories, in tree order. */
export const PROJECT_CATEGORIES: SettingsCategoryInfo[] = [
  { id: 'project-connection', title: 'Connection' },
  { id: 'project-repos', title: 'Repositories' },
  { id: 'project-workitems', title: 'Work items on start' },
  { id: 'project-brains', title: 'Brains' },
  { id: 'project-sharing', title: 'Sharing' },
  { id: 'project-dreaming', title: 'Dreaming' },
  { id: 'project-danger', title: 'Danger zone' },
];

const title = (id: string) =>
  PROJECT_CATEGORIES.find((c) => c.id === id)?.title ?? id;

/** One project's (connection's) settings. `active` is false while the scope is mounted hidden (for search counts). */
export function ProjectScope({
  connection,
  active,
}: {
  connection: Connection;
  active: boolean;
}) {
  return (
    <>
      <ProjectHead connection={connection} active={active} />
      <ConnectionCategory
        connection={connection}
        title={title('project-connection')}
      />
      <ReposCategory connection={connection} title={title('project-repos')} />
      <WorkItemsCategory
        connection={connection}
        active={active}
        title={title('project-workitems')}
      />
      <BrainsCategory
        connection={connection}
        active={active}
        title={title('project-brains')}
      />
      <SharingCategory title={title('project-sharing')} />
      <DreamingSection
        connection={connection}
        title={title('project-dreaming')}
      />
      <DangerCategory connection={connection} title={title('project-danger')} />
    </>
  );
}
