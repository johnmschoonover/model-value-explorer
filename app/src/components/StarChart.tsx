import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { formatIndex, formatMoney, formatTotal, formatTurns } from '../lib/format';
import { shortName } from '../lib/names';
import type { PricedModel } from '../lib/range';
import { costDomain, costTicks, linearScale, logScale, placeLabels, scoreMax } from '../lib/scale';
import './starChart.css';

interface Props {
  points: PricedModel[];
  budget: number;
  floor: number;
  turns: number;
  selectedId: string | null;
  onBudget(value: number): void;
  onFloor(value: number): void;
  onSelect(id: string): void;
}

const budgetFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 20 });
const handleHeight = 44;
const labelHeight = 24;
const budgetLabelTop = 4;
const dragThreshold = 4;

type LimitGesture = {
  limit: 'budget' | 'score';
  pointerId: number;
  canDrag: boolean;
  pendingPoint: { id: string; x: number; y: number } | null;
};

function roundBudget(value: number): number {
  return value >= 10 ? Math.round(value) : Number(value.toPrecision(2));
}

function stepBudget(value: number, direction: number): number {
  const next = roundBudget(value * (direction > 0 ? 1.06 : 1 / 1.06));
  if (next !== value) return next;
  const step = value >= 10 ? 1 : 10 ** (Math.floor(Math.log10(value)) - 1);
  return roundBudget(value + direction * step);
}

