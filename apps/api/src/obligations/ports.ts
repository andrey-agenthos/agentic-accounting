import { sql, type Tx } from '@sp/db';
import { DEFAULT_DUE_SOON_DAYS, DEFAULT_SEND_DAY, DEFAULT_STMT_MISSING_DAY } from '@sp/contracts';

/**
 * Obligations that depend on tax calculations (business 15) are read through this narrow port. The taxes slice binds
 * the real calculator under `TAX_CALCULATOR`; until then the stub below keeps the monthly run working.
 */
export const TAX_CALCULATOR = Symbol('TAX_CALCULATOR');
export type TaxFigures = {
  /** Decimal strings, `0.00` when nothing is owed. */
  incomeTax: string;
  contributions: string;
  /** PDV owed for the month (business 26.5.5); `0.00` for an SP not in PDV. */
  vat: string;
};
export interface TaxCalculator {
  calculate(tx: Tx, input: { spId: string; month: string }): Promise<TaxFigures>;
}

/**
 * Files that go with the obligations email (business 8.3): today the month's payment slips, built by the taxes slice.
 * `missing` names the SP data that keeps a file from being made (shown in the preview, the email goes without it).
 */
export const OBLIGATION_ATTACHMENTS = Symbol('OBLIGATION_ATTACHMENTS');
export type ObligationAttachment = { filename: string; contentType: string; content: Buffer };
export interface ObligationAttachments {
  forEmail(tx: Tx, input: { firmId: string; spId: string; spName: string; month: string }): Promise<{ files: ObligationAttachment[]; missing: string[] }>;
}

/** Firm settings of business 8 (`fee.due_day`, `email.allow_open_month`, `email.include_arrears`); the settings slice supplies them later. */
export const OBLIGATION_SETTINGS = Symbol('OBLIGATION_SETTINGS');
export type ObligationSettings = {
  feeDueDay: number;
  taxDueDay: number;
  contributionsDueDay: number;
  /** `bih.pdv.due_day` (business 26.5.1). */
  vatDueDay: number;
  allowOpenMonth: boolean;
  includeArrears: boolean;
  includeSummary: boolean;
  /** `email.attach_xml` (business 8.3, Q-FO-01): the 1002 XML goes with the forms in the SP email. */
  attachXml: boolean;
  /** `notify.email_run_reminder_day` (business 18, 28.3): the send day of the month after the period; the deadline of Priprema and Slanje. */
  emailRunReminderDay: number;
  /** First value of `notify.due_days_before` (business 18, 28.5): an unpaid obligation within this many days of its due date is a task. */
  dueDaysBefore: number;
  /** `notify.stmt_missing_day` (business 18, 30.4): the last day of the month after the period on which a statement expected by email may still arrive. */
  stmtMissingDay: number;
};
export interface ObligationSettingsProvider {
  forFirm(tx: Tx, firmId: string): Promise<ObligationSettings>;
}
export const DEFAULT_OBLIGATION_SETTINGS: ObligationSettings = {
  feeDueDay: 20, taxDueDay: 10, contributionsDueDay: 20, vatDueDay: 10, allowOpenMonth: false, includeArrears: true, includeSummary: true, attachXml: true,
  emailRunReminderDay: DEFAULT_SEND_DAY, dueDaysBefore: DEFAULT_DUE_SOON_DAYS, stmtMissingDay: DEFAULT_STMT_MISSING_DAY,
};

/**
 * Background work (tech spec 05 §5.1). Production binds BullMQ queues and repeatable jobs with an explicit time zone;
 * development and tests bind the in-process adapter. Handlers must be idempotent: a job may run twice.
 */
export const JOBS = Symbol('JOBS');
export type RepeatSpec = { cron: string; tz: string } | { everyMs: number };
export interface Jobs {
  /** True when jobs survive a restart and run once across processes (BullMQ); false for the in-process adapter. */
  readonly durable: boolean;
  handle(name: string, handler: (payload: never) => Promise<void>): void;
  /** `jobId` makes the enqueue idempotent: a job with the same id that is still waiting is not added twice. */
  enqueue(name: string, payload: unknown, opts?: { delayMs?: number; jobId?: string }): Promise<void>;
  /** Registers a repeatable job idempotently; `cron` is `minute hour day-of-month month day-of-week`. `everyMs` is for durable adapters. */
  repeat(name: string, spec: RepeatSpec, handler: () => Promise<void>): void;
}
