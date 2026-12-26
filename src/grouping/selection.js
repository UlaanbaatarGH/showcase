// Selection of group values in <panel-item-grouping>:
// null = 'All', otherwise { anchor, keys } where anchor is the value a
// Shift-click extends from and keys the selected values.

const single = (key) => ({ anchor: key, keys: [key] });

// Selection after a click on value `key`. `orderedKeys`: the listed values,
// in display order.
export function clickValue(selection, key, orderedKeys, { shift = false, ctrl = false } = {}) {
  if (shift && selection) {
    // SC 261226-1: Shift-click extends the selection from the anchor, in
    // either direction.
    const a = orderedKeys.indexOf(selection.anchor);
    const z = orderedKeys.indexOf(key);
    if (a < 0 || z < 0) return single(key);
    return {
      anchor: selection.anchor,
      keys: orderedKeys.slice(Math.min(a, z), Math.max(a, z) + 1),
    };
  }
  if (ctrl && selection) {
    // SC 261226-2: Ctrl-click adds the value to the selection; on a selected
    // value, removes it.
    const keys = selection.keys.includes(key)
      ? selection.keys.filter((k) => k !== key)
      : [...selection.keys, key];
    return keys.length > 0 ? { anchor: key, keys } : null;
  }
  // SC 261206-570: click selects this value only; clicking the only selected
  // value clears it.
  if (!shift && !ctrl && selection?.keys.length === 1 && selection.keys[0] === key) return null;
  return single(key);
}
