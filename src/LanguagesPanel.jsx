import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createLanguage,
  updateLanguage,
  deleteLanguage,
} from './data/backend.js';
import { useLanguage, notifyLanguageUpdated, useT } from './i18n/i18n.jsx';
import { I18N_KEYS } from './i18n/keys.js';
import { IconAdd, IconDelete } from './Icons.jsx';

// SC 261217-2 <panel-languages> (Admin menu > Languages), the FIX509
// i18n editor moved out of project Setup: labels are app-wide.
// Two tabs:
//   1. Languages: code, name, active checkbox, delete. EN is the
//      implicit reference (keys are English) and isn't listed.
//   2. Translated labels: UI panel/section list on the left, the
//      selected section's (field, translated label) rows on the right.
//      Search across EN keys and the edited language, global or within
//      the current section, with count, arrows, Enter = next, orange
//      highlight. Cells autosave (debounced + on blur).
export default function LanguagesPanel({ onClose }) {
  // FIX509 i18n
  const t = useT('509. Languages panel');
  const { languages, activeCode, setActiveCode, reload } = useLanguage();
  const [tab, setTab] = useState('languages');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const visibleLanguages = useMemo(
    () => languages.filter((l) => l.code.toLowerCase() !== 'en'),
    [languages],
  );
  // Language whose column is edited on the Translated labels tab.
  const editLang = useMemo(
    () => visibleLanguages.find((l) => l.code === activeCode) || visibleLanguages[0] || null,
    [visibleLanguages, activeCode],
  );

  // SC 261217-2 UI panel/section list: registry first-seen order,
  // keys alphabetised inside each section.
  const sections = useMemo(() => {
    const map = new Map();
    for (const entry of I18N_KEYS) {
      const sec = entry.section || '(other)';
      if (!map.has(sec)) map.set(sec, []);
      map.get(sec).push(entry.key);
    }
    for (const [, list] of map) list.sort((a, b) => a.localeCompare(b));
    return [...map.entries()];
  }, []);
  const [section, setSection] = useState(() => sections[0]?.[0] || null);
  const sectionKeys = useMemo(
    () => sections.find(([s]) => s === section)?.[1] || [],
    [sections, section],
  );

  // ---- Languages tab ------------------------------------------------
  const [addOpen, setAddOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');

  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      notifyLanguageUpdated();
      reload();
      return true;
    } catch (e) {
      setError(e.message || String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const onDelete = (lang) => {
    if (!window.confirm(
      t('Delete language "{name}" ({code})? Translations will be lost.', { name: lang.name, code: lang.code }),
    )) return;
    run(async () => {
      await deleteLanguage(lang.code);
      if (activeCode === lang.code) setActiveCode('');
    });
  };

  // SC 261217-2: active checkbox, stored per language.
  const onToggleActive = (lang, next) =>
    run(() => updateLanguage(lang.code, { is_active: next }));

  const onAdd = async (e) => {
    e.preventDefault();
    const code = newCode.trim();
    const name = newName.trim();
    if (!code || !name) { setError(t('Code and name are required.')); return; }
    const ok = await run(() => createLanguage({ code, name }));
    if (ok) { setNewCode(''); setNewName(''); setAddOpen(false); }
  };

  // ---- Label save ---------------------------------------------------
  // labels JSONB: { 'NNN. section': { 'English key': 'translation' } }
  const saveLabel = async (code, sec, key, value) => {
    const lang = languages.find((l) => l.code === code);
    if (!lang) return;
    const cleaned = String(value || '').trim();
    const stored = (lang.labels || {})[sec]?.[key] || '';
    if (cleaned === stored) return;
    setError(null);
    try {
      const merged = { ...(lang.labels || {}) };
      const existing = merged[sec];
      const secLabels = existing && typeof existing === 'object' && !Array.isArray(existing)
        ? { ...existing } : {};
      if (cleaned === '') delete secLabels[key];
      else secLabels[key] = cleaned;
      if (Object.keys(secLabels).length === 0) delete merged[sec];
      else merged[sec] = secLabels;
      await updateLanguage(code, { labels: merged });
      notifyLanguageUpdated();
      reload();
    } catch (e) {
      setError(e.message || String(e));
    }
  };

  // ---- Search (SC 261217-2) -----------------------------------------
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('all'); // 'all' | 'section'
  const [hitIdx, setHitIdx] = useState(0);
  const q = query.trim().toLowerCase();

  // One occurrence per matching cell: the EN field and/or the
  // translation, in section then row order.
  const hits = useMemo(() => {
    if (!q) return [];
    const out = [];
    const labels = editLang?.labels || {};
    for (const [sec, keys] of sections) {
      if (scope === 'section' && sec !== section) continue;
      for (const key of keys) {
        if (key.toLowerCase().includes(q)) out.push({ sec, key, col: 'en' });
        const tr = labels[sec]?.[key];
        if (tr && tr.toLowerCase().includes(q)) out.push({ sec, key, col: 'tr' });
      }
    }
    return out;
  }, [q, scope, section, sections, editLang]);

  const hitCountBySection = useMemo(() => {
    const m = new Map();
    for (const h of hits) m.set(h.sec, (m.get(h.sec) || 0) + 1);
    return m;
  }, [hits]);

  const current = hits.length ? hits[Math.min(hitIdx, hits.length - 1)] : null;
  const currentId = current ? `${current.sec}|${current.key}|${current.col}` : '';

  // New query / scope → restart at the first occurrence.
  useEffect(() => { setHitIdx(0); }, [q, scope]);

  // Follow the current occurrence: open its section, scroll it in view.
  const bodyRef = useRef(null);
  useEffect(() => {
    if (!current) return;
    if (current.sec !== section) setSection(current.sec);
  }, [currentId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = bodyRef.current?.querySelector('.lang-hit-current');
    el?.scrollIntoView({ block: 'nearest' });
  }, [currentId, section]);

  const step = (d) => {
    if (!hits.length) return;
    setHitIdx((i) => (Math.min(i, hits.length - 1) + d + hits.length) % hits.length);
  };

  const hitState = (key, col) => {
    if (!q) return '';
    const isCurrent = current && current.sec === section && current.key === key && current.col === col;
    if (isCurrent) return 'lang-hit-current';
    const matches = col === 'en'
      ? key.toLowerCase().includes(q)
      : (editLang?.labels?.[section]?.[key] || '').toLowerCase().includes(q);
    return matches ? 'lang-hit' : '';
  };

  return (
    <div className="modal-backdrop">
      <div
        className="modal languages-panel"
        data-yagu-id="panel-languages"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="visits-header">
          <h2>{t('Languages')}</h2>
          <button type="button" className="btn-link" onClick={onClose}>{t('Close')}</button>
        </header>
        <div className="lang-setup-subtabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'languages'}
            className={tab === 'languages' ? 'is-active' : ''}
            onClick={() => setTab('languages')}
          >{t('Languages')}</button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'labels'}
            className={tab === 'labels' ? 'is-active' : ''}
            onClick={() => setTab('labels')}
          >{t('Translated labels')}</button>
        </div>
        {error && <div className="visits-err">{error}</div>}

        {tab === 'languages' && (
          <div className="lang-setup-tabpanel lang-setup-list" data-yagu-id="list-languages">
            <div className="lang-setup-toolbar">
              {!addOpen && (
                <button
                  type="button"
                  className="users-add"
                  onClick={() => setAddOpen(true)}
                  disabled={busy}
                  aria-label={t('Add language')}
                  title={t('Add language')}
                ><IconAdd size={20} /></button>
              )}
            </div>
            {addOpen && (
              <form className="lang-setup-add" onSubmit={onAdd}>
                <input
                  type="text"
                  placeholder={t('Code (fr, de, …)')}
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  autoFocus
                  style={{ width: '6rem' }}
                />
                <input
                  type="text"
                  placeholder={t('Name')}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  style={{ flex: 1 }}
                />
                <button type="submit" className="btn-primary" disabled={busy}>{t('Add')}</button>
                <button
                  type="button"
                  onClick={() => { setAddOpen(false); setNewCode(''); setNewName(''); }}
                  disabled={busy}
                >{t('Cancel')}</button>
              </form>
            )}
            <table className="setup-items lang-setup-table">
              <thead>
                <tr>
                  <th style={{ width: '6rem' }}>{t('Code')}</th>
                  <th>{t('Name')}</th>
                  <th style={{ width: '4rem', textAlign: 'center' }}>{t('Active')}</th>
                  <th style={{ width: '3rem' }} />
                </tr>
              </thead>
              <tbody>
                {visibleLanguages.length === 0 && (
                  <tr>
                    <td colSpan={4} className="setup-empty">{t('No language defined yet — add one to start translating.')}</td>
                  </tr>
                )}
                {visibleLanguages.map((l) => (
                  <tr key={l.code}>
                    <td>{l.code}</td>
                    <td>{l.name}</td>
                    <td style={{ textAlign: 'center' }}>
                      {/* SC 261217-2 active checkbox */}
                      <input
                        type="checkbox"
                        checked={l.is_active !== false}
                        disabled={busy}
                        onChange={(e) => onToggleActive(l, e.target.checked)}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="users-remove"
                        onClick={() => onDelete(l)}
                        disabled={busy}
                        aria-label={t('Delete language')}
                        title={t('Delete language')}
                      ><IconDelete size={18} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'labels' && (
          !editLang ? (
            <div className="lang-setup-tabpanel setup-empty">{t('Add a language on the Languages tab first.')}</div>
          ) : (
            <>
              <div className="lang-labels-toolbar">
                <label>
                  {t('Language')}{' '}
                  <select value={editLang.code} onChange={(e) => setActiveCode(e.target.value)}>
                    {visibleLanguages.map((l) => (
                      <option key={l.code} value={l.code}>{l.name}</option>
                    ))}
                  </select>
                </label>
                {/* SC 261217-2 search: EN + edited language, global or
                    current section; Enter = next, Shift+Enter = previous. */}
                <input
                  type="search"
                  className="lang-search"
                  placeholder={t('Search')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
                  }}
                />
                <select value={scope} onChange={(e) => setScope(e.target.value)}>
                  <option value="all">{t('All sections')}</option>
                  <option value="section">{t('This section')}</option>
                </select>
                <span className="lang-search-count">
                  {q ? (hits.length ? `${Math.min(hitIdx, hits.length - 1) + 1} / ${hits.length}` : '0') : ''}
                </span>
                <button type="button" className="lang-search-nav" onClick={() => step(-1)} disabled={!hits.length} title={t('Previous')}>◀</button>
                <button type="button" className="lang-search-nav" onClick={() => step(1)} disabled={!hits.length} title={t('Next')}>▶</button>
              </div>
              <div className="lang-labels-body" ref={bodyRef}>
                {/* SC 261217-2 UI panel/section list */}
                <ul className="lang-section-list">
                  {sections.map(([sec]) => {
                    const n = hitCountBySection.get(sec);
                    return (
                      <li key={sec}>
                        <button
                          type="button"
                          className={sec === section ? 'selected' : ''}
                          onClick={() => setSection(sec)}
                        >
                          <span>{sec}</span>
                          {n ? <span className="lang-section-hits">{n}</span> : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {/* SC 261217-2 translations: (field, translated label) */}
                <div className="lang-labels-scroll">
                  <table className="setup-items lang-setup-table lang-setup-labels-table">
                    <thead>
                      <tr>
                        <th style={{ width: '45%' }}>{t('Field')}</th>
                        <th>{editLang.name}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sectionKeys.map((key) => (
                          <LabelRow
                            key={key}
                            section={section}
                            entryKey={key}
                            langCode={editLang.code}
                            storedValue={editLang.labels?.[section]?.[key] || ''}
                            onSave={saveLabel}
                            query={q}
                            enHit={hitState(key, 'en')}
                            trHit={hitState(key, 'tr')}
                          />
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )
        )}
      </div>
    </div>
  );
}

// Orange-highlight every occurrence of q inside text.
function Highlighted({ text, q }) {
  if (!q) return text;
  const lower = text.toLowerCase();
  const parts = [];
  let i = 0;
  for (;;) {
    const j = lower.indexOf(q, i);
    if (j < 0) break;
    if (j > i) parts.push(text.slice(i, j));
    parts.push(<mark key={j} className="lang-mark">{text.slice(j, j + q.length)}</mark>);
    i = j + q.length;
  }
  parts.push(text.slice(i));
  return parts;
}

// Per-cell autosave: debounced on typing, flushed on blur and unmount.
const SAVE_DEBOUNCE_MS = 1000;

function LabelRow({ section, entryKey, langCode, storedValue, onSave, query, enHit, trHit }) {
  const [draft, setDraft] = useState(storedValue);
  const identity = `${langCode}|${section}|${entryKey}`;
  const [bound, setBound] = useState(identity);

  const timerRef = useRef(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const idRef = useRef({ langCode, section, entryKey });

  // Re-sync when the cell identity changes, flushing the old cell first.
  if (bound !== identity) {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
      const o = idRef.current;
      onSaveRef.current(o.langCode, o.section, o.entryKey, draftRef.current);
    }
    setBound(identity);
    setDraft(storedValue);
  }
  idRef.current = { langCode, section, entryKey };

  // Pick up a saved value coming back from the server when not typing.
  useEffect(() => {
    if (!timerRef.current) setDraft(storedValue);
  }, [storedValue]);

  const save = (value) => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    onSaveRef.current(langCode, section, entryKey, value);
  };

  useEffect(() => () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      const o = idRef.current;
      onSaveRef.current(o.langCode, o.section, o.entryKey, draftRef.current);
    }
  }, []);

  return (
    <tr>
      <td className={`lang-setup-key-cell ${enHit}`}>
        <code><Highlighted text={entryKey} q={enHit ? query : ''} /></code>
      </td>
      <td className={trHit}>
        <input
          type="text"
          value={draft}
          onChange={(e) => {
            const v = e.target.value;
            setDraft(v);
            if (timerRef.current) clearTimeout(timerRef.current);
            timerRef.current = setTimeout(() => save(v), SAVE_DEBOUNCE_MS);
          }}
          onBlur={() => save(draftRef.current)}
          placeholder={entryKey}
        />
      </td>
    </tr>
  );
}
