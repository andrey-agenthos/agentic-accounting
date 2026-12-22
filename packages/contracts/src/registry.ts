import {
  authChangeEmail, authMe, authResendCode, authSignIn, authSignOut, authSignUp, authUsernameAvailable, authVerifyEmail, firmCreate, firmFinishOnboarding,
} from './auth';
import { oauthAuthorizeDecide, oauthAuthorizePreview, oauthConnectionsList, oauthConnectionsRevoke } from './oauth';
import { accessRequestsDecide, accessRequestsReviewPreview, accessRequestsSignupPreview, accessRequestsSubmit, platformPublicConfig } from './access-requests';
import {
  customersArchive, customersCreate, customersDelete, customersGet, customersList, customersUnarchive, customersUpdate,
} from './customers';
import {
  invoicesConvert, invoicesCreate, invoicesCreateCreditNote, invoicesDelete, invoicesDeletePayment, invoicesDuplicate, invoicesUpdateCreditNote, invoicesUpdatePayment, invoicesGet, invoicesList,
  invoicesNextNumber, invoicesPdf, invoicesVatOptions, invoicesPreviewPdf, invoicesRecordPayment, invoicesSend, invoicesSendDefaults, invoicesSetStatus, invoicesUpdate,
} from './invoices';
import {
  spsActivate, spsCategoryHistory, spsCreate, spsDelete, spsGet, spsList, spsSetCategory, spsUpdate,
  spUsersDisable, spUsersEnable, spUsersInvite, spUsersResend, spUsersRevoke,
} from './sps';
import {
  invitationsAccept, invitationsAcceptSignedIn, invitationsPreview,
  teamAssign, teamChangeRole, teamDisable, teamEnable, teamInvite, teamList, teamRemove, teamResend, teamRevoke,
} from './team';
import {
  matchingRun, reviewDecide, reviewList, statementUploadsList, statementsBook, statementsCountBoth, statementsCreate, statementsDelete, statementsGet,
  statementsList, statementsResolveWarning, statementsUploadUrls, transactionsGet, transactionsList, firmTransactionsList, firmTransactionsSummary,
} from './statements';
import {
  accountDelete, accountExport, accountGet, accountPreferences, accountUpdate,
  firmBankAccountsCreate, firmBankAccountsDelete, firmBankAccountsList, firmBankAccountsUpdate, firmSettingsGet, firmSettingsUpdate,
  spBankAccountsCreate, spBankAccountsDelete, spBankAccountsList, spBankAccountsUpdate, spFeeAdd, spFeeRemove, spFeeUpdate, spSettingsGet, spSettingsUpdate,
} from './settings';
import { billingCancel, billingCheckout, billingGet, billingPortal, billingResume, billingSetPlan, billingWebhook } from './billing';
import {
  firmClose, firmExportsLink, firmExportsList, firmExportsRequest, spExportsLink, spExportsList, spExportsRequest, spsEnd,
} from './lifecycle';
import { feesCollectionList, feesCollectionSummary, feesLedger, feesMarkPaidBulk, feesRecordPayment } from './fees';
import { calculatorsCalculate, calculatorsConfig, calculatorsSpContext } from './calculators';
import {
  reviewAcceptAll, reviewAskSp, reviewMine, reviewSummary, rulesConfirm, rulesDelete, rulesList, rulesUpdate,
} from './matching';
import {
  incomeBookCreate, incomeBookFromPayment, incomeBookGet, incomeBookList, incomeBookStorno, incomeBookSummary, incomeBookUpdate,
} from './income-book';
import {
  categoriesArchive, categoriesCreate, categoriesFirmList, categoriesMerge, categoriesRestore, categoriesUpdate,
  expenseCategoriesList, expensesCategorize, expensesCreate, expensesDelete, expensesGet, expensesLinkCandidates, expensesList, expensesSimilar,
  expensesSummary, expensesUpdate,
} from './expenses';
import { formsDownload, formsList, formsMonthZip, formsSlips, taxAdvancesDelete, taxAdvancesList, taxAdvancesSet, taxesGet, taxesList, taxesMarkPaid, taxesSummary, taxesSync, taxesUnmarkPaid } from './taxes';
import {
  creditsGet, creditsLedger, documentsConfirm, documentsDiscard, documentsGet, documentsList, documentsManual, documentsQuote,
  documentsRegister, documentsScan, documentsUploadUrls,
} from './documents';
import { locationsList, municipalitiesList } from './locations';
import { notificationsList, notificationsMark, notificationsPreferences, notificationsSetPreferences, notificationsUnread } from './notifications';
import {
  dashboardGet, emailRunPreview, emailRunReadiness, emailRunRetry, emailRunStart, emailRunStatus, feeReport, feeSchedule, feeSetSchedule,
  obligationsGenerate, obligationsList, obligationsMarkPaid, obligationsUnmarkPaid, obligationsWaive, overviewGet, overviewList, overviewSetFiling,
} from './obligations';
import { emailIntakeCheckAlias, emailIntakeGet, emailIntakeSetAlias, emailIntakeUpdate, emailSendersAdd, emailSendersRemove } from './email-intake';
import { actionItemsList, actionItemsSummary } from './action-items';
import { emailMessagesApproveAndAdd, emailMessagesApproveOnce, emailMessagesDecline, emailMessagesDeclineAndBlock, emailMessagesList, emailMessagesWaiting } from './email-messages';
import { pdvSetAdjustment, pdvYear, supplierInvoicesCreate, supplierInvoicesDelete, supplierInvoicesGet, supplierInvoicesList, supplierInvoicesUpdate } from './pdv';
import { booksPdf, kpoList, kpoOpeningCreate, kpoOpeningDelete, kpoOpeningList, kpoOpeningUpdate, kpoSummary, krList, krSummary, kssAssetCreate, kssAssetDelete, kssAssetDispose, kssAssetGet, kssAssetUndispose, kssAssetUpdate, kssAssets, kssDepreciate, kssEntries } from './business-books';
import type { AnyOperation } from './operation';

