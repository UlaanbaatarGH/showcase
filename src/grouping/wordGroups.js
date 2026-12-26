// SC 261226-3: group values starting with the same word are listed, indented,
// below an encompassing value showing that word.

// First word of a label: up to the first space, without a trailing comma,
// semicolon or colon ('Paris, Nord' -> 'Paris').
const firstWord = (label) => label.trim().split(/\s+/)[0].replace(/[,;:]+$/, '');

// Same word whatever the case and the accents.
const fold = (word) => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// Rows to display for the listed values, in order:
//   { bucket, indented }        a value
//   { word, wordKey, buckets }  an encompassing value, followed by its values
// `isGroupable(bucket)` false leaves the value ungrouped.
export function wordRows(buckets, isGroupable = () => true) {
  const byWord = new Map();
  const wordKeyOf = (b) => (isGroupable(b) ? fold(firstWord(b.label)) : '');
  for (const b of buckets) {
    const k = wordKeyOf(b);
    if (!k) continue;
    if (byWord.has(k)) byWord.get(k).push(b);
    else byWord.set(k, [b]);
  }
  const rows = [];
  const done = new Set();
  for (const b of buckets) {
    const k = wordKeyOf(b);
    const members = byWord.get(k);
    if (!members || members.length < 2) {
      rows.push({ bucket: b, indented: false });
    } else if (!done.has(k)) {
      done.add(k);
      rows.push({ word: firstWord(members[0].label), wordKey: k, buckets: members });
      for (const m of members) rows.push({ bucket: m, indented: true });
    }
  }
  return rows;
}
