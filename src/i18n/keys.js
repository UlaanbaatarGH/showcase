// FIX509: registry of i18n keys used in the app.
//
// Convention (mirrors the spec):
//   - The KEY is also the default English label.
//     `t('Cancel')` returns 'Cancel' until a language overrides it.
//   - Each key is scoped to a section. The section name follows the
//     'n. title' convention picked from the parent FIX entry, e.g.
//     'FIX420 Contact panel' → section '420. Contact panel'.
//   - Keys are unique *within their section*. Two `{Cancel}` in
//     different FIX sections are two separate registry entries
//     (and two separate translation cells in the language panel).
//   - Keys read like displayed phrases (sentence case, spaces).
//     This is also how they appear in the spec inside `{}`:
//       `{Subject}`, `{Send}`, `{Email addr for reply}`.
//     Runtime data placeholders (e.g. `{user}`, `{selected-item1}`)
//     are visually distinct because they're kebab-case identifiers.
//
// The Language setup panel reads I18N_KEYS to list the keys to translate.
// Keys passed literally to t()/tr() are collected by
// `node scripts/i18n-keys.js` into keys.generated.js — rerun it after
// wiring new labels. MANUAL_KEYS holds the keys the script cannot see:
// labels passed to t() through a variable, and keys used only by the
// backend.
import { GENERATED_KEYS } from './keys.generated.js';

const MANUAL_KEYS = [
  // FIX370.4.2.11.1 change types (ChangeDetailsPopup, import result check)
  ...['New item', 'Updated item', 'Deleted item', 'Updated item Ref', 'New property', 'Updated property name']
    .map((key) => ({ key, section: '370. Gsheet import' })),
  // FIX413 IP info dialog field labels (VisitsPanel)
  ...['IP', 'City', 'Region', 'Country', 'Country name', 'Postal', 'Latitude', 'Longitude', 'Timezone', 'ASN', 'Org']
    .map((key) => ({ key, section: '413. Visits panel/IP address stats tab' })),

  // FIX422 Automatic message reply (auto-reply email content).
  // The keys carry their own runtime placeholders ({project-name},
  // {date-time-ddd-dd-hh-mm}) which the backend substitutes after
  // the per-language lookup.
  { key: 'Thank you for your message',
    section: '422. Automatic message reply' },
  { key: 'Thank you for your message about "{project-name}" on {date-time-ddd-dd-hh-mm}.',
    section: '422. Automatic message reply' },
  { key: 'We will reply soon.',
    section: '422. Automatic message reply' },
  { key: '(This is an automated acknowledgement; please do not reply to this address.)',
    section: '422. Automatic message reply' },
];

const seen = new Set();
export const I18N_KEYS = [...GENERATED_KEYS, ...MANUAL_KEYS].filter((e) => {
  const id = `${e.section}\u0000${e.key}`;
  if (seen.has(id)) return false;
  seen.add(id);
  return true;
});
