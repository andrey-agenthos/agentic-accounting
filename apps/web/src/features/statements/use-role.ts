import { can, type Me, type Permission } from '@sp/contracts';
import { useQuery } from '@tanstack/react-query';
import { fetchMe } from '@/api/auth';

/** What the signed-in user may do in the active firm; the server enforces the same table (tech spec 04). */
export function useCan(): (permission: Permission) => boolean {
  const { data } = useQuery({ queryKey: ['me'], queryFn: fetchMe, staleTime: Infinity });
  const role = (data as Me | null | undefined)?.active?.role;
  return (permission) => (role ? can(role, permission) : false);
}
