import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROVIDERS, PROVIDER_LABELS } from '../lib/types';
import { ControlBar, type ControlValues } from './ControlBar';

const values: ControlValues = {
  budget: 40,
  floor: 45,
  turns: 1_000,
  inputTokens: 2_000,
  cacheHitPct: 25,
  outputTokens: 500,
  providerMode: 'cheapest',
};

function field(label: string): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>(label);
}

afterEach(cleanup);

describe('ControlBar', () => {
  it('reports each field with the right name', () => {
    const onChange = vi.fn();
    render(<ControlBar values={values} onChange={onChange} />);
    expect(document.querySelector('.control-bar')).toBeTruthy();
    const numbers = Array.from(document.querySelectorAll<HTMLInputElement>('.control-bar input'));
    expect(numbers).toHaveLength(6);
    expect(numbers[0].className).toBe('limit');
    expect(numbers[1].className).toBe('limit');
    expect(numbers.slice(2).every((input) => input.className === '')).toBe(true);

    fireEvent.change(field('Budget, $'), { target: { value: '60' } });
    expect(onChange).toHaveBeenLastCalledWith({ budget: 60 });
    fireEvent.change(field('Minimum AA index'), { target: { value: '50' } });
    expect(onChange).toHaveBeenLastCalledWith({ floor: 50 });
    fireEvent.change(field('Turns'), { target: { value: '2500' } });
    expect(onChange).toHaveBeenLastCalledWith({ turns: 2_500 });
    fireEvent.change(field('Input tokens'), { target: { value: '3000' } });
    expect(onChange).toHaveBeenLastCalledWith({ inputTokens: 3_000 });
    fireEvent.change(field('Cache hit, %'), { target: { value: '30' } });
    expect(onChange).toHaveBeenLastCalledWith({ cacheHitPct: 30 });
    fireEvent.change(field('Output tokens'), { target: { value: '600' } });
    expect(onChange).toHaveBeenLastCalledWith({ outputTokens: 600 });
    expect(onChange).toHaveBeenCalledTimes(6);
  });

  it('clearing a field to retype sends nothing', () => {
    const onChange = vi.fn();
    render(<ControlBar values={values} onChange={onChange} />);
    const budget = field('Budget, $');
    fireEvent.change(budget, { target: { value: '' } });
    expect(budget.value).toBe('');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(budget, { target: { value: '60' } });
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.change(budget, { target: { value: '' } });
    expect(budget.value).toBe('');
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.change(budget, { target: { value: '75' } });
    expect(onChange).toHaveBeenLastCalledWith({ budget: 75 });
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('ignores values outside the allowed range', () => {
    const onChange = vi.fn();
    render(<ControlBar values={values} onChange={onChange} />);
    const rejected: [string, string][] = [
      ['Budget, $', '0'],
      ['Budget, $', '1000001'],
      ['Minimum AA index', '-1'],
      ['Minimum AA index', '101'],
      ['Turns', '0'],
      ['Turns', '1000000001'],
      ['Turns', '2.5'],
      ['Input tokens', '-1'],
      ['Input tokens', '100000001'],
      ['Cache hit, %', '-1'],
      ['Cache hit, %', '100.5'],
      ['Output tokens', '-1'],
      ['Output tokens', '100000001'],
    ];
    for (const [label, text] of rejected) {
      fireEvent.change(field(label), { target: { value: text } });
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it('blur restores the last good value', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ControlBar values={values} onChange={onChange} />);
    const floor = field('Minimum AA index');
    fireEvent.change(floor, { target: { value: '999' } });
    expect(onChange).not.toHaveBeenCalled();
    expect(floor.value).toBe('999');
    fireEvent.blur(floor);
    expect(floor.value).toBe('45');

    fireEvent.change(floor, { target: { value: '50' } });
    expect(onChange).toHaveBeenLastCalledWith({ floor: 50 });
    rerender(<ControlBar values={{ ...values, floor: 50 }} onChange={onChange} />);
    fireEvent.change(floor, { target: { value: '999' } });
    fireEvent.blur(floor);
    expect(floor.value).toBe('50');
  });

  it('shows a value changed from outside', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ControlBar values={values} onChange={onChange} />);
    rerender(<ControlBar values={{ ...values, budget: 60, floor: 70 }} onChange={onChange} />);
    expect(field('Budget, $').value).toBe('60');
    expect(field('Minimum AA index').value).toBe('70');

    const floor = field('Minimum AA index');
    fireEvent.change(floor, { target: { value: '75' } });
    rerender(<ControlBar values={{ ...values, budget: 60, floor: 80 }} onChange={onChange} />);
    expect(floor.value).toBe('75');
    fireEvent.blur(floor);
    expect(floor.value).toBe('80');
  });

  it('offers Cheapest and every provider, but not all', () => {
    const onChange = vi.fn();
    render(<ControlBar values={values} onChange={onChange} />);
    const select = screen.getByLabelText<HTMLSelectElement>('Price from');
    expect(select.value).toBe('cheapest');
    const options = Array.from(select.options);
    expect(options.map((option) => option.value)).toEqual(['cheapest', ...PROVIDERS]);
    expect(options.map((option) => option.textContent)).toEqual([
      'Cheapest',
      ...PROVIDERS.map((p) => PROVIDER_LABELS[p]),
    ]);
    fireEvent.change(select, { target: { value: 'google' } });
    expect(onChange).toHaveBeenLastCalledWith({ providerMode: 'google' });
  });
});