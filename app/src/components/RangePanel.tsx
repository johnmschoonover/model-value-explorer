import { formatIndex, formatMoney, formatTotal, formatTurns } from '../lib/format';
import { displayName, shortName } from '../lib/names';
import type { PricedModel } from '../lib/range';
import type { JobKey, JobSlot } from '../lib/types';

interface Props {
  points: PricedModel[];
  turns: number;
  selectedId: string | null;
  jobs: Record<JobKey, JobSlot | null>;
  onSelect(id: string): void;
  onUse(job: JobKey, point: PricedModel): void;
}

const JOBS: { key: JobKey; add: string; taken: string }[] = [
  { key: 'main', add: 'Use as main', taken: 'Main model' },
  { key: 'fast', add: 'Use as fast', taken: 'Fast model' },
  { key: 'fallback', add: 'Use as fallback', taken: 'Fallback model' },
];

function byScoreThenCost(a: PricedModel, b: PricedModel): number {
  // A missing score is never 0 and never ranks: it sorts below every scored model.
  const scoreA = a.model.aa_index ?? Number.NEGATIVE_INFINITY;
  const scoreB = b.model.aa_index ?? Number.NEGATIVE_INFINITY;
  if (scoreA !== scoreB) return scoreB - scoreA;
  return a.perTurn - b.perTurn;
}

function inRangeSorted(points: PricedModel[]): PricedModel[] {
  return points.filter((p) => p.inRange).sort(byScoreThenCost);
}

/** The in-range model with the highest score; a tie goes to the cheaper turn cost. */
export function defaultSelection(points: PricedModel[]): string | null {
  const fits = inRangeSorted(points);
  return fits.length === 0 ? null : fits[0].model.id;
}

export function RangePanel({ points, turns, selectedId, jobs, onSelect, onUse }: Props) {
  const fits = inRangeSorted(points);
  const fallbackId = defaultSelection(points);
  const selected =
    points.find((p) => p.model.id === selectedId) ??
    (fallbackId === null ? undefined : points.find((p) => p.model.id === fallbackId));
  const turnLabel = `${formatTurns(turns)} turns`;

  return (
    <div className="range-panel">
      {selected && (
        <>
          <h3>{shortName(selected.model)}</h3>
          <p className="mut">
            {selected.model.id}
            {selected.inRange ? '' : ', outside your limits'}
          </p>
          <dl className="facts">
            <div>
              <dt>AA index</dt>
              <dd>{formatIndex(selected.model.aa_index)}</dd>
            </div>
            <div>
              <dt>Per turn</dt>
              <dd>{formatMoney(selected.perTurn)}</dd>
            </div>
            <div>
              <dt>{turnLabel}</dt>
              <dd>{formatTotal(selected.total)}</dd>
            </div>
          </dl>
          <div className="row">
            {JOBS.map((job) => {
              const taken = jobs[job.key]?.modelId === selected.model.id;
              return (
                <button
                  key={job.key}
                  type="button"
                  aria-pressed={taken}
                  onClick={() => onUse(job.key, selected)}
                >
                  {taken ? job.taken : job.add}
                </button>
              );
            })}
          </div>
        </>
      )}
      <h4>
        {fits.length} {fits.length === 1 ? 'model fits' : 'models fit'}, highest AA index first
      </h4>
      {fits.length === 0 ? (
        <p className="mut">
          Nothing fits both limits. Lower the AA index line, or raise the budget.
        </p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Model</th>
              <th>AA index</th>
              <th>Per turn</th>
              <th>{turnLabel}</th>
            </tr>
          </thead>
          <tbody>
            {fits.map((p) => (
              <tr
                key={p.model.id}
                data-selected={selected?.model.id === p.model.id ? 'true' : undefined}
              >
                <td>
                  <button type="button" onClick={() => onSelect(p.model.id)}>
                    {displayName(p.model)}
                  </button>
                </td>
                <td>{formatIndex(p.model.aa_index)}</td>
                <td>{formatMoney(p.perTurn)}</td>
                <td>{formatTotal(p.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}