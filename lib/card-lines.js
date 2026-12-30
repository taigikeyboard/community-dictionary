// The JSONL shards holding what the community adds to a card (equivalents/, etymologies/): one line
// per value, keyed by the card's headword, each line crediting who wrote it.

// A shard's lines, each with exactly `fields` in that order; `unique(line)` names a line, once per
// shard. Lines sort by headword in code-unit order, a card's own in the order they were given.
export function cardLines({ fields, unique }) {
  const pick = (line) => Object.fromEntries(fields.map((field) => [field, line[field]]));
  const serialize = (line) => JSON.stringify(pick(line));
  // the first line given keeps its place and source
  const canonical = (lines) => {
    const byName = new Map();
    for (const line of lines) if (!byName.has(unique(line))) byName.set(unique(line), pick(line));
    // the sort is stable, so a card's lines keep their order
    return [...byName.values()].sort((a, b) => (a.headword < b.headword ? -1 : a.headword > b.headword ? 1 : 0));
  };
  // a shard's text (null or '': no such file) as its lines, and lines as a shard's text
  const parse = (text) => (text ?? '').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const shardText = (lines) => `${lines.map(serialize).join('\n')}\n`;
  // a shard's text with `added` after their cards' own lines; a line the shard has keeps its source.
  // → the new text, or null when every line was already there
  const add = (text, added) => {
    const existing = parse(text);
    const merged = canonical([...existing, ...added]);
    return merged.length === existing.length ? null : shardText(merged);
  };
  // a shard's text without `removed` (lines, by `unique`), then with `added`: the lines left keep their
  // place and source → the new text ('' when no line is left), or null when nothing changed
  const edit = (text, { removed, added }) => {
    const names = new Set(removed.map(unique));
    const existing = parse(text);
    const kept = existing.filter((line) => !names.has(unique(line)));
    const merged = canonical([...kept, ...added]);
    if (kept.length === existing.length && merged.length === existing.length) return null;
    return merged.length === 0 ? '' : shardText(merged);
  };
  return { serialize, canonical, parse, shardText, add, edit };
}
