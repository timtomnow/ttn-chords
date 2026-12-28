import {
  Music,
  ListMusic,
  FileText,
  Wrench,
  Store,
  Bell,
  Settings,
  ClipboardCheck,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';

export type NavEntry = {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Only shown to admin-role users (features still in beta). The routes are
   *  guarded by RequireAdmin in App.tsx as well. */
  adminOnly?: boolean;
};

/** Single source of truth for navigation, shared by Sidebar and BottomNav. */
export const NAV: NavEntry[] = [
  { to: '/songs', label: 'Songs', icon: Music },
  { to: '/setlists', label: 'Setlists', icon: ListMusic },
  { to: '/reports', label: 'Reports', icon: FileText, adminOnly: true },
  { to: '/tools', label: 'Tools', icon: Wrench },
  { to: '/store', label: 'Store', icon: Store, adminOnly: true },
  { to: '/inbox', label: 'Inbox', icon: Bell, adminOnly: true },
  { to: '/admin/reviews', label: 'Reviews', icon: ClipboardCheck, adminOnly: true },
  { to: '/settings', label: 'Settings', icon: Settings },
];

/** The nav entries the current user may see. */
export function useNav(): NavEntry[] {
  const { isAdmin } = useAuth();
  return isAdmin ? NAV : NAV.filter((e) => !e.adminOnly);
}
