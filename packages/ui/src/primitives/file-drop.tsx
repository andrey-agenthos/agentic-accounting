import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { cn } from '../cn';

/**
 * Drop zone and file picker in one (the only place a native file input lives, so features never use one).
 * Clicking or pressing Enter opens the picker; dropping files calls `onFiles` with the accepted ones.
 */
export function FileDrop({
  onFiles, accept, multiple = true, disabled, children, className,
}: {
  onFiles: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const emit = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (files.length > 0) onFiles(multiple ? files : files.slice(0, 1));
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!disabled) emit(e.dataTransfer.files);
  };
  return (
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      onClick={() => !disabled && input.current?.click()}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && !disabled && (e.preventDefault(), input.current?.click())}
      onDragOver={(e) => { e.preventDefault(); if (!disabled) setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={cn(
        'flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-line-strong bg-subtle px-6 py-8 text-center transition-colors hover:bg-hover focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/25',
        over && 'border-accent bg-accent-soft',
        disabled && 'pointer-events-none opacity-50',
        className,
      )}
    >
      {children}
      <input
        ref={input}
        type="file"
        hidden
        multiple={multiple}
        {...(accept ? { accept } : {})}
        onChange={(e) => { emit(e.target.files); e.target.value = ''; }}
      />
    </div>
  );
}
