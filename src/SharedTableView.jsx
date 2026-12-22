import { useEffect, useMemo, useRef, useState } from 'react';
import { ProjectHeaderLeft, ProjectHeaderRight } from './ProjectHeader.jsx';
import { getProjectSharedTable, importSharedTable, setSharedTableValidation } from './data/backend.js';
import SharedTableSetupPanel from './SharedTableSetupPanel.jsx';
import { contrastText } from './colour.js';
import { parseGsheetUrl, fetchMainCsv, parseCsv } from './gsheet/gsheetImport.js';
import { useT } from './i18n/i18n.jsx';

// SC 261220-4 Shared table View panel: a project view (one per shared
// table visible in the project, SC 261220-1) showing the shared table
// read-only. SC 261220-3 field Shared table = the grid below.
// Same header as the other project views (ProjectHeader.jsx).

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// SC 261221-13: search ignores case and accents. fold() maps each
// original character to its lowercase, accent-free form; map[k] = index
// in the original text of folded character k (to highlight the original).
const DIACRITICS = /[\u0300-\u036f]/g;
const foldStr = (text) => String(text ?? '').normalize('NFD').replace(DIACRITICS, '').toLowerCase();
function fold(text) {
  let folded = '';
  const map = [];
  for (let i = 0; i < text.length; i += 1) {
    const f = foldStr(text[i]);
    for (let k = 0; k < f.length; k += 1) map.push(i);
    folded += f;
  }
  return { folded, map };
}

// SC 261221-13: matched text highlighted in orange inside the cell.
function Highlighted({ text, query }) {
  if (!query) return text;
  const { folded, map } = fold(text);
  const out = [];
  let i = 0; // position in the original text
  let from = 0; // position in the folded text
  let k = 0;
  for (;;) {
    const j = folded.indexOf(query, from);
    if (j < 0) break;
    const start = map[j];
    const end = map[j + query.length - 1] + 1;
    if (start > i) out.push(text.slice(i, start));
    out.push(<mark key={k++} className="shared-search-hit">{text.slice(start, end)}</mark>);
    i = end;
    from = j + query.length;
  }
  if (!out.length) return text;
  out.push(text.slice(i));
  return out;
}

