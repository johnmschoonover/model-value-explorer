import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PricedModel } from '../lib/range';
import type { JobKey, JobSlot } from '../lib/types';
import { RangePanel, defaultSelection } from './RangePanel';

const emptyJobs: Record<JobKey, JobSlot | null> = { main: null, fast: null, fallback: null };

function priced(id: string, score: number | null, perTurn: number, inRange: boolean): PricedModel {
  return {
    model: {
      id,
      name: id,
      aa_index: score,
      context_window: null,
      modalities: null,
      provider_pricing: null,
    },
    provider: 'nous',
    perTurn,
    total: perTurn * 1_000,
    inRange,
    onFrontier: false,
  };
}

function rowNames(): string[] {
  return Array.from(document.querySelectorAll('.range-panel tbody tr button')).map(
    (button) => button.textContent ?? '',
  );
}

function selectedHeading(): string {
  return document.querySelector('.range-panel h3')?.textContent ?? '';
}

afterEach(cleanup);

describe('RangePanel', () => {
  it('lists only models in range, highest score first', () => {
    const points = [
      priced('low', 30, 0.01, true),
      priced('high', 70, 0.02, true),
      priced('mid', 50, 0.015, true),
      priced('out', 90, 0.001, false),
    ];
    render(
      <RangePanel
        points={points}
        turns={1_000}
        selectedId={null}
        jobs={emptyJobs}
        onSelect={vi.fn()}
        onUse={vi.fn()}
      />,
    );

    expect(rowNames()).toEqual(['high', 'mid', 'low']);
    expect(screen.getByRole('heading', { name: '3 models fit, highest AA index first' })).toBeTruthy();
    expect(screen.queryByText('out')).toBeNull();
  });

  it('falls back to the best model in range when nothing is selected', () => {
    const points = [
      priced('cheap', 40, 0.01, true),
      priced('best', 65, 0.02, true),
      priced('fancy', 80, 0.05, false),
    ];
    const { rerender } = render(
      <RangePanel
        points={points}
        turns={1_000}
        selectedId={null}
        jobs={emptyJobs}
        onSelect={vi.fn()}
        onUse={vi.fn()}
      />,
    );
    expect(selectedHeading()).toBe('best');

    rerender(
      <RangePanel
        points={points}
        turns={1_000}
        selectedId="ghost"
        jobs={emptyJobs}
        onSelect={vi.fn()}
        onUse={vi.fn()}
      />,
    );
    expect(selectedHeading()).toBe('best');
  });

  it('a tie on score selects the cheaper model', () => {
    const dear = priced('dear', 60, 0.02, true);
    const cheap = priced('cheap', 60, 0.01, true);
    const points = [dear, cheap];

    expect(defaultSelection(points)).toBe('cheap');

    render(
      <RangePanel
        points={points}
        turns={1_000}
        selectedId={null}
        jobs={emptyJobs}
        onSelect={vi.fn()}
        onUse={vi.fn()}
      />,
    );
    expect(selectedHeading()).toBe('cheap');
    expect(rowNames()).toEqual(['cheap', 'dear']);
  });

  it('says when the selected model is outside the limits', () => {
    const points = [
      priced('inside', 55, 0.02, true),
      priced('outside', 90, 0.001, false),
    ];
    render(
      <RangePanel
        points={points}
        turns={1_000}
        selectedId="outside"
        jobs={emptyJobs}
        onSelect={vi.fn()}
        onUse={vi.fn()}
      />,
    );

    expect(selectedHeading()).toBe('outside');
    expect(screen.getByText('outside, outside your limits')).toBeTruthy();
  });

  it('buttons report the job and show when it is taken', () => {
    const high = priced('high', 70, 0.02, true);
    const points = [high, priced('mid', 50, 0.015, true)];
    const onUse = vi.fn();
    const jobs: Record<JobKey, JobSlot | null> = {
      main: { modelId: 'high', route: 'nous' },
      fast: null,
      fallback: null,
    };
    render(
      <RangePanel
        points={points}
        turns={1_000}
        selectedId="high"
        jobs={jobs}
        onSelect={vi.fn()}
        onUse={onUse}
      />,
    );

    const main = screen.getByRole('button', { name: 'Main model' });
    const fast = screen.getByRole('button', { name: 'Use as fast' });
    const fallback = screen.getByRole('button', { name: 'Use as fallback' });
    expect(main.getAttribute('aria-pressed')).toBe('true');
    expect(fast.getAttribute('aria-pressed')).toBe('false');
    expect(fallback.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Use as main' })).toBeNull();

    fireEvent.click(fast);
    fireEvent.click(main);
    expect(onUse).toHaveBeenNthCalledWith(1, 'fast', high);
    expect(onUse).toHaveBeenNthCalledWith(2, 'main', high);
    expect(onUse).toHaveBeenCalledTimes(2);
  });

  it('says what to do when nothing fits', () => {
    const points = [
      priced('too-dear', 80, 5, false),
      priced('too-weak', 10, 0.001, false),
    ];
    render(
      <RangePanel
        points={points}
        turns={1_000}
        selectedId={null}
        jobs={emptyJobs}
        onSelect={vi.fn()}
        onUse={vi.fn()}
      />,
    );

    expect(
      screen.getByText('Nothing fits both limits. Lower the AA index line, or raise the budget.'),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { name: '0 models fit, highest AA index first' })).toBeTruthy();
    expect(document.querySelector('.range-panel table')).toBeNull();
  });
});