/** Scrolls to and focuses the first invalid control of a form, once its errors are drawn. */
export function revealFirstError(formId: string): void {
  setTimeout(() => {
    const el = document.getElementById(formId)?.querySelector<HTMLElement>('[aria-invalid="true"]');
    el?.scrollIntoView({ block: 'center' });
    el?.focus({ preventScroll: true });
  }, 50);
}
