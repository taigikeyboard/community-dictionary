#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { entryKey, fromItaigi } from '../lib/entry.js';
import { count, loadDecisions, loadRows, loadTsv, localDate, option } from './accent-review.js';
import { printEquivalentMoves } from './equivalents.js';
import { planFolds, writeFolds } from './fold.js';
import { parseCsv } from './import-batch.js';
import { HANJI_UNIT_RE, hanjiUnits, readOdsSheets, tsvCell } from './import-official.js';
import { romanize } from './romanize.js';

// The audit (roadmap § Audit): every community reading checked against 教典's own sheets and the
// official lines. A fix a rule proves is written straight away (`auto`); everything else is listed
// for the maintainer (`spelling`), whose verdicts go to docs/audit/fixes.tsv (applied by `apply`
// through scripts/fold.js) or docs/audit/kept.tsv (the reading stays; never listed again).
//
//   node scripts/audit.js report                     → counts per check
//   node scripts/audit.js auto [--write]             → rule-proven fixes (dry run unless --write)
//   node scripts/audit.js spelling [--limit N] [--offset N] [--evidence] → readings to review
//   node scripts/audit.js apply [--date YYYY-MM-DD] [--write] → one date's review fixes
//
// Reads dist/search.json and dist/official.json (run `npm run build` first), the ODS
// sources/kautian/kautian.ods, and with --evidence the corpus at ~/Workspace/taigi-corpus and
// ChhoeTaigiDatabase at ~/Workspace/ChhoeTaigiDatabase (--corpus DIR, --chhoetaigi DIR).

const root = fileURLToPath(new URL('..', import.meta.url));
const FIXES = 'docs/audit/fixes.tsv';
const KEPT = 'docs/audit/kept.tsv';
// the check name of the lines `auto --write` writes (and folds at once; `apply` leaves them out)
const AUTO_CHECK = 'spelling-auto';
const ODS = 'sources/kautian/kautian.ods';
const SHEET_HEADERS = {
  漢字羅馬字對應: ['漢字', '羅馬字', '來源'],
  羅馬字清單: ['羅馬字', '來源'],
};

// ── Tâi-lô text ──

const TONE_MARK_RE = /[̀́̂̄̋̌̍]/gu;
const SYLLABLE = '[\\p{Script=Latin}\\p{M}]+';
const SYLLABLE_RE = new RegExp(SYLLABLE, 'gu');
const IS_SYLLABLE_RE = new RegExp(`^${SYLLABLE}$`, 'u');
const lower = (text) => text.toLowerCase().normalize('NFC');

// A reading's syllables, lowercased: runs of Latin letters and marks (hyphens, spaces, `--` and
// punctuation separate them).
export const syllablesOf = (tl) => lower(tl).match(SYLLABLE_RE) ?? [];

// Where Tâi-lô puts a syllable's mark, first hit wins (the converter's own placement,
// vendor/taigi-converter/src/tl.js, also respells Pe̍h-ōe-jī, so it cannot say "only misplaced").
const TONE_PLACES = [
  (bare) => bare.indexOf('a'),
  (bare) => bare.indexOf('oo'),
  (bare) => (bare.includes('ere') ? bare.indexOf('ere') + 2 : -1),
  (bare) => bare.search(/[eo]/),
  (bare) => (bare.includes('ui') ? bare.indexOf('ui') + 1 : -1),
  (bare) => (bare.includes('iu') ? bare.indexOf('iu') + 1 : -1),
  (bare) => (bare.includes('iri') ? bare.indexOf('iri') + 2 : -1),
  (bare) => bare.search(/[iu]/),
  (bare) => bare.indexOf('ng'),
  (bare) => bare.indexOf('m'),
];

