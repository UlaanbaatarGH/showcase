import { useT } from './i18n/i18n.jsx';

// SC 261206-1284: clearing a flag that has notes -- overlay popup
// reminding the notes, with Cancel and Clear flag.
export default function ClearFlagDialog({ notes, onCancel, onClear }) {
  const tt = useT('502. Catalogue view');
  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal confirm-dialog" data-yagu-id="dialog-clear-flag" onClick={(e) => e.stopPropagation()}>
        <div className="confirm-dialog-title">{tt('Clear flag?')}</div>
        <div className="confirm-dialog-message sc-clear-flag-notes">{notes}</div>
        <div className="confirm-dialog-actions">
          <button type="button" className="btn-cancel" onClick={onCancel} autoFocus>{tt('Cancel')}</button>
          <button type="button" className="btn-primary" onClick={onClear}>{tt('Clear flag')}</button>
        </div>
      </div>
    </div>
  );
}
