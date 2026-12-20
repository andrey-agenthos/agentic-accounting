import { describe, expect, it } from 'vitest';
import { ba, en } from '@sp/messages/catalogs';
import {
  DUE_RULES, MONTH_BUCKETS, MONTH_STEPS, MONTH_TASKS, OTHER_TASKS, STEP_STATES, TASK_STEPS, firstOpenStep, groupOfStep, isMonthTask, sendDayOf, severityAtRisk, severityFromDue,
  taskActionKey, taskTitleKey, type MonthSteps, type TaskCode,
} from './index';

describe('month task catalog (business 28.5.2)', () => {
  it('gives every month task a step, a deadline rule and both messages in both languages', () => {
    for (const [code, def] of Object.entries(MONTH_TASKS)) {
      expect(TASK_STEPS).toContain(def.step);
      expect(DUE_RULES).toContain(def.due);
      // A task without a step has no deadline, and the other way round (limit is the one task outside the month).
      expect(def.step === 'limit').toBe(def.due === 'none');
      for (const lang of [ba, en]) {
        expect(taskTitleKey(code as TaskCode) in lang, `task.${code}.title`).toBe(true);
        expect(taskActionKey(code as TaskCode) in lang, `task.${code}.action`).toBe(true);
      }
    }
  });

  it('gives the other tasks both messages too, and labels every step and step state', () => {
    for (const code of Object.keys(OTHER_TASKS)) for (const lang of [ba, en]) {
      expect(taskTitleKey(code as TaskCode) in lang).toBe(true);
      expect(taskActionKey(code as TaskCode) in lang).toBe(true);
      expect(isMonthTask(code)).toBe(false);
    }
    for (const lang of [ba, en]) {
      for (const s of TASK_STEPS) expect(`step.${s}` in lang).toBe(true);
      for (const s of STEP_STATES) expect(`month_step_state.${s}` in lang).toBe(true);
    }
  });

  it('maps every step to a group for old links', () => {
    expect(MONTH_STEPS.map(groupOfStep)).toEqual(['send', 'send', 'deadlines', 'deadlines']);
    expect(groupOfStep('limit')).toBe('limit');
  });
});

describe('severity from the deadline (tech 13.9)', () => {
  it('is danger past it or failed, warning within the soon window, info otherwise', () => {
    expect(severityFromDue('2026-12-01', '2026-12-17', 5)).toBe('danger');
    expect(severityFromDue('2026-12-17', '2026-12-17', 5)).toBe('warning');
    expect(severityFromDue('2026-12-22', '2026-12-17', 5)).toBe('warning');
    expect(severityFromDue('2026-12-23', '2026-12-17', 5)).toBe('info');
    expect(severityFromDue(null, '2026-12-17', 5)).toBe('info');
    expect(severityFromDue('2027-02-01', '2026-12-17', 5, true)).toBe('danger');
  });

  it('puts the send day in the month after the period', () => {
    expect(sendDayOf('2026-11', 5)).toBe('2026-12-05');
    expect(sendDayOf('2026-12', 5)).toBe('2027-01-05');
  });

  it('names the first step that is open for the member or late', () => {
    const s = (state: MonthSteps['prepare']['state']) => ({ state, due: null, count: 0 });
    expect(firstOpenStep({ prepare: s('done'), send: s('yours'), pay: s('not_yet'), file: s('late') })).toBe('send');
    expect(firstOpenStep({ prepare: s('done'), send: s('done'), pay: s('waiting'), file: s('done') })).toBe('pay');
    expect(firstOpenStep({ prepare: s('done'), send: s('done'), pay: s('done'), file: s('done') })).toBeNull();
  });
});

describe('the legal date at risk sets the tone of Priprema and Slanje (business 28.13.3, R-28.21)', () => {
  const tax = { kind: 'income_tax' as const, due: '2026-12-10' };
  const send = '2026-12-05';

  it('is plain before the send day, amber after it, red only after the legal date (AC-28.13)', () => {
    expect(severityAtRisk(tax, send, '2026-12-03', 5)).toBe('info');
    expect(severityAtRisk(tax, send, '2026-12-06', 5)).toBe('warning');
    expect(severityAtRisk(tax, send, '2026-12-10', 5)).toBe('warning');
    expect(severityAtRisk(tax, send, '2026-12-11', 5)).toBe('danger');
  });

  it('turns amber within the soon window even before the send day', () => {
    expect(severityAtRisk({ kind: 'contributions', due: '2026-12-04' }, '2026-12-10', '2026-12-01', 5)).toBe('warning');
  });

  it('never turns a send target red; a failed send is red at once', () => {
    expect(severityAtRisk({ kind: 'send_target', due: send }, send, '2026-12-18', 5)).toBe('warning');
    expect(severityAtRisk(tax, send, '2026-12-01', 5, true)).toBe('danger');
  });

  it('has a label for every bucket of the progress line and every kind at risk', () => {
    for (const lang of [ba, en]) {
      for (const b of MONTH_BUCKETS) { expect(`month_bucket.${b}` in lang).toBe(true); expect(`month_bucket_name.${b}` in lang).toBe(true); }
      for (const k of ['income_tax', 'contributions', 'vat', 'fee', 'tax_return', 'contributions_return', 'vat_return', 'send_target']) expect(`task.at_risk.${k}` in lang).toBe(true);
    }
  });
});
