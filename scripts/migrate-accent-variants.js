// One-off data round (maintainer 2026-12-01; roadmap § Accent variants on one card): splits iTaigi's
// "a/b" Tâi-lô into readings, puts accent variants of one Hanji on one headword (an official one when a
// variant is official), and drops iTaigi files that repeat an official reading with nothing added.
// Dry run by default: `node scripts/migrate-accent-variants.js [--write] [--report <dir>]`. Rerunnable;
// delete once pushed.

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENTRIES_DIR, entryKey, normalizeHanji, serializeEntry } from '../lib/entry.js';
import { OFFICIAL_DIR } from '../lib/official.js';

const ROOT = join(import.meta.dirname, '..');
const args = process.argv.slice(2);
const WRITE = args.includes('--write');
const REPORT_DIR = args.includes('--report') ? args[args.indexOf('--report') + 1] : null;
const MAX_TAGS = 5;

// Slash readings whose parts are not each a whole reading of the Hanji, written out by hand (file key →
// readings). Where a part left a syllable out, it is filled from the other part.
const HAND = {
  '00e84cc9f5a27da2': ['tsām ke-bah', 'tsām kue-bah'],
  '058c61fc4da4e3f4': ['tshê-ke-àn-lōo', 'tshuê-kue-àn-lōo'],
  '0aba020e4e9e765e': ['tshit-thô siat-si', 'thit-thô siat-si'],
  '12a71fa439205212': ['Bí-kî-tshí', 'Bí-kî-tshú'],
  '16a1c33bb460633c': ['háu-ke', 'háu-kue'],
  '2a4d6621dbc8f89f': ['phóo-kî-lia̍k-á', 'phóo-kî-lio̍k-á'],
  '2f7db4f9d045add8': ['Hái-ti-á', 'Hái-tu-á'],
  '3012dc205be1b2c7': ['kóng Tâi-gí', 'kóng Tâi-gú'],
  '3474bd772cef1f29': ['lâm-iûnn-á', 'lâm-iônn-á'],
  '39bdacbabc93e408': ['gia̍h kóo-á-sìnn khì hap pue-lâi-pue-khì ê hué-kim-koo', 'gia̍h kóo-á-sìnn khì hop pue-lâi-pue-khì ê hué-kim-koo'],
  '3eccf28fffa67367': ['bo̍k-tiûnn-bu̍t-gú', 'bo̍k-tiûnn-bu̍t-gí'],
  '415a46f7f8e3610b': ['tuè hái-íng tsiūnn-lo̍h', 'tè hái-íng tsiūnn-lo̍h'],
  '449603b181254eba': ['tsia̍h-pá--buē', 'tsia̍h-pá--bē'],
  '5379808d9c2f32de': ['kài-hué-tsháu', 'kài-hé-tsháu'],
  '54d5bdd8cf57a829': ['Guá teh-beh bē-hù--ah', 'Guá teh-bueh buē-hù--ah'],
  '5cea62cb97863be0': ['tshàu-tshènn-ku-á', 'tshàu-tshìnn-ku-á'],
  '62c8a1d0830caaa5': ['lo̍k-kôo-á-muâi', 'lo̍k-kôo-á-bê'],
  '62f55436ad159c6d': ['phàng-kiàn', 'phàng-kìnn', 'phah-m̄-kìnn'],
  '634662775710d2fa': ['bué tshia-phiò', 'bé tshia-phiò'],
  '708ec583b8d51fe5': ['tsiânn tsē', 'tsiânn tsuē'],
  '712f7818c36c4247': ['muê-á-ke', 'muê-á-kue'],
  '7eb4511255de30a3': ['bah-kin', 'bah-kun', 'bah-kirn'],
  '7fbc968c19841d53': ['guán ē-hiáu liām', 'gún ē-hiáu liām'],
  '9994228b4d41e7a0': ['tsin tsē', 'tsin tsuē'],
  'a35b4efd909cb290': ['guán-tau', 'gún-tau'],
  'b4b67709ae221c9a': ['hun-bué', 'hun-bé'],
  'b0bbd1167b456bbc': ['tsò gue̍h-lâi', 'tsuè-ge̍h-lāi'],
  'b91dc9c3fe025e75': ['kah king-kah-thâu pênn khuah', 'kah king-kah-thâu pînn khuah'],
  'bc0fa068eccd0c3a': ['lí beh khì toh', 'lí beh khì tah'],
  'be464d51c4fb74c2': ['liâu-khue', 'liâu-khe'],
  'bf66168fef6329ca': ['pau-bīn-phuê', 'pau-bīn-phê'],
  'bff562a8f9749fa4': ['tāi sòo-kì', 'tāi sòo-kù'],
  'c81015300d1bc912': ['pò niáu-tshí-á-uan', 'pò niáu-tshú-á-uan'],
  'd18721444b52291e': ['sué-kiat-tsing', 'sé-kiat-tsing'],
  'd27732be4f942ca2': ['bē-su-leh', 'buē-su-leh'],
  'd6aa5c029d0a839a': ['tē-thâu tshenn-soo', 'tē-thâu tshinn-soo'],
  'de2d67998f4aecea': ['tshut-lâi puânn-nuá tsá-bān lóng sī ài hîng--ê', 'tshut-lâi puânn-nuá tsá-bān lóng sī ài huân--ê'],
  'e24dd3f4ae00c319': ['sī siánn-lâng', 'sī siáng'],
  'e447ae2e67a788d9': ['gâu khǹg-huè', 'gâu khǹg-hè'],
  'e4bec522605791e8': ['pit-tshú', 'pit-tshí'],
  'e8405809ef471d9d': ['be-á-lìng-kuh', 'me-á-lìng-kuh'],
  'e91d9d93ccc6a09f': ['lâm-iûnn tāi-á', 'lâm-iônn tāi-á'],
  'eea640979dbc8208': ['khòng-han-tsî', 'khòng-han-tsû'],
  'f3db479536a2f150': ['ling-pân', 'ni-pân', 'lin-pân'],
  'ffea79c5d8c11936': ['siáu-kū-tàn', 'siáu-kī-tàn'],
};
// Slash in the Hanji too (two spellings, or two different words): left as written, listed.
const KEEP = new Set(['054d7e542979801a', '1031f68fbbc7d0b7', '9d42e926ad60baaa']);

