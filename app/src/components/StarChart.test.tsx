import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PricedModel } from '../lib/range';
import { costDomain, linearScale, logScale } from '../lib/scale';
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

  function slider(name: string) {
    const group = screen.getByRole('slider', { name });
    const svg = screen.getByRole('group', { name: 'AA index by total cost' });
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 30, 960, 600));
    return group;
  }

  function pointer(target: Element, type: string, options: PointerEventInit = {}) {
    fireEvent(target, Object.assign(new MouseEvent(type, { bubbles: true, ...options }), {
      pointerId: options.pointerId ?? 1, pointerType: options.pointerType ?? 'mouse',
    }));
  }

  it('selects a visible dot under a limit grab on a click or tap, but not a drag', () => {
    const onSelect = vi.fn();
    const onFloor = vi.fn();
    const { container } = render(<StarChart {...defaults} floor={50} onSelect={onSelect} onFloor={onFloor} />);
    const floor = slider('Minimum AA index');
    const grab = floor.querySelector('.star-chart-limit-grab')!;
    const point = dot(container, 'Mid');
    const center = { clientX: 20 + Number(point.getAttribute('cx')), clientY: 30 + Number(point.getAttribute('cy')) };
    for (const pointerType of ['mouse', 'touch']) {
      const press = { ...center, pointerType };
      pointer(grab, 'pointerdown', press);
      pointer(grab, 'pointermove', { ...press, clientY: press.clientY - 1 });
      pointer(grab, 'pointerup', press);
    }
    expect(onSelect.mock.calls).toEqual([['Mid'], ['Mid']]);
    expect(onFloor).not.toHaveBeenCalled();

    pointer(grab, 'pointerdown', center);
    pointer(floor, 'pointermove', { ...center, clientY: center.clientY - 40 });
    pointer(floor, 'pointerup', center);
    expect(onFloor.mock.calls).toEqual([[55]]);
    expect(onSelect).toHaveBeenCalledTimes(2);

    pointer(grab, 'pointerdown', { ...center, pointerType: 'touch' });
    pointer(grab, 'pointercancel', { ...center, pointerType: 'touch' });
    pointer(grab, 'pointerup', { ...center, pointerType: 'touch' });
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('selects a visible dot under the transparent padding of a limit handle', () => {
    const onSelect = vi.fn();
    const onFloor = vi.fn();
    const { container } = render(<StarChart {...defaults} floor={48} onSelect={onSelect} onFloor={onFloor} points={[
      priced('Low', 5, 28, false, false), priced('Right', 100, 50, false, false),
    ]} />);
    const floor = slider('Minimum AA index');
    const handle = floor.querySelector('.star-chart-limit-handle')!;
    const point = dot(container, 'Right');
    const press = {
      clientX: 20 + Number(point.getAttribute('cx')), clientY: 30 + Number(point.getAttribute('cy')), pointerType: 'touch',
    };
    pointer(handle, 'pointerdown', press);
    pointer(handle, 'pointerup', press);
    expect(onSelect.mock.calls).toEqual([['Right']]);
    expect(onFloor).not.toHaveBeenCalled();
  });

  it('dragging the budget line reports the value under the pointer', () => {
    const onBudget = vi.fn();
    render(<StarChart {...defaults} onBudget={onBudget} />);
    const budget = slider('Budget');
    const line = budget.querySelector('line')!;
    const cost = logScale(costDomain(points.map((p) => p.total)), [52, 938]);
    const moveTo = (value: number) => pointer(budget, 'pointermove', { clientX: 20 + cost.toPx(value) });
    pointer(line, 'pointerdown');
    moveTo(39.7);
    moveTo(6.234);
    pointer(budget, 'pointerup');
    moveTo(25);
    expect(onBudget.mock.calls).toEqual([[40], [6.2]]);
  });

  it('rounds both budget drag endpoints on a non-round cost domain', () => {
    const onBudget = vi.fn();
    const edgePoints = [priced('Cheap', 0.492, 45, true, false), priced('Expensive', 137.6, 65, false, false)];
    const props = { ...defaults, points: edgePoints, onBudget };
    const { rerender } = render(<StarChart {...props} />);
    const budget = slider('Budget');
    const line = budget.querySelector('.star-chart-limit-rule')!;
    pointer(budget.querySelector('.star-chart-limit-grab')!, 'pointerdown');
    pointer(budget, 'pointermove', { clientX: 0 });
    pointer(budget, 'pointermove', { clientX: 1_000 });
    pointer(budget, 'pointerup');
    expect(onBudget.mock.calls).toEqual([[0.35], [193]]);

    expect(budget.getAttribute('aria-valuemin')).toBe('0.35');
    expect(budget.getAttribute('aria-valuemax')).toBe('193');
    for (const [key, value, x] of [['Home', 0.35, '52'], ['End', 193, '938']] as const) {
      fireEvent.keyDown(budget, { key });
      expect(onBudget).toHaveBeenLastCalledWith(value);
      rerender(<StarChart {...props} budget={value} />);
      expect(budget.getAttribute('aria-valuenow')).toBe(String(value));
      expect(budget.getAttribute('aria-valuetext')).toBe(`$${value}`);
      expect(line.getAttribute('x1')).toBe(x);
    }
  });

  it('dragging the score line reports a whole number', () => {
    const onFloor = vi.fn();
    render(<StarChart {...defaults} onFloor={onFloor} />);
    const floor = slider('Minimum AA index');
    const score = linearScale([0, 70], [548, 34]);
    const moveTo = (value: number) => pointer(floor, 'pointermove', {
      pointerType: 'touch', clientY: 30 + score.toPx(value),
    });
    pointer(floor.querySelector('line')!, 'pointerdown', { pointerType: 'touch' });
    moveTo(33.7);
    expect(onFloor).not.toHaveBeenCalled();
    pointer(floor.querySelector('.star-chart-limit-handle')!, 'pointerdown', { pointerType: 'touch' });
    moveTo(33.7);
    pointer(floor, 'pointermove', { pointerType: 'touch', clientY: 0 });
    pointer(floor, 'pointermove', { pointerType: 'touch', clientY: 700 });
    expect(onFloor.mock.calls).toEqual([[34], [70], [0]]);
  });

  it('moving the pointer without pressing changes nothing', () => {
    const onBudget = vi.fn();
    const onFloor = vi.fn();
    render(<StarChart {...defaults} onBudget={onBudget} onFloor={onFloor} />);
    pointer(slider('Budget'), 'pointermove', { clientX: 450 });
    pointer(slider('Minimum AA index'), 'pointermove', { clientY: 350 });
    expect(onBudget).not.toHaveBeenCalled();
    expect(onFloor).not.toHaveBeenCalled();
  });

  it('a cancelled drag stops following the pointer', () => {
    const onBudget = vi.fn();
    render(<StarChart {...defaults} onBudget={onBudget} />);
    const budget = slider('Budget');
    const capture = vi.fn();
    Object.assign(budget, { setPointerCapture: capture });
    pointer(budget.querySelector('line')!, 'pointerdown', { pointerId: 7 });
    pointer(budget, 'pointermove', { pointerId: 2, clientX: 450 });
    pointer(budget, 'pointermove', { pointerId: 7, clientX: 450 });
    pointer(budget, 'pointercancel', { pointerId: 7 });
    pointer(budget, 'pointermove', { pointerId: 7, clientX: 540 });
    expect(capture.mock.calls).toEqual([[7]]);
    expect(onBudget).toHaveBeenCalledTimes(1);
  });

  it('arrow keys always change the budget, at $1, $9.9, $10 and $100', () => {
    const onBudget = vi.fn();
    const wide = [priced('Cheap', 0.1, 45, true, false), priced('Expensive', 200, 65, false, false)];
    const { rerender } = render(<StarChart {...defaults} points={wide} onBudget={onBudget} />);
    const budget = slider('Budget');
    budget.focus();
    for (const [current, up, down] of [[1, 1.1, 0.94], [9.9, 10, 9.3], [10, 11, 9.4], [100, 106, 94]]) {
      rerender(<StarChart {...defaults} points={wide} budget={current} onBudget={onBudget} />);
      expect(document.activeElement).toBe(budget);
      expect(budget.getAttribute('aria-valuenow')).toBe(String(current));
      expect(budget.getAttribute('aria-valuetext')).toBe(`$${current}`);
      fireEvent.keyDown(budget, { key: 'ArrowRight' });
      expect(onBudget).toHaveBeenLastCalledWith(up);
      fireEvent.keyDown(budget, { key: 'ArrowDown' });
      expect(onBudget).toHaveBeenLastCalledWith(down);
    }
    expect(onBudget).toHaveBeenCalledTimes(8);
  });

  it('Home and End go to the ends of each axis', () => {
    const onBudget = vi.fn();
    const onFloor = vi.fn();
    render(<StarChart {...defaults} onBudget={onBudget} onFloor={onFloor} />);
    const budget = slider('Budget');
    const floor = slider('Minimum AA index');
    const [low, high] = costDomain(points.map((p) => p.total));
    expect(budget.getAttribute('aria-valuemin')).toBe(String(low));
    expect(budget.getAttribute('aria-valuemax')).toBe(String(high));
    expect(floor.getAttribute('aria-valuemin')).toBe('0');
    expect(floor.getAttribute('aria-valuemax')).toBe('70');
    for (const key of ['Home', 'End']) {
      fireEvent.keyDown(budget, { key });
      fireEvent.keyDown(floor, { key });
    }
    fireEvent.keyDown(floor, { key: 'ArrowUp' });
    fireEvent.keyDown(floor, { key: 'ArrowLeft' });
    expect(onBudget.mock.calls).toEqual([[low], [high]]);
    expect(onFloor.mock.calls).toEqual([[0], [70], [46], [44]]);
  });

  it('points are not tab stops', () => {
    const { container } = render(<StarChart {...defaults} />);
    const tabStops = [...container.querySelectorAll<SVGElement>('svg [tabindex]')]
      .filter((element) => element.tabIndex >= 0);
    expect(tabStops).toHaveLength(2);
    expect(tabStops.every((element) => element.getAttribute('role') === 'slider')).toBe(true);
  });

  it('a touch scrolls the page unless it starts on a limit handle', () => {
    const { container } = render(<StarChart {...defaults} />);
    const touch = (selector: string) => {
      const event = new Event('touchstart', { bubbles: true, cancelable: true });
      container.querySelector(selector)!.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(touch('[data-limit="score"] .star-chart-limit-handle')).toBe(true);
    expect(touch('[data-limit="budget"] .star-chart-limit-handle')).toBe(true);
    expect(touch('[data-limit="score"] .star-chart-limit-grab')).toBe(false);
    expect(touch('svg')).toBe(false);
  });
});
