import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { ArrowLeft, Check, Info, X } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../cn';
import { useIsMobile } from '../use-media-query';
import { Button } from './button';

/* ---------- Dialog (centered on desktop, near full-screen sheet on phones) ---------- */
export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

const overlayClass = 'fixed inset-0 z-50 bg-overlay data-[state=open]:animate-fade-in';

export function DialogContent({
  className,
  title,
  description,
  children,
  footer,
  width = 'md',
}: {
  className?: string;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: 'sm' | 'md' | 'lg';
}) {
  const widths = { sm: 'md:max-w-sm', md: 'md:max-w-lg', lg: 'md:max-w-2xl' };
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={overlayClass} />
      <DialogPrimitive.Content
        aria-describedby={description ? undefined : undefined}
        className={cn(
          'fixed z-50 flex flex-col bg-surface shadow-pop outline-none',
          'max-md:inset-x-0 max-md:bottom-0 max-md:top-10 max-md:animate-sheet-bottom max-md:rounded-t-xl',
          'md:left-1/2 md:top-1/2 md:max-h-[88vh] md:w-full md:-translate-x-1/2 md:-translate-y-1/2 md:animate-pop-in md:rounded-lg md:border md:border-line',
          widths[width],
          className,
        )}
      >
        <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <DialogPrimitive.Title className="text-[15px] font-semibold">{title}</DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="mt-0.5 text-[13px] text-fg-muted">{description}</DialogPrimitive.Description>
            ) : null}
          </div>
          <DialogPrimitive.Close asChild>
            <Button variant="ghost" size="icon-sm" aria-label="×">
              <X />
            </Button>
          </DialogPrimitive.Close>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? (
          <footer className="flex items-center justify-end gap-2 border-t border-line px-5 py-3 pb-[max(0.75rem,var(--safe-bottom))]">{footer}</footer>
        ) : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/** Confirm a consequential action (delete, archive). Cancel is the default focus: the safe choice. */
export function ConfirmDialog({
  open, onOpenChange, title, description, confirmLabel, cancelLabel, onConfirm, pending, destructive, width = 'sm', children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description: ReactNode;
  confirmLabel: ReactNode;
  cancelLabel: ReactNode;
  onConfirm: () => void;
  pending?: boolean;
  destructive?: boolean;
  /** Wider for a confirmation that shows what will happen (the masked sample email of a bulk send). */
  width?: 'sm' | 'md' | 'lg';
  /** Shown under the description: a sample of what the action produces. */
  children?: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        width={width}
        title={title}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => onOpenChange(false)}>{cancelLabel}</Button>
            <Button variant={destructive ? 'danger' : 'primary'} disabled={pending} onClick={onConfirm}>{confirmLabel}</Button>
          </>
        }
      >
        <p className="text-[14px] text-fg-muted">{description}</p>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/* ---------- Sheet: right drawer on desktop, bottom sheet on phones ---------- */
export const Sheet = DialogPrimitive.Root;

