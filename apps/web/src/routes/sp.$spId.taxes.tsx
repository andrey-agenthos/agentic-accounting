import { createFileRoute, redirect } from '@tanstack/react-router';

/** Old address: contributions and income tax are separate screens now. */
export const Route = createFileRoute('/sp/$spId/taxes')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/sp/$spId/contributions', params: { spId: params.spId }, replace: true });
  },
});
