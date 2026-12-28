import { NavLink } from 'react-router-dom';
import { useNav } from './nav';
import { InboxBadge, ReviewsBadge } from './InboxBadge';

export function BottomNav() {
  const nav = useNav();
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-30 border-t border-ink-200 bg-white/90 backdrop-blur dark:border-ink-800 dark:bg-ink-900/90 md:hidden"
      style={{ paddingBottom: 'var(--safe-bottom)' }}
    >
      <div
        className="mx-auto grid max-w-md px-2 pb-2 pt-1"
        style={{ gridTemplateColumns: `repeat(${nav.length}, minmax(0, 1fr))` }}
      >
        {nav.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              [
                'relative flex flex-col items-center gap-0.5 py-2 text-[10px] font-medium transition',
                isActive ? 'text-accent' : 'text-ink-400 dark:text-ink-500',
              ].join(' ')
            }
          >
            <Icon size={20} />
            {label}
            {to === '/inbox' && <InboxBadge variant="bottom" />}
            {to === '/admin/reviews' && <ReviewsBadge variant="bottom" />}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
