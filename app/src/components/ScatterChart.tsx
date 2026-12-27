import { useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react';
import { paretoFrontier, type FrontierPoint } from '../lib/pareto';
import { formatIndex, formatMoney, formatTurns } from '../lib/format';
import { laterTwinCounts } from '../lib/overlap';
import { PROVIDER_LABELS, type ProviderKey } from '../lib/types';

/**
 * A provider's palette token is named for its key (--nous, --google, …). Setting --pc on a
 * container lets dots/pareto/swatches share one colour rule; a new provider needs a token in
 * styles.css and nothing here.
 */
const providerColor = (p: ProviderKey): CSSProperties =>
  ({ '--pc': `var(--${p})` }) as CSSProperties;

export interface ScatterSeries {
  provider: ProviderKey;
  points: FrontierPoint[];
  /** turns-per-budget for the tooltip, keyed by point id */
  turnsByPoint: Map<string, number | null>;
}

interface Props {
  series: ScatterSeries[];
  showPareto: boolean;
  pinnedIds: string[];
  onPin: (id: string) => void;
  /** panel title when rendered side-by-side; omit for a single overlay chart */
  title?: string;
}

interface TooltipState {
  x: number;
  y: number;
  point: FrontierPoint;
  provider: ProviderKey;
  turns: number | null;
}

const W = 720;
const H = 440;
const PAD = { top: 18, right: 18, bottom: 46, left: 58 };
const IW = W - PAD.left - PAD.right;
const IH = H - PAD.top - PAD.bottom;

/** Log-scale x domain padded so no point sits on the edge. */
function logDomain(costs: number[]): [number, number] {
  if (costs.length === 0) return [0.001, 1];
  let min = Infinity;
  let max = -Infinity;
  for (const c of costs) {
    if (c < min) min = c;
    if (c > max) max = c;
  }
  if (!(min > 0)) min = 1e-6;
  if (max === min) return [min / 4, max * 4];
  return [min / 2.5, max * 2.5];
}

function xScale(cost: number, d: [number, number]): number {
  const lmin = Math.log10(d[0]);
  const lmax = Math.log10(d[1]);
  const t = (Math.log10(Math.max(cost, d[0] / 10)) - lmin) / (lmax - lmin);
  return PAD.left + t * IW;
}

function yScale(index: number): number {
  return PAD.top + (1 - index / 100) * IH;
}

function logTicks(d: [number, number]): number[] {
  const lo = Math.ceil(Math.log10(d[0]));
  const hi = Math.floor(Math.log10(d[1]));
  const ticks: number[] = [];
  for (let e = lo; e <= hi; e++) ticks.push(10 ** e);
  if (ticks.length === 0) ticks.push(d[0], d[1]);
  return ticks;
}

const Y_TICKS = [0, 20, 40, 60, 80, 100];

export function ScatterChart({ series, showPareto, pinnedIds, onPin, title }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  const allCosts = useMemo(
    () => series.flatMap((s) => s.points.map((p) => p.turnCost)),
    [series],
  );
  const domain = useMemo(() => logDomain(allCosts), [allCosts]);
  const xTicks = useMemo(() => logTicks(domain), [domain]);

  const hasPoints = allCosts.length > 0;

  const twinCounts = useMemo(
    () => laterTwinCounts(series.map((s) => s.points)),
    [series],
  );

  function showTip(e: ReactMouseEvent, point: FrontierPoint, provider: ProviderKey, turns: number | null) {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setTooltip({
      x: Math.min(e.clientX - rect.left + 12, Math.max(rect.width - 200, 8)),
      y: Math.max(e.clientY - rect.top - 10, 4),
      point,
      provider,
      turns,
    });
  }

  return (
    <figure className="scatter" ref={containerRef}>
      {title && <figcaption className="scatter-title">{title}</figcaption>}
      <div className="scatter-canvas">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={
            title
              ? `${title}: scatter of AA index versus cost per turn (log scale)`
              : 'Scatter of AA index versus cost per turn (log scale), one series per provider'
          }
        >
          {/* horizontal gridlines + y axis */}
          {Y_TICKS.map((t) => (
            <g key={`y${t}`}>
              <line x1={PAD.left} x2={W - PAD.right} y1={yScale(t)} y2={yScale(t)} className="grid" />
              <text x={PAD.left - 8} y={yScale(t) + 4} textAnchor="end" className="tick">
                {t}
              </text>
            </g>
          ))}
          {/* vertical gridlines + x axis ticks (log) */}
          {xTicks.map((t) => (
            <g key={`x${t}`}>
              <line
                x1={xScale(t, domain)}
                x2={xScale(t, domain)}
                y1={PAD.top}
                y2={H - PAD.bottom}
                className="grid grid-v"
              />
              <text x={xScale(t, domain)} y={H - PAD.bottom + 18} textAnchor="middle" className="tick">
                {formatMoney(t)}
              </text>
            </g>
          ))}
          <text x={PAD.left + IW / 2} y={H - 8} textAnchor="middle" className="axis-label">
            $ per turn (log scale)
          </text>
          <text
            x={14}
            y={PAD.top + IH / 2}
            textAnchor="middle"
            className="axis-label"
            transform={`rotate(-90 14 ${PAD.top + IH / 2})`}
          >
            AA index
          </text>

          {!hasPoints && (
            <text x={W / 2} y={H / 2} textAnchor="middle" className="tick">
              No priced models match the current filters
            </text>
          )}

          {series.map((s, si) => {
            const frontier = showPareto ? paretoFrontier(s.points) : [];
            return (
              <g key={s.provider} data-series={s.provider} style={providerColor(s.provider)}>
                {showPareto && frontier.length >= 2 && (
                  <polyline
                    className="pareto"
                    data-pareto={s.provider}
                    points={frontier
                      .map(
                        (p) =>
                          `${xScale(p.turnCost, domain).toFixed(1)},${yScale(p.aaIndex).toFixed(1)}`,
                      )
                      .join(' ')}
                  />
                )}
                {s.points.map((p, pi) => {
                  const pinned = pinnedIds.includes(p.id);
                  return (
                    <circle
                      key={p.id}
                      cx={xScale(p.turnCost, domain)}
                      cy={yScale(p.aaIndex)}
                      r={(pinned ? 6 : 4) + 2 * twinCounts[si][pi]}
                      className={`dot${pinned ? ' dot-pinned' : ''}`}
                      data-point-id={p.id}
                      data-provider={s.provider}
                      onMouseEnter={(e) => showTip(e, p, s.provider, s.turnsByPoint.get(p.id) ?? null)}
                      onMouseMove={(e) => showTip(e, p, s.provider, s.turnsByPoint.get(p.id) ?? null)}
                      onMouseLeave={() => setTooltip(null)}
                      onClick={() => onPin(p.id)}
                    >
                      <title>{`${p.name} — AA ${p.aaIndex}, ${formatMoney(p.turnCost)}/turn`}</title>
                    </circle>
                  );
                })}
              </g>
            );
          })}
        </svg>
        {tooltip && (
          <div className="tooltip" style={{ left: tooltip.x, top: tooltip.y }} role="status">
            <strong>{tooltip.point.name}</strong>
            <div>{PROVIDER_LABELS[tooltip.provider]}</div>
            <div>AA index: {formatIndex(tooltip.point.aaIndex)}</div>
            <div>{formatMoney(tooltip.point.turnCost)} / turn</div>
            <div>
              Turns per budget: {formatTurns(tooltip.turns)}
            </div>
            <div className="tooltip-hint">
              Click to {pinnedIds.includes(tooltip.point.id) ? 'unpin' : 'pin'}
            </div>
          </div>
        )}
      </div>
      <div className="legend">
        {series.map((s) => (
          <span key={s.provider} className="legend-item">
            <span className="swatch" style={providerColor(s.provider)} />
            {PROVIDER_LABELS[s.provider]}
          </span>
        ))}
        {showPareto && (
          <span className="legend-item">
            <span className="swatch swatch-line" />
            Pareto frontier
          </span>
        )}
      </div>
    </figure>
  );
}