/** Atomic permissions (tech spec 04 §4.2). A test fails when an operation names one that is not here. */
export const PERMISSIONS = [
  'customers:read', 'customers:write', 'customers:delete',
  'invoices:read', 'invoices:write', 'invoices:delete',
  'sps:read', 'sps:write',
  'sp_users:manage',
  'team:manage',
  'statements:read', 'statements:write', 'statements:manage',
  'review:read', 'review:decide', 'review:answer',
  'income_book:read', 'income_book:write',
  'expenses:read', 'expenses:write', 'expenses:delete',
  'categories:manage',
  'taxes:read', 'taxes:write', 'forms:read', 'forms:download',
  'documents:read', 'documents:write',
  'credits:read', 'credits:manage',
  'notifications:use',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = ['OWNER', 'ACCOUNTANT', 'SP_USER'] as const;
export type Role = (typeof ROLES)[number];

/** The SP user has a full workspace for their own SP; what they cannot do is firm-level (04 §4.2). */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  OWNER: PERMISSIONS,
  // The team is the OWNER's (business 1.4); an ACCOUNTANT works SPs and invites their owners, for assigned SPs only.
  ACCOUNTANT: ['customers:read', 'customers:write', 'customers:delete', 'invoices:read', 'invoices:write', 'invoices:delete', 'sps:read', 'sps:write', 'sp_users:manage', 'statements:read', 'statements:write', 'statements:manage', 'review:read', 'review:decide', 'review:answer', 'income_book:read', 'income_book:write', 'expenses:read', 'expenses:write', 'expenses:delete', 'categories:manage', 'documents:read', 'documents:write', 'credits:read', 'notifications:use', 'taxes:read', 'taxes:write', 'forms:read', 'forms:download'],
  // Read-only on the SP's own data; no invitations, no team (AC-5.6).
  SP_USER: ['customers:read', 'customers:write', 'customers:delete', 'invoices:read', 'invoices:write', 'invoices:delete', 'sps:read', 'statements:read', 'statements:write', 'review:answer', 'income_book:read', 'income_book:write', 'expenses:read', 'expenses:write', 'expenses:delete', 'documents:read', 'documents:write', 'notifications:use', 'taxes:read', 'taxes:write', 'forms:read', 'forms:download'],
};

export const can = (role: Role, permission: Permission): boolean => ROLE_PERMISSIONS[role].includes(permission);
