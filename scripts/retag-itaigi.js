#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkEntryFile, ENTRIES_DIR, fromItaigi, serializeEntry } from '../lib/entry.js';
import { OFFICIAL_DIR } from '../lib/official.js';
import { readOdsSheets } from './import-official.js';
import { categoryTags, inTagOrder, splitCategories } from './official-tags.js';
import { TAG_BY_NAME, TAGS } from '../site/tags.js';

// Gives iTaigi files the two-level tags' children (roadmap § Two-level tags, phase T4): a file whose
// reading (key) or headword has an official line from 教典 swaps each group tag G for the tags its
// 詞目s' 分類 give under G, or that came out of G when T3 moved them (衣帽鞋襪 … from 家私, 婚喪喜慶
// from 宗教), so a 衣帽鞋襪 word's 家私 becomes 衫仔褲. A G no 分類 speaks to stays, and so do the
// files with no 教典 line. Contributors' own files are left alone, and so is a file whose tags only
// would reorder. Rerunnable: the swap is a fixed point (a group a 分類 gives itself, 時間節令's 時間,
// swaps for itself).
//
//   node scripts/retag-itaigi.js [--write]   → dry run (counts and a sample) unless --write

const root = fileURLToPath(new URL('..', import.meta.url));
const ITAIGI_DIR = `${ENTRIES_DIR}/taigikeyboard`;
const KAUTIAN_ODS = 'sources/kautian/kautian.ods';

// 教典 分類 whose tags T3 moved to a new group, by the group they were in before
const MOVED_FROM = { 衣帽鞋襪: '家私', 珠寶飾品: '家私', '理容、化妝': '家私', 縫紉洗熨: '家私', 婚喪喜慶: '宗教' };
for (const category of Object.keys(MOVED_FROM)) {
  if (categoryTags(category).length === 0) throw new Error(`retag-itaigi: MOVED_FROM ${category} is no 教典 分類 official-tags.js maps`);
}

const groupOf = new Map(TAGS.flatMap((group) => [[group.name, group.name], ...group.children.map((child) => [child.name, group.name])]));
const isGroup = (name) => groupOf.get(name) === name;

// A file's tags with each group swapped for what `categories` give under it, then deduplicated:
// the site's tags in their order, less a group beside its own child, then any of the file's own.
export function retagTags(tags, categories) {
  const swapped = tags.flatMap((tag) => {
    if (!isGroup(tag)) return [tag];
    const under = categories.flatMap((category) => categoryTags(category).filter((t) => groupOf.get(t) === tag || MOVED_FROM[category] === tag));
    return under.length > 0 ? under : [tag];
  });
  return [...inTagOrder(swapped), ...[...new Set(swapped)].filter((tag) => !TAG_BY_NAME.has(tag))];
}

// iTaigi files [{ path, key, entry }] + official lines + 教典 詞目id → 分類 cell → the files whose
// tags change, as { path, before, after, text }. A file's 分類 are those of every 教典 詞目 named by
// the official line of its key or by any line of its headword.
export function planRetag(files, lines, categoriesOf) {
  const kautianIds = (line) => line.sources.filter((s) => s.source === 'kautian').map((s) => s.id);
  const idsByKey = new Map(lines.map((line) => [line.key, kautianIds(line)]));
  const idsByHeadword = new Map();
  for (const line of lines) idsByHeadword.set(line.headword, [...(idsByHeadword.get(line.headword) ?? []), ...kautianIds(line)]);
  const plan = [];
  for (const { path, key, entry } of files) {
    if (!fromItaigi(entry)) continue;
    const ids = new Set([...(idsByKey.get(key) ?? []), ...(idsByHeadword.get(entry.headword) ?? [])]);
    if (ids.size === 0) continue;
    const categories = [...new Set([...ids].flatMap((id) => splitCategories(categoriesOf.get(id) ?? '')))];
    const after = retagTags(entry.tags, categories);
    // the same tags in another order: left as written
    if (after.length === entry.tags.length && after.every((tag) => entry.tags.includes(tag))) continue;
    plan.push({ path, before: entry.tags, after, text: serializeEntry({ ...entry, tags: after }) });
  }
  return plan;
}

function loadInputs() {
  const files = readdirSync(join(root, ITAIGI_DIR))
    .filter((name) => name.endsWith('.json'))
    .map((name) => ({ path: `${ITAIGI_DIR}/${name}`, key: name.slice(0, -'.json'.length), entry: JSON.parse(readFileSync(join(root, ITAIGI_DIR, name), 'utf8')) }));
  const lines = readdirSync(join(root, OFFICIAL_DIR))
    .filter((name) => /^[0-9a-f]{2}\.jsonl$/.test(name))
    .flatMap((name) => readFileSync(join(root, OFFICIAL_DIR, name), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)));
  const xml = execFileSync('unzip', ['-p', join(root, KAUTIAN_ODS), 'content.xml'], { maxBuffer: 512 * 1024 * 1024 }).toString('utf8');
  const [, ...headwords] = readOdsSheets(xml, ['詞目']).詞目;
  const categoriesOf = new Map(headwords.map(([id, , , , cell = '']) => [id, cell]));
  return { files, lines, categoriesOf };
}

if (import.meta.main) {
  const write = process.argv.includes('--write');
  const { files, lines, categoriesOf } = loadInputs();
  const plan = planRetag(files, lines, categoriesOf);
  // every file checked before the first is written
  for (const { path, text } of plan) {
    const { errors } = await checkEntryFile(path, text);
    if (errors.length > 0) throw new Error(`retag-itaigi: ${path}: ${errors.join('; ')}`);
  }
  const swaps = Map.groupBy(plan, ({ before, after }) => `${before.join(' ')} → ${after.join(' ')}`);
  for (const [swap, changed] of [...swaps].sort((a, b) => b[1].length - a[1].length).slice(0, 30)) console.log(`${changed.length}\t${swap}`);
  if (write) for (const { path, text } of plan) writeFileSync(join(root, path), text);
  console.log(`retag-itaigi: ${plan.length} of ${files.length} iTaigi files ${write ? 'retagged' : 'would change (dry run; --write to apply)'}`);
}
