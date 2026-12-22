import { I18nProvider } from '@sp/messages/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BulkMenu, combinedUndo, runBulkActions, Toaster, type BulkActionDef } from './index';

const LABELS = { recalculate: 'obligation.recalculate', zip: 'overview.bulk_zip', zip_xml: 'overview.bulk_zip_xml', filed: 'overview.bulk_tax_filed', paid: 'overview.bulk_tax_paid' } as const;
const action = (key: keyof typeof LABELS, run: BulkActionDef['run'], more: Partial<BulkActionDef> = {}): BulkActionDef => ({ key, label: LABELS[key], run, ...more });
const setup = (actions: BulkActionDef[], onDone = vi.fn()) => {
  render(<I18nProvider locale="en" setLocale={() => undefined}><BulkMenu actions={actions} ids={['a', 'b']} onDone={onDone} describeError={(e) => (e as Error).message} /><Toaster /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
  return onDone;
};
const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
const button = (name: string) => screen.getByRole('button', { name });

describe('runBulkActions', () => {
  it('goes on after a failure, but not after one the rest depends on', async () => {
    const boom = () => { throw new Error('x'); };
    const ok = vi.fn();
    expect((await runBulkActions([action('filed', boom), action('paid', ok)], ['a'])).map((s) => s.status)).toEqual(['failed', 'done']);
    expect((await runBulkActions([action('recalculate', boom, { requiredForNext: true }), action('paid', ok)], ['a'])).map((s) => s.status)).toEqual(['failed', 'not_run']);
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it('undoes the last change first, and only what was done', async () => {
    const log: string[] = [];
    const steps = await runBulkActions([
      action('filed', () => async () => { log.push('filed'); }),
      action('zip', () => ({ note: 'n' })),
      action('paid', () => ({ undo: async () => { log.push('paid'); } })),
    ], ['a']);
    await combinedUndo(steps)?.();
    expect(log).toEqual(['paid', 'filed']);
    expect(combinedUndo(steps.slice(1, 2))).toBeUndefined();
  });
});

describe('BulkMenu', () => {
  it('runs the ticked actions together in the listed order, not in the order they were ticked', async () => {
    const log: string[] = [];
    const run = (k: string) => (ids: readonly string[]) => { log.push(`${k}:${ids.join()}`); };
    const onDone = setup([action('recalculate', run('recalculate')), action('zip', run('zip')), action('filed', run('filed'))]);
    expect(button('Choose actions')).toBeDisabled();
    tick('Tax filed');
    tick('Recalculate obligations');
    fireEvent.click(button('Run 2 actions'));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(log).toEqual(['recalculate:a,b', 'filed:a,b']);
  });

  it('asks once for all when a ticked action needs a confirmation', async () => {
    const run = vi.fn();
    const confirm = { title: 'overview.bulk_tax_paid_title', body: 'overview.bulk_tax_paid_body' } as const;
    const onDone = setup([action('zip', run), action('paid', run, { confirm })]);
    tick('Forms and slips (ZIP)');
    tick('Tax paid');
    fireEvent.click(button('Run 2 actions'));
    expect(run).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toHaveTextContent(/marked paid today, in full, and filed for 2 entrepreneurs/);
    fireEvent.click(button('Run 2 actions'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('keeps one of two variants ticked', () => {
    setup([action('zip', vi.fn(), { exclusive: 'zip' }), action('zip_xml', vi.fn(), { exclusive: 'zip' })]);
    tick('Forms and slips (ZIP)');
    tick('Forms and slips with XML (ZIP)');
    expect(screen.getByRole('checkbox', { name: 'Forms and slips (ZIP)' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Forms and slips with XML (ZIP)' })).toBeChecked();
  });

  it('names what failed and why, keeps the selection and leaves only the failed action ticked', async () => {
    const onDone = setup([action('zip', () => { throw new Error('Nothing to pack.'); }), action('filed', vi.fn())]);
    tick('Forms and slips (ZIP)');
    tick('Tax filed');
    fireEvent.click(button('Run 2 actions'));
    expect(await screen.findByText('Not finished: 1 of 2')).toBeInTheDocument();
    expect(screen.getByText(/failed\. Nothing to pack\./)).toHaveTextContent('Forms and slips (ZIP)');
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(button('Actions'));
    expect(screen.getByRole('checkbox', { name: 'Forms and slips (ZIP)' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Tax filed' })).not.toBeChecked();
  });

  it('does not offer an action that applies to none of the selected rows', () => {
    setup([action('zip', vi.fn()), action('paid', vi.fn(), { appliesTo: () => 0 })]);
    expect(screen.queryByRole('checkbox', { name: /Tax paid/ })).toBeNull();
  });
});
