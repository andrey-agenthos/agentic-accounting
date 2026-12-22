/** In-place layer params shared by every firm route (tech spec 11.15). */
export type FirmSearch = {
  /** Opens the entrepreneur panel for this SP. */
  sp?: string | undefined;
  /** Opens a task for `sp` on top of the panel: `<kind>` or `<kind>:<id>`. Ignored without `sp`. */
  task?: string | undefined;
  /** Bank line that prefills `invoice.new` / `expense.new`, or that an uploaded invoice (`document.upload`, `document`) belongs to; linked on save. */
  line?: string | undefined;
  /** The task (code of business 28.5.2) the panel opens on: its step is scrolled into view and the row highlighted. Ignored without `sp`. */
  focus?: string | undefined;
};

const str = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : typeof v === 'number' ? String(v) : undefined);

export function validateFirmSearch(raw: Record<string, unknown>): FirmSearch {
  const sp = str(raw['sp']);
  return { sp, task: sp ? str(raw['task']) : undefined, line: sp ? str(raw['line']) : undefined, focus: sp ? str(raw['focus']) : undefined };
}

export const TASK_KINDS = [
  'invoice.new', 'invoice', 'invoice.edit', 'expense.new', 'expense', 'expense.edit', 'statement.upload',
  'document.upload', 'document', 'line', 'lines', 'send', 'sp.edit', 'obligation.pay', 'obligation.waive',
] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
export type ParsedTask = { kind: TaskKind; id: string | undefined };

export function parseTask(task: string | undefined): ParsedTask | null {
  if (!task) return null;
  const i = task.indexOf(':');
  const kind = i === -1 ? task : task.slice(0, i);
  const id = i === -1 ? undefined : task.slice(i + 1) || undefined;
  return (TASK_KINDS as readonly string[]).includes(kind) ? { kind: kind as TaskKind, id } : null;
}

export const taskParam = (kind: TaskKind, id?: string) => (id ? `${kind}:${id}` : kind);
