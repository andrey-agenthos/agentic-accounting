import type { TFunction } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { ChevronDown, ListChecks } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '../primitives/button';
import { Checkbox } from '../primitives/form';
import { toast } from '../primitives/misc';
import { ConfirmDialog, Popover, PopoverContent, PopoverTrigger } from '../primitives/overlay';
import type { BulkActionDef, BulkOutcome, BulkUndo } from './definition';

/** What `run` may return, in one shape: a bare function is the undo. */
export const bulkOutcome = (r: BulkOutcome | BulkUndo | void): BulkOutcome => (typeof r === 'function' ? { undo: r } : r ?? {});

export type BulkStep =
  | { action: BulkActionDef; status: 'done'; outcome: BulkOutcome }
  | { action: BulkActionDef; status: 'failed'; error: unknown }
  | { action: BulkActionDef; status: 'not_run' };

/**
 * Runs the actions one after another in the given order. One failure does not stop the others, unless the failed action
 * is `requiredForNext` (what follows would work with wrong figures): then the rest is not run.
 */
export async function runBulkActions(actions: readonly BulkActionDef[], ids: readonly string[]): Promise<BulkStep[]> {
  const steps: BulkStep[] = [];
  let stopped = false;
  for (const action of actions) {
    if (stopped) { steps.push({ action, status: 'not_run' }); continue; }
    try {
      steps.push({ action, status: 'done', outcome: bulkOutcome(await action.run(ids)) });
    } catch (error) {
      steps.push({ action, status: 'failed', error });
      stopped = !!action.requiredForNext;
    }
  }
  return steps;
}

/** One undo for the whole run: the last change is reverted first. Nothing to revert gives none. */
export function combinedUndo(steps: readonly BulkStep[]): BulkUndo | undefined {
  const undos = steps.flatMap((s) => (s.status === 'done' && s.outcome.undo ? [s.outcome.undo] : [])).reverse();
  return undos.length === 0 ? undefined : async () => { for (const undo of undos) await undo(); };
}

/** The toast's "Poništi" button of a bulk run. */
export const undoAction = (t: TFunction, undo: BulkUndo) => ({
  label: t('bulk.undo'),
  onClick: () => { void undo().then(() => toast(t('bulk.undone'))).catch(() => toast.error(t('bulk.undo_failed'))); },
});

/** A result of several lines, or one that names a failure, needs longer to read than a one-line toast. */
const LONG_TOAST_MS = 15_000;

/**
 * "Radnje" (tech 11.5): the bulk actions of a list as one dropdown of checkboxes. The ticked ones run together, in the
 * order the definition lists them, and one toast says how each ended. After a failure the unfinished ones stay ticked.
 */