// A syllable with its one tone mark where Tâi-lô puts it: on a, else the first o of oo, else the
// last e of ere (serè), else e or o, else the second vowel of ui / iu, else the last i of iri, else
// i or u, else the n of ng, else m. null when it has no mark, two marks, or nothing to carry one.
export function placeTone(syllable) {
  const decomposed = syllable.normalize('NFD');
  const marks = decomposed.match(TONE_MARK_RE) ?? [];
  if (marks.length !== 1) return null;
  const bare = decomposed.replace(TONE_MARK_RE, '');
  const at = TONE_PLACES.map((place) => place(bare)).find((i) => i >= 0);
  if (at === undefined) return null;
  return (bare.slice(0, at + 1) + marks[0] + bare.slice(at + 1)).normalize('NFC');
}

// `tl` with each syllable `fixed` maps (by its lowercase form) replaced, a first capital kept;
// null when a syllable to replace has a capital past its first letter (no fix guessed).
function replaceSyllables(tl, fixed) {
  let guessed = false;
  const result = tl.replace(SYLLABLE_RE, (written) => {
    const to = fixed.get(lower(written));
    if (to === undefined) return written;
    if (written.slice(1) !== written.slice(1).toLowerCase()) guessed = true;
    return written[0] === written[0].toLowerCase() ? to : to[0].toUpperCase() + to.slice(1);
  });
  return guessed ? null : result;
}

// A Hanji word's units paired with a reading's syllables, [[unit, syllable]], or null when their
// counts differ. A unit that is Latin (N極) pairs with itself and says nothing about Hanji.
export function align(hanji, tl) {
  const units = hanji.match(HANJI_UNIT_RE) ?? [];
  const syllables = syllablesOf(tl);
  if (units.length === 0 || units.length !== syllables.length) return null;
  return units.map((unit, i) => [unit, syllables[i]]);
}

// ── What the official sources attest ──

// The official syllables and Hanji↔syllable pairs: 羅馬字清單 tokens that are syllables,
// 漢字羅馬字對應 (a Latin row is a syllable written without Hanji) and the readings of every official
// line (`officialRows`: 教典 with its 語音差異 and 詞彙比較 readings, 新詞, 學科術語, 工藝), all
// lowercased. Each source has gaps and slips (羅馬字清單 misses gír and holds aì), so the union is
// evidence for review, never proof alone. → { syllables: Set, pairs: Map }
export function kautianEvidence(sheets, officialRows) {
  for (const [name, expected] of Object.entries(SHEET_HEADERS)) {
    const header = sheets[name][0].slice(0, expected.length);
    if (header.join() !== expected.join()) throw new Error(`ODS: ${name} columns are ${header.join(', ')}, expected ${expected.join(', ')}`);
  }
  const syllables = new Set();
  const pairs = new Map();
  const addPair = (unit, syllable) => {
    syllables.add(syllable);
    if (/\p{Script=Han}/u.test(unit)) pairs.set(unit, (pairs.get(unit) ?? new Set()).add(syllable));
  };
  for (const [token] of sheets.羅馬字清單.slice(1)) if (IS_SYLLABLE_RE.test(token ?? '')) syllables.add(lower(token));
  for (const [hanji = '', tl = ''] of sheets.漢字羅馬字對應.slice(1)) {
    const unit = hanji.replace(/^--/, '');
    const syllable = lower(tl.replace(/^--/, ''));
    if (!IS_SYLLABLE_RE.test(syllable)) continue;
    if ([...unit].length === 1) addPair(unit, syllable);
    else if (unit.toLowerCase() === syllable) syllables.add(syllable);
  }
  for (const { hanji, tl } of officialRows) {
    const aligned = align(hanji, tl);
    if (aligned) for (const [unit, syllable] of aligned) addPair(unit, syllable);
    else for (const syllable of syllablesOf(tl)) syllables.add(syllable);
  }
  return { syllables, pairs };
}

// ── The spelling check ──

const ISSUE_RANK = ['syllable', 'tone', 'pair', 'count', 'space'];
// a single hyphen and the spaces around it (a `--` neutral tone is no single hyphen)
const SINGLE_HYPHEN_RE = / *(?<!-)-(?!-) */g;