const hanjiChars = (hanji) => [...hanji.normalize('NFC')].filter((c) => !/[\s\p{P}\p{S}]/u.test(c));

// Tâi-lô as aligned syllables: { text, neutral } where neutral marks a syllable after "--".
function syllables(tl) {
  const out = [];
  for (const m of tl.normalize('NFC').toLowerCase().matchAll(/(--)?([^\s\-]+)/g)) {
    const text = m[2].replace(/[^\p{L}\p{M}\d]/gu, '');
    if (text) out.push({ text, neutral: Boolean(m[1]) });
  }
  return out;
}

// Tone marks (Tâi-lô) → tone number; an unmarked syllable is tone 4 when checked (-p/-t/-k/-h), else 1.
const TONE_MARKS = { '́': 2, '̀': 3, '̂': 5, '̌': 6, '̄': 7, '̍': 8, '̋': 9 };
function numbered(syllable) {
  let tone = 0;
  const base = syllable.normalize('NFD').replace(/[̀-ͯ]/g, (mark) => {
    if (TONE_MARKS[mark]) tone = TONE_MARKS[mark];
    return mark === '͘' ? 'o' : '';
  });
  return { base, tone: tone || (/[ptkh]$/.test(base) ? 4 : 1) };
}

// Accent correspondences between 漳 / 泉 / 混合 readings (initial, then final), compared with equal tone.
const INITIAL_GROUPS = [['j', 'l'], ['j', 'g']];
const FINAL_GROUPS = [
  ['e', 'ue', 'er'], ['eh', 'ueh', 'erh'], ['i', 'u', 'ir'], ['in', 'un', 'irn'],
  ['ionn', 'iunn'], ['iong', 'iang'], ['iok', 'iak'], ['ng', 'uinn'], ['enn', 'inn'],
];
const INITIALS = ['tsh', 'ts', 'ph', 'th', 'kh', 'ng', 'p', 't', 'k', 'b', 'g', 'h', 'j', 'l', 'm', 'n', 's'];
const split = (base) => {
  const initial = INITIALS.find((i) => base.startsWith(i) && base.length > i.length) ?? '';
  return [initial, base.slice(initial.length)];
};
const grouped = (groups, x, y) => x === y || groups.some((g) => g.includes(x) && g.includes(y));
function genericVariant(x, y) {
  const [a, b] = [numbered(x), numbered(y)];
  if (a.tone !== b.tone) return false;
  if (a.base === b.base) return true;
  const [[ia, fa], [ib, fb]] = [split(a.base), split(b.base)];
  return grouped(INITIAL_GROUPS, ia, ib) && grouped(FINAL_GROUPS, fa, fb);
}

