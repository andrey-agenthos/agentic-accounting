import { ba } from './ba';
import type { MessageKey } from './index';

/**
 * Srpski latinica (ijekavian, Republic of Srpska). Starts from the Bosnian catalog, which already reads correctly in
 * Serbian Latin, so only the wording that differs needs an entry here.
 */
const overrides: Partial<Record<MessageKey, string>> = {};

export const sr: Record<MessageKey, string> = { ...ba, ...overrides } as Record<MessageKey, string>;
