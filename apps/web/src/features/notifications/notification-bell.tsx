import { useT } from '@sp/messages/react';
import { Button } from '@sp/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Bell } from 'lucide-react';
import { fetchUnread } from '@/api';
import { useDocumentEvents } from '../documents/live-events';

/** The bell with the unread count (business 18.4). Live messages refresh it; a slow poll covers a dropped stream. */
export function NotificationBell() {
  const t = useT();
  useDocumentEvents(undefined);
  const { data } = useQuery({ queryKey: ['notifications', 'unread'], queryFn: fetchUnread, refetchInterval: 60_000 });
  const unread = data?.unread ?? 0;
  return (
    <Button variant="ghost" size="icon-sm" asChild aria-label={t('notifications.bell', { count: unread })}>
      <Link to="/notifications" search={{}}>
        <span className="relative">
          <Bell />
          {unread > 0 ? (
            <span className={`absolute -right-1.5 -top-1.5 flex min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-4 text-white ${data?.critical ? 'bg-danger' : 'bg-accent'}`}>{unread > 99 ? '99+' : unread}</span>
          ) : null}
        </span>
      </Link>
    </Button>
  );
}