// Union-find over string ids.
const parent = new Map();
const find = (x) => {
  if (!parent.has(x)) parent.set(x, x);
  while (parent.get(x) !== x) {
    parent.set(x, parent.get(parent.get(x)));
    x = parent.get(x);
  }
  return x;
};
const union = (a, b) => parent.set(find(a), find(b));

// Character syllables 教典 lists as accent readings of one 詞目 (its 語音差異 lines carry `accents`).
const learnedParent = new Map();
const learnedFind = (x) => {
  if (!learnedParent.has(x)) learnedParent.set(x, x);
  while (learnedParent.get(x) !== x) x = learnedParent.get(x);
  return x;
};
const learned = (c, x, y) => learnedParent.has(`${c}|${x}`) && learnedParent.has(`${c}|${y}`) && learnedFind(`${c}|${x}`) === learnedFind(`${c}|${y}`);

// Single-character 教典 詞目 per character and syllable: 這 tse (7898) and 這 tsit (7899) are two words,
// so a 漳泉 rule never makes them one (maintainer 2026-12-01).
const singleWords = new Map(); // "char|syllable" → Set of headword IDs
const twoWords = (c, x, y) => {
  const [hx, hy] = [singleWords.get(`${c}|${x}`), singleWords.get(`${c}|${y}`)];
  return Boolean(hx && hy) && ![...hx].some((h) => hy.has(h));
};

