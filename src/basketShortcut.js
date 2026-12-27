// SC 261227-8 Key shortcut of an External Basket: 'a', '4', 'Ctrl-4',
// 'Shift-a'... The same function reads the keys typed in the
// Admin/Baskets panel and in the gallery, so both always agree.

// Shift is left out for digits: a French keyboard needs it to type them.
export function shortcutFromEvent(e) {
  if (e.key.length !== 1 || e.key === ' ') return '';
  const isDigit = /^[0-9]$/.test(e.key);
  // AltGr reports Ctrl + Alt: the typed character is enough.
  const altGr = !!e.getModifierState?.('AltGraph');
  return [
    (e.ctrlKey || e.metaKey) && !altGr && 'Ctrl',
    e.altKey && !altGr && 'Alt',
    e.shiftKey && !isDigit && 'Shift',
    e.key.toLowerCase(),
  ].filter(Boolean).join('-');
}

// '0' clears my rating, '9' flags the Item (FIX525.3.4 / FIX525.3.5).
export const RESERVED_SHORTCUTS = ['0', '9'];
