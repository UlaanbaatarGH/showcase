import { useEffect, useMemo, useRef, useState } from 'react';
import { ProjectHeaderLeft, ProjectHeaderRight } from './ProjectHeader.jsx';
import { getProjectSharedTable, importSharedTable } from './data/backend.js';
import { parseGsheetUrl, fetchMainCsv, parseCsv } from './gsheet/gsheetImport.js';
import { useT } from './i18n/i18n.jsx';

// SC 261220-4 Shared table View panel: a project view (one per shared
// table visible in the project, SC 261220-1) showing the shared table
// read-only. SC 261220-3 field Shared table = the grid below.
// Same header as the other project views (ProjectHeader.jsx).

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// SC 261221-13: matched text highlighted in orange inside the cell.
function Highlighted({ text, query }) {
  if (!query) return text;
  const lower = text.toLowerCase();
  const out = [];
  let i = 0;
  let k = 0;
  for (;;) {
    const j = lower.indexOf(query, i);
    if (j < 0) break;
    if (j > i) out.push(text.slice(i, j));
    out.push(<mark key={k++} className="shared-search-hit">{text.slice(j, j + query.length)}</mark>);
    i = j + query.length;
  }
  if (!out.length) return text;
  out.push(text.slice(i));
  return out;
}

// SC 261221-15 Filter & sort panel of one column: sort ascending /
// descending, then a checklist of the column's distinct values (with a
// box to narrow the list, All / None). Applies on each change.
function FilterSortPanel({ values, allowed, sortDir, onSort, onFilter, onClose }) {
  const t = useT('415. Shared table view');
  const [find, setFind] = useState('');
  const ref = useRef(null);
  useEffect(() => {
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  const shown = find
    ? values.filter((v) => v.toLowerCase().includes(find.toLowerCase()))
    : values;
  const isOn = (v) => !allowed || allowed.has(v);
  const toggle = (v) => {
    const next = new Set(allowed || values);
    if (next.has(v)) next.delete(v); else next.add(v);
    onFilter(next.size === values.length ? null : next);
  };
  const setShown = (on) => {
    const next = new Set(allowed || values);
    for (const v of shown) { if (on) next.add(v); else next.delete(v); }
    onFilter(next.size === values.length ? null : next);
  };
  return (
    <div className="shared-filter-panel" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button type="button" className={sortDir === 'asc' ? 'active' : ''} onClick={() => onSort(sortDir === 'asc' ? null : 'asc')}>
        {t('Sort A → Z')}
      </button>
      <button type="button" className={sortDir === 'desc' ? 'active' : ''} onClick={() => onSort(sortDir === 'desc' ? null : 'desc')}>
        {t('Sort Z → A')}
      </button>
      <input
        type="text"
        value={find}
        placeholder={t('Find a value')}
        onChange={(e) => setFind(e.target.value)}
      />
      <div className="shared-filter-all">
        <button type="button" className="btn-link" onClick={() => setShown(true)}>{t('All')}</button>
        <button type="button" className="btn-link" onClick={() => setShown(false)}>{t('None')}</button>
      </div>
      <ul className="shared-filter-values">
        {shown.slice(0, 1000).map((v) => (
          <li key={v}>
            <label>
              <input type="checkbox" checked={isOn(v)} onChange={() => toggle(v)} />
              {v === '' ? <em>{t('(empty)')}</em> : v}
            </label>
          </li>
        ))}
        {shown.length > 1000 && <li className="shared-filter-more">{t('{n} more…', { n: shown.length - 1000 })}</li>}
      </ul>
    </div>
  );
}

export default function SharedTableView({
  projectId, tableId, projectName, ratingEnabled, isRegisteredRater, sharedTables, bannerRight = {},
  onNavigateHome, currentView, onSwitchView,
}) {
  // FIX509 i18n
  const t = useT('415. Shared table view');
  const [table, setTable] = useState(null);
  const [error, setError] = useState(null);
  const [importing, setImporting] = useState(false);
  // SC 261221-15: per column, the allowed values (null = no filter);
  // one sort column at a time.
  const [filters, setFilters] = useState({});
  const [sort, setSort] = useState(null); // { col, dir }
  const [panelCol, setPanelCol] = useState(null);
  // SC 261221-14: selected rows (original row indexes) and the last
  // clicked one (Shift-Click anchor, search start).
  const [selected, setSelected] = useState(() => new Set());
  const [anchor, setAnchor] = useState(null);
  // SC 261221-7 / SC 261221-13: query typed, query searched (on Enter),
  // current occurrence.
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState('');
  const [current, setCurrent] = useState(null); // { row, col }
  const gridRef = useRef(null);

  const load = () => {
    setError(null);
    return getProjectSharedTable(projectId, tableId)
      .then(setTable)
      .catch((e) => setError(e.message || String(e)));
  };

  useEffect(() => {
    setTable(null);
    setFilters({});
    setSort(null);
    setPanelCol(null);
    setSelected(new Set());
    setAnchor(null);
    setQuery('');
    setSearched('');
    setCurrent(null);
    if (projectId != null) load();
  }, [projectId, tableId]); // eslint-disable-line react-hooks/exhaustive-deps

  // SC 261220-2 Import: read the Google sheet (first row = column names)
  // and refresh the table. Admin only (can_import).
  const runImport = async () => {
    const parsed = parseGsheetUrl(table?.url);
    if (!parsed) {
      setError(t('No valid Google sheet url: set it in Admin menu > Shared data > Tables.'));
      return;
    }
    setImporting(true);
    setError(null);
    try {
      const csv = await fetchMainCsv(parsed.sheetId, parsed.gid);
      const all = parseCsv(csv).map((r) => r.map((c) => String(c ?? '')));
      const [head = [], ...body] = all;
      const width = Math.max(head.length, ...body.map((r) => r.length), 0);
      const columns = Array.from({ length: width }, (_, i) => head[i] ?? '');
      const rows = body
        .filter((r) => r.some((c) => c.trim() !== ''))
        .map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''));
      await importSharedTable(tableId, { columns, rows });
      setSelected(new Set());
      setAnchor(null);
      setCurrent(null);
      await load();
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setImporting(false);
    }
  };

  const rows = table?.rows || [];

  // SC 261221-15: distinct values per column, for the filter checklist.
  const distinct = useMemo(() => {
    if (panelCol == null) return [];
    return [...new Set(rows.map((r) => r[panelCol] ?? ''))].sort(collator.compare);
  }, [rows, panelCol]);

  // Displayed rows: original indexes, filtered then sorted.
  const view = useMemo(() => {
    let idx = rows.map((_, i) => i);
    for (const [c, allowed] of Object.entries(filters)) {
      if (allowed) idx = idx.filter((i) => allowed.has(rows[i][c] ?? ''));
    }
    if (sort) {
      const m = sort.dir === 'asc' ? 1 : -1;
      idx.sort((a, b) => m * collator.compare(rows[a][sort.col] ?? '', rows[b][sort.col] ?? '') || a - b);
    }
    return idx;
  }, [rows, filters, sort]);

  const posOf = useMemo(() => new Map(view.map((r, p) => [r, p])), [view]);

  // SC 261221-13: occurrences = cells containing the text (case
  // ignored), in display order, among the displayed rows.
  const q = searched.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!q) return [];
    const out = [];
    for (const r of view) {
      rows[r].forEach((cell, c) => { if ((cell ?? '').toLowerCase().includes(q)) out.push({ row: r, col: c }); });
    }
    return out;
  }, [view, rows, q]);

  const curIdx = current
    ? matches.findIndex((m) => m.row === current.row && m.col === current.col)
    : -1;
  // SC 261221-7: occurrences before / after the selected line (or the
  // current occurrence once navigating).
  const anchorPos = anchor != null && posOf.has(anchor) ? posOf.get(anchor) : -1;
  let before = 0;
  let after = 0;
  if (curIdx >= 0) {
    before = curIdx;
    after = matches.length - curIdx - 1;
  } else {
    for (const m of matches) {
      if (posOf.get(m.row) < anchorPos) before += 1; else after += 1;
    }
  }

  const goTo = (m) => {
    setCurrent(m);
    setSelected(new Set([m.row]));
    setAnchor(m.row);
    requestAnimationFrame(() => {
      gridRef.current
        ?.querySelector(`[data-cell="${m.row}-${m.col}"]`)
        ?.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
  };

  // SC 261221-10 next / SC 261221-8 previous occurrence.
  const next = () => {
    if (!matches.length) return;
    if (curIdx >= 0) { goTo(matches[(curIdx + 1) % matches.length]); return; }
    const firstAfter = matches.find((m) => posOf.get(m.row) >= anchorPos);
    goTo(firstAfter || matches[0]);
  };
  const prev = () => {
    if (!matches.length) return;
    if (curIdx >= 0) { goTo(matches[(curIdx - 1 + matches.length) % matches.length]); return; }
    const lastBefore = [...matches].reverse().find((m) => posOf.get(m.row) < anchorPos);
    goTo(lastBefore || matches[matches.length - 1]);
  };

  // SC 261221-7: first Enter counts the occurrences, the next ones go
  // to the next occurrence.
  const onSearchKey = (e) => {
    if (e.key !== 'Enter') return;
    if (query.trim().toLowerCase() !== q) {
      setSearched(query);
      setCurrent(null);
    } else {
      next();
    }
  };

  // SC 261221-14: Click selects one row, Ctrl-Click adds / removes it,
  // Shift-Click selects the range from the last clicked row.
  const onRowClick = (e, r) => {
    if (e.shiftKey && anchor != null && posOf.has(anchor)) {
      const [a, b] = [posOf.get(anchor), posOf.get(r)].sort((x, y) => x - y);
      const range = view.slice(a, b + 1);
      setSelected((s) => new Set(e.ctrlKey || e.metaKey ? [...s, ...range] : range));
      window.getSelection()?.removeAllRanges();
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      setSelected((s) => {
        const n = new Set(s);
        if (n.has(r)) n.delete(r); else n.add(r);
        return n;
      });
    } else {
      setSelected(new Set([r]));
    }
    setAnchor(r);
    setCurrent(null);
  };

  const setColFilter = (c, allowed) => setFilters((f) => ({ ...f, [c]: allowed }));
  const setColSort = (c, dir) => setSort(dir ? { col: c, dir } : null);

  return (
    <div className="sc-layout" data-yagu-id="panel-shared-table-view">
      {/* SC 261221-6 Customized App banner layout:
          {shared-section1} … {last-import-date} {n}rows {n}columns [Import]
          {search-bar}{shared-section2}. */}
      <div className="sc-topbar">
        <ProjectHeaderLeft
          projectName={projectName}
          onNavigateHome={onNavigateHome}
          currentView={currentView}
          onSwitchView={onSwitchView}
          ratingEnabled={ratingEnabled}
          isRegisteredRater={isRegisteredRater}
          sharedTables={sharedTables}
        />
        <span className="sc-topbar-spacer" />
        {/* SC 261221-4 Customized App banner: {view-specific1} nothing;
            {view-specific2} {last-import-date} {n}rows {n}columns [Import]. */}
        {table && (
          <span className="shared-table-info">
            {table.imported_at
              ? t('{date} {rows} rows {cols} columns', {
                date: new Date(table.imported_at).toLocaleString(),
                rows: table.rows.length,
                cols: table.columns.length,
              })
              : t('Not imported yet')}
          </span>
        )}
        {/* SC 261221-5 Import, admin only (261220-2 is the same action). */}
        {table?.can_import && (
          <button type="button" className="sc-menu-trigger" disabled={importing} onClick={runImport}>
            {importing ? t('Importing…') : t('Import')}
          </button>
        )}
        {/* SC 261221-6 {search-bar}: Search [   ] {n} ◀ ▶ {n}. */}
        {table && (
          <div className="shared-search">
            <span>{t('Search')}</span>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKey}
            />
            {q && <span className="shared-search-n" title={t('Occurrences before')}>{before}</span>}
            {/* SC 261221-11 previous: left triangle icon. */}
            <button type="button" className="shared-search-nav" title={t('Previous occurrence')} aria-label={t('Previous occurrence')} disabled={!matches.length} onClick={prev}>◀</button>
            {/* SC 261221-12 next: right triangle icon. */}
            <button type="button" className="shared-search-nav" title={t('Next occurrence')} aria-label={t('Next occurrence')} disabled={!matches.length} onClick={next}>▶</button>
            {q && <span className="shared-search-n" title={t('Occurrences after')}>{after}</span>}
          </div>
        )}
        {/* SC 261221-1 App banner: Admin / Setup in every view. */}
        <ProjectHeaderRight {...bannerRight} />
      </div>
      {/* SC 261221-3 View layout: Customized App banner above the
          Shared Table panel (SC 261220-4), the read-only grid. */}
      <div className="shared-table-view" ref={gridRef}>
        {error && <div className="sc-viewer-err">{error}</div>}
        {!table && !error && <div className="sc-catalogue-loading">{t('Loading…')}</div>}
        {table && table.columns.length > 0 && (
          <table className="shared-table-grid">
            <thead>
              <tr>
                {table.columns.map((c, i) => {
                  const active = !!filters[i] || sort?.col === i;
                  return (
                    <th key={i} className={panelCol === i ? 'panel-open' : undefined}>
                      <span className="shared-th">
                        <span>{c}</span>
                        {/* SC 261221-15: down triangle knob opens the panel. */}
                        <button
                          type="button"
                          className={`shared-th-knob${active ? ' active' : ''}`}
                          title={t('Filter & sort')}
                          aria-label={t('Filter & sort')}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => { e.stopPropagation(); setPanelCol(panelCol === i ? null : i); }}
                        >
                          {sort?.col === i ? (sort.dir === 'asc' ? '▲' : '▼') : '▾'}
                        </button>
                      </span>
                      {panelCol === i && (
                        <FilterSortPanel
                          values={distinct}
                          allowed={filters[i] || null}
                          sortDir={sort?.col === i ? sort.dir : null}
                          onSort={(dir) => setColSort(i, dir)}
                          onFilter={(allowed) => setColFilter(i, allowed)}
                          onClose={() => setPanelCol(null)}
                        />
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {view.map((r) => (
                <tr
                  key={r}
                  className={selected.has(r) ? 'selected' : undefined}
                  onClick={(e) => onRowClick(e, r)}
                >
                  {rows[r].map((cell, ci) => (
                    <td
                      key={ci}
                      data-cell={`${r}-${ci}`}
                      className={current && current.row === r && current.col === ci ? 'shared-search-current' : undefined}
                    >
                      <Highlighted text={cell ?? ''} query={q} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {table && table.columns.length > 0 && view.length === 0 && (
          <div className="visits-empty">{t('No row matches the filters.')}</div>
        )}
      </div>
    </div>
  );
}
