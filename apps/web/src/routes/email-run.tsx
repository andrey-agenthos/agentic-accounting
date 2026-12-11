import { createFileRoute, redirect } from '@tanstack/react-router';

/** The old address of the send run: notifications already stored point here. */
export const Route = createFileRoute('/email-run')({
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/monthly-obligations', search: search as never, replace: true });
  },
});