// The aligned Hanji the official lines read otherwise, never with the (tone-fixed) syllable.
function oddPairs(aligned, { pairs }, moved, unknown) {
  const odd = aligned
    .filter(([unit, s]) => pairs.has(unit) && !pairs.get(unit).has(moved.get(s) ?? s) && !unknown.includes(s))
    .map(([unit, s]) => `${unit} ${s}（官方 ${[...pairs.get(unit)].slice(0, 6).join(' ')}）`);
  return [...new Set(odd)];
}

// Each community reading (no official line holds its key; skipped: readings with "/" or no Latin
// letter) with what the spelling check finds: { row, auto, issues }. A mark is misplaced when
// moving it to where Tâi-lô puts it gives an attested syllable. `auto` is the fix a rule proves:
// no written misplaced syllable is attested itself, only iTaigi files hold the reading, and no
// capital is past a syllable's first letter (the fold may still refuse it: planAuto). Anything
// else is an issue for review, in ISSUE_RANK order:
//   syllable: a syllable no official source writes; tone: a misplaced mark the rule cannot prove;
//   pair: a Hanji the official lines read otherwise, never with this syllable;
//   count: Hanji units ≠ syllables;
//   space: a space beside a single hyphen (segmentation; the line shows the reading without it).
// Readings judged before (`judged`: keys of kept readings and of fix lines' wrong readings) are left out.
export function spellingFindings(rows, evidence, judged = new Set()) {
  const findings = [];
  for (const row of rows) {
    if (row.official || judged.has(row.key)) continue;
    if (!/\p{Script=Latin}/u.test(row.tl) || row.tl.includes('/')) continue;
    const syllables = syllablesOf(row.tl);
    const distinct = [...new Set(syllables)];
    const moved = new Map();
    for (const syllable of distinct) {
      const placed = placeTone(syllable);
      if (placed !== null && placed !== syllable && evidence.syllables.has(placed)) moved.set(syllable, placed);
    }
    const provable = moved.size > 0 && [...moved.keys()].every((s) => !evidence.syllables.has(s));
    const auto = provable && row.attestations.length > 0 && row.attestations.every(fromItaigi) ? replaceSyllables(row.tl, moved) : null;
    // a syllable whose mark is only misplaced is the tone issue's, not an unknown syllable
    const unknown = distinct.filter((s) => !evidence.syllables.has(s) && !moved.has(s));
    const issues = [];
    if (unknown.length > 0) issues.push({ kind: 'syllable', detail: unknown.join(' ') });
    if (moved.size > 0 && !auto) issues.push({ kind: 'tone', detail: [...moved].map(([from, to]) => `${from}→${to}`).join(' ') });
    const aligned = align(row.hanji, row.tl);
    const odd = aligned ? oddPairs(aligned, evidence, moved, unknown) : [];
    if (odd.length > 0) issues.push({ kind: 'pair', detail: odd.join('; ') });
    const units = hanjiUnits(row.hanji);
    if (!aligned && units > 0) issues.push({ kind: 'count', detail: `${units} 字 / ${syllables.length} 音節` });
    const unspaced = row.tl.replace(SINGLE_HYPHEN_RE, '-');
    if (unspaced !== row.tl) issues.push({ kind: 'space', detail: `→ ${unspaced}` });
    if (auto || issues.length > 0) findings.push({ row, auto, issues });
  }
  const rank = (f) => Math.min(...f.issues.map((i) => ISSUE_RANK.indexOf(i.kind)));
  return findings.toSorted((a, b) => rank(a) - rank(b));
}

