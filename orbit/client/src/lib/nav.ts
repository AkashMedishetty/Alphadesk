import type { IconName } from './icons.ts';

export interface NavItem {
  path: string;
  section: string;
  label: string;
  icon: IconName;
  badge?: 'approvals' | 'inbox' | 'sessions' | 'reminders';
}

export const NAV: NavItem[] = [
  { path: '/', section: '', label: 'Now', icon: 'now' },
  { path: '/approvals', section: 'approvals', label: 'Approvals', icon: 'approvals', badge: 'approvals' },
  { path: '/inbox', section: 'inbox', label: 'Inbox', icon: 'inbox', badge: 'inbox' },
  { path: '/events', section: 'events', label: 'Events', icon: 'events' },
  { path: '/sessions', section: 'sessions', label: 'Agents', icon: 'sessions', badge: 'sessions' },
  { path: '/reminders', section: 'reminders', label: 'Reminders', icon: 'reminders', badge: 'reminders' },
  { path: '/devices', section: 'devices', label: 'Devices', icon: 'devices' },
];

/** Phone tab bar: the four most-used destinations plus "More". */
export const TABS: NavItem[] = [
  NAV[0],
  NAV[1],
  NAV[2],
  NAV[3],
  { path: '/more', section: 'more', label: 'More', icon: 'more' },
];

export const MORE_SECTIONS = new Set(['more', 'sessions', 'reminders', 'devices', 'settings']);
