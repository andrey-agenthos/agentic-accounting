import { useNavigate, useSearch } from '@tanstack/react-router';
import { parseTask, taskParam, type FirmSearch, type ParsedTask, type TaskKind } from '@/shared/firm-search';

type Patch = Partial<FirmSearch> & { step?: number | undefined };

/**
 * The in-place layers of a firm page (tech spec 11.15): the entrepreneur panel (`?sp=`) and a task on top (`?task=`).
 * Opening a layer pushes a history entry, so the browser's Back closes the top layer first.
 */
export function useFirmLayer() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as FirmSearch & { month?: string; step?: number };
  const go = (patch: Patch) => void navigate({ to: '.', search: ((prev: Record<string, unknown>) => ({ ...prev, ...patch })) as never });
  const task: ParsedTask | null = search.sp ? parseTask(search.task) : null;
  return {
    sp: search.sp,
    task,
    line: search.line,
    focus: search.focus,
    month: search.month,
    step: search.step,
    openPanel: (spId: string, focus?: string) => go({ sp: spId, task: undefined, line: undefined, focus }),
    openTask: (spId: string, kind: TaskKind, id?: string, line?: string, step?: number) => go({ sp: spId, task: taskParam(kind, id), line, step }),
    setStep: (step: number) => go({ step }),
    /** Back to the panel. */
    back: () => go({ task: undefined, line: undefined }),
    /** Closes every layer. */
    close: () => go({ sp: undefined, task: undefined, line: undefined, focus: undefined }),
  };
}