// One finding on one line for review: `#3 一百 tsi̍t-pà (iTaigi) ‖ syllable: pà ‖ 證據 …`
export function findingLine({ row, issues }, n, evidence = '') {
  const own = row.attestations.filter((a) => !fromItaigi(a)).map((a) => a.contributor);
  return [`#${n} ${row.hanji} ${row.tl} (${own.length > 0 ? own.join(', ') : 'iTaigi'})`, issues.map((i) => `${i.kind}: ${i.detail}`).join('; '), evidence].filter(Boolean).join(' ‖ ');
}

// ── Ledgers ──

// A ledger: a header, then tab-separated lines → objects with `columns`; each `required` column
// must be filled (hanji may be empty: a word with no Hanji; the note may be missing).
function parseLedger(path, columns, required, text) {
  return text
    .split(/\r?\n/)
    .slice(1)
    .filter((line) => line.trim() !== '')
    .map((line, i) => {
      const cells = line.split('\t').map((cell) => cell.trim());
      if (required.some((name) => !cells[columns.indexOf(name)])) throw new Error(`${path}:${i + 2}: needs ${required.join(', ')}, tab-separated`);
      return Object.fromEntries(columns.map((name, at) => [name, cells[at] ?? '']));
    });
}
const FIX_COLUMNS = ['date', 'check', 'hanji', 'wrong', 'right', 'note'];
export const parseAuditFixes = (text) => parseLedger(FIXES, FIX_COLUMNS, ['date', 'check', 'wrong', 'right'], text);
export const parseKept = (text) => parseLedger(KEPT, ['date', 'check', 'hanji', 'tl', 'note'], ['date', 'check', 'tl'], text);

// The keys of readings already judged: kept, or the wrong reading of a fix line.
export const judgedKeys = async (fixes, kept) =>
  new Set(await Promise.all([...fixes.map((f) => entryKey(f.hanji, f.wrong)), ...kept.map((k) => entryKey(k.hanji, k.tl))]));

// fixes.tsv lines planned through the fold; a line it refuses (a contributor's own file, a meaning,
// a reading `refuse` names…) is left out and listed in `refused` with the reason.
const planLines = (rows, lines, refuse, base) => planFolds(rows, lines, { ledger: FIXES, refuse, skipRefused: true }, base);

// The auto fixes as fixes.tsv lines (check AUTO_CHECK), planned through the fold. A reading an
// accent-review decision names (`reviewed`: keys) is refused: fixing it would leave that
// decisions.tsv line naming a spelling no file has. → the fold's plan plus `lines` it accepts
export async function planAuto(rows, findings, date, reviewed = new Set(), base = root) {
  const lines = findings.filter((f) => f.auto).map(({ row, auto }) => ({ date, check: AUTO_CHECK, hanji: row.hanji, wrong: row.tl, right: auto, note: '' }));
  const refuse = (_, wrongKey) => (reviewed.has(wrongKey) ? 'an accent-review decision names this spelling' : undefined);
  const plan = await planLines(rows, lines, refuse, base);
  const turnedDown = new Set(plan.refused.map((r) => r.fold));
  return { ...plan, lines: lines.filter((line) => !turnedDown.has(line)) };
}

// An auto finding the fold refused becomes a review one: its fix shown as a tone issue with the reason.
export function withRefused(findings, refused) {
  const why = new Map(refused.map((r) => [`${r.fold.hanji}\n${r.fold.wrong}`, r.why]));
  return findings.map((f) => {
    const reason = f.auto && why.get(`${f.row.hanji}\n${f.row.tl}`);
    if (!reason) return f;
    const tone = { kind: 'tone', detail: `→ ${f.auto}（自動修正被拒：${reason}）` };
    return { row: f.row, auto: null, issues: [...f.issues.filter((i) => i.kind === 'syllable'), tone, ...f.issues.filter((i) => i.kind !== 'syllable')] };
  });
}

const tsvLine = (cells) => `${cells.map(tsvCell).join('\t')}\n`;

// ── Evidence (--evidence) ──

