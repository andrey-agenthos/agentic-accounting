import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Banner, Button, Checkbox, cn, DatePicker, Dialog, DialogContent, Field, Input, Money, StatusBadge, Switch } from './index';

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
