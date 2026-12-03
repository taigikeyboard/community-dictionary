#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENTRIES_DIR, entryKey, entryPath, hash16, normalizeHanji, prepareEntry, serializeEntry } from '../lib/entry.js';
import { OFFICIAL_DIR } from '../lib/official.js';

// One-off import of 建中 (luke871016)'s 教育部臺灣台語輸入法 詞庫增補 lists
// (github.com/luke871016/Taigi-Input-method-dictionary-supplement, commit ad55f29, CC BY 4.0;
// copied verbatim to sources/luke871016/, LKK用字 left out by the maintainer 2026-12-03): one
// "漢字,臺灣台語羅馬字" row per reading after a header, credited to luke871016 (maintainer
// 2026-12-03). Dry run unless --write; a rerun after --write writes nothing (every key is then
// held); to redo, delete the files first. Fresh headword IDs are derived from the group's first key
// so a redo gives the same IDs. Delete once pushed.
//
//   node scripts/import-luke871016.js [--write] [--report DIR]
//
// - A reading whose key an official reading or any entry file already holds is left out (it adds
//   nothing: the lists have no accents, meaning or tags).
// - Headwords: readings of one Hanji join when they align character by syllable and differ only by
//   the accent rules of roadmap § Accent variants on one card (教典 語音差異, tone-mark place, 漳泉
//   initials / finals at equal tone), plus tone 6 ~ 7. A new reading joins the one existing
//   headword it fits; new readings fitting none share a fresh headword; fitting two or more
//   existing headwords → a fresh headword, listed as ambiguous. APART readings never join an
//   existing headword. SKIP rows are left out. Existing files are never changed.
//   Same-Hanji readings left on separate cards go to /accent-review.

const ROOT = join(import.meta.dirname, '..');
const args = process.argv.slice(2);
const WRITE = args.includes('--write');
const REPORT_DIR = args.includes('--report') ? args[args.indexOf('--report') + 1] : null;
const SOURCE_DIR = join(ROOT, 'sources/luke871016');
// a learned join that is not the same word: 一 it (counting, 十一 tsa̍p-it) is not 一个 tsi̍t ê
const APART = new Set(['一个\tit ê']);
// the lists' typos, fixed on import (sources/ keeps them as given)
// a row whose reading column repeats its Hanji (no reading given)
const SKIP = new Set(['原住民族委員會,原住民族委員會']);
const TYPOS = new Map([['韻頭\tūn-thâu-', 'ūn-thâu']]);
const IDENTITY = Object.freeze({
  contributor: 'luke871016',
  contributor_id: 8628439,
  display_name: '',
  submitted: '2026-12-03',
  editors: [],
  itaigi_contributors: [],
});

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

// Accent correspondences between 漳 / 泉 / 混合 readings (initial, then final, then tone).
const INITIAL_GROUPS = [['j', 'l'], ['j', 'g']];
const FINAL_GROUPS = [
  ['e', 'ue', 'er'], ['eh', 'ueh', 'erh'], ['i', 'u', 'ir'], ['in', 'un', 'irn'],
  ['ionn', 'iunn'], ['iong', 'iang'], ['iok', 'iak'], ['ng', 'uinn'], ['enn', 'inn'],
];
const TONE_GROUPS = [[6, 7]];
const INITIALS = ['tsh', 'ts', 'ph', 'th', 'kh', 'ng', 'p', 't', 'k', 'b', 'g', 'h', 'j', 'l', 'm', 'n', 's'];
const split = (base) => {
  const initial = INITIALS.find((i) => base.startsWith(i) && base.length > i.length) ?? '';
  return [initial, base.slice(initial.length)];
};
const grouped = (groups, x, y) => x === y || groups.some((g) => g.includes(x) && g.includes(y));
function genericVariant(x, y) {
  const [a, b] = [numbered(x), numbered(y)];
  if (!grouped(TONE_GROUPS, a.tone, b.tone)) return false;
  if (a.base === b.base) return true;
  const [[ia, fa], [ib, fb]] = [split(a.base), split(b.base)];
  return grouped(INITIAL_GROUPS, ia, ib) && grouped(FINAL_GROUPS, fa, fb);
}