// How often `needle` occurs in `text` as a whole word (no letter, mark or hyphen either side).
const WORD_CHAR_RE = /[\p{L}\p{M}-]/u;
function wholeWordCount(text, needle) {
  let n = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
    if (!WORD_CHAR_RE.test(text[at - 1] ?? ' ') && !WORD_CHAR_RE.test(text[at + needle.length] ?? ' ')) n++;
  }
  return n;
}

// How often each reading occurs as a whole word in the corpus texts (iTaigi's own data left out:
// no independent evidence). → Map lowercase reading → count; null when the corpus is missing.
function corpusCounts(dir, readings) {
  const normalized = join(dir, 'data', 'normalized');
  if (!existsSync(normalized)) return null;
  const counts = new Map(readings.map((r) => [lower(r), 0]));
  for (const file of readdirSync(normalized).filter((f) => f.endsWith('.jsonl') && !f.includes('itaigi'))) {
    for (const line of readFileSync(join(normalized, file), 'utf8').split('\n')) {
      if (line === '') continue;
      const text = lower(JSON.parse(line).text ?? '');
      for (const [needle, n] of counts) counts.set(needle, n + wholeWordCount(text, needle));
    }
  }
  return counts;
}

// The older dictionaries' entries (教典 and iTaigi left out: official/ and entries/ already hold
// them) whose Hanji is one of `hanjiList` or whose reading is one of `readings` (case folded), as
// `/accent-review` looks them up. → [{ hanji, tls, label }]; null when the clone is missing.
function chhoetaigiEntries(dir, hanjiList, readings) {
  const csvDir = join(dir, 'ChhoeTaigiDatabase');
  if (!existsSync(csvDir)) return null;
  const hanjiWanted = new Set(hanjiList.filter(Boolean));
  const readingWanted = new Set(readings.map(lower));
  const found = [];
  for (const file of readdirSync(csvDir).filter((f) => f.endsWith('.csv') && !/Kauiokpoo|iTaigi/.test(f))) {
    const [header, ...body] = parseCsv(readFileSync(join(csvDir, file), 'utf8'));
    const col = Object.fromEntries(header.map((name, i) => [name, i]));
    const source = basename(file, '.csv').replace(/^ChhoeTaigi_/, '');
    for (const cells of body) {
      const hanji = cells[col.HanLoTaibunKip] || cells[col.HanLoTaibunPoj] || '';
      const tls = [cells[col.KipUnicode], ...(cells[col.KipUnicodeOthers] ?? '').split('/')].filter(Boolean);
      if (hanjiWanted.has(hanji) || tls.some((tl) => readingWanted.has(lower(tl)))) found.push({ hanji, tls, label: `${source} ${cells[col.DictWordID]} ${hanji} ${tls.join(' / ')}`.replace(/  +/g, ' ') });
    }
  }
  return found;
}

// Most of the corpus is in Pe̍h-ōe-jī, so a reading counts in both spellings.
const spellings = (tl) => [tl, romanize(tl).poj].filter(Boolean);
const OLDER_SHOWN = 6;

function evidenceFor(batch, args) {
  const corpus = corpusCounts(option(args, '--corpus') ?? join(homedir(), 'Workspace', 'taigi-corpus'), batch.flatMap(({ row }) => spellings(row.tl)));
  const older = chhoetaigiEntries(
    option(args, '--chhoetaigi') ?? join(homedir(), 'Workspace', 'ChhoeTaigiDatabase'),
    batch.map(({ row }) => row.hanji),
    batch.map(({ row }) => row.tl),
  );
  return ({ row }) => {
    const hits = corpus ? spellings(row.tl).reduce((sum, tl) => sum + corpus.get(lower(tl)), 0) : '—';
    if (!older) return `語料 ${hits} ‖ 舊辭典 —`;
    // entries of this Hanji, or (no Hanji) of this reading; those with the reading itself first
    const hasReading = (e) => e.tls.some((tl) => lower(tl) === lower(row.tl));
    const mine = older.filter((e) => (row.hanji ? e.hanji === row.hanji : hasReading(e)));
    const ranked = [...mine.filter(hasReading), ...mine.filter((e) => !hasReading(e))];
    const more = ranked.length > OLDER_SHOWN ? `；另 ${ranked.length - OLDER_SHOWN} 筆` : '';
    return `語料 ${hits} ‖ 舊辭典 ${ranked.slice(0, OLDER_SHOWN).map((e) => e.label).join('; ') || (row.hanji ? '無此字' : '無此讀音')}${more}`;
  };
}

