import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { ScatterChart, type ScatterSeries } from './components/ScatterChart';
import { models } from './lib/data';
import { PROVIDERS } from './lib/types';

const scoredCount = models.filter((m) => m.aa_index !== null).length;

function countText(): string {
  return document.querySelector('.table-count')?.textContent ?? '';
}

function dotRadius(provider: string, id: string): number {
  const dot = document.querySelector(`circle[data-provider="${provider}"][data-point-id="${id}"]`);
  return Number(dot?.getAttribute('r'));
}

function rows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('tbody tr[data-row-id]'));
}

function cellText(row: HTMLElement, col: string): string {
  return row.querySelector(`td[data-col="${col}"]`)?.textContent ?? '';
}

/** First row that actually has a price (some models are not offered on Nous). */
function firstPricedRow(): HTMLElement {
  const row = rows().find((r) => cellText(r, 'turnCost') !== '—');
  if (!row) throw new Error('no priced rows rendered');
  return row;
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
});

describe('App smoke', () => {
  it('renders the table with every scored model (≥ 30)', () => {
    render(<App />);
    expect(rows().length).toBe(scoredCount);
    expect(rows().length).toBeGreaterThanOrEqual(30);
    expect(screen.getByRole('heading', { name: 'Model Value Explorer' })).toBeTruthy();
    // scatter shows visible points for the selected provider (default: Nous)
    const dots = document.querySelectorAll('[data-series="nous"] circle').length;
    expect(dots).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-series]').length).toBe(1);
  });

  it('moving the budget slider changes the turns column', () => {
    render(<App />);
    const row = firstPricedRow();
    const before = cellText(row, 'turnsPerBudget');
    expect(before).not.toBe('—');

    // Single change event with the full value (controlled input).
    fireEvent.change(screen.getByLabelText('Budget (exact value)'), {
      target: { value: '100' },
    });

    const after = cellText(row, 'turnsPerBudget');
    expect(after).not.toBe(before);
    // 5× the budget ⇒ ~5× the turns
    const beforeNum = Number(before.replace(/[^0-9]/g, ''));
    const afterNum = Number(after.replace(/[^0-9]/g, ''));
    expect(afterNum).toBeGreaterThan(beforeNum);
  });

  it('toggling All changes the chart series count to the full provider list', async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(document.querySelectorAll('[data-series]').length).toBe(1);

    await user.click(screen.getByRole('radio', { name: 'All (overlay)' }));

    const series = Array.from(document.querySelectorAll('[data-series]')).map((g) =>
      g.getAttribute('data-series'),
    );
    expect(series).toEqual(PROVIDERS);
    // All mode adds the provider column and one row per (model, provider)
    expect(screen.getByRole('columnheader', { name: /Provider/i })).toBeTruthy();
    expect(rows().length).toBeGreaterThan(scoredCount);
  });

  it('pinning a model writes it to the URL and survives a reload', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<App />);
    const row = firstPricedRow();
    const rowId = row.dataset.rowId!;

    await user.click(row);

    // URL query carries the pin
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).get('pin')).toBe(rowId),
    );
    expect(document.querySelector(`[data-compare-id="${rowId}"]`)).toBeTruthy();
    expect(row.dataset.pinned).toBe('true');

    // Simulate reload: fresh mount reads the same location.search
    unmount();
    render(<App />);
    expect(document.querySelector(`[data-compare-id="${rowId}"]`)).toBeTruthy();
    const restored = rows().find((r) => r.dataset.rowId === rowId);
    expect(restored?.dataset.pinned).toBe('true');
    // …and the pinned model shows up in the comparison strip with every provider
    const card = document.querySelector(`[data-compare-id="${rowId}"]`)!;
    expect(card.textContent).toContain('Nous Portal');
    expect(card.textContent).toContain('OpenRouter');
    expect(card.textContent).toContain('Google AI Studio');
  });

  it('Copy link copies the current view even before the delayed URL write', () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<App />);
    fireEvent.change(screen.getByLabelText('Budget (exact value)'), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    Reflect.deleteProperty(window.navigator, 'clipboard');
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(new URL(writeText.mock.calls[0][0]).searchParams.get('budget')).toBe('123');
  });

  it('unmounting writes the waiting URL', () => {
    const { unmount } = render(<App />);
    fireEvent.change(screen.getByLabelText('Budget (exact value)'), { target: { value: '45' } });
    unmount();
    expect(new URLSearchParams(window.location.search).get('budget')).toBe('45');
  });

  it('count text: scored models in single mode, distinct models plus price rows in All mode', async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(countText()).toBe(`${rows().length} of ${scoredCount} scored models`);

    await user.click(screen.getByRole('radio', { name: 'All (overlay)' }));

    const match = /^(\d+) of (\d+) scored models · (\d+) prices$/.exec(countText());
    expect(match).not.toBeNull();
    const [, distinct, total, prices] = match!.map(Number);
    expect(total).toBe(scoredCount);
    expect(distinct).toBeLessThanOrEqual(scoredCount);
    expect(distinct).toBeLessThanOrEqual(prices);
    expect(prices).toBe(rows().length);
  });

  it('restores a shared link: budget, provider, floor and pins from the query', () => {
    window.history.replaceState(
      null,
      '',
      `/?prov=all&budget=100&floor=60&pin=${encodeURIComponent('acme/none')}`,
    );
    render(<App />);
    expect((screen.getByLabelText('Budget (exact value)') as HTMLInputElement).value).toBe('100');
    expect((screen.getByRole('radio', { name: 'All (overlay)' }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByRole('slider', { name: /capability floor/i }) as HTMLInputElement).value).toBe(
      '60',
    );
    // Unknown pin id is ignored gracefully; no crash, no compare card for it
    expect(document.querySelectorAll('.compare-card').length).toBe(0);
  });
});

describe('scatter overlap', () => {
  const shared = { id: 'm1', name: 'Model 1', aaIndex: 50, turnCost: 0.01 };
  const lone = { id: 'm2', name: 'Model 2', aaIndex: 60, turnCost: 0.02 };
  const series: ScatterSeries[] = [
    { provider: 'nous', points: [shared, lone], turnsByPoint: new Map() },
    { provider: 'google', points: [shared], turnsByPoint: new Map() },
  ];

  it('draws coincident dots as concentric rings with the earlier series larger', () => {
    render(<ScatterChart series={series} showPareto={false} pinnedIds={[]} onPin={() => {}} />);
    expect(dotRadius('nous', 'm1')).toBe(6);
    expect(dotRadius('google', 'm1')).toBe(4);
  });

  it('leaves a dot without a coincident twin at the base radius', () => {
    render(<ScatterChart series={series} showPareto={false} pinnedIds={[]} onPin={() => {}} />);
    expect(dotRadius('nous', 'm2')).toBe(4);
  });

  it('adds the ring offset on top of the pinned radius', () => {
    render(<ScatterChart series={series} showPareto={false} pinnedIds={['m1']} onPin={() => {}} />);
    expect(dotRadius('nous', 'm1')).toBe(8);
    expect(dotRadius('google', 'm1')).toBe(6);
  });
});