// Union-find over string ids.
function unionFind() {
  const parent = new Map();
  const find = (x) => {
    if (!parent.has(x)) parent.set(x, x);
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  return { find, union: (a, b) => parent.set(find(a), find(b)) };
}

// --- load official readings and entry files
const official = [];
for (const name of readdirSync(join(ROOT, OFFICIAL_DIR)).filter((n) => /^[0-9a-f]{2}\.jsonl$/.test(n)).sort()) {
  for (const line of readFileSync(join(ROOT, OFFICIAL_DIR, name), 'utf8').split('\n').filter(Boolean)) official.push(JSON.parse(line));
}
const existing = [...official.map((r) => ({ key: r.key, hanji: r.hanji, tl: r.tl, headword: r.headword, official: true }))];
for (const login of readdirSync(join(ROOT, ENTRIES_DIR)).sort()) {
  for (const name of readdirSync(join(ROOT, ENTRIES_DIR, login)).sort()) {
    const e = JSON.parse(readFileSync(join(ROOT, ENTRIES_DIR, login, name), 'utf8'));
    existing.push({ key: name.slice(0, -'.json'.length), hanji: e.hanji, tl: e.tl, headword: e.headword, official: false });
  }
}
const takenKeys = new Set(existing.map((r) => r.key));

// Character syllables 教典 lists as accent readings of one 詞目 (its 語音差異 lines carry `accents`).
const learnedSets = unionFind();
const learnedIds = new Set();
const learned = (c, x, y) => learnedIds.has(`${c}|${x}`) && learnedIds.has(`${c}|${y}`) && learnedSets.find(`${c}|${x}`) === learnedSets.find(`${c}|${y}`);
const kautian = official.filter((r) => r.sources[0].source === 'kautian');
for (const readings of Map.groupBy(kautian, (r) => r.headword).values()) {
  for (const accent of readings.filter((r) => r.accents.length > 0)) {
    for (const other of readings) {
      if (other === accent || other.hanji !== accent.hanji) continue;
      const chars = hanjiChars(accent.hanji);
      const [sa, sb] = [syllables(accent.tl), syllables(other.tl)];
      if (sa.length !== chars.length || sb.length !== chars.length) continue;
      chars.forEach((c, k) => {
        if (sa[k].text === sb[k].text) return;
        learnedIds.add(`${c}|${sa[k].text}`).add(`${c}|${sb[k].text}`);
        learnedSets.union(`${c}|${sa[k].text}`, `${c}|${sb[k].text}`);
      });
    }
  }
}

// Single-character 教典 詞目 per character and syllable: 這 tse and 這 tsit are two words, so a rule
// never makes them one (maintainer 2026-12-01).
const singleWords = new Map(); // "char|syllable" → Set of headword IDs
for (const r of kautian) {
  const chars = hanjiChars(r.hanji);
  const [syllable] = syllables(r.tl);
  if (chars.length !== 1 || !syllable) continue;
  const id = `${chars[0]}|${syllable.text}`;
  if (!singleWords.has(id)) singleWords.set(id, new Set());
  singleWords.get(id).add(r.headword);
}
const twoWords = (c, x, y) => {
  const [hx, hy] = [singleWords.get(`${c}|${x}`), singleWords.get(`${c}|${y}`)];
  return Boolean(hx && hy) && ![...hx].some((h) => hy.has(h));
};

// The readings align character by syllable and differ only where accents differ: the rules that
// joined the differing syllables, "same" when none differ, or null.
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

// --- read the list
const report = { duplicate: [], invalid: [], joined: [], fresh: [], ambiguous: [], unmerged: [] };
const fresh = new Map(); // key → { key, hanji, tl }
const rows = readdirSync(SOURCE_DIR).filter((n) => n.endsWith('.csv')).sort().flatMap((name) => {
  const [header, ...lines] = readFileSync(join(SOURCE_DIR, name), 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (header !== '漢字,臺灣台語羅馬字') throw new Error(`${name}: unexpected header "${header}"`);
  return lines;
});
for (const line of rows.filter((l) => !SKIP.has(l))) {
  const [hanji, given, ...rest] = line.split(',');
  if (rest.length > 0 || !given) throw new Error(`unexpected row "${line}"`);
  const tl = TYPOS.get(`${hanji}\t${given}`) ?? given;
  const key = await entryKey(hanji, tl);
  if (takenKeys.has(key)) report.duplicate.push(`${hanji}\t${tl}`);
  else if (!fresh.has(key)) fresh.set(key, { key, hanji: normalizeHanji(hanji), tl: tl.trim() });
}

// --- headwords
const sets = unionFind();
const node = (key) => `new:${key}`;
const existingByHanji = Map.groupBy(existing, (r) => normalizeHanji(r.hanji));
const freshByHanji = Map.groupBy(fresh.values(), (r) => r.hanji);
const fits = new Map(); // new node → Set of existing headwords it fits
for (const [hanji, news] of freshByHanji) {
  for (let i = 0; i < news.length; i++) {
    for (let j = i + 1; j < news.length; j++) if (variants(hanji, news[i].tl, news[j].tl)) sets.union(node(news[i].key), node(news[j].key));
    const heads = new Set((APART.has(`${hanji}\t${news[i].tl}`) ? [] : existingByHanji.get(hanji) ?? []).filter((r) => variants(hanji, news[i].tl, r.tl)).map((r) => r.headword));
    fits.set(node(news[i].key), heads);
  }
}
const components = Map.groupBy(fresh.values(), (r) => sets.find(node(r.key)));
const headwordOf = new Map(); // key → headword
for (const members of components.values()) {
  const heads = new Set(members.flatMap((m) => [...fits.get(node(m.key))]));
  const readings = members.map((m) => m.tl).join(' / ');
  let headword;
  if (heads.size === 1) {
    [headword] = heads;
    report.joined.push(`${members[0].hanji}\t${readings}\t${(existingByHanji.get(members[0].hanji) ?? []).filter((r) => r.headword === headword).map((r) => r.tl + (r.official ? '(官)' : '')).join(' / ')}`);
  } else {
    headword = await hash16(`luke871016\n${members.map((m) => m.key).sort()[0]}`);
    if (heads.size > 1) report.ambiguous.push(`${members[0].hanji}\t${readings}\t${[...heads].join(' ')}`);
    else report.fresh.push(`${members[0].hanji}\t${readings}`);
  }
  for (const m of members) headwordOf.set(m.key, headword);
}
// same Hanji, still on separate cards: what /accent-review will list
for (const [hanji, news] of freshByHanji) {
  const others = existingByHanji.get(hanji) ?? [];
  const byHead = Map.groupBy([...news.map((r) => ({ ...r, headword: headwordOf.get(r.key) })), ...others], (r) => r.headword);
  if (byHead.size > 1) report.unmerged.push(`${hanji}\t${[...byHead.values()].map((g) => g.map((r) => r.tl + (r.official ? '(官)' : '')).join(' / ')).join('  ‖  ')}`);
}

// --- entries
const files = [];
for (const r of fresh.values()) {
  const { entry, issues } = prepareEntry({
    hanji: r.hanji,
    tl: r.tl,
    headword: headwordOf.get(r.key),
    accents: [],
    tags: [],
    place: '',
    meaning: '',
    examples: [],
    note: '',
    provenance: '',
    ...IDENTITY,
  });
  if (issues.length > 0) report.invalid.push(`${r.hanji}\t${r.tl}\t${issues.map((i) => i.code).join(' ')}`);
  else files.push([entryPath(IDENTITY.contributor, r.key), serializeEntry(entry)]);
}

const count = (name) => report[name].length;
console.log(`rows → ${fresh.size} new readings (${count('duplicate')} already held, ${count('invalid')} invalid)`);
console.log(`headwords: ${count('joined')} groups join an existing headword, ${count('fresh')} new, ${count('ambiguous')} ambiguous; ${count('unmerged')} Hanji left for /accent-review`);
if (REPORT_DIR) {
  mkdirSync(REPORT_DIR, { recursive: true });
  for (const [name, lines] of Object.entries(report)) writeFileSync(join(REPORT_DIR, `${name}.tsv`), `${lines.join('\n')}\n`);
}
if (count('invalid') > 0) {
  console.error(report.invalid.join('\n'));
  process.exit(1);
}
if (WRITE) {
  for (const [path, text] of files) {
    if (existsSync(join(ROOT, path))) throw new Error(`${path} exists`);
    writeFileSync(join(ROOT, path), text);
  }
  console.log(`wrote ${files.length} files`);
}