// The readings align character by character and differ only where accents differ: the rules that
// joined the differing syllables ("learned", "generic"), "same" when none differ, or null.
function variants(hanji, a, b) {
  const chars = hanjiChars(hanji);
  const [sa, sb] = [syllables(a), syllables(b)];
  if (/\d/.test(a) || /\d/.test(b) || sa.length !== chars.length || sb.length !== chars.length) return null;
  const rules = new Set();
  for (const [k, c] of chars.entries()) {
    const [x, y] = [sa[k].text, sb[k].text];
    if (sa[k].neutral !== sb[k].neutral) return null;
    if (x === y) continue;
    if (learned(c, x, y)) rules.add('learned');
    else if (!twoWords(c, x, y) && genericVariant(x, y)) rules.add('generic');
    else return null;
  }
  return rules.size ? [...rules].join('+') : 'same';
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

// --- load
const official = [];
for (const name of readdirSync(join(ROOT, OFFICIAL_DIR)).filter((n) => n.endsWith('.jsonl')).sort()) {
  for (const line of readFileSync(join(ROOT, OFFICIAL_DIR, name), 'utf8').split('\n').filter(Boolean)) official.push(JSON.parse(line));
}
const officialByKey = new Map(official.map((r) => [r.key, r]));
const officialHeadwords = new Set(official.map((r) => r.headword));
for (const r of official) {
  const chars = hanjiChars(r.hanji);
  const [syllable] = syllables(r.tl);
  if (r.sources[0].source !== 'kautian' || chars.length !== 1 || !syllable) continue;
  const id = `${chars[0]}|${syllable.text}`;
  if (!singleWords.has(id)) singleWords.set(id, new Set());
  singleWords.get(id).add(r.headword);
}

for (const readings of Map.groupBy(official.filter((r) => r.sources[0].source === 'kautian'), (r) => r.headword).values()) {
  for (const accent of readings.filter((r) => r.accents.length > 0)) {
    for (const other of readings) {
      if (other === accent || other.hanji !== accent.hanji) continue;
      const chars = hanjiChars(accent.hanji);
      const [sa, sb] = [syllables(accent.tl), syllables(other.tl)];
      if (sa.length !== chars.length || sb.length !== chars.length) continue;
      chars.forEach((c, k) => {
        if (sa[k].text !== sb[k].text) learnedParent.set(learnedFind(`${c}|${sa[k].text}`), learnedFind(`${c}|${sb[k].text}`));
      });
    }
  }
}

const files = new Map(); // "login/key" → { login, key, entry, sources: [original file ids] }
for (const login of readdirSync(join(ROOT, ENTRIES_DIR)).sort()) {
  for (const name of readdirSync(join(ROOT, ENTRIES_DIR, login)).sort()) {
    const key = name.slice(0, -'.json'.length);
    files.set(`${login}/${key}`, { login, key, entry: readJson(join(ROOT, ENTRIES_DIR, login, name)), sources: [`${login}/${key}`] });
  }
}
const before = new Map([...files].map(([id, f]) => [id, serializeEntry(f.entry)]));

// --- A: split slash readings, folding parts that land on the same (login, key)
const report = { split: [], kept: [...KEEP], folded: [], ambiguous: [], edges: [], merged: [], unmerged: [], dropped: [] };
const unionList = (a, b) => [...new Set([...a, ...b])];
for (const [id, file] of [...files]) {
  const { entry, login, key } = file;
  if (!entry.tl.includes('/') || KEEP.has(key)) continue;
  let parts = HAND[key];
  if (!parts) {
    parts = entry.tl.split('/').map((p) => p.trim()).filter(Boolean);
    const length = hanjiChars(entry.hanji).length;
    if (parts.some((p) => syllables(p).length !== length)) throw new Error(`${id}: "${entry.tl}" needs a HAND row`);
  }
  files.delete(id);
  report.split.push(`${entry.hanji}\t${entry.tl}\t${parts.join(' | ')}`);
  for (const tl of parts) {
    const partKey = await entryKey(entry.hanji, tl);
    const partId = `${login}/${partKey}`;
    const existing = files.get(partId);
    if (!existing) {
      files.set(partId, { login, key: partKey, entry: { ...entry, tl }, sources: [id] });
      continue;
    }
    const merged = existing.entry;
    const tags = unionList(merged.tags, entry.tags);
    if (tags.length > MAX_TAGS) throw new Error(`${partId}: folding ${id} gives ${tags.length} tags`);
    existing.entry = {
      ...merged,
      tags,
      itaigi_contributors: unionList(merged.itaigi_contributors, entry.itaigi_contributors),
      submitted: merged.submitted < entry.submitted ? merged.submitted : entry.submitted,
    };
    existing.sources.push(id);
    report.folded.push(`${entry.hanji}\t${tl}\t${existing.sources.join(' ')}`);
  }
}

// --- B: group per Hanji. Mandatory unions first: a stored headword, the files one split or fold made,
// a key an official reading holds (compile gives that row the official headword anyway).
const node = (id) => `file:${id}`;
const fileList = [...files.values()];
for (const f of fileList) {
  union(node(`${f.login}/${f.key}`), `head:${f.entry.headword}`);
  for (const source of f.sources) union(node(`${f.login}/${f.key}`), `source:${source}`);
  const reading = officialByKey.get(f.key);
  if (reading) union(node(`${f.login}/${f.key}`), `head:${reading.headword}`);
}
for (const r of official) union(`official:${r.key}`, `head:${r.headword}`);

// Official headwords a component holds; edges never join two.
const officialsOf = new Map();
const officialsIn = (root) => officialsOf.get(root) ?? new Set();
const recount = () => {
  officialsOf.clear();
  for (const h of officialHeadwords) {
    const root = find(`head:${h}`);
    if (!officialsOf.has(root)) officialsOf.set(root, new Set());
    officialsOf.get(root).add(h);
  }
};
recount();
const mandatoryAmbiguous = new Set([...officialsOf].filter(([, heads]) => heads.size > 1).map(([root]) => root));

const readingsByHanji = new Map();
const addReading = (hanji, reading) => {
  const h = normalizeHanji(hanji);
  if (!h) return;
  if (!readingsByHanji.has(h)) readingsByHanji.set(h, []);
  readingsByHanji.get(h).push(reading);
};
for (const f of fileList) addReading(f.entry.hanji, { id: node(`${f.login}/${f.key}`), tl: f.entry.tl, file: f });
for (const r of official) addReading(r.hanji, { id: `official:${r.key}`, tl: r.tl, official: r });

for (const [hanji, readings] of [...readingsByHanji].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
  if (!readings.some((r) => r.file)) continue;
  for (let i = 0; i < readings.length; i++) {
    for (let j = i + 1; j < readings.length; j++) {
      const [a, b] = [readings[i], readings[j]];
      if (a.official && b.official) continue;
      const [ra, rb] = [find(a.id), find(b.id)];
      if (ra === rb) continue;
      const rule = variants(hanji, a.tl, b.tl);
      if (!rule) continue;
      const heads = new Set([...officialsIn(ra), ...officialsIn(rb)]);
      if (heads.size > 1) {
        report.ambiguous.push(`${hanji}\t${a.tl}\t${b.tl}\t${[...heads].join(' ')}`);
        continue;
      }
      union(a.id, b.id);
      officialsOf.set(find(a.id), heads);
      report.edges.push(`${hanji}\t${rule}\t${a.tl}${a.official ? '(官)' : ''}\t${b.tl}${b.official ? '(官)' : ''}`);
    }
  }
}

// Assign: one official headword → it; none → the earliest file's; two (only through mandatory unions) → left.
const components = Map.groupBy(fileList, (f) => find(node(`${f.login}/${f.key}`)));
const earliest = (a, b) => (a.entry.submitted < b.entry.submitted ? a : b.entry.submitted < a.entry.submitted ? b : `${a.login}/${a.key}` < `${b.login}/${b.key}` ? a : b);
for (const [root, members] of components) {
  if (mandatoryAmbiguous.has(root)) {
    report.ambiguous.push(`(split across 詞目)\t${members.map((m) => `${m.entry.hanji} ${m.entry.tl}`).join(' | ')}`);
    continue;
  }
  const heads = [...officialsIn(root)];
  const headword = heads[0] ?? members.reduce(earliest).entry.headword;
  for (const m of members) m.entry = { ...m.entry, headword };
  const readings = new Set(members.map((m) => m.entry.tl));
  if (readings.size > 1 || (heads.length === 1 && members.some((m) => !officialByKey.has(m.key)))) {
    report.merged.push(`${members[0].entry.hanji}\t${heads.length ? '教典/官方' : '社群'}\t${[...readings].join(' | ')}`);
  }
}

// Same Hanji, different cards, at least one community reading: listed for the maintainer.
for (const [hanji, readings] of readingsByHanji) {
  const byHead = Map.groupBy(readings, (r) => find(r.id));
  if (byHead.size < 2 || !readings.some((r) => r.file)) continue;
  report.unmerged.push(`${hanji}\t${[...byHead.values()].map((group) => group.map((r) => `${r.tl}${r.official ? '(官)' : ''}`).join(' / ')).join('  ‖  ')}`);
}

// --- C: an iTaigi file repeating an official reading with nothing added (no tags, meaning, examples,
// note, place, an accent the reading lacks) is dropped (maintainer 2026-12-01).
for (const [id, f] of files) {
  const reading = officialByKey.get(f.key);
  const e = f.entry;
  if (!reading || e.itaigi_contributors.length === 0) continue;
  const bare = e.tags.length === 0 && !e.meaning && !e.note && !e.place && !e.provenance && e.examples.length === 0 && e.editors.length === 0 && !e.display_name;
  if (bare && e.accents.every((a) => reading.accents.includes(a))) {
    files.delete(id);
    report.dropped.push(`${e.hanji}\t${e.tl}\t${id}`);
  }
}

// --- write
const after = new Map([...files].map(([id, f]) => [id, serializeEntry(f.entry)]));
const removed = [...before.keys()].filter((id) => !after.has(id));
const written = [...after].filter(([id, text]) => before.get(id) !== text);
console.log(`split ${report.split.length} files, folded ${report.folded.length}, kept ${report.kept.length}; merged cards ${report.merged.length}; ambiguous ${report.ambiguous.length}; same Hanji left on separate cards ${report.unmerged.length}; dropped ${report.dropped.length}`);
console.log(`files: ${before.size} → ${after.size} (${written.length} written, ${removed.length} removed)`);
if (REPORT_DIR) {
  mkdirSync(REPORT_DIR, { recursive: true });
  for (const [name, lines] of Object.entries(report)) writeFileSync(join(REPORT_DIR, `${name}.tsv`), `${lines.join('\n')}\n`);
}
if (WRITE) {
  for (const id of removed) rmSync(join(ROOT, ENTRIES_DIR, `${id}.json`));
  for (const [id, text] of written) writeFileSync(join(ROOT, ENTRIES_DIR, `${id}.json`), text);
}