// ── Command line ──

function loadEvidence(rows) {
  const xml = execFileSync('unzip', ['-p', join(root, ODS), 'content.xml'], { maxBuffer: 1 << 30 }).toString();
  return kautianEvidence(readOdsSheets(xml, Object.keys(SHEET_HEADERS)), rows.filter((row) => row.official));
}

function printPlan(plan) {
  for (const step of plan.steps) console.log(step);
  for (const label of plan.vanishing) console.log(`card goes: ${label}`);
  printEquivalentMoves(plan);
  for (const { why } of plan.refused) console.log(`refused: ${why}`);
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  const rows = loadRows();
  const fixes = loadTsv(FIXES, parseAuditFixes);
  const write = args.includes('--write');
  const done = (what, n, plan) =>
    console.log(`audit ${what}: ${n} fix(es), ${plan.writes.length} file(s) ${write ? 'written' : 'to write'}, ${plan.deletes.length} ${write ? 'deleted' : 'to delete (dry run; --write to apply)'}`);
  if (command === 'apply') {
    const date = option(args, '--date') ?? localDate();
    const lines = fixes.filter((f) => f.date === date && f.check !== AUTO_CHECK);
    const plan = await planLines(rows, lines);
    printPlan(plan);
    if (write) writeFolds(plan);
    done(`apply ${date}`, lines.length - plan.refused.length, plan);
  } else if (['report', 'auto', 'spelling'].includes(command)) {
    const reviewed = new Set(await Promise.all(loadDecisions().flatMap((d) => d.readings.map((tl) => entryKey(d.hanji, tl)))));
    const found = spellingFindings(rows, loadEvidence(rows), await judgedKeys(fixes, loadTsv(KEPT, parseKept)));
    const auto = await planAuto(rows, found, localDate(), reviewed);
    const review = withRefused(found, auto.refused).filter((f) => f.issues.length > 0);
    if (command === 'report') {
      const byKind = Map.groupBy(review.flatMap((f) => f.issues), (i) => i.kind);
      console.log(`spelling: ${auto.lines.length} auto, ${review.length} to review (${ISSUE_RANK.map((k) => `${k} ${byKind.get(k)?.length ?? 0}`).join(', ')})`);
    } else if (command === 'auto') {
      printPlan(auto);
      if (write) {
        const at = join(root, FIXES);
        const old = existsSync(at) ? readFileSync(at, 'utf8') : tsvLine(FIX_COLUMNS);
        writeFileSync(at, `${old}${old.endsWith('\n') ? '' : '\n'}${auto.lines.map((l) => tsvLine(FIX_COLUMNS.map((c) => l[c]))).join('')}`);
        writeFolds(auto);
      }
      done('auto', auto.lines.length, auto);
    } else {
      const offset = count(args, '--offset', 0);
      const batch = review.slice(offset, offset + count(args, '--limit', 20));
      const evidence = args.includes('--evidence') ? evidenceFor(batch, args) : () => '';
      console.log(`# ${review.length} reading(s) to review; showing ${offset + 1}–${offset + batch.length}`);
      batch.forEach((finding, i) => console.log(findingLine(finding, offset + i + 1, evidence(finding))));
    }
  } else {
    console.error('usage: node scripts/audit.js report | auto [--write] | spelling [--limit N] [--offset N] [--evidence] | apply [--date YYYY-MM-DD] [--write]');
    process.exitCode = 2;
  }
}
