import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Banner, Button, Checkbox, cn, DatePicker, Dialog, DialogContent, Field, Input, Money, OtpInput, passwordStrength, MonthSteps, StatusBadge, STEP_TONE, Switch, TooltipProvider } from './index';
import { useState } from 'react';

describe('cn', () => {
  it('merges and de-duplicates tailwind classes', () => {
    expect(cn('p-2', false && 'hidden', 'p-4')).toBe('p-4');
  });
});

describe('Money', () => {
  it('formats a decimal string with two decimals and the currency label', () => {
    render(<Money amount="1234.5" currency="BAM" />);
    expect(screen.getByText(/1\.234,50/)).toBeInTheDocument();
  });

  it('shows a typographic minus and colours negatives in auto tone', () => {
    const { container } = render(<Money amount="-10.00" tone="auto" />);
    expect(container.firstElementChild?.className).toContain('text-money-out');
    expect(container.textContent).toContain('\u221210,00');
  });

  it('prefixes + for positive amounts when sign is set', () => {
    const { container } = render(<Money amount="5.00" sign />);
    expect(container.textContent?.startsWith('+')).toBe(true);
  });
});

describe('Button', () => {
  it('fires onClick and respects disabled', () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>Go</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(<Button disabled onClick={onClick}>Go</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('Checkbox and Switch', () => {
  it('toggle through role=checkbox and role=switch', () => {
    const onCheck = vi.fn();
    const onSwitch = vi.fn();
    render(<><Checkbox aria-label="c" onCheckedChange={onCheck} /><Switch aria-label="s" onCheckedChange={onSwitch} /></>);
    fireEvent.click(screen.getByRole('checkbox', { name: 'c' }));
    fireEvent.click(screen.getByRole('switch', { name: 's' }));
    expect(onCheck).toHaveBeenCalledWith(true);
    expect(onSwitch).toHaveBeenCalledWith(true);
  });
});

describe('Dialog', () => {
  it('renders content only while open', () => {
    const { rerender } = render(<Dialog open={false}><DialogContent title="T">body</DialogContent></Dialog>);
    expect(screen.queryByText('body')).toBeNull();
    rerender(<Dialog open><DialogContent title="T">body</DialogContent></Dialog>);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('body')).toBeInTheDocument();
  });
});

describe('Banner and StatusBadge', () => {
  it('render their children', () => {
    render(<><Banner tone="warning">careful</Banner><StatusBadge tone="success">paid</StatusBadge></>);
    expect(screen.getByText('careful')).toBeInTheDocument();
    expect(screen.getByText('paid')).toBeInTheDocument();
  });
});

describe('Field', () => {
  it('marks the control invalid and announces the error', () => {
    render(<Field label="Name" error="Enter a name"><Input aria-label="n" /></Field>);
    expect(screen.getByLabelText('n')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a name');
  });

  it('associates the label with the control and the message with the description', () => {
    render(<Field label="Name" error="Enter a name"><Input /></Field>);
    const input = screen.getByLabelText('Name');
    expect(input).toHaveAttribute('aria-describedby', screen.getByRole('alert').id);
  });

  it('keeps the control own id', () => {
    render(<Field label="Name"><Input id="mine" /></Field>);
    expect(screen.getByLabelText('Name')).toHaveAttribute('id', 'mine');
  });

  it('labels an input nested in a wrapper (input with a suffix)', () => {
    render(<Field label="Alias" error="Taken"><div><Input /><span>@in.example</span></div></Field>);
    const input = screen.getByLabelText('Alias');
    expect(input.tagName).toBe('INPUT');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Taken');
  });

  it('labels a control rendered by a component in between (react-hook-form Controller)', () => {
    const Indirect = (_: { id?: string }) => <DatePicker value={undefined} onChange={() => {}} placeholder="pick" />;
    render(<Field label="Date" hint="When"><Indirect /></Field>);
    expect(screen.getByLabelText('Date').tagName).toBe('BUTTON');
    expect(screen.getByLabelText('Date')).toHaveAccessibleDescription('When');
  });

  it('labels only the first control when the Field holds several children', () => {
    render(<Field label="Customer"><Input placeholder="first" /><Input placeholder="second" /><Button>New</Button></Field>);
    expect(screen.getByLabelText('Customer')).toHaveAttribute('placeholder', 'first');
    expect(screen.getByPlaceholderText('second')).not.toHaveAttribute('id');
  });

  it('leaves the control alone without an error', () => {
    render(<Field label="Name" hint="h"><Input aria-label="n" /></Field>);
    expect(screen.getByLabelText('n')).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('DatePicker', () => {
  it.each([['bs', /mart/i], ['en', /march/i]])('names the month in the page language (%s)', async (lang, month) => {
    document.documentElement.lang = lang!;
    render(<DatePicker value="2026-03-10" onChange={() => undefined} placeholder="Pick" />);
    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByText(month as RegExp)).toBeInTheDocument();
  });
});

describe('OtpInput', () => {
  function Harness({ onComplete }: { onComplete: (v: string) => void }) {
    const [v, setV] = useState('');
    return <OtpInput label="Code" value={v} onChange={setV} onComplete={onComplete} />;
  }

  it('has one box per digit and fills all of them from a pasted code', () => {
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    const boxes = screen.getAllByRole('textbox');
    expect(boxes).toHaveLength(6);
    fireEvent.paste(boxes[0]!, { clipboardData: { getData: () => '48 29-16' } });
    expect(boxes.map((b) => (b as HTMLInputElement).value).join('')).toBe('482916');
    expect(onComplete).toHaveBeenCalledWith('482916');
  });

  it('keeps digits only and moves back on Backspace', () => {
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    const boxes = screen.getAllByRole('textbox') as HTMLInputElement[];
    fireEvent.change(boxes[0]!, { target: { value: 'a' } });
    expect(boxes[0]!.value).toBe('');
    fireEvent.change(boxes[0]!, { target: { value: '4' } });
    fireEvent.change(boxes[1]!, { target: { value: '8' } });
    fireEvent.keyDown(boxes[2]!, { key: 'Backspace' });
    expect(boxes.map((b) => b.value).join('')).toBe('4');
    expect(onComplete).not.toHaveBeenCalled();
  });
});

describe('passwordStrength', () => {
  it('is 0 under 10 characters and grows with length and variety', () => {
    expect(passwordStrength('short')).toBe(0);
    expect(passwordStrength('aaaaaaaaaa')).toBe(0);
    expect(passwordStrength('Abcdefghij1')).toBe(1);
    expect(passwordStrength('Abcdefghijk12345')).toBe(2);
    expect(passwordStrength('Correct-Horse-9-battery')).toBe(3);
  });
});

describe('MonthSteps', () => {
  const steps = [
    { key: 'prepare', label: 'Priprema', state: 'done', stateLabel: 'Završeno' },
    { key: 'send', label: 'Slanje', state: 'yours', stateLabel: 'Čeka vas', count: 1 },
    { key: 'pay', label: 'Uplata', state: 'not_yet', stateLabel: 'Još nije' },
    { key: 'file', label: 'Prijava', state: 'late', stateLabel: 'Kasni', count: 2 },
  ] as const;

  it('shows four labelled segments with the count of open tasks and a state in words', () => {
    render(<MonthSteps steps={steps} label="Koraci" />);
    expect(screen.getAllByRole('button')).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Prijava, Kasni, 2' })).toHaveAttribute('data-state', 'late');
    expect(screen.getByRole('button', { name: 'Priprema, Završeno' })).toBeInTheDocument();
  });

  it('colours by state: red only for late, amber for yours, violet for waiting', () => {
    expect(STEP_TONE).toEqual({ done: 'success', yours: 'warning', late: 'danger', waiting: 'sent', not_yet: 'muted' });
    render(<MonthSteps steps={steps} label="Koraci" />);
    expect(screen.getByRole('button', { name: /Prijava/ }).className).toContain('text-st-danger');
    expect(screen.getByRole('button', { name: /Slanje/ }).className).toContain('text-st-warning');
    expect(screen.getByRole('button', { name: /Uplata/ }).className).toContain('text-st-muted');
  });

  const rich = [
    { key: 'prepare', label: 'Priprema', state: 'late', stateLabel: 'Kasni', count: 2, index: 1, hint: 'Kasni 13 dana', description: 'Sve prije slanja.' },
    { key: 'send', label: 'Slanje', state: 'not_yet', stateLabel: 'Još nije', index: 2, hint: 'Nakon pripreme', description: 'Šaljete e-poštom.' },
  ] as const;

  it('names the list by its heading and each segment by number, label, state line and count', () => {
    render(<TooltipProvider><MonthSteps steps={rich} label="Koraci" heading="Koraci za novembar 2026." /></TooltipProvider>);
    expect(screen.getByText('Koraci za novembar 2026.')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Koraci za novembar 2026.' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1 Priprema, Kasni 13 dana, 2' })).toHaveAttribute('data-state', 'late');
    expect(screen.getByRole('button', { name: '2 Slanje, Nakon pripreme' })).toBeInTheDocument();
    expect(screen.getByText('Nakon pripreme').className).toContain('whitespace-nowrap');
  });

  it('shows the sentence of a step in a tooltip on keyboard focus', async () => {
    render(<TooltipProvider><MonthSteps steps={rich} label="Koraci" /></TooltipProvider>);
    screen.getByRole('button', { name: /Slanje/ }).focus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Šaljete e-poštom.');
  });

  it('on phones shows the tapped segment\'s sentence under the grid, and the tap still selects', () => {
    const mq = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never;
    try {
      const onSelect = vi.fn();
      render(<MonthSteps steps={rich} label="Koraci" onSelect={onSelect} />);
      expect(screen.queryByText('Sve prije slanja.')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Priprema/ }));
      expect(onSelect).toHaveBeenCalledWith('prepare');
      expect(screen.getByText('Sve prije slanja.')).toHaveAttribute('aria-live', 'polite');
    } finally { window.matchMedia = mq; }
  });

  it('selects a step on click', () => {
    const onSelect = vi.fn();
    render(<MonthSteps steps={steps} label="Koraci" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: /Slanje/ }));
    expect(onSelect).toHaveBeenCalledWith('send');
  });
});
