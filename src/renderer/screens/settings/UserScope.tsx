import { Fragment, type ReactNode } from 'react';
import { AgentsSection } from '../../components/AgentsSection';
import { ConnectionsSection } from '../../components/ConnectionsSection';
import { TimeSection } from '../../components/TimeSection';
import { AboutCategory } from './AboutCategory';
import { AppearanceCategory } from './AppearanceCategory';
import { ComputerCategory } from './ComputerCategory';
import { NotificationsCategory } from './NotificationsCategory';

export type SettingsCategoryInfo = { id: string; title: string };

/**
 * The User scope's categories, in tree order. Each renders its own `<section id>` and rows. What belongs to
 * one screen is set there: budgets and prices in AI and cost, sharing beside a project's brains.
 */
export const USER_CATEGORIES: SettingsCategoryInfo[] = [
  { id: 'ado', title: 'Projects' },
  { id: 'terminals', title: 'Coding agents' },
  { id: 'computer', title: 'This computer' },
  { id: 'time', title: 'Time' },
  { id: 'appearance', title: 'Appearance' },
  { id: 'notifications', title: 'Notifications' },
  { id: 'about', title: 'About' },
];

const SECTIONS: Record<string, () => ReactNode> = {
  ado: () => <ConnectionsSection />,
  terminals: () => <AgentsSection />,
  computer: () => <ComputerCategory />,
  time: () => <TimeSection />,
  appearance: () => <AppearanceCategory />,
  notifications: () => <NotificationsCategory />,
  about: () => <AboutCategory />,
};

/** The app-wide settings, as rows; each category keeps its `id` for deep links and the tree. */
export function UserScope() {
  return (
    <>
      {USER_CATEGORIES.map((c) => (
        <Fragment key={c.id}>{SECTIONS[c.id]()}</Fragment>
      ))}
    </>
  );
}