/** Every operation of the API. Routes, OpenAPI, the typed client and (read-only) MCP tools are generated from this list. */
export const operations: readonly AnyOperation[] = [
  authSignIn, authSignOut, authMe, authSignUp, authVerifyEmail, authResendCode, authChangeEmail, authUsernameAvailable, firmCreate, firmFinishOnboarding,
  oauthAuthorizePreview, oauthAuthorizeDecide, oauthConnectionsList, oauthConnectionsRevoke,
  platformPublicConfig, accessRequestsSubmit, accessRequestsReviewPreview, accessRequestsDecide, accessRequestsSignupPreview,
  customersList, customersGet, customersCreate, customersUpdate, customersArchive, customersUnarchive, customersDelete,
  invoicesList, invoicesGet, invoicesCreate, invoicesUpdate, invoicesSetStatus, invoicesRecordPayment, invoicesUpdatePayment, invoicesDeletePayment, invoicesDelete,
  invoicesNextNumber, invoicesVatOptions, invoicesConvert, invoicesDuplicate, invoicesCreateCreditNote, invoicesUpdateCreditNote, invoicesPdf, invoicesPreviewPdf, invoicesSend, invoicesSendDefaults,
  spsList, spsCreate, spsGet, spsUpdate, spsActivate, spsDelete, spsSetCategory, spsCategoryHistory,
  pdvYear, pdvSetAdjustment, supplierInvoicesList, supplierInvoicesGet, supplierInvoicesCreate, supplierInvoicesUpdate, supplierInvoicesDelete,
  booksPdf, krList, krSummary, kpoList, kpoSummary, kpoOpeningList, kpoOpeningCreate, kpoOpeningUpdate, kpoOpeningDelete, kssEntries, kssAssets, kssAssetGet, kssAssetCreate, kssAssetUpdate, kssAssetDispose, kssAssetUndispose, kssAssetDelete, kssDepreciate,
  spUsersInvite, spUsersResend, spUsersRevoke, spUsersDisable, spUsersEnable,
  teamList, teamInvite, teamResend, teamRevoke, teamChangeRole, teamDisable, teamEnable, teamRemove, teamAssign,
  invitationsPreview, invitationsAccept, invitationsAcceptSignedIn,
  statementsUploadUrls, statementsCreate, statementUploadsList, statementsList, statementsGet, statementsBook, statementsCountBoth, statementsResolveWarning, statementsDelete,
  transactionsList, transactionsGet, firmTransactionsList, firmTransactionsSummary, reviewList, reviewDecide, matchingRun,
  // settings, billing, export, deletion, calculators
  accountGet, accountUpdate, accountPreferences, accountExport, accountDelete,
  firmSettingsGet, firmSettingsUpdate, firmBankAccountsList, firmBankAccountsCreate, firmBankAccountsUpdate, firmBankAccountsDelete,
  spSettingsGet, spSettingsUpdate, spFeeAdd, spFeeRemove, spFeeUpdate, spBankAccountsList, spBankAccountsCreate, spBankAccountsUpdate, spBankAccountsDelete,
  billingGet, billingSetPlan, billingCancel, billingResume, billingCheckout, billingPortal, billingWebhook,
  spExportsRequest, spExportsList, spExportsLink, firmExportsRequest, firmExportsList, firmExportsLink, spsEnd, firmClose,
  calculatorsConfig, calculatorsCalculate, calculatorsSpContext,
  reviewMine, reviewSummary, reviewAcceptAll, reviewAskSp, rulesList, rulesUpdate, rulesConfirm, rulesDelete,
  incomeBookList, incomeBookSummary, incomeBookGet, incomeBookCreate, incomeBookFromPayment, incomeBookUpdate, incomeBookStorno,
  expensesList, expensesSummary, expensesLinkCandidates, expensesGet, expensesCreate, expensesUpdate, expensesCategorize, expensesSimilar, expensesDelete,
  expenseCategoriesList, categoriesFirmList, categoriesCreate, categoriesUpdate, categoriesArchive, categoriesRestore, categoriesMerge,
  taxesList, taxesSummary, taxesGet, taxesSync, taxesMarkPaid, taxesUnmarkPaid, taxAdvancesList, taxAdvancesSet, taxAdvancesDelete, formsList, formsDownload, formsSlips, formsMonthZip,
  documentsUploadUrls, documentsRegister, documentsQuote, documentsScan, documentsManual, documentsList, documentsGet, documentsConfirm, documentsDiscard,
  creditsGet, creditsLedger,
  notificationsList, notificationsUnread, notificationsMark, notificationsPreferences, notificationsSetPreferences,
  overviewList, overviewGet, overviewSetFiling, obligationsList, obligationsMarkPaid, obligationsUnmarkPaid, obligationsWaive, obligationsGenerate, feeSchedule, feeSetSchedule, feeReport,
  feesCollectionSummary, feesCollectionList, feesLedger, feesRecordPayment, feesMarkPaidBulk,
  locationsList, municipalitiesList,
  emailIntakeGet, emailIntakeUpdate, emailIntakeSetAlias, emailIntakeCheckAlias, emailSendersAdd, emailSendersRemove,
  actionItemsSummary, actionItemsList,
  emailMessagesList, emailMessagesWaiting, emailMessagesApproveOnce, emailMessagesApproveAndAdd, emailMessagesDecline, emailMessagesDeclineAndBlock,
  emailRunReadiness, emailRunPreview, emailRunStart, emailRunStatus, emailRunRetry, dashboardGet,
];
