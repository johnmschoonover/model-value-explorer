import {
  formatContext,
  formatIndex,
  formatMoney,
  formatPoints,
  formatPrice,
  formatTurns,
} from '../lib/format';
import { displayName } from '../lib/names';
import type { ModelRow } from '../lib/rows';
import { PROVIDER_LABELS, type ProviderMode } from '../lib/types';
import type { SortDir, SortKey } from '../lib/urlState';

interface Props {
  rows: ModelRow[];
  providerMode: ProviderMode;
  search: string;
  onSearch: (v: string) => void;
  floor: number;
  onFloor: (v: number) => void;
  sortKey: SortKey;
  sortDir: SortDir;
  onSort: (key: SortKey) => void;
  pinnedIds: string[];
  onTogglePin: (id: string) => void;
  totalScored: number;
}

interface Column {
  key: SortKey;
  label: string;
  numeric: boolean;
}

const COLUMNS: Column[] = [
  { key: 'name', label: 'Model', numeric: false },
  { key: 'aaIndex', label: 'AA index', numeric: true },
  { key: 'priceIn', label: 'In $/1M', numeric: true },
  { key: 'priceOut', label: 'Out $/1M', numeric: true },
  { key: 'turnCost', label: '$/turn', numeric: true },
  { key: 'turnsPerBudget', label: 'Turns / budget', numeric: true },
  { key: 'pointsPerDollar', label: 'Points / $1', numeric: true },
  { key: 'contextWindow', label: 'Context', numeric: true },
];

export function ModelTable(props: Props) {
  const {
    rows,
    providerMode,
    search,
    onSearch,
    floor,
    onFloor,
    sortKey,
    sortDir,
    onSort,
    pinnedIds,
    onTogglePin,
    totalScored,
  } = props;
  const showProvider = providerMode === 'all';

  return (
    <section className="table-section" aria-label="Model table">
      <div className="table-controls">
        <div className="field">
          <label htmlFor="model-search">Search models</label>
          <input
            id="model-search"
            type="search"
            value={search}
            placeholder="name or id…"
            onChange={(e) => onSearch(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="floor-slider">
            Capability floor (AA index ≥ <output htmlFor="floor-slider">{floor}</output>)
          </label>
          <input
            id="floor-slider"
            type="range"
            min={0}
            max={100}
            step={1}
            value={floor}
            onChange={(e) => onFloor(Number(e.target.value))}
          />
        </div>
        <p className="table-count" role="status">
          {showProvider
            ? `${new Set(rows.map((r) => r.model.id)).size} of ${totalScored} scored models · ${rows.length} prices`
            : `${rows.length} of ${totalScored} scored models`}
        </p>
      </div>

      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {COLUMNS.map((c) => {
                const active = sortKey === c.key;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                    className={c.numeric ? 'num' : undefined}
                  >
                    <button
                      type="button"
                      className="sort-button"
                      onClick={() => onSort(c.key)}
                      title={`Sort by ${c.label}`}
                    >
                      {c.label}
                      <span aria-hidden="true" className="sort-arrow">
                        {active ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                      </span>
                    </button>
                  </th>
                );
              })}
              {showProvider && <th scope="col">Provider</th>}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr className="empty-row">
                <td colSpan={COLUMNS.length + (showProvider ? 1 : 0)}>
                  No models match the current search and capability floor.
                </td>
              </tr>
            )}
            {rows.map((r) => {
              const pinned = pinnedIds.includes(r.model.id);
              return (
                <tr
                  key={r.key}
                  tabIndex={0}
                  data-pinned={pinned ? 'true' : 'false'}
                  data-row-id={r.model.id}
                  className={pinned ? 'row-pinned' : undefined}
                  title={pinned ? 'Click to unpin' : 'Click to pin for comparison'}
                  onClick={() => onTogglePin(r.model.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onTogglePin(r.model.id);
                    }
                  }}
                >
                  <td data-col="name">
                    <span className="model-name">{displayName(r.model)}</span>
                    <span className="model-id">{r.model.id}</span>
                  </td>
                  <td data-col="aaIndex" className="num">{formatIndex(r.model.aa_index)}</td>
                  <td data-col="priceIn" className="num">{formatPrice(r.priceIn)}</td>
                  <td data-col="priceOut" className="num">{formatPrice(r.priceOut)}</td>
                  <td data-col="turnCost" className="num">{formatMoney(r.turnCost)}</td>
                  <td data-col="turnsPerBudget" className="num">{formatTurns(r.turnsPerBudget)}</td>
                  <td data-col="pointsPerDollar" className="num">{formatPoints(r.pointsPerDollar)}</td>
                  <td data-col="contextWindow" className="num">{formatContext(r.model.context_window)}</td>
                  {showProvider && <td data-col="provider">{PROVIDER_LABELS[r.provider]}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="hint">Click a row (or focus it and press Enter) to pin it to the comparison strip.</p>
    </section>
  );
}