export function SheetContent({
  title,
  description,
  actions,
  children,
  footer,
  className,
  forceSide,
  width = 'md',
  onBack,
  backLabel,
}: {
  /** In-place task sheets (tech 11.15): shows a back arrow left of the title that returns to the entrepreneur panel. */
  onBack?: (() => void) | undefined;
  backLabel?: string | undefined;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  forceSide?: 'right' | 'bottom' | 'left';
  width?: 'sm' | 'md' | 'lg';
}) {
  const mobile = useIsMobile();
  const side = forceSide ?? (mobile ? 'bottom' : 'right');
  const widths = { sm: 'w-[440px]', md: 'w-[560px]', lg: 'w-[720px]' };
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={overlayClass} />
      <DialogPrimitive.Content
        className={cn(
          'fixed z-50 flex flex-col bg-surface outline-none',
          side === 'right'
            ? cn('inset-y-0 right-0 max-w-full animate-sheet-right border-l border-line shadow-sheet', widths[width])
            : side === 'left'
              ? cn('inset-y-0 left-0 max-w-[88vw] animate-sheet-left border-r border-line shadow-sheet', widths[width])
              : 'inset-x-0 bottom-0 top-10 animate-sheet-bottom rounded-t-xl shadow-pop',
          className,
        )}
      >
        {side === 'bottom' ? <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-line-strong" aria-hidden /> : null}
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-3.5">
          {onBack ? (
            <Button variant="ghost" size="icon-sm" className="-ml-2 shrink-0" onClick={onBack} aria-label={backLabel ?? '←'}>
              <ArrowLeft />
            </Button>
          ) : null}
          <div className="min-w-0 flex-1">
            <DialogPrimitive.Title className="truncate text-[15px] font-semibold">{title}</DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="mt-0.5 text-[12.5px] text-fg-muted">{description}</DialogPrimitive.Description>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {actions}
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon-sm" aria-label="×">
                <X />
              </Button>
            </DialogPrimitive.Close>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer ? (
          <footer className="flex items-center gap-2 border-t border-line bg-surface px-5 py-3 pb-[max(0.75rem,var(--safe-bottom))]">{footer}</footer>
        ) : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/* ---------- Popover ---------- */
export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;
export function PopoverContent({ className, align = 'start', sideOffset = 6, ...props }: ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        align={align}
        sideOffset={sideOffset}
        className={cn(
          'z-[70] max-h-[var(--radix-popover-content-available-height)] overflow-auto rounded-md border border-line bg-surface p-2 shadow-pop outline-none animate-pop-in',
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

/* ---------- Dropdown menu ---------- */
export const DropdownMenu = DropdownPrimitive.Root;
export const DropdownMenuTrigger = DropdownPrimitive.Trigger;
export function DropdownMenuContent({ className, align = 'end', sideOffset = 6, ...props }: ComponentProps<typeof DropdownPrimitive.Content>) {
  return (
    <DropdownPrimitive.Portal>
      <DropdownPrimitive.Content
        align={align}
        sideOffset={sideOffset}
        className={cn('z-[70] min-w-44 rounded-md border border-line bg-surface p-1 shadow-pop animate-pop-in', className)}
        {...props}
      />
    </DropdownPrimitive.Portal>
  );
}
export function DropdownMenuItem({ className, inset, ...props }: ComponentProps<typeof DropdownPrimitive.Item> & { inset?: boolean }) {
  return (
    <DropdownPrimitive.Item
      className={cn(
        'flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1.5 text-[13px] outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-hover [&_svg]:size-4 [&_svg]:text-fg-muted',
        inset && 'pl-8',
        className,
      )}
      {...props}
    />
  );
}
export function DropdownMenuCheckboxItem({ className, children, ...props }: ComponentProps<typeof DropdownPrimitive.CheckboxItem>) {
  return (
    <DropdownPrimitive.CheckboxItem
      className={cn('relative flex cursor-pointer items-center rounded-sm py-1.5 pl-8 pr-2.5 text-[13px] outline-none data-[highlighted]:bg-hover', className)}
      {...props}
    >
      <span className="absolute left-2.5 flex size-4 items-center justify-center">
        <DropdownPrimitive.ItemIndicator>
          <Check className="size-3.5 text-accent" />
        </DropdownPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownPrimitive.CheckboxItem>
  );
}
export const DropdownMenuSeparator = ({ className }: { className?: string }) => (
  <DropdownPrimitive.Separator className={cn('my-1 h-px bg-line', className)} />
);
export const DropdownMenuLabel = ({ children }: { children: ReactNode }) => (
  <DropdownPrimitive.Label className="px-2.5 py-1.5 text-[11px] font-medium uppercase tracking-wide text-fg-faint">{children}</DropdownPrimitive.Label>
);

/* ---------- Tooltip ---------- */
export const TooltipProvider = TooltipPrimitive.Provider;
export function Tooltip({ content, children, side = 'top' }: { content: ReactNode; children: ReactNode; side?: 'top' | 'bottom' | 'right' | 'left' }) {
  return (
    <TooltipPrimitive.Root delayDuration={250}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          className="z-[80] max-w-[18rem] rounded-sm bg-fg px-2.5 py-1.5 text-[12px] leading-snug text-bg shadow-pop animate-fade-in"
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

/** A small info icon that explains a figure or label on hover, focus or tap. `label` is its accessible name. */
export function InfoTip({ content, label, side = 'top' }: { content: ReactNode; label: string; side?: 'top' | 'bottom' | 'right' | 'left' }) {
  return (
    <Tooltip content={content} side={side}>
      <button type="button" aria-label={label} className="inline-flex size-4 flex-none items-center justify-center rounded-full text-fg-faint transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
        <Info className="size-3.5" aria-hidden />
      </button>
    </Tooltip>
  );
}
