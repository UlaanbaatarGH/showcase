import { useCallback, useEffect, useState } from 'react';
import { listVisits, listIpStats, setIpName } from './data/backend.js';
import { useT } from './i18n/i18n.jsx';

// FIX412.2.1.1.1 + FIX413.2.1.6.1: shared date/time formatter for
// the visits log and IP-stats When column. One line, no seconds,
// 24-hour clock, day-month-year ordering.
function formatDateTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
    + ` ${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

// FIX411 <panel-visits>: tabbed panel grouping the visit views.
// FIX411.2: two tabs — <panel-visits-history> (FIX412) and
// <panel-ip-address-and-stats> (FIX413). The IP-name map referenced
// in FIX412.2.1.2 lives here and is shared across tabs so editing a
// name on the IP tab reflects on the History tab without a refetch.
export default function VisitsPanel({ onClose }) {
  // FIX509 i18n
  const t = useT('411. Visits panel');
  const [tab, setTab] = useState('history');
  const [ipStats, setIpStats] = useState(null);
  const [ipError, setIpError] = useState(null);

  const reloadIpStats = useCallback(() => {
    listIpStats()
      .then((d) => { setIpStats(d); setIpError(null); })
      .catch((e) => setIpError(e.message || String(e)));
  }, []);

  useEffect(() => { reloadIpStats(); }, [reloadIpStats]);

  // FIX412.2.1.2: lookup map { ip → name } shared with the History tab.
  const ipNames = {};
  if (ipStats?.rows) {
    for (const r of ipStats.rows) {
      if (r.name) ipNames[r.ip] = r.name;
    }
  }

  // Optimistic update: when the user edits a name on the IP tab, update
  // local state immediately so the History column refreshes; the server
  // round-trip happens in the background and reload syncs counts after.
  const onSetIpName = async (ip, name) => {
    setIpStats((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        rows: prev.rows.map((r) => (r.ip === ip ? { ...r, name } : r)),
      };
    });
    try {
      await setIpName(ip, name);
    } catch (e) {
      setIpError(e.message || String(e));
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal visits-panel"
        data-yagu-id="panel-visits"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="visits-header">
          <h2>{t('Visits')}</h2>
          <button type="button" className="btn-link" onClick={onClose}>{t('Close')}</button>
        </header>
        {/* FIX411.2: tab strip. */}
        <div className="visits-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'history'}
            className={tab === 'history' ? 'active' : ''}
            onClick={() => setTab('history')}
          >{t('History')}</button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'ip'}
            className={tab === 'ip' ? 'active' : ''}
            onClick={() => setTab('ip')}
          >{t('IP Address & stats')}</button>
        </div>
        <div className="visits-body">
          {tab === 'history' ? (
            <VisitsHistoryTab ipNames={ipNames} />
          ) : (
            <IpStatsTab
              ipStats={ipStats}
              error={ipError}
              onSetName={onSetIpName}
            />
          )}
        </div>
      </div>
    </div>
  );
}

// FIX412 <panel-visits-history>: table of consultations sorted most
// recent first. Columns per FIX412.2.1.{1..4}: User, IP (with name
// fallback), Page, Date/time.
// FIX412.2.2: Export button writes the rendered table to CSV.
// FIX412.2.3: Refresh icon button reloads /api/admin/visits.
function VisitsHistoryTab({ ipNames }) {
  // FIX509 i18n
  const t = useT('412. Visits panel/History tab');
  const [visits, setVisits] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(() => {
    setLoading(true);
    listVisits()
      .then((d) => { setVisits(d); setError(null); })
      .catch((e) => setError(e.message || String(e)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  // FIX412.2.1.1.1 (format): one line, dd/mm/yyyy hh:mm — same
  // format reused on the IP-stats When column (FIX413.2.1.6.1).
  const fmt = formatDateTime;
  // FIX412.2.1.1.1 (updated): page label — 'home' → 'Home',
  // 'project' → the project's name (falls back to 'Project' for
  // legacy rows that pre-date the project_id tagging). Login rows
  // map to 'Login OK' / 'Login FAILED' (FIX412.5.1.2). 'login' is
  // the older single tag, kept for legacy rows.
  const pageLabel = (v) => {
    const p = v.page;
    if (p === 'home') return t('Home');
    if (p === 'project') return v.project_name || t('Project');
    if (p === 'login_ok') return t('Login OK');
    if (p === 'login_failed') return t('Login FAILED');
    if (p === 'login') return t('Login');
    return p || '';
  };
  // FIX412.5.1.1: for sign-in attempts, surface the typed login name
  // (whether or not it matches a known user). For everything else,
  // fall back to the canonical login_name from the app_user join.
  const isLoginRow = (p) => p === 'login_ok' || p === 'login_failed' || p === 'login';
  // FIX412.2.1.2: prefer the friendly name when one is mapped; fall
  // back to the raw IP otherwise.
  const ipLabel = (ip) => (ip && ipNames[ip]) || ip || '';

  // FIX412.2.2: build a CSV from the same rows that fill the table —
  // same columns, same labels — and trigger a browser download.
  const exportCsv = () => {
    if (!visits || visits.length === 0) return;
    const escape = (v) => {
      const s = v == null ? '' : String(v);
      return /["\n,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const userOf = (v) => {
      if (isLoginRow(v.page)) return v.typed_login || v.login_name || '';
      return v.login_name || '';
    };
    const header = ['User', 'IP', 'Page', 'Date / time'];
    const lines = [header.map(escape).join(',')];
    for (const v of visits) {
      lines.push([
        escape(userOf(v)),
        escape(ipLabel(v.ip)),
        escape(pageLabel(v)),
        escape(fmt(v.ts)),
      ].join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `visits-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const toolbar = (
    <div className="visits-toolbar">
      <button
        type="button"
        onClick={exportCsv}
        disabled={!visits || visits.length === 0}
      >{t('Export')}</button>
      {/* FIX412.2.3: refresh icon. */}
      <button
        type="button"
        className="visits-refresh"
        onClick={reload}
        disabled={loading}
        aria-label={t('Refresh')}
        title={t('Refresh')}
      >
        ↻
      </button>
    </div>
  );

  if (error) {
    return (
      <>
        {toolbar}
        <div className="visits-err">{error}</div>
      </>
    );
  }
  if (visits === null) {
    return (
      <>
        {toolbar}
        <div className="visits-loading">{t('Loading…')}</div>
      </>
    );
  }
  if (visits.length === 0) {
    return (
      <>
        {toolbar}
        <div className="visits-empty">{t('No visit recorded yet.')}</div>
      </>
    );
  }
  return (
    <>
      {toolbar}
      <table className="visits-table" data-yagu-id="panel-visits-history">
        <thead>
          <tr>
            <th>{t('User')}</th>
            <th>{t('IP')}</th>
            <th>{t('Page')}</th>
            <th>{t('Date / time')}</th>
          </tr>
        </thead>
        <tbody>
          {visits.map((v, i) => {
            // FIX412.5.1.1: login rows show the typed sign-in name
            // (known user or not). Other rows show the canonical
            // login_name from the app_user join, or '—' for anonymous.
            let userCell;
            if (isLoginRow(v.page)) {
              userCell = v.typed_login || v.login_name
                || <span className="visits-anon">?</span>;
            } else {
              userCell = v.login_name || <span className="visits-anon">—</span>;
            }
            return (
              <tr key={i}>
                <td>{userCell}</td>
                <td>{ipLabel(v.ip)}</td>
                <td>{pageLabel(v)}</td>
                {/* FIX412.2.1.1.1: dd/mm/yyyy hh:mm on one line. */}
                <td className="visits-when">{fmt(v.ts)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

// FIX413 <panel-ip-address-and-stats>: per-IP friendly name + counts of
// consultations of the App home page and the 1st project's home page.
// The name is editable inline; saved on blur, optimistically reflected
// on the History tab via the parent's ipNames map.
// FIX413.2.1.10: one row is always selected (1st by default).
// FIX413.2.2: 'Query IP' button looks up the selected IP via ipapi.co.
function IpStatsTab({ ipStats, error, onSetName }) {
  // FIX509 i18n
  const t = useT('413. Visits panel/IP address stats tab');
  const [drafts, setDrafts] = useState({});
  const [selectedIp, setSelectedIp] = useState(null);
  const [queryResult, setQueryResult] = useState(null);
  const [queryError, setQueryError] = useState(null);
  const [querying, setQuerying] = useState(false);

  // FIX413.2.1.10: keep a row selected. Default to the first; when the
  // current selection disappears (e.g. data reload), fall back to 1st.
  useEffect(() => {
    const rows = ipStats?.rows;
    if (!rows || rows.length === 0) {
      setSelectedIp(null);
      return;
    }
    setSelectedIp((prev) => (
      rows.some((r) => r.ip === prev) ? prev : rows[0].ip
    ));
  }, [ipStats]);

  if (error) return <div className="visits-err">{error}</div>;
  if (ipStats === null) return <div className="visits-loading">{t('Loading…')}</div>;

  const projectName = ipStats.projects?.[0]?.name || 'Project';
  const valueFor = (row) =>
    Object.prototype.hasOwnProperty.call(drafts, row.ip) ? drafts[row.ip] : row.name;
  // FIX413.2.1.6 + FIX413.2.1.6.1 <ip-action-when>: most recent
  // action timestamp formatted as dd/mm/yyyy hh:mm.
  const fmtWhen = formatDateTime;

  const onBlur = (row) => {
    const next = (drafts[row.ip] ?? row.name).trim();
    setDrafts((d) => {
      const c = { ...d };
      delete c[row.ip];
      return c;
    });
    if (next !== row.name) onSetName(row.ip, next);
  };

  // FIX413.2.2.1 + FIX413.2.2.2: hit ipapi.co with the selected IP and
  // open a layered popup over the panel showing the canonical fields.
  const onQueryIp = async () => {
    if (!selectedIp) return;
    setQuerying(true);
    setQueryError(null);
    try {
      const r = await fetch(`https://ipapi.co/${encodeURIComponent(selectedIp)}/json/`);
      const data = await r.json();
      if (!r.ok || data.error) {
        throw new Error(data.reason || t('HTTP {status}', { status: r.status }));
      }
      setQueryResult(data);
    } catch (e) {
      setQueryError(e.message || String(e));
    } finally {
      setQuerying(false);
    }
  };

  if (!ipStats.rows || ipStats.rows.length === 0) {
    return <div className="visits-empty">{t('No IP recorded yet.')}</div>;
  }
  return (
    <div data-yagu-id="panel-ip-address-and-stats">
      <div className="ip-stats-toolbar">
        <button
          type="button"
          className="btn-primary"
          onClick={onQueryIp}
          disabled={!selectedIp || querying}
        >
          {querying ? t('Querying…') : t('Query IP')}
        </button>
      </div>
      {queryError && <div className="visits-err">{queryError}</div>}
      <table className="visits-table" data-yagu-id="list-ip-addr">
        <thead>
          <tr>
            <th>{t('IP Addr')}</th>
            <th>{t('IP Name')}</th>
            {/* FIX413.2 column order: Login before Home before
                {project-name1}, with When last. */}
            <th>{t('Login')}</th>
            <th>{t('Home')}</th>
            <th>{projectName}</th>
            {/* FIX413.2.1.6 <ip-action-when>: timestamp of the IP's
                last action, sorted descending (FIX413.5.1). */}
            <th>{t('When')}</th>
          </tr>
        </thead>
        <tbody>
          {ipStats.rows.map((r) => (
            <tr
              key={r.ip}
              className={r.ip === selectedIp ? 'selected' : ''}
              onClick={() => setSelectedIp(r.ip)}
            >
              <td>{r.ip}</td>
              <td>
                <input
                  type="text"
                  data-yagu-id="ip-name"
                  className="ip-name-input"
                  value={valueFor(r)}
                  onChange={(e) =>
                    setDrafts((d) => ({ ...d, [r.ip]: e.target.value }))
                  }
                  onBlur={() => onBlur(r)}
                  onClick={(e) => e.stopPropagation()}
                  placeholder={t('(unnamed)')}
                />
              </td>
              <td className="visits-num">{r.login_count ?? 0}</td>
              <td className="visits-num">{r.home_count}</td>
              <td className="visits-num">{r.project_count}</td>
              <td data-yagu-id="ip-action-when">{fmtWhen(r.last_ts)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {queryResult && (
        <IpQueryDialog
          data={queryResult}
          onClose={() => setQueryResult(null)}
        />
      )}
    </div>
  );
}

// FIX413.2.2.2: layered popup over the IP & stats panel, showing the
// canonical subset of ipapi.co's response.
function IpQueryDialog({ data, onClose }) {
  // FIX509 i18n
  const t = useT('413. Visits panel/IP address stats tab');
  const fields = [
    ['ip', 'IP'],
    ['city', 'City'],
    ['region', 'Region'],
    ['country', 'Country'],
    ['country_name', 'Country name'],
    ['postal', 'Postal'],
    ['latitude', 'Latitude'],
    ['longitude', 'Longitude'],
    ['timezone', 'Timezone'],
    ['asn', 'ASN'],
    ['org', 'Org'],
  ];
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal ip-query-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="visits-header">
          <h2>{t('IP info')}</h2>
          <button type="button" className="btn-link" onClick={onClose}>{t('Close')}</button>
        </header>
        <table className="visits-table">
          <tbody>
            {fields.map(([k, label]) => (
              <tr key={k}>
                <th>{t(label)}</th>
                <td>{data[k] != null ? String(data[k]) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
