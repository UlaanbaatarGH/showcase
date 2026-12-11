import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { listLanguages } from '../data/backend.js';

// FIX509 <panel-language-setup> runtime:
//   - LanguageProvider loads the language list once on mount and
//     exposes t(), which resolves keys: UI language → server-default
//     → key literal (the EN reference text).
//   - UI language = server-default (EN) until a language switch
//     exists. activeCode is only the column edited in the Language
//     tab (localStorage > browser > default); it does not drive the UI.
//   - Listens to the 'language:updated' event so the setup panel can
//     refetch after edits without a page reload.
const LanguageContext = createContext(null);

const ACTIVE_LANG_KEY = 'sc-active-lang';

function substVars(out, vars) {
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      out = out.split(`{${name}}`).join(value == null ? '' : String(value));
    }
  }
  return out;
}

// FIX509 tr(section, key, vars): translator for code outside React
// components (data layer, import checks, helpers). Uses the provider's
// current t(); before the provider mounts it returns the EN key.
let currentT = null;
export function tr(section, key, vars) {
  if (currentT) return currentT(section, key, vars);
  return substVars(key, vars && typeof vars === 'object' ? vars : null);
}

// Browser language can look like 'fr-FR'; normalize to the bare
// primary tag so 'fr-FR' and 'fr-CA' both match a 'fr' language row.
function normalizeBrowserLang() {
  const raw =
    (typeof navigator !== 'undefined' && (navigator.language || (navigator.languages && navigator.languages[0]))) || '';
  return raw.split('-')[0].toLowerCase();
}

function readStoredActive() {
  try {
    return localStorage.getItem(ACTIVE_LANG_KEY) || '';
  } catch {
    return '';
  }
}

export function LanguageProvider({ children }) {
  const [languages, setLanguages] = useState([]);
  const [activeCode, setActiveCodeState] = useState(() => readStoredActive());

  const reload = useCallback(() => {
    listLanguages()
      .then(setLanguages)
      .catch(() => setLanguages([]));
  }, []);

  useEffect(() => { reload(); }, [reload]);
  useEffect(() => {
    const onUpdated = () => reload();
    window.addEventListener('language:updated', onUpdated);
    return () => window.removeEventListener('language:updated', onUpdated);
  }, [reload]);

  // Pick an active language once the list arrives. Priority:
  //   1. previous user choice (localStorage)
  //   2. browser language, if a row matches its primary tag
  //   3. server-side default flag
  //   4. first language in the list
  useEffect(() => {
    if (!languages || languages.length === 0) return;
    const has = (c) => c && languages.some((l) => l.code === c);
    if (has(activeCode)) return;
    const browser = normalizeBrowserLang();
    const fallback =
      (has(browser) && browser) ||
      languages.find((l) => l.is_default)?.code ||
      languages[0]?.code ||
      '';
    if (fallback && fallback !== activeCode) {
      setActiveCodeState(fallback);
    }
  }, [languages, activeCode]);

  const setActiveCode = useCallback((code) => {
    setActiveCodeState(code);
    try {
      if (code) localStorage.setItem(ACTIVE_LANG_KEY, code);
      else localStorage.removeItem(ACTIVE_LANG_KEY);
    } catch { /* ignore */ }
  }, []);

  const activeLang = useMemo(
    () => languages.find((l) => l.code === activeCode) || null,
    [languages, activeCode],
  );
  const defaultLang = useMemo(
    () => languages.find((l) => l.is_default) || null,
    [languages],
  );
  // FIX509 UI language: pinned to the default (EN) until a switch exists.
  const uiLang = defaultLang;

  // FIX509 resolution order: active → default → key literal.
  // Keys are scoped to a section ('420. Contact panel', …) so the
  // same English text can carry different translations in different
  // FIX contexts. Resolution looks up `labels[section][key]`.
  //
  // Three call shapes (after section-binding via useT(section)):
  //   t('Send')                         -> 'Send' (or its translation)
  //   t('Welcome {user}', { user })     -> '{user}' replaced after lookup
  //   t('Send', 'override-fallback')    -> string fallback when no
  //                                        translation exists (rare)
  const t = useCallback((section, key, varsOrFallback) => {
    const isVars =
      varsOrFallback !== null
      && typeof varsOrFallback === 'object';
    const vars = isVars ? varsOrFallback : null;
    const fallback = !isVars ? varsOrFallback : undefined;

    const a = uiLang?.labels?.[section]?.[key];
    const d = defaultLang?.labels?.[section]?.[key];
    return substVars(a || d || (typeof fallback === 'string' ? fallback : key), vars);
  }, [uiLang, defaultLang]);
  currentT = t;

  const value = useMemo(() => ({
    languages,
    activeCode: activeLang?.code || '',
    uiCode: uiLang?.code || '',
    setActiveCode,
    t,
    reload,
  }), [languages, activeLang, uiLang, setActiveCode, t, reload]);

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

// useT(section) returns a t() bound to the given section. Callers do
//   const t = useT('420. Contact panel');
//   t('Cancel')                   // ← scoped lookup
//   t('Welcome {user}', { user }) // ← with placeholder vars
export function useT(section) {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    // Outside provider: degrade gracefully — return the key itself
    // (= the default label by convention) with optional {placeholder}
    // substitution still applied so callers don't crash.
    return (key, varsOrFallback) => {
      const isVars =
        varsOrFallback !== null
        && typeof varsOrFallback === 'object';
      const vars = isVars ? varsOrFallback : null;
      const fallback = !isVars ? varsOrFallback : undefined;
      let out = typeof fallback === 'string' ? fallback : key;
      if (vars) {
        for (const [name, value] of Object.entries(vars)) {
          out = out.split(`{${name}}`).join(value == null ? '' : String(value));
        }
      }
      return out;
    };
  }
  return useCallback(
    (key, varsOrFallback) => ctx.t(section, key, varsOrFallback),
    [ctx, section],
  );
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used inside LanguageProvider');
  return ctx;
}

// Helper for callers (admin UI) that want to broadcast a refresh
// after they POST/PATCH/DELETE a language.
export function notifyLanguageUpdated() {
  window.dispatchEvent(new CustomEvent('language:updated'));
}
