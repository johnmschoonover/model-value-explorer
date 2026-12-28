import {
  formatContext,
  formatIndex,
  formatMoney,
  formatPoints,
  formatPrice,
  formatTotal,
  formatTurns,
} from '../lib/format';
import { displayName } from '../lib/names';
import type { ModelRow } from '../lib/rows';
import { PROVIDER_LABELS } from '../lib/types';
import type { SortDir, SortKey } from '../lib/urlState';

interface Props {
  rows: ModelRow[];
  search: string;
  onSearch: (v: string) => void;
  turns: number;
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
  { key: 'pointsPerDollar', label: 'Points / $1', numeric: true },
  { key: 'contextWindow', label: 'Context', numeric: true },
];

export function ModelTable(props: Props) {
  const {
    rows,
    search,
    onSearch,
    turns,
    sortKey,
    sortDir,
    onSort,
    pinnedIds,
    onTogglePin,
    totalScored,
  } = props;
  const columns: Column[] = [
    ...COLUMNS.slice(0, 5),
    { key: 'totalCost', label: `Cost of ${formatTurns(turns)} turns`, numeric: true },
    ...COLUMNS.slice(5),
  ];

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
        <p className="table-count" role="status">
          {`${rows.length} of ${totalScored} scored models`}
        </p>
      </div>

      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {columns.map((c) => {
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
              <th scope="col">Provider</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr className="empty-row">
                <td colSpan={columns.length + 1}>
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
                  <td data-col="totalCost" className="num">{formatTotal(r.totalCost)}</td>
                  <td data-col="pointsPerDollar" className="num">{formatPoints(r.pointsPerDollar)}</td>
                  <td data-col="contextWindow" className="num">{formatContext(r.model.context_window)}</td>
                  <td data-col="provider">{PROVIDER_LABELS[r.provider]}</td>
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