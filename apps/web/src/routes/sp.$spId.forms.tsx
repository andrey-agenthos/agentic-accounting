import { createFileRoute, redirect } from '@tanstack/react-router';

/** Old address: each form lives in the drawer of its obligation on the contributions and income tax screens. */
export const Route = createFileRoute('/sp/$spId/forms')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/sp/$spId/contributions', params: { spId: params.spId }, replace: true });
  },
});
