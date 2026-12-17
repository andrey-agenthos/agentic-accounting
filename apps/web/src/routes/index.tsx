import { can } from '@sp/contracts';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { fetchMe } from '@/api/auth';
import { queryClient } from '@/app/query-client';

/** Staff start on "Čeka vas" (the overview for a role that cannot review); an SP user has no firm screens and starts on their own dashboard. */
export const Route = createFileRoute('/')({
  beforeLoad: async () => {
    const me = await queryClient.ensureQueryData({ queryKey: ['me'], queryFn: fetchMe, staleTime: Infinity });
    if (me?.active?.role === 'SP_USER' && me.active.sp_id) {
      throw redirect({ to: '/sp/$spId/$section', params: { spId: me.active.sp_id, section: 'dashboard' } });
    }
    throw redirect({ to: me?.active?.role && can(me.active.role, 'review:read') ? '/attention' : '/overview' });
  },
});