// SC 261221-15 > / < comparison: as numbers when both sides read as
// numbers, otherwise alphabetically.
const asNum = (v) => {
  const s = String(v ?? '').trim().replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const cmpValues = (a, b) => {
  const x = asNum(a);
  const y = asNum(b);
  return x != null && y != null ? x - y : collator.compare(String(a ?? ''), String(b ?? ''));
};

// A column filter: { values: [..] | null, presence: 'all'|'has'|'none',
// gt: '', lt: '' }; all its conditions apply together.
const EMPTY_FILTER = { values: null, presence: 'all', gt: '', lt: '' };
const isActive = (f) => !!f && (f.values != null || f.presence !== 'all' || f.gt !== '' || f.lt !== '');
function passes(cell, f) {
  const v = cell ?? '';
  const has = v.trim() !== '';
  if (f.values && !f.values.has(v)) return false;
  if (f.presence === 'has' && !has) return false;
  if (f.presence === 'none' && has) return false;
  if (f.gt !== '' && (!has || cmpValues(v, f.gt) <= 0)) return false;
  if (f.lt !== '' && (!has || cmpValues(v, f.lt) >= 0)) return false;
  return true;
}

// SC 261221-15 Filter & sort panel of one column: sort, then filter by
// 1..N specific values, has value / has no value, > value, < value.
// Applies on each change; Clear resets the column.
function FilterSortPanel({ values, filter, sortDir, onSort, onFilter, onClose }) {
  const t = useT('415. Shared table view');
  const [find, setFind] = useState('');
  const ref = useRef(null);
  const f = filter || EMPTY_FILTER;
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
  const set = (patch) => onFilter({ ...f, ...patch });
  const allowed = f.values ? new Set(f.values) : null;
  const shown = find
    ? values.filter((v) => v.toLowerCase().includes(find.toLowerCase()))
    : values;
  const isOn = (v) => !allowed || allowed.has(v);
  const setValues = (next) => set({ values: next.size === values.length ? null : [...next] });
  const toggle = (v) => {
    const next = new Set(allowed || values);
    if (next.has(v)) next.delete(v); else next.add(v);
    setValues(next);
  };
  const setShown = (on) => {
    const next = new Set(allowed || values);
    for (const v of shown) { if (on) next.add(v); else next.delete(v); }
    setValues(next);
  };
  return (
    <div className="shared-filter-panel" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button type="button" className={sortDir === 'asc' ? 'active' : ''} onClick={() => onSort(sortDir === 'asc' ? null : 'asc')}>
        {t('Sort A → Z')}
      </button>
      <button type="button" className={sortDir === 'desc' ? 'active' : ''} onClick={() => onSort(sortDir === 'desc' ? null : 'desc')}>
        {t('Sort Z → A')}
      </button>
      {/* has value / has no value */}
      <div className="shared-filter-presence">
        {[['all', t('All')], ['has', t('Has value')], ['none', t('Has no value')]].map(([k, label]) => (
          <label key={k}>
            <input type="radio" checked={f.presence === k} onChange={() => set({ presence: k })} />
            {label}
          </label>
        ))}
      </div>
      {/* > value, < value */}
      <div className="shared-filter-range">
        <label>&gt; <input type="text" value={f.gt} onChange={(e) => set({ gt: e.target.value })} /></label>
        <label>&lt; <input type="text" value={f.lt} onChange={(e) => set({ lt: e.target.value })} /></label>
      </div>
      {/* 1..N specific values */}
      <input
        type="text"
        value={find}
        placeholder={t('Find a value')}
        onChange={(e) => setFind(e.target.value)}
      />
      <div className="shared-filter-all">
        <button type="button" className="btn-link" onClick={() => setShown(true)}>{t('All')}</button>
        <button type="button" className="btn-link" onClick={() => setShown(false)}>{t('None')}</button>
        <span className="sc-topbar-spacer" />
        <button type="button" className="btn-link" disabled={!isActive(f)} onClick={() => onFilter(null)}>{t('Clear')}</button>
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

// SC 261221-15: last filters and sort kept in the browser local
// storage, per shared table.
const storeKey = (tableId) => `sc-shared-table-filters:${tableId}`;
function loadStored(tableId) {
  try {
    const raw = JSON.parse(localStorage.getItem(storeKey(tableId)) || 'null');
    return { filters: raw?.filters || {}, sort: raw?.sort || null };
  } catch {
    return { filters: {}, sort: null };
  }
}

export default function SharedTableView({
  projectId, tableId, projectName, ratingEnabled, isRegisteredRater, sharedTables, bannerRight = {},
  onNavigateHome, currentView, onSwitchView, onOpenBoundRow,
}) {
  // FIX509 i18n
  const t = useT('415. Shared table view');
  const [table, setTable] = useState(null);
  const [error, setError] = useState(null);
  const [importing, setImporting] = useState(false);
  // SC 261221-15: per column filter (see passes), one sort column at a
  // time; restored from local storage.
  const [filters, setFilters] = useState(() => loadStored(tableId).filters);
  const [sort, setSort] = useState(() => loadStored(tableId).sort); // { col, dir }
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
  // SC 261222-2 Shared Table setup panel open.
  const [showSetup, setShowSetup] = useState(false);
  const gridRef = useRef(null);

  const load = () => {
    setError(null);
    return getProjectSharedTable(projectId, tableId)
      .then(setTable)
      .catch((e) => setError(e.message || String(e)));
  };

  useEffect(() => {
    setTable(null);
    const stored = loadStored(tableId);
    setFilters(stored.filters);
    setSort(stored.sort);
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

  useEffect(() => {
    try {
      localStorage.setItem(storeKey(tableId), JSON.stringify({ filters, sort }));
    } catch { /* storage full or disabled */ }
  }, [tableId, filters, sort]);

  // SC 261221-15: distinct values per column, for the filter checklist.
  const distinct = useMemo(() => {
    if (panelCol == null) return [];
    return [...new Set(rows.map((r) => r[panelCol] ?? ''))].sort(collator.compare);
  }, [rows, panelCol]);

  // Displayed rows: original indexes, filtered then sorted.
  const view = useMemo(() => {
    let idx = rows.map((_, i) => i);
    for (const [c, f] of Object.entries(filters)) {
      if (!isActive(f)) continue;
      const cf = { ...f, values: f.values ? new Set(f.values) : null };
      idx = idx.filter((i) => passes(rows[i][c], cf));
    }
    if (sort) {
      const m = sort.dir === 'asc' ? 1 : -1;
      idx.sort((a, b) => m * cmpValues(rows[a][sort.col], rows[b][sort.col]) || a - b);
    }
    return idx;
  }, [rows, filters, sort]);

  const posOf = useMemo(() => new Map(view.map((r, p) => [r, p])), [view]);

  // SC 261221-13: occurrences = cells containing the text (case
  // ignored), in display order, among the displayed rows.
  const q = foldStr(searched.trim());
  const matches = useMemo(() => {
    if (!q) return [];
    const out = [];
    for (const r of view) {
      rows[r].forEach((cell, c) => { if (foldStr(cell).includes(q)) out.push({ row: r, col: c }); });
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
    if (foldStr(query.trim()) !== q) {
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

  const setColFilter = (c, f) => setFilters((all) => {
    const next = { ...all };
    if (f && isActive(f)) next[c] = f; else delete next[c];
    return next;
  });
  const setColSort = (c, dir) => setSort(dir ? { col: c, dir } : null);

  // SC 261222-12 Row display: the matching column value is highlighted
  // with the project's colour as background, text in black or white for
  // contrast; more than 1 matching item adds ' ({n})' after the value.
  const colourOf = useMemo(
    () => new Map((table?.projects || []).map((p) => [p.id, p.colour])),
    [table],
  );
  const boundOf = (r, ci) => {
    const cells = table?.row_matches?.[r];
    return Array.isArray(cells) ? cells.find((x) => x.col === ci) || null : null;
  };
  const projectOf = useMemo(
    () => new Map((table?.projects || []).map((p) => [p.id, p])),
    [table],
  );
  // SC 261222-17 Hover: {project-name}: {item-ref}, one line per bound Item.
  const boundTitle = (m) => (m?.items || [])
    .map((it) => `${projectOf.get(it.project_id)?.name ?? ''}: ${it.ref}`)
    .join('\n') || undefined;
  // SC 261222-16 Double-click > Row: open the Catalogue view with the strip
  // of the table's projects, each with the row's bound Items (refs).
  const openBoundRow = (r) => {
    const cells = table?.row_matches?.[r];
    const items = (Array.isArray(cells) ? cells : []).flatMap((m) => m.items || []);
    if (!items.length || !onOpenBoundRow) return;
    onOpenBoundRow((table.projects || []).map((p) => ({
      ...p,
      refs: [...new Set(items.filter((it) => it.project_id === p.id).map((it) => it.ref))],
    })));
  };
  // SC 261222-19 / SC 261222-20: the cells providing the binding (its
  // matching binding cells, else its 1st binding column) carry the row's
  // validation mark.
  const isMarkCell = (r, ci) => {
    const cells = table?.row_matches?.[r];
    if (Array.isArray(cells) && cells.length) return cells.some((x) => x.col === ci);
    return table?.binding_cols?.[0] === ci;
  };
  const validationOf = (r, ci) => (isMarkCell(r, ci) ? table?.row_validation?.[r] ?? null : null);
  // SC 261222-23 / SC 261222-24 Enabled: a selected row with a binding
  // (a matching Item) whose status is not already the target one. A
  // validated binding that changed (SC 261221-5) can be validated again.
  const hasBinding = (r) => {
    const cells = table?.row_matches?.[r];
    return Array.isArray(cells) && cells.length > 0;
  };
  const eligibleRows = (state) => [...selected].filter((r) => {
    if (!hasBinding(r)) return false;
    const v = table?.row_validation?.[r] ?? null;
    return state === 'valid' ? v !== 'valid' : v !== 'invalid';
  });
  // SC 261222-19 Validate / SC 261222-20 Invalidate the eligible selected rows.
  const [validating, setValidating] = useState(false);
  const setValidation = async (state) => {
    const rowsToSet = eligibleRows(state);
    if (!rowsToSet.length) return;
    setValidating(true);
    setError(null);
    try {
      await setSharedTableValidation(projectId, tableId, rowsToSet, state);
      await load();
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setValidating(false);
    }
  };
  const cellStyle = (r, ci) => {
    // SC 261221-5: a validated binding that is no longer the same: in red.
    if (validationOf(r, ci) === 'changed') return { background: '#dc2626', color: '#ffffff' };
    const m = boundOf(r, ci);
    if (!m) return undefined;
    const style = {};
    const bg = colourOf.get(m.project_id);
    if (bg) {
      style.background = bg;
      style.color = contrastText(bg);
    }
    return style;
  };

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
            <span className="shared-search-box">
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  // SC 261221-17: clearing the text hides counts and navigation.
                  if (!e.target.value.trim()) { setSearched(''); setCurrent(null); }
                }}
                onKeyDown={onSearchKey}
              />
              {/* SC 261221-7: 'x' clears the field and the highlights. */}
              {(query || searched) && (
                <button
                  type="button"
                  className="shared-search-clear"
                  title={t('Clear search')}
                  aria-label={t('Clear search')}
                  onClick={() => { setQuery(''); setSearched(''); setCurrent(null); }}
                >✕</button>
              )}
            </span>
            {/* SC 261221-17: counts and navigation only after Enter on a text. */}
            {q && (
              <>
                <span className="shared-search-n" title={t('Occurrences before')}>{before}</span>
                {/* SC 261221-11 previous: left triangle icon. */}
                <button type="button" className="shared-search-nav" title={t('Previous occurrence')} aria-label={t('Previous occurrence')} disabled={!matches.length} onClick={prev}>◀</button>
                {/* SC 261221-12 next: right triangle icon. */}
                <button type="button" className="shared-search-nav" title={t('Next occurrence')} aria-label={t('Next occurrence')} disabled={!matches.length} onClick={next}>▶</button>
                <span className="shared-search-n" title={t('Occurrences after')}>{after}</span>
              </>
            )}
          </div>
        )}
        {/* SC 261221-1 App banner: Admin / Setup in every view. */}
        {/* SC 261222-2 Setup opens the Shared table setup panel; same users
            as Setup in the Catalogue view. */}
        <ProjectHeaderRight
          {...bannerRight}
          onOpenSetup={bannerRight.onOpenSetup ? () => setShowSetup(true) : null}
        />
      </div>
      {/* SC 261221-3 View layout: Customized App banner, Shared table
          header panel, then the Shared Table panel (SC 261220-4). */}
      {/* SC 261222-4 / SC 261222-5 Shared Table header panel:
          {project-name} {project-colour} ... [validate-icon][invalidate-icon]. */}
      {table && (table.projects?.length > 0 || table.can_validate) && (
        <div className="shared-table-header" data-yagu-id="panel-shared-table-header">
          {(table.projects || []).map((p) => (
            <span key={p.id} className="shared-table-header-project">
              {p.name}
              {/* SC 261222-6 Project colour: coloured rectangle (outlined
                  empty when the project has no colour). */}
              <span
                className="shared-table-header-colour"
                style={p.colour ? { background: p.colour } : undefined}
              />
            </span>
          ))}
          {table.can_validate && (
            <span className="shared-table-header-actions">
              {/* SC 261222-22 Validate binding: bold green tick icon command.
                  SC 261222-23 Enabled. */}
              <button
                type="button"
                className="shared-validate"
                data-yagu-id="button-validate-binding"
                disabled={validating || eligibleRows('valid').length === 0}
                onClick={() => setValidation('valid')}
                title={t('Validate binding')}
                aria-label={t('Validate binding')}
              >✔</button>
              {/* SC 261222-20 Invalidate binding (red cross kept: no other
                  format given). SC 261222-24 Enabled. */}
              <button
                type="button"
                className="shared-invalidate"
                data-yagu-id="button-invalidate-binding"
                disabled={validating || eligibleRows('invalid').length === 0}
                onClick={() => setValidation('invalid')}
                title={t('Invalidate binding')}
                aria-label={t('Invalidate binding')}
              >✖</button>
            </span>
          )}
        </div>
      )}
      <div className="shared-table-view" ref={gridRef}>
        {error && <div className="sc-viewer-err">{error}</div>}
        {!table && !error && <div className="sc-catalogue-loading">{t('Loading…')}</div>}
        {table && table.columns.length > 0 && (
          <table className="shared-table-grid">
            <thead>
              <tr>
                {table.columns.map((c, i) => {
                  const active = isActive(filters[i]) || sort?.col === i;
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
                          filter={filters[i] || null}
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
                  onDoubleClick={() => openBoundRow(r)}
                >
                  {rows[r].map((cell, ci) => (
                    <td
                      key={ci}
                      data-cell={`${r}-${ci}`}
                      style={cellStyle(r, ci)}
                      title={boundTitle(boundOf(r, ci))}
                      className={current && current.row === r && current.col === ci ? 'shared-search-current' : undefined}
                    >
                      <Highlighted text={cell ?? ''} query={q} />
                      {/* SC 261222-12: more than 1 matching item adds ' ({n})'. */}
                      {boundOf(r, ci)?.count > 1 && ` (${boundOf(r, ci).count})`}
                      {/* SC 261222-19 green tick / SC 261222-20 red cross at
                          the right of the value. */}
                      {validationOf(r, ci) === 'valid' && <span className="shared-mark-valid"> ✔</span>}
                      {validationOf(r, ci) === 'invalid' && <span className="shared-mark-invalid"> ✖</span>}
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
      {showSetup && (
        <SharedTableSetupPanel
          projectId={projectId}
          tableId={tableId}
          onClose={() => setShowSetup(false)}
          onSaved={() => { setShowSetup(false); load(); }}
        />
      )}
    </div>
  );
}
