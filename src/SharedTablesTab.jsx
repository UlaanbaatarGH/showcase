import { useEffect, useState } from 'react';
import {
  listSharedTables,
  createSharedTable,
  updateSharedTable,
  deleteSharedTable,
  listAdminProjects,
} from './data/backend.js';
import { IconAdd, IconDelete } from './Icons.jsx';
import { useT } from './i18n/i18n.jsx';

// SC 261220-7 <panel-shared-data> Tables tab: list of shared tables on
// the left, the selected table's attributes (Shared data panel/Tables/
// Table) on the right. Text fields save on blur / Enter, Escape
// reverts, like the Properties tab.

function TextField({ label, value, placeholder, onSave }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = async () => {
    const next = draft.trim();
    if (next === value) { setDraft(value); return; }
    const ok = await onSave(next);
    if (!ok) setDraft(value);
  };
  return (
    <label className="shared-field">
      <span>{label}</span>
      <input
        type="text"
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') { setDraft(value); e.currentTarget.blur(); }
        }}
      />
    </label>
  );
}

export default function SharedTablesTab({ onError }) {
  // FIX509 i18n
  const t = useT('415. Shared data panel');
  const [tables, setTables] = useState(null);
  const [projects, setProjects] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [newName, setNewName] = useState('');

  useEffect(() => {
    Promise.all([listSharedTables(), listAdminProjects()])
      .then(([list, projs]) => {
        setTables(list);
        setProjects(projs || []);
        if (list.length) setSelectedId(list[0].id);
      })
      .catch((e) => onError(e.message || String(e)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn) => {
    onError(null);
    try {
      const res = await fn();
      setTables(res.items);
      return res;
    } catch (e) {
      onError(e.message || String(e));
      return null;
    }
  };

  // SC 261220-8 Select table: only 1 table selected at a time.
  const selected = tables?.find((x) => x.id === selectedId) || null;

  // SC 261220-5 Add table: created with its name, then selected.
  const addTable = async () => {
    const name = newName.trim();
    if (!name) return;
    const res = await run(() => createSharedTable(name));
    if (res) { setSelectedId(res.id); setNewName(''); }
  };

  // SC 261220-6 Remove table.
  const removeTable = async (tb) => {
    if (!window.confirm(t('Remove table "{name}"?', { name: tb.name }))) return;
    const res = await run(() => deleteSharedTable(tb.id));
    if (res && selectedId === tb.id) setSelectedId(res.items[0]?.id ?? null);
  };

  const save = async (body) => !!(await run(() => updateSharedTable(selected.id, body)));

  // SC 261220-1 Projects: 0..N projects the table is visible in as a view.
  const toggleProject = (pid) => {
    const ids = new Set(selected.project_ids);
    if (ids.has(pid)) ids.delete(pid); else ids.add(pid);
    save({ project_ids: [...ids] });
  };

  if (tables === null) return <div className="visits-loading">{t('Loading…')}</div>;

  return (
    <div className="shared-body">
      {/* SC 261220-7 Tables list, SC 261206-902 Table name. */}
      <section className="shared-col">
        <h3>{t('Tables')}</h3>
        <div className="shared-add">
          <input
            type="text"
            value={newName}
            placeholder={t('New table name')}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') addTable(); }}
          />
          <button
            type="button"
            className="shared-icon-btn"
            title={t('Add table')}
            aria-label={t('Add table')}
            disabled={!newName.trim()}
            onClick={addTable}
          >
            <IconAdd size={16} />
          </button>
        </div>
        {tables.length === 0 && <div className="visits-empty">{t('No tables yet.')}</div>}
        <ul className="shared-list">
          {tables.map((tb) => (
            <li
              key={tb.id}
              className={`shared-row shared-row-static${tb.id === selectedId ? ' selected' : ''}`}
              onClick={() => setSelectedId(tb.id)}
            >
              <span className="shared-row-text">{tb.name}</span>
              <button
                type="button"
                className="shared-icon-btn"
                title={t('Remove table')}
                aria-label={t('Remove table')}
                onClick={(e) => { e.stopPropagation(); removeTable(tb); }}
              >
                <IconDelete size={14} />
              </button>
            </li>
          ))}
        </ul>
      </section>
      {/* Shared data panel/Tables/Table: the selected table's attributes. */}
      <section className="shared-col">
        <h3>{selected ? t('Table {name}', { name: selected.name }) : t('Table')}</h3>
        {!selected && <div className="visits-empty">{t('Select a table.')}</div>}
        {selected && (
          <>
            <TextField
              label={t('Table name')}
              value={selected.name}
              onSave={(name) => (name ? save({ name }) : Promise.resolve(false))}
            />
            {/* SC 261219-11 url of the Google sheet. */}
            <TextField
              label={t('Google sheet url')}
              value={selected.url}
              placeholder="https://docs.google.com/spreadsheets/d/…"
              onSave={(url) => save({ url })}
            />
            <div className="shared-meta">
              {selected.imported_at
                ? t('{n} rows, imported {date}', {
                  n: selected.row_count,
                  date: new Date(selected.imported_at).toLocaleString(),
                })
                : t('Not imported yet: use Import in the table view of a project.')}
            </div>
            {/* SC 261220-1 Projects (0..N). */}
            <div className="shared-field">
              <span>{t('Projects')}</span>
              <ul className="shared-list shared-projects">
                {projects.map((p) => (
                  <li key={p.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={selected.project_ids.includes(p.id)}
                        onChange={() => toggleProject(p.id)}
                      />
                      {p.name}
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
