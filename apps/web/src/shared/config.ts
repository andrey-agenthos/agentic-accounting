/**
 * How long the "Odluka je sačuvana · Poništi" toast stays after a review decision (business 12.5.2).
 * Seed 7 s; override per build with `VITE_UNDO_TOAST_SECONDS`. A per-firm setting belongs to the settings slice.
 */
export const UNDO_TOAST_MS = Math.max(1, Number(import.meta.env.VITE_UNDO_TOAST_SECONDS) || 7) * 1000;
