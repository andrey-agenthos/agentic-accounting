import { Injectable } from '@nestjs/common';
import type { Location, Municipality } from '@sp/contracts';
import { sql, type Tx } from '@sp/db';

type Raw = Record<string, unknown>;

/**
 * Reference data: places and municipalities. A soft-deleted location hides itself and every municipality under it
 * (a canton under a hidden entity is hidden too), so nothing outside the live tree ever reaches a client.
 */
const LIVE = sql`l.deleted_at IS NULL AND NOT EXISTS (
  WITH RECURSIVE up AS (SELECT l.id, l.parent_id UNION ALL SELECT p.id, p.parent_id FROM location p JOIN up ON up.parent_id = p.id WHERE p.deleted_at IS NOT NULL)
  SELECT 1 FROM up JOIN location h ON h.id = up.id WHERE h.deleted_at IS NOT NULL)`;

@Injectable()
export class LocationsRepository {
  async locations(tx: Tx): Promise<Location[]> {
    const r = await tx.execute(sql`
      SELECT l.id, l.parent_id, l.kind, l.name, l.is_default, l.public_revenue_accounts
      FROM location l WHERE ${LIVE} ORDER BY l.is_default DESC, l.name`);
    return (r.rows as Raw[]).map((x) => ({
      id: String(x['id']), parent_id: x['parent_id'] ? String(x['parent_id']) : null, kind: x['kind'] as Location['kind'], name: String(x['name']),
      is_default: Boolean(x['is_default']),
      public_revenue_accounts: ((x['public_revenue_accounts'] ?? []) as { order: number; bankName: string; accountNumber: string }[])
        .map((a) => ({ order: a.order, bank_name: a.bankName, account_number: a.accountNumber })),
    }));
  }

  async municipalities(tx: Tx, id?: string): Promise<Municipality[]> {
    const r = await tx.execute(sql`
      SELECT m.id, m.location_id, m.code, m.name FROM municipality m JOIN location l ON l.id = m.location_id
      WHERE m.deleted_at IS NULL AND ${LIVE} ${id ? sql`AND m.id = ${id}` : sql``}
      ORDER BY m.name COLLATE sp_text`);
    return (r.rows as Raw[]).map((x) => ({ id: String(x['id']), location_id: String(x['location_id']), code: String(x['code']), name: String(x['name']) }));
  }
}
