/** Atomic permissions (tech spec 04 §4.2). A test fails when an operation names one that is not here. */
export const PERMISSIONS = [
  'customers:read', 'customers:write', 'customers:delete',
  'invoices:read', 'invoices:write', 'invoices:delete',
  'sps:read', 'sps:write',
  'sp_users:manage',
  'team:manage',
  'statements:read', 'statements:write', 'statements:manage',
  'firm_settings:read', 'firm_settings:write', 'sp_settings:read', 'sp_settings:write', 'sp_restricted:write',
  'bank_accounts:read', 'billing:manage', 'export:sp', 'export:firm', 'lifecycle:sp', 'lifecycle:firm', 'calculators:use',
  'review:read', 'review:decide', 'review:answer',
  'income_book:read', 'income_book:write',
  'expenses:read', 'expenses:write', 'expenses:delete',
  'categories:manage',
  'taxes:read', 'taxes:write', 'forms:read', 'forms:download',
  'documents:read', 'documents:write',
  'credits:read', 'credits:manage',
  'notifications:use', 'email_intake:read', 'email_intake:manage', 'email_senders:manage', 'email_messages:read', 'email_messages:decide',
  'overview:read', 'dashboard:read', 'obligations:read', 'obligations:write', 'obligations:manage', 'email_run:read', 'email_run:send',
  'fees:read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = ['OWNER', 'ACCOUNTANT', 'SP_USER'] as const;
export type Role = (typeof ROLES)[number];

/** The SP user has a full workspace for their own SP; what they cannot do is firm-level (04 §4.2). */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  OWNER: PERMISSIONS,
  // The team is the OWNER's (business 1.4); an ACCOUNTANT works SPs and invites their owners, for assigned SPs only.
  ACCOUNTANT: ['customers:read', 'customers:write', 'customers:delete', 'invoices:read', 'invoices:write', 'invoices:delete', 'sps:read', 'sps:write', 'sp_users:manage', 'statements:read', 'statements:write', 'statements:manage', 'review:read', 'review:decide', 'review:answer', 'income_book:read', 'income_book:write', 'expenses:read', 'expenses:write', 'expenses:delete', 'categories:manage', 'documents:read', 'documents:write', 'credits:read', 'notifications:use', 'email_intake:read', 'email_senders:manage', 'email_messages:read', 'email_messages:decide',
    'dashboard:read', 'overview:read', 'email_run:read', 'email_run:send', 'obligations:read', 'obligations:write', 'taxes:read', 'taxes:write', 'forms:read', 'forms:download', 'firm_settings:read', 'sp_settings:read', 'sp_settings:write', 'sp_restricted:write', 'bank_accounts:read', 'export:sp', 'calculators:use',
    // Naplata only while the firm setting `fees_accountants_see_collection` is on, and only for assigned SPs (business 29.3).
    'fees:read'],
  // Read-only on the SP's own data; no invitations, no team (AC-5.6).
  // Restricted rows (firm settings, subscription, bank accounts, activity type, fee) stay read-only for the SP (tech spec 90.2).
  SP_USER: ['customers:read', 'customers:write', 'customers:delete', 'invoices:read', 'invoices:write', 'invoices:delete', 'sps:read', 'statements:read', 'statements:write', 'review:answer', 'income_book:read', 'income_book:write', 'expenses:read', 'expenses:write', 'expenses:delete', 'documents:read', 'documents:write', 'notifications:use',
    'dashboard:read', 'obligations:read', 'taxes:read', 'taxes:write', 'forms:read', 'forms:download', 'sp_settings:read', 'sp_settings:write', 'bank_accounts:read', 'export:sp', 'calculators:use'],

};

export const can = (role: Role, permission: Permission): boolean => ROLE_PERMISSIONS[role].includes(permission);
