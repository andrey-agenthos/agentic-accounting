import billing from '../../seed/config/billing.json' with { type: 'json' };
import rs from '../../seed/config/rs.json' with { type: 'json' };
import type { ConfigRow } from './config';

export const CONFIG_ROWS_RS = rs.entries as unknown as ConfigRow[];
export const CONFIG_ROWS_BILLING = billing.rows as ConfigRow[];
