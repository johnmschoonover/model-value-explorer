import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PricedModel } from '../lib/range';
import { StarChart } from './StarChart';

function priced(id: string, total: number, score: number, inRange: boolean, onFrontier: boolean): PricedModel {
  return {
    model: {
      id, name: `Provider: ${id}`, aa_index: score, context_window: null,
      modalities: null, provider_pricing: null,
    },
    provider: 'nous', perTurn: total / 1_000, total, inRange, onFrontier,
  };
}

const points = [
  priced('High', 30, 64, true, true),
  priced('Costly', 80, 67, false, false),
  priced('Low', 5, 28, false, false),
  priced('Mid', 20, 50, true, false),
  priced('Value', 10, 55, true, true),
];
const defaults = {
  points, budget: 40, floor: 45, turns: 1_000, selectedId: null,
  onBudget: vi.fn(), onFloor: vi.fn(), onSelect: vi.fn(),
};

function dot(container: HTMLElement, id: string) {
  const circle = container.querySelector(`[data-point-id="${id}"] .star-chart-dot`);
  if (!circle) throw new Error(`Missing dot: ${id}`);
  return circle;
}

function position(container: HTMLElement, id: string) {
  const circle = dot(container, id);
  return `${circle.getAttribute('cx')} ${circle.getAttribute('cy')}`;
}

afterEach(cleanup);

describe('StarChart', () => {
  it('draws every point and marks those outside the limits', () => {
    const { container } = render(<StarChart {...defaults} selectedId="Costly" />);
    const groups = Array.from(container.querySelectorAll('[data-point-id]'));
    expect(groups.map((group) => [
      group.getAttribute('data-point-id'), group.getAttribute('data-in-range'), group.getAttribute('data-frontier'),
    ])).toEqual(points.map((p) => [p.model.id, String(p.inRange), String(p.onFrontier)]));
    expect(dot(container, 'High').getAttribute('r')).toBe('7');
    expect(dot(container, 'Costly').getAttribute('r')).toBe('5');
    expect(dot(container, 'Costly').getAttribute('opacity')).toBe('0.24');
    const selected = groups[1];
    const hit = selected.querySelector('.star-chart-hit');
    expect(hit?.getAttribute('r')).toBe('13');
    expect(hit?.getAttribute('fill')).toBe('none');
    expect(selected.querySelector('.star-chart-ring')?.getAttribute('r')).toBe('13');
  });

  it('the Pareto line has one step per frontier model, in cost order', () => {
    const { container } = render(<StarChart {...defaults} />);
    const paths = container.querySelectorAll('[data-frontier-line]');
    expect(paths).toHaveLength(1);
    expect(paths[0].getAttribute('d')).toBe(`M${position(container, 'Value')} L${position(container, 'High')}`);
  });

  it('draws no Pareto line for fewer than two models', () => {
    const { container, rerender } = render(<StarChart {...defaults} points={[points[0], points[1]]} />);
    expect(container.querySelector('[data-frontier-line]')).toBeNull();
    rerender(<StarChart {...defaults} points={[]} />);
    expect(container.querySelector('[data-frontier-line]')).toBeNull();
  });

  it('keeps the axis still when the limits change', () => {
    const { container, rerender } = render(<StarChart {...defaults} />);
    const original = position(container, 'Costly');
    rerender(<StarChart {...defaults} budget={100} floor={65} points={points.map((p) => ({
      ...p, inRange: p.model.id === 'Costly', onFrontier: p.model.id === 'Costly',
    }))} />);
    expect(position(container, 'Costly')).toBe(original);
  });

  it('pins a budget beyond the axis to the edge and shows the real amount', () => {
    const { container, rerender } = render(<StarChart {...defaults} budget={1_234.56} />);
    const budgetX = () => container.querySelector('[data-limit="budget"] line')?.getAttribute('x1');
    const scoreLine = container.querySelector('[data-limit="score"] line');
    expect(budgetX()).toBe(scoreLine?.getAttribute('x2'));
    expect(screen.getByText('Budget $1,234.56')).toBeTruthy();
    rerender(<StarChart {...defaults} budget={1} />);
    expect(budgetX()).toBe(scoreLine?.getAttribute('x1'));
    expect(screen.getByText('Budget $1')).toBeTruthy();
  });

  it('says so when nothing fits', () => {
    const { container } = render(<StarChart {...defaults} budget={1} points={points.map((p) => ({
      ...p, inRange: false, onFrontier: false,
    }))} />);
    expect(screen.getByRole('status').textContent).toBe(
      '0 of 5 models score 45 or higher and run 1,000 turns for $1 or less. Drag either red line.',
    );
    expect(container.querySelectorAll('[data-point-id][data-in-range="false"]')).toHaveLength(points.length);
  });

  it('clicking a point selects it, including one outside the limits', () => {
    const onSelect = vi.fn();
    render(<StarChart {...defaults} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: /High.*in range/ }));
    fireEvent.click(screen.getByRole('button', { name: /Costly.*outside your limits/ }));
    expect(onSelect.mock.calls).toEqual([['High'], ['Costly']]);
  });

  it('selects the visible dot before an overlapping invisible hit circle', () => {
    const onSelect = vi.fn();
    const { container } = render(<StarChart {...defaults} onSelect={onSelect} points={[
      priced('First', 40, 51, true, true),
      priced('Neighbor', 40, 49.5, false, false),
    ]} />);
    const first = dot(container, 'First');
    const neighbor = dot(container, 'Neighbor');
    const x = Number(first.getAttribute('cx'));
    const y = Number(first.getAttribute('cy'));
    const neighborY = Number(neighbor.getAttribute('cy'));
    const hit = (id: string) => container.querySelector(`[data-point-id="${id}"] .star-chart-hit`)!;
    expect(neighborY - y).toBeGreaterThan(7 + 5 - 1);
    expect(neighborY - y).toBeLessThan(13);

    const svg = screen.getByRole('group', { name: 'AA index by total cost' });
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 30, 960, 600));
    // jsdom does not hit-test SVG: the later circle receives the overlapping click.
    fireEvent.click(hit('Neighbor'), { detail: 1, clientX: x + 20, clientY: y + 30 });
    fireEvent.click(hit('Neighbor'), { detail: 1, clientX: x + 20, clientY: neighborY + 30 });
    fireEvent.click(hit('Neighbor'), { detail: 1, clientX: x + 20, clientY: neighborY + 42 });
    expect(onSelect.mock.calls).toEqual([['First'], ['Neighbor'], ['Neighbor']]);
  });
});
