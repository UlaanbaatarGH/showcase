
import { useT } from '../i18n/i18n.jsx';

// FIX379 <popup-gsheet-format-err>: shown when <gsheet-format-checks>
// (FIX370.2 / FIX370.2.0) finds errors. Used by the import dialog
// (FIX370.4.1.3) -- <panel-set-gsheet>'s own check (FIX377.3.2.1) is not
// wired up yet.
export default function GsheetFormatErrorPopup({ errors, onOk }) {
  // FIX509 i18n
  const t = useT('379. Gsheet format error popup');
  return (
    <div className="modal-backdrop">
      <div className="modal gsheet-dialog" data-yagu-id="popup-gsheet-format-err">
        <div className="gsheet-stage">
          <h2>{t('Google sheet format errors')}</h2>
          <div className="gsheet-format-errors">
            <p>{t('Format errors to be fixed before importing:')}</p>
            <ul>
              {errors.map((e, i) => (
                <li key={i}><strong>{t('Error:')} </strong>{e}</li>
              ))}
            </ul>
          </div>
          <div className="gsheet-actions">
            <button type="button" className="btn-primary" onClick={onOk}>{t('Ok')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
