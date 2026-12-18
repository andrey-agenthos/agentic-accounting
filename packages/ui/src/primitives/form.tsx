import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import * as RadioGroupPrimitive from '@radix-ui/react-radio-group';
import * as SelectPrimitive from '@radix-ui/react-select';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { useT } from '@sp/messages/react';
import { Check, ChevronDown, Eye, EyeOff, Minus } from 'lucide-react';
import { cloneElement, createContext, isValidElement, useContext, useId, useRef, useState, type ComponentProps, type InputHTMLAttributes, type LabelHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { cn } from '../cn';

const field =
  'w-full rounded-md border border-line-strong bg-surface px-3 text-[14px] text-fg placeholder:text-fg-faint transition-colors focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/25 disabled:opacity-50 aria-[invalid=true]:border-danger';

/**
 * What a Field hands to a control that is not its direct child (inside a react-hook-form Controller, or a wrapper
 * around an input and its suffix): a control of this package below it that has no id of its own takes the label's id
 * and the error/hint description, so every control is reachable by its label.
 */
type FieldControl = { id: string; invalid: boolean; describedBy: string | undefined; owner: { current: string | null } };
const FieldContext = createContext<FieldControl | null>(null);
export function useFieldProps<P extends { id?: string | undefined; 'aria-invalid'?: unknown; 'aria-describedby'?: string | undefined }>(props: P): P {
  const ctx = useContext(FieldContext);
  const self = useId();
  if (!ctx || props.id) return props;
  // Only the first control below the Field takes its id (a Field may also hold a button or a second input).
  if (ctx.owner.current === null) ctx.owner.current = self;
  if (ctx.owner.current !== self) return props;
  return {
    ...props,
    id: ctx.id,
    ...(ctx.invalid && props['aria-invalid'] === undefined ? { 'aria-invalid': true } : {}),
    ...(ctx.describedBy && !props['aria-describedby'] ? { 'aria-describedby': ctx.describedBy } : {}),
  };
}

export function Input({ className, ...rest }: ComponentProps<'input'>) {
  const props = useFieldProps(rest);
  return <input className={cn(field, 'h-9', className)} {...props} />;
}

/** A password input with an eye button inside on the right that shows or hides the value. */
export function PasswordInput({ className, ...rest }: Omit<ComponentProps<'input'>, 'type'>) {
  const t = useT();
  const props = useFieldProps(rest);
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input type={visible ? 'text' : 'password'} className={cn(field, 'h-9 pr-9', className)} {...props} />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        disabled={props.disabled}
        aria-label={t(visible ? 'input.hide_password' : 'input.show_password')}
        aria-pressed={visible}
        className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-md text-fg-faint transition-colors hover:text-fg focus-visible:text-fg focus-visible:outline-none disabled:opacity-50 [&_svg]:size-4"
      >
        {visible ? <EyeOff /> : <Eye />}
      </button>
    </div>
  );
}

export function Textarea({ className, ...rest }: ComponentProps<'textarea'>) {
  const props = useFieldProps(rest);
  return <textarea className={cn(field, 'min-h-20 py-2', className)} {...props} />;
}

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn('text-[12px] font-medium text-fg-muted', className)} {...props} />;
}

export function Field({
  label,
  error,
  hint,
  children,
  className,
}: {
  label: ReactNode;
  error?: string | undefined;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const generated = useId();
  const element = isValidElement<{ id?: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }>(children) ? children : null;
  // A plain wrapper element (a div around an input and its suffix) is not the control: the input inside it takes the
  // label through FieldContext instead of the wrapper taking the id.
  const wrapper = element && typeof element.type === 'string' && !['input', 'select', 'textarea', 'button'].includes(element.type);
  const child = wrapper ? null : element;
  // The label points at the control: reuse the control's own id when it has one, else give it a generated one.
  const controlId = child ? (child.props.id ?? generated) : `${generated}-control`;
  const owner = useRef<string | null>(null);
  const noteId = `${generated}-note`;
  const describedBy = error || hint ? noteId : undefined;
  const control = child
    ? cloneElement(child, {
        id: controlId,
        ...(error ? { 'aria-invalid': true } : {}),
        ...(describedBy && !child.props['aria-describedby'] ? { 'aria-describedby': describedBy } : {}),
      })
    : children;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label {...(controlId ? { htmlFor: controlId } : {})}>{label}</Label>
      <FieldContext.Provider value={{ id: controlId, invalid: !!error, describedBy, owner }}>{control}</FieldContext.Provider>
      {error ? <p id={noteId} role="alert" className="text-[12px] text-danger">{error}</p> : hint ? <p id={noteId} className="text-[12px] text-fg-faint">{hint}</p> : null}
    </div>
  );
}

