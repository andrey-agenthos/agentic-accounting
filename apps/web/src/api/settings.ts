import {
  accountDelete, accountExport, accountGet, accountPreferences, accountUpdate,
  billingCancel, billingCheckout, billingGet, billingPortal, billingResume, billingSetPlan,
  calculatorsCalculate, calculatorsConfig, calculatorsSpContext,
  firmBankAccountsCreate, firmBankAccountsDelete, firmBankAccountsList, firmBankAccountsUpdate,
  firmClose, firmExportsLink, firmExportsList, firmExportsRequest, firmSettingsGet, firmSettingsUpdate,
  spBankAccountsCreate, spBankAccountsDelete, spBankAccountsList, spBankAccountsUpdate, spExportsLink, spExportsList, spExportsRequest,
  spFeeAdd, spFeeRemove, spFeeUpdate, spSettingsGet, spSettingsUpdate, spsEnd,
  type BillingInterval, type CalculateInput, type PaymentMethod,
} from '@sp/contracts';
import type { z } from 'zod';
import type { FirmBankAccountInputSchema, FirmSettingsUpdateSchema, PreferencesSchema, SpBankAccountInputSchema, SpSettingsUpdateSchema } from '@sp/contracts';
import { api } from './client';

/** Settings, billing, data downloads and calculators (business 19, 20). */
export const fetchAccount = () => api.call(accountGet, {});
export const saveAccount = (body: { name?: string; phone?: string | null }) => api.call(accountUpdate, { body });
export const saveAccountPreferences = (body: z.input<typeof PreferencesSchema>) => api.call(accountPreferences, { body });
export const exportAccount = () => api.call(accountExport, {});
export const deleteAccount = (confirm: 'OBRIŠI') => api.call(accountDelete, { body: { confirm } });

export const fetchFirmSettings = () => api.call(firmSettingsGet, {});
export const saveFirmSettings = (body: z.input<typeof FirmSettingsUpdateSchema>) => api.call(firmSettingsUpdate, { body });
export const fetchFirmBankAccounts = () => api.call(firmBankAccountsList, {});
export const createFirmBankAccount = (body: z.input<typeof FirmBankAccountInputSchema>) => api.call(firmBankAccountsCreate, { body });
export const updateFirmBankAccount = (id: string, version: number, body: z.input<typeof FirmBankAccountInputSchema>) =>
  api.call(firmBankAccountsUpdate, { params: { id }, body: { ...body, expected_version: version } });
export const deleteFirmBankAccount = (id: string) => api.call(firmBankAccountsDelete, { params: { id } });

export const fetchSpSettings = (spId: string) => api.call(spSettingsGet, { params: { spId } });
export const saveSpSettings = (spId: string, body: z.input<typeof SpSettingsUpdateSchema>) => api.call(spSettingsUpdate, { params: { spId }, body });
export const addSpFee = (spId: string, body: { valid_from: string; amount: string }) => api.call(spFeeAdd, { params: { spId }, body });
export const updateSpFee = (spId: string, id: string, body: { valid_from: string; amount: string }) => api.call(spFeeUpdate, { params: { spId, id }, body });
export const removeSpFee = (spId: string, id: string) => api.call(spFeeRemove, { params: { spId, id } });
export const fetchSpBankAccounts = (spId: string) => api.call(spBankAccountsList, { params: { spId } });
export const createSpBankAccount = (spId: string, body: z.input<typeof SpBankAccountInputSchema>) => api.call(spBankAccountsCreate, { params: { spId }, body });
export const deleteSpBankAccount = (spId: string, id: string) => api.call(spBankAccountsDelete, { params: { spId, id } });
export const updateSpBankAccount = (spId: string, id: string, version: number, body: z.input<typeof SpBankAccountInputSchema>) =>
  api.call(spBankAccountsUpdate, { params: { spId, id }, body: { ...body, expected_version: version } });

export const fetchBilling = () => api.call(billingGet, {});
export const setBillingPlan = (method: PaymentMethod, interval: BillingInterval) => api.call(billingSetPlan, { body: { method, interval } });
export const startBillingCheckout = (interval: BillingInterval) => api.call(billingCheckout, { body: { interval } });
export const openBillingPortal = () => api.call(billingPortal, {});
export const cancelBilling = () => api.call(billingCancel, {});
export const resumeBilling = () => api.call(billingResume, {});

export const fetchSpExports = (spId: string) => api.call(spExportsList, { params: { spId } });
export const requestSpExport = (spId: string) => api.call(spExportsRequest, { params: { spId } });
export const spExportLink = (spId: string, id: string) => api.call(spExportsLink, { params: { spId, id } });
export const fetchFirmExports = () => api.call(firmExportsList, {});
export const requestFirmExport = () => api.call(firmExportsRequest, {});
export const firmExportLink = (id: string) => api.call(firmExportsLink, { params: { id } });
export const endSp = (spId: string, version: number, purgeNow?: boolean) =>
  api.call(spsEnd, { params: { spId }, body: { expected_version: version, ...(purgeNow ? { purge_now: true } : {}) } });
export const closeFirm = (confirmName: string) => api.call(firmClose, { body: { confirm_name: confirmName } });

export const fetchCalculatorConfig = () => api.call(calculatorsConfig, {});
export const calculate = (body: CalculateInput) => api.call(calculatorsCalculate, { body });
export const fetchCalculatorContext = (spId: string) => api.call(calculatorsSpContext, { params: { spId } });