export function BulkMenu({ actions, ids, describeError, undoToastMs = 7000, onDone }: {
  actions: readonly BulkActionDef[];
  ids: readonly string[];
  describeError?: ((e: unknown) => string) | undefined;
  undoToastMs?: number | undefined;
  /** Called when every ticked action succeeded. */
  onDone: () => void;
}) {
  const t = useT();
  const baseId = useId();
  const [open, setOpen] = useState(false);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [running, setRunning] = useState(false);

  const countOf = (a: BulkActionDef) => (a.appliesTo ? a.appliesTo(ids) : ids.length);
  const shown = actions.filter((a) => countOf(a) > 0);
  const picked = shown.filter((a) => ticked.has(a.key));
  const only = picked.length === 1 ? picked[0] : undefined;
  if (shown.length === 0) return null;

  const toggle = (a: BulkActionDef) => setTicked((prev) => {
    const next = new Set(prev);
    if (next.delete(a.key)) return next;
    // Variants of the same thing: ticking one unticks the other.
    if (a.exclusive) for (const other of actions) if (other.exclusive === a.exclusive) next.delete(other.key);
    return next.add(a.key);
  });

  const run = async () => {
    setRunning(true);
    const steps = await runBulkActions(picked, ids);
    const undo = combinedUndo(steps);
    const unfinished = steps.filter((s) => s.status !== 'done');
    const line = (s: BulkStep) => {
      if (s.status === 'failed') return t('bulk.step_failed', { reason: describeError?.(s.error) ?? t('errors.INTERNAL') });
      if (s.status === 'not_run') return t('bulk.step_not_run');
      const skipped = ids.length - countOf(s.action);
      return s.outcome.note ?? (skipped > 0 ? t('bulk.done_skipped', { count: ids.length - skipped, skipped }) : t('bulk.step_done'));
    };
    const options = {
      description: <ul className="mt-1 space-y-0.5">{steps.map((s) => <li key={s.action.key}><b className="font-medium">{t(s.action.label)}</b>: {line(s)}</li>)}</ul>,
      ...(undo ? { action: undoAction(t, undo) } : {}),
    };
    if (unfinished.length > 0) toast.error(t('bulk.some_failed', { failed: unfinished.length, total: steps.length }), { ...options, duration: LONG_TOAST_MS });
    else toast(t('bulk.done', { count: ids.length }), { ...options, duration: steps.length > 1 ? Math.max(undoToastMs, LONG_TOAST_MS) : undoToastMs });
    setTicked(new Set(unfinished.map((s) => s.action.key)));
    setRunning(false);
    setConfirming(false);
    if (unfinished.length === 0) onDone();
  };
  const submit = () => {
    setOpen(false);
    if (picked.some((a) => a.confirm)) setConfirming(true);
    else void run();
  };

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button size="sm" variant="secondary" disabled={running}>
            <ListChecks />
            {t(running ? 'bulk.running' : 'bulk.actions')}
            <ChevronDown />
          </Button>
        </PopoverTrigger>
        <PopoverContent collisionPadding={8} className="flex w-80 max-w-[calc(100vw-2rem)] flex-col overflow-hidden p-0" aria-label={t('bulk.actions')}>
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            {shown.map((a, i) => {
              const Icon = a.icon;
              const id = `${baseId}-${a.key}`;
              return (
                <div key={a.key}>
                  {a.section && a.section !== shown[i - 1]?.section ? (
                    <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-fg-faint">{t(a.section)}</div>
                  ) : null}
                  <label htmlFor={id} className="flex cursor-pointer items-center gap-2.5 rounded-sm px-2.5 py-1.5 text-[13px] hover:bg-hover">
                    <Checkbox id={id} checked={ticked.has(a.key)} onCheckedChange={() => toggle(a)} />
                    {Icon ? <Icon className="size-4 flex-none text-fg-muted" aria-hidden /> : null}
                    <span className={a.destructive ? 'min-w-0 flex-1 text-danger' : 'min-w-0 flex-1'}>{t(a.label)}</span>
                    {a.appliesTo ? <span className="font-figures text-fg-muted">({countOf(a)})</span> : null}
                  </label>
                </div>
              );
            })}
          </div>
          <div className="flex-none border-t border-line p-2">
            <Button variant="primary" className="w-full" disabled={picked.length === 0} onClick={submit}>
              {t('bulk.run', { count: picked.length })}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {confirming ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => { if (!o && !running) setConfirming(false); }}
          title={only?.confirm ? t(only.confirm.title) : t('bulk.confirm_title', { count: picked.length })}
          description={only?.confirm ? t(only.confirm.body, { count: countOf(only) }) : t('bulk.confirm_body')}
          confirmLabel={only ? t(only.label) : t('bulk.run', { count: picked.length })}
          cancelLabel={t('common.cancel')}
          destructive={picked.some((a) => a.destructive)}
          pending={running}
          width={only ? 'sm' : 'md'}
          onConfirm={() => void run()}
        >
          {only ? null : (
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-[13px]">
              {picked.map((a) => (
                <li key={a.key}>
                  <span className="font-medium">{t(a.label)}</span>
                  {a.confirm ? <p className="text-fg-muted">{t(a.confirm.body, { count: countOf(a) })}</p> : null}
                </li>
              ))}
            </ol>
          )}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
