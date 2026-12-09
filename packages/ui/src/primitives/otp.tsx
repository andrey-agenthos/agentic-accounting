import { useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import { cn } from '../cn';

/**
 * A one-time code as separate boxes (auth screens). Typing advances, Backspace goes back, a pasted code fills every box,
 * and `onComplete` fires once all digits are in. The value is the digits typed so far, never longer than `length`.
 */
export function OtpInput({
  value, onChange, onComplete, length = 6, invalid, disabled, autoFocus, label, className,
}: {
  value: string;
  onChange: (value: string) => void;
  onComplete?: (value: string) => void;
  length?: number;
  invalid?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Accessible name of the group (each box is "label, n of length"). */
  label: string;
  className?: string;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? '');
  const focus = (i: number) => refs.current[Math.max(0, Math.min(length - 1, i))]?.focus();

  const set = (next: string, focusAt: number) => {
    onChange(next);
    if (next.length === length) onComplete?.(next);
    else focus(focusAt);
  };

  const onKey = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (digits[i]) set(value.slice(0, i) + value.slice(i + 1), i);
      else if (i > 0) set(value.slice(0, i - 1) + value.slice(i), i - 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focus(i - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      focus(i + 1);
    }
  };

  const onInput = (i: number, raw: string) => {
    const typed = raw.replace(/\D/g, '');
    if (!typed) return;
    const next = (value.slice(0, i) + typed + value.slice(i + 1)).slice(0, length);
    set(next, Math.min(i + typed.length, length - 1));
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
    if (!pasted) return;
    e.preventDefault();
    set(pasted, Math.min(pasted.length, length - 1));
  };

  return (
    <div role="group" aria-label={label} className={cn('flex gap-2', className)}>
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => { refs.current[i] = el; }}
          value={d}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          maxLength={length}
          disabled={disabled}
          autoFocus={autoFocus && i === 0}
          aria-label={`${label} ${i + 1}/${length}`}
          aria-invalid={invalid || undefined}
          onChange={(e) => onInput(i, e.target.value)}
          onKeyDown={(e) => onKey(i, e)}
          onPaste={onPaste}
          onFocus={(e) => e.target.select()}
          className={cn(
            'h-12 w-0 min-w-0 flex-1 rounded-md border border-line-strong bg-surface text-center font-mono text-[22px] font-semibold text-fg transition-colors',
            'focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/25 disabled:opacity-50 aria-[invalid=true]:border-danger',
          )}
        />
      ))}
    </div>
  );
}

export type Strength = 0 | 1 | 2 | 3;

/** A rough password score for the sign-up meter: length first, then variety. The server only enforces the length. */
export function passwordStrength(password: string): Strength {
  if (password.length < 10) return 0;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  const score = (password.length >= 14 ? 1 : 0) + (classes >= 3 ? 1 : 0) + (classes === 4 || password.length >= 20 ? 1 : 0);
  return Math.min(3, score) as Strength;
}

const BAR = ['bg-danger', 'bg-st-warning', 'bg-accent', 'bg-st-success'] as const;

/** Four bars that fill as the password gets stronger; `label` is the text for the current level. */
export function StrengthMeter({ strength, label, empty }: { strength: Strength; label: string; empty?: boolean }) {
  const filled = empty ? 0 : strength + 1;
  return (
    <div className="flex items-center gap-2" aria-live="polite">
      <div className="flex flex-1 gap-1" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={cn('h-1 flex-1 rounded-full', i < filled ? BAR[strength] : 'bg-line')} />
        ))}
      </div>
      <span className="w-20 text-right text-[12px] text-fg-muted">{empty ? '' : label}</span>
    </div>
  );
}
