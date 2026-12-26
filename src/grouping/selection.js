// Selection of group values in <panel-item-grouping>:
// null = 'All', otherwise { anchor, keys } where anchor is the clicked
// value(s) a Shift-click extends from and keys the selected values.

const only = (keys) => ({ anchor: keys, keys });

// Selection after a click on `clicked`: the key of one value, or of all the
// values below an encompassing value (SC 261226-3). `orderedKeys`: the
// listed values, in display order.
export function clickValues(selection, clicked, orderedKeys, { shift = false, ctrl = false } = {}) {
  if (shift && selection) {
    // SC 261226-1: Shift-click extends the selection from the anchor, in
    // either direction.
    const anchor = selection.anchor.filter((k) => orderedKeys.includes(k));
    if (anchor.length === 0) return only(clicked);
    const positions = [...anchor, ...clicked].map((k) => orderedKeys.indexOf(k));
    return {
      anchor,
      keys: orderedKeys.slice(Math.min(...positions), Math.max(...positions) + 1),
    };
  }
  const allSelected = !!selection && clicked.every((k) => selection.keys.includes(k));
  if (ctrl && selection) {
    // SC 261226-2: Ctrl-click adds to the selection; when already selected,
    // removes from it.
    const others = selection.keys.filter((k) => !clicked.includes(k));
    const keys = allSelected ? others : [...others, ...clicked];
    return keys.length > 0 ? { anchor: clicked, keys } : null;
  }
  // SC 261206-570: click selects this only; clicking the whole current
  // selection clears it. An encompassing value behaves the same way as a
  // simple one, through all the values below it.
  if (!shift && !ctrl && allSelected && selection.keys.length === clicked.length) return null;
  return only(clicked);
}
