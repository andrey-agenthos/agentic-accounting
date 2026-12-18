import { createFileRoute, redirect } from '@tanstack/react-router';

/** There is no Krediti screen (business 9.5): older links and bookmarks land on Pretplata, which shows scanned pages. */
export const Route = createFileRoute('/settings/credits')({
  beforeLoad: () => {
    throw redirect({ to: '/settings/subscription', replace: true });
  },
});
