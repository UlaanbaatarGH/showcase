import { useEffect, useMemo, useState } from 'react';
import { IconAdd, IconDelete } from './Icons.jsx';
import { getSharedTableSetup, saveSharedTableSetup } from './data/backend.js';
import { useT } from './i18n/i18n.jsx';

// SC 261222-2 Shared Table setup panel, specific to the Shared table View,
// opened from Setup in its Customized App banner.
export default function SharedTableSetupPanel({ projectId, tableId, onClose, onSaved }) {
  const t = useT('415. Shared table view');
  const [setup, setSetup] = useState(null);
  const [projectIds, setProjectIds] = useState([]);
  const [pick, setPick] = useState('');
  const [selId, setSelId] = useState(null);
  const [prop, setProp] = useState('');
  const [col1, setCol1] = useState('');
  const [col2, setCol2] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getSharedTableSetup(projectId, tableId)
      .then((s) => {
        setSetup(s);
        setProjectIds(s.project_ids);
        setProp(s.binding_property);
        setCol1(s.binding_col1);
        setCol2(s.binding_col2);
      })
      .catch((e) => setErr(e.message || String(e)));
  }, [projectId, tableId]);

  const nameOf = useMemo(
    () => new Map((setup?.all_projects || []).map((p) => [p.id, p.name])),
    [setup],
  );
  // SC 261222-9: choices = item properties of the listed projects, by label.
  const propChoices = useMemo(() => {
    const out = [];
    for (const id of projectIds) {
      for (const l of setup?.property_labels?.[String(id)] || []) {
        if (!out.some((x) => x.toLowerCase() === l.toLowerCase())) out.push(l);
      }
    }
    if (prop && !out.some((x) => x.toLowerCase() === prop.toLowerCase())) out.push(prop);
    return out;
  }, [setup, projectIds, prop]);
  const columns = setup?.columns || [];

  // SC 261222-7 Add a project: an existing project not yet listed.
  const onAdd = () => {
    const id = Number(pick);
    if (!id || projectIds.includes(id)) return;
    setProjectIds((ids) => [...ids, id]);
    setPick('');
  };
  // SC 261222-8 Remove a project from the list.
  const onRemove = () => {
    if (selId == null) return;
    setProjectIds((ids) => ids.filter((x) => x !== selId));
    setSelId(null);
  };

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await saveSharedTableSetup(projectId, tableId, {
        project_ids: projectIds,
        binding_property: prop,
        binding_col1: col1,
        binding_col2: col2,
      });
      onSaved();
    } catch (e) {
      setErr(e.message || String(e));
      setBusy(false);
    }
  };

  const colSelect = (value, set) => (
    <select value={value} onChange={(e) => set(e.target.value)} disabled={busy}>
      <option value="">{t('(none)')}</option>
      {columns.map((c, i) => c && <option key={i} value={c}>{c}</option>)}
      {value && !columns.includes(value) && <option value={value}>{value}</option>}
    </select>
  );

  const listed = [...projectIds].sort((a, b) => (nameOf.get(a) || '').localeCompare(nameOf.get(b) || ''));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal panel-project-modal shared-table-setup"
        data-yagu-id="panel-shared-table-setup"
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{t('Shared table setup')}</h2>
        {!setup && !err && <div>{t('Loadingâ€¦')}</div>}
        {setup && (
          <>
            {/* SC 261222-3 Projects the Shared table applies to. */}
            <div className="panel-project-block">
              <span className="panel-project-row-label">{t('Projects')}</span>
              <div className="panel-project-shared-header">
                <select value={pick} onChange={(e) => setPick(e.target.value)} disabled={busy}>
                  <option value="">{t('Selectâ€¦')}</option>
                  {setup.all_projects
                    .filter((p) => !projectIds.includes(p.id))
                    .map((p) => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
                </select>
                <button
                  type="button"
                  className="users-add"
                  onClick={onAdd}
                  disabled={busy || !pick}
                  aria-label={t('Add a project')}
                  title={t('Add a project')}
                >
                  <IconAdd size={20} />
                </button>
                <button
                  type="button"
                  className="users-remove"
                  onClick={onRemove}
                  disabled={busy || selId == null}
                  aria-label={t('Remove a project')}
                  title={t('Remove a project')}
                >
                  <IconDelete size={20} />
                </button>
              </div>
              <table className="panel-project-slugs-table panel-project-shared-table">
                <tbody>
                  {listed.map((id) => (
                    <tr key={id} className={id === selId ? 'selected' : ''} onClick={() => setSelId(id)}>
                      <td>{nameOf.get(id) ?? id}</td>
                    </tr>
                  ))}
                  {listed.length === 0 && <tr className="is-blank"><td>&nbsp;</td></tr>}
                </tbody>
              </table>
            </div>
            {/* SC 261222-9 Binding item property. */}
            <div className="panel-project-row">
              <span className="panel-project-row-label">{t('Binding item property')}</span>
              <select value={prop} onChange={(e) => setProp(e.target.value)} disabled={busy}>
                <option value="">{t('(none)')}</option>
                {propChoices.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            </div>
            {/* SC 261222-10 Binding Table column1. */}
            <div className="panel-project-row">
              <span className="panel-project-row-label">{t('Binding Table column1')}</span>
              {colSelect(col1, setCol1)}
            </div>
            {/* SC 261222-11 Binding Table column2. */}
            <div className="panel-project-row">
              <span className="panel-project-row-label">{t('Binding Table column2')}</span>
              {colSelect(col2, setCol2)}
            </div>
          </>
        )}
        {err && <div className="visits-err">{err}</div>}
        <div className="panel-project-actions">
          <button type="button" onClick={onClose} disabled={busy}>{t('Cancel')}</button>
          <button type="button" onClick={save} disabled={busy || !setup}>{t('Save')}</button>
        </div>
      </div>
    </div>
  );
}