export function Checkbox({ className, ...props }: ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-xs border border-line-strong bg-surface transition-colors data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=indeterminate]:border-accent data-[state=indeterminate]:bg-accent',
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator className="text-accent-fg">
        {props.checked === 'indeterminate' ? <Minus className="size-3" strokeWidth={3} /> : <Check className="size-3" strokeWidth={3} />}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      className={cn('h-5 w-9 rounded-full bg-line-strong transition-colors data-[state=checked]:bg-accent', className)}
      {...props}
    >
      <SwitchPrimitive.Thumb className="block size-4 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[18px]" />
    </SwitchPrimitive.Root>
  );
}

export const RadioGroup = RadioGroupPrimitive.Root;
export function RadioItem({ className, ...props }: ComponentProps<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      className={cn('flex size-4 items-center justify-center rounded-full border border-line-strong bg-surface data-[state=checked]:border-accent', className)}
      {...props}
    >
      <RadioGroupPrimitive.Indicator className="size-2 rounded-full bg-accent" />
    </RadioGroupPrimitive.Item>
  );
}

/** A radio choice drawn as a card around any content (e.g. a template thumbnail); use inside a `RadioGroup`. */
export function RadioCard({ className, children, ...props }: ComponentProps<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      className={cn(
        'flex flex-col gap-2 rounded-lg border border-line-strong bg-surface p-2.5 text-left transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/25 data-[state=checked]:border-accent data-[state=checked]:bg-accent-soft data-[state=checked]:ring-1 data-[state=checked]:ring-accent',
        className,
      )}
      {...props}
    >
      {children}
    </RadioGroupPrimitive.Item>
  );
}

export type SelectOption = { value: string; label: ReactNode };

export function Select({
  value,
  onValueChange,
  options,
  placeholder,
  className,
  size = 'md',
  icon,
  tone = 'default',
  ...rest
}: {
  value: string | undefined;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  className?: string;
  size?: 'sm' | 'md';
  /** Leading icon inside the trigger. */
  icon?: ReactNode;
  /** `highlight` fills the trigger with the brand highlight (logo amber): for the one control that scopes a whole page, such as the month of the monthly overview. */
  tone?: 'default' | 'highlight';
  id?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}) {
  const { id, 'aria-invalid': invalid, 'aria-describedby': describedBy } = useFieldProps(rest);
  return (
    <SelectPrimitive.Root value={value ?? ''} onValueChange={onValueChange}>
      <SelectPrimitive.Trigger
        id={id}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        className={cn(
          field,
          'inline-flex items-center justify-between gap-2 text-left',
          size === 'sm' ? 'h-7 px-2 text-[13px]' : 'h-9',
          tone === 'highlight' && 'border-highlight-line bg-highlight font-medium text-highlight-fg hover:brightness-95',
          className,
        )}
      >
        {icon ? <span aria-hidden className={cn('flex-none [&_svg]:size-4', tone === 'highlight' ? 'text-highlight-fg' : 'text-fg-faint')}>{icon}</span> : null}
        <SelectPrimitive.Value placeholder={placeholder} className="min-w-0 flex-1 truncate" />
        <SelectPrimitive.Icon className="shrink-0">
          <ChevronDown className={cn('size-4', tone === 'highlight' ? 'text-highlight-fg' : 'text-fg-faint')} />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className="z-[70] max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-line bg-surface p-1 shadow-pop"
        >
          <SelectPrimitive.Viewport>
            {options.map((o) => (
              <SelectPrimitive.Item
                key={o.value}
                value={o.value}
                className="flex cursor-pointer items-center justify-between gap-3 rounded-sm px-2.5 py-1.5 text-[13px] outline-none data-[highlighted]:bg-hover"
              >
                <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator>
                  <Check className="size-3.5 text-accent" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