export function StarChart({ points, budget, floor, turns, selectedId, onBudget, onFloor, onSelect }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const gesture = useRef<LimitGesture | null>(null);
  const budgetGrabClip = useId();
  const [{ width, height }, setSize] = useState({ width: 960, height: 600 });
  // Chromium ignores touch-action on shapes inside an SVG, and React's touchstart listener is passive.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const keepPageStill = (event: TouchEvent) => {
      if (event.target instanceof Element && event.target.closest('.star-chart-limit-handle')) event.preventDefault();
    };
    el.addEventListener('touchstart', keepPageStill, { passive: false });
    return () => el.removeEventListener('touchstart', keepPageStill);
  }, []);
  useEffect(() => {
    if (!frame.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setSize({ width, height });
    });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  const left = width < 640 ? 34 : 52;
  const right = Math.max(left + 1, width - 22);
  const top = 34;
  const bottom = Math.max(top + 1, height - 52);
  const maxScore = scoreMax(points.flatMap(({ model }) => model.aa_index === null ? [] : [model.aa_index]));
  const [minCost, maxCost] = costDomain(points.map((p) => p.total));
  const cost = logScale([roundBudget(minCost), roundBudget(maxCost)], [left, right]);
  const score = linearScale([0, maxScore], [bottom, top]);
  const drawn = points.flatMap((p) => {
    if (p.model.aa_index === null) return [];
    return [{
      ...p, id: p.model.id, text: shortName(p.model), score: p.model.aa_index,
      x: cost.toPx(p.total), y: score.toPx(p.model.aa_index), r: p.onFrontier ? 7 : 5,
      selected: p.model.id === selectedId,
    }];
  });
  const frontier = drawn.filter((p) => p.onFrontier).sort((a, b) => a.total - b.total);
  const budgetX = cost.toPx(budget);
  const floorY = score.toPx(floor);
  const budgetText = `$${budgetFormat.format(budget)}`;
  const floorText = budgetFormat.format(floor);
  const turnText = formatTurns(turns);
  const budgetLabel = `Budget ${budgetText}`;
  const scoreLabel = `AA ${floorText}+`;
  const floorWidth = Math.max(64, scoreLabel.length * 8 + 16);
  const floorLeft = right - floorWidth;
  const floorLabelTop = floorY - labelHeight / 2;
  const budgetWidth = Math.min(right - left, Math.max(108, budgetLabel.length * 8 + 16));
  const budgetRight = floorY - handleHeight / 2 < handleHeight && floorLeft - budgetWidth >= left
    ? floorLeft
    : right;
  const budgetLeft = Math.max(left, Math.min(budgetRight - budgetWidth, budgetX - budgetWidth / 2));
  const labels = placeLabels(
    drawn.filter((p) => width >= 640 || p.selected || p.onFrontier).map((p) => ({
      ...p, r: p.selected ? 13 : p.r, charWidth: p.onFrontier ? 8.4 : 7.2,
      priority: p.selected ? 3 : p.onFrontier ? 2 : p.inRange ? 1 : 0,
    })),
    { x0: left, y0: top - 8, x1: right + 12, y1: bottom },
    [
      { x0: budgetX - 4, y0: top - 8, x1: budgetX + 4, y1: bottom },
      { x0: left, y0: floorY - 4, x1: right, y1: floorY + 4 },
      { x0: budgetLeft, y0: budgetLabelTop, x1: budgetLeft + budgetWidth, y1: budgetLabelTop + labelHeight },
      { x0: floorLeft, y0: floorLabelTop, x1: right, y1: floorLabelTop + labelHeight },
      ...drawn.filter((p) => width < 640 && !p.selected && !p.onFrontier).map(({ x, y, r }) => ({
        x0: x - r, y0: y - r, x1: x + r, y1: y + r,
      })),
    ],
  );
  const byId = new Map(drawn.map((p) => [p.id, p]));
  const inRange = drawn.filter((p) => p.inRange).length;

  function visiblePointAt(x: number, y: number) {
    let id: string | undefined;
    let nearest = Infinity;
    for (const dot of drawn) {
      const distance = Math.hypot(x - dot.x, y - dot.y);
      if (distance <= dot.r && distance <= nearest) {
        id = dot.id;
        nearest = distance;
      }
    }
    return id;
  }

  function slider(limit: 'budget' | 'score') {
    const isBudget = limit === 'budget';
    const scale = isBudget ? cost : score;
    const value = isBudget ? budget : floor;
    const onChange = isBudget ? onBudget : onFloor;
    const [min, max] = scale.domain;
    const clamp = (next: number) => Math.max(min, Math.min(max, next));
    const active = (event: PointerEvent<SVGGElement>) => {
      const current = gesture.current;
      return current?.limit === limit && current.pointerId === event.pointerId ? current : null;
    };
    const endGesture = (event: PointerEvent<SVGGElement>) => {
      if (active(event)) gesture.current = null;
    };
    const withinClickDistance = (event: PointerEvent<SVGGElement>, point: { x: number; y: number }) =>
      Math.hypot(event.clientX - point.x, event.clientY - point.y) < dragThreshold;
    return {
      role: 'slider',
      tabIndex: 0,
      'aria-label': isBudget ? 'Budget' : 'Minimum AA index',
      'aria-orientation': isBudget ? 'horizontal' as const : 'vertical' as const,
      'aria-valuemin': min,
      'aria-valuemax': max,
      'aria-valuenow': clamp(value),
      'aria-valuetext': isBudget ? budgetText : floorText,
      onPointerDown(event: PointerEvent<SVGGElement>) {
        if (event.button !== 0 || gesture.current) return;
        const target = event.target instanceof Element ? event.target : null;
        const handle = target?.closest('.star-chart-limit-handle');
        const canDrag = event.pointerType !== 'touch' || Boolean(handle);
        const rect = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
        const x = event.clientX;
        const y = event.clientY;
        const localY = y - (rect?.top ?? 0);
        const labelTop = isBudget ? budgetLabelTop : floorLabelTop;
        const overLabel = handle && localY >= labelTop && localY <= labelTop + labelHeight;
        const id = rect && !overLabel ? visiblePointAt(x - rect.left, localY) : undefined;
        if (!canDrag && !id) return;
        gesture.current = { limit, pointerId: event.pointerId, canDrag, pendingPoint: id ? { id, x, y } : null };
        if (!canDrag) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        if (typeof event.currentTarget.setPointerCapture === 'function') {
          event.currentTarget.setPointerCapture(event.pointerId);
        }
      },
      onPointerMove(event: PointerEvent<SVGGElement>) {
        const current = active(event);
        if (!current) return;
        if (current.pendingPoint) {
          if (withinClickDistance(event, current.pendingPoint)) return;
          current.pendingPoint = null;
        }
        if (!current.canDrag) return;
        const svg = event.currentTarget.ownerSVGElement;
        if (!svg) return;
        const rect = svg.getBoundingClientRect();
        const pixels = isBudget ? event.clientX - rect.left : event.clientY - rect.top;
        const next = scale.toValue(pixels);
        onChange(clamp(isBudget ? roundBudget(next) : Math.round(next)));
      },
      onPointerUp(event: PointerEvent<SVGGElement>) {
        const current = active(event);
        if (!current) return;
        gesture.current = null;
        if (current.pendingPoint && withinClickDistance(event, current.pendingPoint)) onSelect(current.pendingPoint.id);
      },
      onPointerCancel: endGesture,
      onLostPointerCapture: endGesture,
      onKeyDown(event: KeyboardEvent<SVGGElement>) {
        let next: number;
        switch (event.key) {
          case 'Home': next = min; break;
          case 'End': next = max; break;
          case 'ArrowUp':
          case 'ArrowRight': next = isBudget ? stepBudget(clamp(value), 1) : Math.round(clamp(value)) + 1; break;
          case 'ArrowDown':
          case 'ArrowLeft': next = isBudget ? stepBudget(clamp(value), -1) : Math.round(clamp(value)) - 1; break;
          default: return;
        }
        event.preventDefault();
        onChange(clamp(next));
      },
    };
  }

  return (
    <section className="star-chart">
      <h2>AA index by total cost</h2>
      <p role="status">
        {`${inRange} of ${drawn.length} models score ${floorText} or higher and run ${turnText} turns for ${budgetText} or less. Drag either red line.`}
      </p>
      <div className="star-chart-frame" ref={frame}>
        <svg width={width} height={height} role="group" aria-label="AA index by total cost">
          <defs>
            <clipPath id={budgetGrabClip}>
              <path clipRule="evenodd" d={`M0 0H${width}V${height}H0Z M${floorLeft} ${floorY - handleHeight / 2}h${floorWidth}v${handleHeight}h${-floorWidth}Z`} />
            </clipPath>
          </defs>
          <g aria-hidden="true">
            {costTicks(cost, 62).map((value) => {
              const x = cost.toPx(value);
              return (
                <g key={value}>
                  <line className="star-chart-grid" x1={x} x2={x} y1={top} y2={bottom} />
                  <text className="star-chart-tick" x={x} y={bottom + 20} textAnchor="middle">{formatMoney(value)}</text>
                </g>
              );
            })}
            {Array.from({ length: maxScore / 10 + 1 }, (_, index) => {
              const value = index * 10;
              const y = score.toPx(value);
              return (
                <g key={value}>
                  <line className="star-chart-grid" x1={left} x2={right} y1={y} y2={y} />
                  <text className="star-chart-tick" x={left - 9} y={y + 4} textAnchor="end">{value}</text>
                </g>
              );
            })}
            <text className="star-chart-tick" x={(left + right) / 2} y={bottom + 40} textAnchor="middle">
              Cost of {turnText} turns, log scale
            </text>
            <g className="star-chart-veil">
              <rect x={budgetX} y={top} width={right - budgetX} height={bottom - top} />
              <rect x={left} y={floorY} width={budgetX - left} height={bottom - floorY} />
            </g>
            {frontier.length >= 2 && (
              <path data-frontier-line="" className="star-chart-frontier" d={frontier.map(({ x, y }, index) => (
                `${index === 0 ? 'M' : 'L'}${x} ${y}`
              )).join(' ')} />
            )}
          </g>
          {drawn.map((p) => (
            <g
              key={p.id}
              className="star-chart-point"
              data-point-id={p.id}
              data-in-range={p.inRange}
              data-frontier={p.onFrontier}
              role="button"
              tabIndex={-1}
              aria-pressed={p.selected}
              aria-label={`${p.text}, AA index ${formatIndex(p.score)}, ${formatTotal(p.total)} for ${turnText} turns, ${p.inRange ? 'in range' : 'outside your limits'}`}
              onClick={(event) => {
                const svg = event.currentTarget.ownerSVGElement;
                if (event.detail === 0 || !svg) {
                  onSelect(p.id);
                  return;
                }
                const { left, top } = svg.getBoundingClientRect();
                onSelect(visiblePointAt(event.clientX - left, event.clientY - top) ?? p.id);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelect(p.id);
                }
              }}
            >
              <circle className="star-chart-hit" cx={p.x} cy={p.y} r={13} fill="none" pointerEvents="all" />
              <circle className="star-chart-dot" cx={p.x} cy={p.y} r={p.r} opacity={p.inRange ? 1 : 0.24} />
              {p.selected && <circle className="star-chart-ring" cx={p.x} cy={p.y} r={13} />}
            </g>
          ))}
          <g aria-hidden="true" pointerEvents="none">
            {labels.map(({ id, x, y, anchor }) => {
              const p = byId.get(id);
              return p && (
                <text
                  key={id}
                  className={p.onFrontier ? 'star-chart-name star-chart-name-frontier' : 'star-chart-name'}
                  opacity={p.inRange || p.selected ? 1 : 0.45}
                  x={x}
                  y={y}
                  textAnchor={anchor}
                >
                  {p.text}
                </text>
              );
            })}
          </g>
          <g className="star-chart-limit" data-limit="score" {...slider('score')}>
            <line className="star-chart-limit-rule" x1={left} x2={right} y1={floorY} y2={floorY} />
            <line className="star-chart-limit-grab" x1={left} x2={right} y1={floorY} y2={floorY} />
            <rect className="star-chart-limit-label" x={floorLeft} y={floorLabelTop} width={floorWidth} height={labelHeight} rx={6} />
            <text x={right - floorWidth / 2} y={floorY + 5} textAnchor="middle">{scoreLabel}</text>
            <rect className="star-chart-limit-handle" x={floorLeft} y={floorY - handleHeight / 2} width={floorWidth} height={handleHeight} />
          </g>
          <g className="star-chart-limit" data-limit="budget" {...slider('budget')}>
            <line className="star-chart-limit-rule" x1={budgetX} x2={budgetX} y1={top - 10} y2={bottom} />
            <line className="star-chart-limit-grab" x1={budgetX} x2={budgetX} y1={top - 10} y2={bottom} clipPath={`url(#${budgetGrabClip})`} />
            <rect className="star-chart-limit-label" x={budgetLeft} y={budgetLabelTop} width={budgetWidth} height={labelHeight} rx={6} />
            <text x={budgetLeft + budgetWidth / 2} y={21} textAnchor="middle">{budgetLabel}</text>
            <rect className="star-chart-limit-handle" x={budgetLeft} y={0} width={budgetWidth} height={handleHeight} />
          </g>
        </svg>
      </div>
    </section>
  );
}
