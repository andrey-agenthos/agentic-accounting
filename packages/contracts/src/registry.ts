import { authMe, authSignIn, authSignOut } from './auth';
import {
  customersArchive, customersCreate, customersDelete, customersGet, customersList, customersUnarchive, customersUpdate,
} from './customers';
import {
  invoicesCreate, invoicesDelete, invoicesDeletePayment, invoicesGet, invoicesList, invoicesRecordPayment, invoicesSetStatus, invoicesUpdate,
} from './invoices';
import {
  spsActivate, spsCreate, spsDelete, spsGet, spsList, spsUpdate,
  spUsersDisable, spUsersEnable, spUsersInvite, spUsersResend, spUsersRevoke,
} from './sps';
import {
  invitationsAccept, invitationsAcceptSignedIn, invitationsPreview,
  teamAssign, teamChangeRole, teamDisable, teamEnable, teamInvite, teamList, teamRemove, teamResend, teamRevoke,
} from './team';
import {
  matchingRun, reviewDecide, reviewList, statementUploadsList, statementsBook, statementsCreate, statementsDelete, statementsGet,
  statementsList, statementsResolveWarning, statementsUploadUrls, transactionsGet, transactionsList,
} from './statements';
import {
  accountDelete, accountExport, accountGet, accountPreferences, accountUpdate,
  firmBankAccountsCreate, firmBankAccountsDelete, firmBankAccountsList, firmBankAccountsUpdate, firmSettingsGet, firmSettingsUpdate,
  spBankAccountsCreate, spBankAccountsList, spBankAccountsUpdate, spFeeAdd, spFeeRemove, spSettingsGet, spSettingsUpdate,
} from './settings';
import { billingCancel, billingGet, billingResume, billingSetPlan, billingWebhook } from './billing';
import {
  firmClose, firmExportsLink, firmExportsList, firmExportsRequest, spExportsLink, spExportsList, spExportsRequest, spsEnd,
} from './lifecycle';
import { calculatorsCalculate, calculatorsConfig, calculatorsSpContext } from './calculators';
import type { AnyOperation } from './operation';

/** Every operation of the API. Routes, OpenAPI, the typed client and (read-only) MCP tools are generated from this list. */
export const operations: readonly AnyOperation[] = [
  authSignIn, authSignOut, authMe,
  customersList, customersGet, customersCreate, customersUpdate, customersArchive, customersUnarchive, customersDelete,
  invoicesList, invoicesGet, invoicesCreate, invoicesUpdate, invoicesSetStatus, invoicesRecordPayment, invoicesDeletePayment, invoicesDelete,
  spsList, spsCreate, spsGet, spsUpdate, spsActivate, spsDelete,
  spUsersInvite, spUsersResend, spUsersRevoke, spUsersDisable, spUsersEnable,
  teamList, teamInvite, teamResend, teamRevoke, teamChangeRole, teamDisable, teamEnable, teamRemove, teamAssign,
  invitationsPreview, invitationsAccept, invitationsAcceptSignedIn,
  statementsUploadUrls, statementsCreate, statementUploadsList, statementsList, statementsGet, statementsBook, statementsResolveWarning, statementsDelete,
  transactionsList, transactionsGet, reviewList, reviewDecide, matchingRun,
  // settings, billing, export, deletion, calculators
  accountGet, accountUpdate, accountPreferences, accountExport, accountDelete,
  firmSettingsGet, firmSettingsUpdate, firmBankAccountsList, firmBankAccountsCreate, firmBankAccountsUpdate, firmBankAccountsDelete,
  spSettingsGet, spSettingsUpdate, spFeeAdd, spFeeRemove, spBankAccountsList, spBankAccountsCreate, spBankAccountsUpdate,
  billingGet, billingSetPlan, billingCancel, billingResume, billingWebhook,
  spExportsRequest, spExportsList, spExportsLink, firmExportsRequest, firmExportsList, firmExportsLink, spsEnd, firmClose,
  calculatorsConfig, calculatorsCalculate, calculatorsSpContext,
];
