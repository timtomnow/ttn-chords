// Count badges for nav entries: unread notifications (Inbox) and songs waiting
// for review (Reviews, admins). Subscribes to the shared
// notifications cache, so it lights up the moment a notification arrives or is
// read. Two looks: a count pill in the sidebar, a dot on the bottom tab bar.

import { usePendingReviewCount, useUnreadNotificationCount } from '@/db/repo';

export function InboxBadge({ variant }: { variant: 'sidebar' | 'bottom' }) {
  return <CountBadge variant={variant} count={useUnreadNotificationCount()} />;
}

/** Songs waiting for an admin's review (the Reviews nav entry). */
export function ReviewsBadge({ variant }: { variant: 'sidebar' | 'bottom' }) {
  return <CountBadge variant={variant} count={usePendingReviewCount()} />;
}

function CountBadge({ variant, count }: { variant: 'sidebar' | 'bottom'; count: number | undefined }) {
  if (!count) return null;

  if (variant === 'bottom') {
    return (
      <span className="absolute right-[calc(50%-18px)] top-1 h-2 w-2 rounded-full bg-accent ring-2 ring-white dark:ring-ink-900" />
    );
  }
  return (
    <span className="ml-auto rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold leading-none text-accent-fg">
      {count > 99 ? '99+' : count}
    </span>
  );
}
