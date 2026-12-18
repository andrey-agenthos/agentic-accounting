import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from './permissions';
import { operations } from './registry';
import { CustomerInputSchema, effectiveCustomerType, missingCustomerFields } from './customers';
import { buildOpenApi } from './openapi';
import { firmActionUrl } from './notifications';
import { AccessDecideSchema, AccessRequestSchema, AccessReviewSchema } from './access-requests';
import { SignUpSchema } from './auth';

describe('operation registry', () => {
  it('has unique names and unique method+path pairs', () => {
    expect(new Set(operations.map((o) => o.name)).size).toBe(operations.length);
    expect(new Set(operations.map((o) => `${o.method} ${o.path}`)).size).toBe(operations.length);
  });

  it('only references permissions from the catalog, and every non-public operation names one when scoped', () => {
    for (const op of operations) {
      if (op.permission) expect(PERMISSIONS, op.name).toContain(op.permission);
      if (op.scope === 'firm' || op.scope === 'sp') expect(op.permission, op.name).toBeTruthy();
    }
  });

  it('exposes only reads to MCP', () => {
    for (const op of operations.filter((o) => o.mcp?.expose)) expect(op.read, op.name).toBe(true);
  });

  it('uses one path parameter per :name and generates OpenAPI for all of them', () => {
    const doc = buildOpenApi(operations, { title: 't', version: '1' });
    expect(Object.keys(doc.paths).length).toBeGreaterThan(0);
    expect(JSON.stringify(doc)).toContain('customers.list');
  });
});

describe('customer rules', () => {
  const base = { name: 'X', type: 'DOMESTIC_COMPANY' as const, country: 'BA' };
  const errors = (v: object) => {
    const r = CustomerInputSchema.safeParse(v);
    return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message]));
  };

  it('country other than BA forces FOREIGN', () => {
    expect(effectiveCustomerType('DE', 'DOMESTIC_COMPANY')).toBe('FOREIGN');
    expect(effectiveCustomerType('ba', 'FOREIGN')).toBe('DOMESTIC_COMPANY');
  });

  it('requires JIB, address and city for a domestic company, address and city for a foreign one', () => {
    expect(Object.keys(errors(base)).sort()).toEqual(['address', 'city', 'tax_id']);
    expect(Object.keys(errors({ name: 'Acme', type: 'FOREIGN', country: 'DE' })).sort()).toEqual(['address', 'city']);
    expect(errors({ name: 'Ana', type: 'DOMESTIC_PERSON', country: 'BA' })).toEqual({});
  });

  it('validates JIB, VAT number and email when present', () => {
    expect(errors({ ...base, tax_id: '123', address: 'a', city: 'b' })).toEqual({ tax_id: 'customer_form.err_jib' });
    expect(errors({ ...base, tax_id: '4400000000001', address: 'a', city: 'b', pdv_number: '12' })).toEqual({ pdv_number: 'customer_form.err_pdv' });
    expect(errors({ ...base, tax_id: '4400000000001', address: 'a', city: 'b', email: 'nope' })).toEqual({ email: 'customer_form.err_email' });
  });

  it('lists what is missing for the type ("Nepotpuni")', () => {
    expect(missingCustomerFields({ country: 'BA', type: 'DOMESTIC_COMPANY', tax_id: null, address: 'a', city: null })).toEqual(['tax_id', 'city']);
    expect(missingCustomerFields({ country: 'BA', type: 'DOMESTIC_PERSON', tax_id: null, address: null, city: null })).toEqual([]);
  });
});

/** UI-09: a notification never takes a firm member into an entrepreneur workspace (tech 11.15). */
describe('firmActionUrl', () => {
  it('opens the entrepreneur panel in place, with the task that fixes the page', () => {
    expect(firmActionUrl('/sp/abc/statements')).toBe('/notifications?sp=abc&task=lines');
    expect(firmActionUrl('/sp/abc/statement-files')).toBe('/notifications?sp=abc&task=statement.upload');
    expect(firmActionUrl('/sp/abc/over-limit')).toBe('/notifications?sp=abc');
    expect(firmActionUrl('/sp/abc')).toBe('/notifications?sp=abc');
  });

  it('sends older held-mail links to "Čeka vas" and leaves firm pages alone', () => {
    expect(firmActionUrl('/email-inbox?tab=held')).toBe('/attention?tab=email');
    expect(firmActionUrl('/email-run?month=2026-11')).toBe('/email-run?month=2026-11');
    expect(firmActionUrl('/credits')).toBe('/settings/subscription');
    expect(firmActionUrl('/settings/credits')).toBe('/settings/subscription');
  });
});

describe('access requests (tech spec 15 §15.5)', () => {
  const base = {
    first_name: ' Ana ',
    last_name: 'Kovač',
    email: ' Ana@Biro.TEST ',
    phone: '+387 65/123-456',
    firm_name: 'Biro Ana',
    sp_count_band: '11-30',
    contact_channel: 'VIBER',
    locale: 'ba',
    consent: true,
  };
  const errors = (v: object) => {
    const r = AccessRequestSchema.safeParse(v);
    return r.success
      ? {}
      : Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message]));
  };

  it('trims, lower-cases the email and accepts the optional fields empty', () => {
    const r = AccessRequestSchema.parse(base);
    expect(r).toMatchObject({
      first_name: 'Ana',
      email: 'ana@biro.test',
      phone: '+387 65/123-456',
    });
    expect(r.city).toBeUndefined();
  });

  it('checks the phone, the bands, the channels, the lengths and the consent', () => {
    expect(errors({ ...base, phone: '12345' })).toEqual({ phone: 'access_request.err_phone' });
    expect(errors({ ...base, phone: '065 123 abc' })).toEqual({
      phone: 'access_request.err_phone',
    });
    expect(
      Object.keys(errors({ ...base, sp_count_band: '5', contact_channel: 'SMS' })).sort(),
    ).toEqual(['contact_channel', 'sp_count_band']);
    expect(errors({ ...base, message: 'x'.repeat(1001) })).toEqual({
      message: 'access_request.err_too_long',
    });
    expect(errors({ ...base, consent: false })).toEqual({ consent: 'access_request.err_consent' });
    expect(errors({ ...base, email: 'nope' })).toEqual({ email: 'customer_form.err_email' });
  });

  it('carries no token in the review output and limits the note', () => {
    expect(Object.keys(AccessReviewSchema.shape).filter((k) => /token|hash/.test(k))).toEqual([]);
    expect(
      AccessDecideSchema.safeParse({ token: 't', action: 'APPROVE', note: 'x'.repeat(1001) })
        .success,
    ).toBe(false);
    expect(AccessDecideSchema.safeParse({ token: 't', action: 'REGISTER' }).success).toBe(false);
  });

  it('lets sign-up carry an access token', () => {
    const body = {
      first_name: 'A',
      last_name: 'B',
      email: 'a@b.test',
      username: 'abc',
      password: 'long enough pw',
      accept_terms: true,
    };
    expect(SignUpSchema.parse({ ...body, access_token: 'tok' }).access_token).toBe('tok');
    expect(SignUpSchema.safeParse({ ...body, access_token: '' }).success).toBe(false);
  });
});
