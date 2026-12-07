/** Atomic permissions (tech spec 04 §4.2). A test fails when an operation names one that is not here. */
export const PERMISSIONS = ['customers:read', 'customers:write', 'customers:delete'] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = ['OWNER', 'ACCOUNTANT', 'SP_USER'] as const;
export type Role = (typeof ROLES)[number];

/** The SP user has a full workspace for their own SP; what they cannot do is firm-level (04 §4.2). */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  OWNER: PERMISSIONS,
  ACCOUNTANT: PERMISSIONS,
  SP_USER: ['customers:read', 'customers:write', 'customers:delete'],
};

export const can = (role: Role, permission: Permission): boolean => ROLE_PERMISSIONS[role].includes(permission);
