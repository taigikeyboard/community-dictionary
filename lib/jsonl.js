// The check every JSONL data file shares (official shards, official/examples.jsonl, equivalents/):
// one JSON value per line, each in canonical form, in strictly increasing order, a final newline.

// `text` of the file at `path` → { items (the lines that pass), errors }. `lineErrors(item)` (may be
// async) returns a line's own errors; `serialize(item)` its canonical line; `order(item)` its sort key,
// compared in code units, each strictly after the previous passing line's (`orderMessage` says so).
export async function checkJsonl(path, text, { lineErrors, serialize, order, orderMessage }) {
  const errors = [];
  const items = [];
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
    if (found.length === 0 && previous !== undefined && order(previous) >= order(item)) found.push(orderMessage);
    errors.push(...found.map((e) => `${at}: ${e}`));
    if (found.length === 0) items.push(item);
  }
  return { items, errors };
}
