// The check every JSONL data file shares (official shards, the official files by headword, equivalents/,
// etymologies/):
// one JSON value per line, each in canonical form, in increasing order, a final newline.

// `text` of the file at `path` → { items (the lines that pass), errors }. `lineErrors(item)` (may be
// async) returns a line's own errors; `serialize(item)` its canonical line; `order(item)` its sort key,
// compared in code units, each strictly after the previous passing line's (`orderMessage` says so).
// With `unique(item)` lines may share a sort key, in any order, but no two may share its value.
export async function checkJsonl(path, text, { lineErrors, serialize, order, orderMessage, unique }) {
  const errors = [];
  const items = [];
  const seen = new Set();
  const lines = text.split('\n');
  if (lines.pop() !== '') errors.push(`${path}: must end with a newline`);
  for (const [i, line] of lines.entries()) {
    const at = `${path}:${i + 1}`;
    let item;
    try {
      item = JSON.parse(line);
    } catch {
      errors.push(`${at}: not JSON`);
      continue;
    }
    const found = await lineErrors(item);
    if (found.length === 0 && serialize(item) !== line) found.push('line: not in canonical form');
    const previous = items.at(-1);
    if (found.length === 0) {
      const misplaced = previous !== undefined && (unique ? order(previous) > order(item) : order(previous) >= order(item));
      if (misplaced || (unique && seen.has(unique(item)))) found.push(orderMessage);
    }
    errors.push(...found.map((e) => `${at}: ${e}`));
    if (found.length > 0) continue;
    items.push(item);
    if (unique) seen.add(unique(item));
  }
  return { items, errors };
}
