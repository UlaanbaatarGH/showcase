import { useEffect, useState } from 'react';
import { computePropertyValue } from './properties/formulas.js';
import { useT } from './i18n/i18n.jsx';

// FIX518 <panel-item-details>: an item's property list, always read-only
// (only Flag notes is editable, in edition mode -- SC 261206-1214).
// FIX515.3.2.2 / SC 261206-1195: Properties can only be changed via <cmd-import-properties-
// gsheet> -- clicking <cmd-edit-item-page> on the Details tab no longer
// switches this panel into an edition mode (the old FIX515.3.2.2 did; the
// inline Cancel/Save editor it drove never had a real backend write behind
// it anyway). Extracted out of CatalogueView.jsx's Details tab (FIX515.2.1.2)
// so FIX702.2.3's "Existing <panel-item-details>" can genuinely reuse it
// rather than duplicate ~170 lines.
// SC 261206-1226 / SC 261206-1227 (properties editable by Admins) are not
// implemented: they contradict SC 261206-1195.
export default function ItemDetailsPanel({
  folder,
  folders,
  properties,
  propertiesByLabel,
  deletedPropertyId,
  folderColumnName,
  canEditFlagNotes = false,
  onSaveFlagNotes,
  editionMode = false,
  onQuitEdition,
}) {
  // FIX509 i18n
  const t = useT('515. Item panel');
  // SC 261218-12 <item-flag-notes>: local draft, stored by Save in
  // edition mode (SC 261206-1214), discarded by Cancel.
  const [notesDraft, setNotesDraft] = useState(folder?.flag_notes ?? '');
  useEffect(() => { setNotesDraft(folder?.flag_notes ?? ''); }, [folder?.id, folder?.flag_notes, editionMode]);
  const canEdit = editionMode && canEditFlagNotes && !!onSaveFlagNotes;
  const saveNotes = () => {
    const v = notesDraft.trim();
    if (v !== (folder?.flag_notes ?? '')) onSaveFlagNotes?.(folder.id, v);
    onQuitEdition?.();
  };
  const cancelNotes = () => {
    setNotesDraft(folder?.flag_notes ?? '');
    onQuitEdition?.();
  };
  if (!folder) {
    return <div className="sc-viewer-empty" data-yagu-id="panel-item-details">{t('No item selected.')}</div>;
  }
  // FIX518.4.4 / SC 261206-1224: hide the property used as the deleted-marker.
  // FIX518.4.2 / SC 261206-1222: order follows the sort order set in
  // <tab-properties-setup>.
  const ordered = [...(properties ?? [])]
    .filter((p) => p.id !== deletedPropertyId)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  // FIX518.4.5 / SC 261206-1225: a property is rendered as a checkbox when every
  // non-blank value across all items is 'x' (case-insensitive,
  // trimmed). Only applies to stored properties — derived ones
  // (FIX506.5.3.2) always render as their computed value. Needs the
  // *whole* project's folders, not just the selected one.
  const isBooleanProperty = (p) => {
    if (p.formula) return false;
    const key = String(p.id);
    let sawAny = false;
    for (const f of folders ?? []) {
      const v = (f.properties || {})[key];
      if (v == null) continue;
      const s = String(v).trim();
      if (s === '') continue;
      sawAny = true;
      if (s.toLowerCase() !== 'x') return false;
    }
    return sawAny;
  };
  const renderValue = (p) => {
    const raw = computePropertyValue(folder, p, propertiesByLabel);
    if (isBooleanProperty(p)) {
      const checked = String(raw).trim().toLowerCase() === 'x';
      return <input type="checkbox" checked={checked} readOnly tabIndex={-1} />;
    }
    // FIX518.4.8 / SC 261206-1228: preserve newlines on display so values imported as
    // multi-line text render across multiple lines (CSS white-space:
    // pre-line on the wrapper).
    if (typeof raw === 'string' && raw.includes('\n')) {
      return <span className="sc-details-multiline">{raw}</span>;
    }
    return raw;
  };
  // FIX518.4.3 / SC 261206-1223 / <item-id-new-name>: the '#' row uses the custom label
  // from view_setup.showcase.folder_column_name if set.
  const idLabel = folderColumnName;
  return (
    // FIX518.0 / FIX702.2.3.0 <panel-item-details>: wasn't previously
    // tagged anywhere in code (CatalogueView's inline version didn't
    // carry this id either) — added here so both callers get it.
    <div className="sc-details" data-yagu-id="panel-item-details">
      <table className="sc-details-list">
        <tbody>
          <tr>
            <th>{idLabel}</th>
            <td>{folder.name ?? ''}</td>
          </tr>
          {/* SC 261228-7 / SC 261228-8 list of all the properties:
              SC 261228-9 / SC 261206-1216 name,
              SC 261228-10 / SC 261206-1217 value. */}
          {ordered.map((p) => (
            <tr key={`prop_${p.id}`}>
              <th>{p.label}</th>
              <td>{renderValue(p)}</td>
            </tr>
          ))}
          {/* FIX518.4.1 / SC 261206-1221: derived properties listed after the regular
              ones. <derived-property-img> doesn't relate to a specific
              property, so it goes at the end. */}
          <tr>
            <th>{t('Img')}</th>
            <td>
              <input type="checkbox" checked={!!folder.has_image} readOnly tabIndex={-1} />
            </td>
          </tr>
        </tbody>
      </table>
      {/* SC 261206-1213 / SC 261206-1214 layout: Flag notes at the bottom,
          under the list of properties (SC 261228-7), as a 2-line box.
          SC 261218-12: visible only when the item is flagged; editable
          in edition mode by Admins/Data Managers (flagging gate). */}
      {folder.is_flagged && (
        <div className="sc-details-flag-notes-row" data-yagu-id="field-flag-notes">
          <span className="sc-details-flag-notes-label">{t('Flag notes')}</span>
          {canEdit ? (
            <textarea
              rows={2}
              className="sc-details-flag-notes-input"
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              // Keep '9' and other digits from reaching the catalogue's
              // flag/rating shortcuts while typing.
              onKeyDown={(e) => e.stopPropagation()}
              autoFocus
            />
          ) : (
            <div className="sc-details-flag-notes">{folder.flag_notes ?? ''}</div>
          )}
        </div>
      )}
      {/* SC 261206-1214: edition mode footer (SC 261228-11 Cancel,
          SC 261228-12 Save), for Flag notes only. */}
      {canEdit && folder.is_flagged && (
        <div className="sc-details-footer">
          <button type="button" onClick={cancelNotes}>{t('Cancel')}</button>
          <button type="button" className="primary" onClick={saveNotes}>{t('Save')}</button>
        </div>
      )}
    </div>
  );
}
