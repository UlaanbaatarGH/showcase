import { useEffect, useState } from 'react';
import { listExternalBaskets, saveExternalBaskets } from './data/backend.js';
import { IconAdd, IconDelete, IconRatingYes, IconRatingNo } from './Icons.jsx';
import { RESERVED_SHORTCUTS, shortcutFromEvent } from './basketShortcut.js';
import { useT } from './i18n/i18n.jsx';

// SC 261227-2 Admin/Baskets panel: the External Baskets, one list common
// to all projects. Nothing is stored before Save (SC 261227-12).
let nextKey = 1;
const toRow = (b) => ({ ...b, key: nextKey++ });

export default function BasketsPanel({ onClose }) {
  // FIX509 i18n
  const t = useT('410. External baskets panel');
  const [rows, setRows] = useState(null);
  const [deletedIds, setDeletedIds] = useState([]);
  const [selectedKey, setSelectedKey] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    listExternalBaskets()
      .then((list) => setRows(list.map(toRow)))
      .catch((e) => setError(e.message || String(e)));
  }, []);

  const patch = (key, v) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...v } : r)));

  // SC 261227-9 Add: after the selected row, or at the end.
  const addRow = () => {
    const row = toRow({ id: null, name: '', shortname: '', shortcut: '', is_active: true });
    const at = rows.findIndex((r) => r.key === selectedKey);
    const next = [...rows];
    next.splice(at < 0 ? rows.length : at + 1, 0, row);
    setRows(next);
    setSelectedKey(row.key);
  };

  // SC 261227-10 Del: the selected row.
  const deleteRow = () => {
    const row = rows.find((r) => r.key === selectedKey);
    if (!row) return;
    if (row.id != null) setDeletedIds((ids) => [...ids, row.id]);
    setRows(rows.filter((r) => r !== row));
    setSelectedKey(null);
  };

  const onShortcutKey = (e, key) => {
    if (e.key === 'Tab') return;
    e.preventDefault();
    if (e.key === 'Backspace' || e.key === 'Delete') { patch(key, { shortcut: '' }); return; }
    const shortcut = shortcutFromEvent(e);
    if (!shortcut) return;
    if (RESERVED_SHORTCUTS.includes(shortcut)) {
      setError(t('{key} is already used by the app.', { key: shortcut }));
      return;
    }
    setError(null);
    patch(key, { shortcut });
  };

  const findProblem = () => {
    const names = new Set();
    const shortcuts = new Set();
    for (const r of rows) {
      const name = r.name.trim();
      if (!name) return t('Every basket needs a name.');
      // SC 261227-7: unique name.
      if (names.has(name.toLowerCase())) {
        return t('Two baskets cannot have the same name: {name}', { name });
      }
      names.add(name.toLowerCase());
      if (r.shortcut && shortcuts.has(r.shortcut)) {
        return t('Two baskets cannot have the same key shortcut: {key}', { key: r.shortcut });
      }
      shortcuts.add(r.shortcut);
    }
    return null;
  };

  const save = async () => {
    const problem = findProblem();
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      await saveExternalBaskets(rows.map(({ key, ...r }) => r), deletedIds);
      // An open project reloads its baskets.
      window.dispatchEvent(new CustomEvent('project:updated', { detail: {} }));
      onClose();
    } catch (e) {
      setError(e.message || String(e));
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal baskets-panel" data-yagu-id="panel-external-baskets">
        <header className="visits-header">
          <h2>{t('External baskets')}</h2>
        </header>
        {error && <div className="visits-err">{error}</div>}
        {!rows && !error && <div className="visits-loading">{t('Loading…')}</div>}
        {/* SC 261227-3 layout. */}
        {rows && (
          <>
            <div className="baskets-toolbar">
              <span>{t('List of external baskets')}</span>
              <button
                type="button"
                className="users-add"
                title={t('Add basket')}
                aria-label={t('Add basket')}
                disabled={busy}
                onClick={addRow}
              ><IconAdd size={20} /></button>
              {/* SC 261227-13: enabled when 1 row is selected. */}
              <button
                type="button"
                className="users-remove"
                title={t('Delete basket')}
                aria-label={t('Delete basket')}
                disabled={busy || selectedKey == null}
                onClick={deleteRow}
              ><IconDelete size={20} /></button>
            </div>
            <div className="baskets-list">
              {/* SC 261227-5: 1 row selectable at a time. */}
              <table className="setup-items">
                <thead>
                  <tr>
                    <th style={{ width: '12%' }}>{t('Active')}</th>
                    <th style={{ width: '48%' }}>{t('Name')}</th>
                    <th style={{ width: '18%' }}>{t('Shortname')}</th>
                    <th style={{ width: '22%' }}>{t('Key shortcut')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr><td colSpan={4} className="setup-empty">{t('No basket yet.')}</td></tr>
                  )}
                  {rows.map((r) => (
                    <tr
                      key={r.key}
                      className={r.key === selectedKey ? 'selected' : ''}
                      onClick={() => setSelectedKey(r.key)}
                      onFocus={() => setSelectedKey(r.key)}
                    >
                      <td>
                        {/* SC 261227-6: green tick / red cross. */}
                        <button
                          type="button"
                          className="baskets-active"
                          aria-pressed={r.is_active}
                          title={r.is_active ? t('Active') : t('Inactive')}
                          aria-label={r.is_active ? t('Active') : t('Inactive')}
                          onClick={() => patch(r.key, { is_active: !r.is_active })}
                        >
                          {r.is_active ? <IconRatingYes size={18} /> : <IconRatingNo size={18} />}
                        </button>
                      </td>
                      <td>
                        <input
                          type="text"
                          aria-label={t('Name')}
                          value={r.name}
                          autoFocus={r.id == null}
                          onChange={(e) => patch(r.key, { name: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          type="text"
                          aria-label={t('Shortname')}
                          value={r.shortname}
                          onChange={(e) => patch(r.key, { shortname: e.target.value })}
                        />
                      </td>
                      <td>
                        {/* SC 261227-8: typed as pressed; Backspace clears it. */}
                        <input
                          type="text"
                          aria-label={t('Key shortcut')}
                          value={r.shortcut}
                          placeholder={t('Press the keys')}
                          onChange={() => {}}
                          onKeyDown={(e) => onShortcutKey(e, r.key)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <div className="users-add-actions">
          <button type="button" onClick={onClose} disabled={busy}>{t('Cancel')}</button>
          <button type="button" className="btn-primary" onClick={save} disabled={busy || !rows}>{t('Save')}</button>
        </div>
      </div>
    </div>
  );
}
