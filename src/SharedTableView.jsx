import { useEffect, useState } from 'react';
import { ProjectHeaderLeft, ProjectHeaderRight } from './ProjectHeader.jsx';
import { getProjectSharedTable, importSharedTable } from './data/backend.js';
import { parseGsheetUrl, fetchMainCsv, parseCsv } from './gsheet/gsheetImport.js';
import { useT } from './i18n/i18n.jsx';

// SC 261220-4 Shared table View panel: a project view (one per shared
// table visible in the project, SC 261220-1) showing the shared table
// read-only. SC 261220-3 field Shared table = the grid below.
// Same header as the other project views (ProjectHeader.jsx).
export default function SharedTableView({
  projectId, tableId, projectName, ratingEnabled, isRegisteredRater, sharedTables, bannerRight = {},
  onNavigateHome, currentView, onSwitchView,
}) {
  // FIX509 i18n
  const t = useT('415. Shared table view');
  const [table, setTable] = useState(null);
  const [error, setError] = useState(null);
  const [importing, setImporting] = useState(false);

  const load = () => {
    setError(null);
    return getProjectSharedTable(projectId, tableId)
      .then(setTable)
      .catch((e) => setError(e.message || String(e)));
  };

  useEffect(() => {
    setTable(null);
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
      await load();
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="sc-layout" data-yagu-id="panel-shared-table-view">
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
        {/* SC 261221-1 App banner: Admin / Setup in every view. */}
        <ProjectHeaderRight {...bannerRight} />
      </div>
      {/* SC 261221-3 View layout: Customized App banner above the
          Shared Table panel (SC 261220-4), the read-only grid. */}
      <div className="shared-table-view">
        {error && <div className="sc-viewer-err">{error}</div>}
        {!table && !error && <div className="sc-catalogue-loading">{t('Loading…')}</div>}
        {table && table.columns.length > 0 && (
          <table className="shared-table-grid">
            <thead>
              <tr>{table.columns.map((c, i) => <th key={i}>{c}</th>)}</tr>
            </thead>
            <tbody>
              {table.rows.map((r, ri) => (
                <tr key={ri}>{r.map((c, ci) => <td key={ci}>{c}</td>)}</tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
