import { kautianIds } from '../lib/official.js';
import { HANJI_UNIT_RE, hanjiUnits } from './import-official.js';

// 教典 例句 quoted on cards that have none (roadmap § Audit, A5): a sentence goes to a reading whose
// Tâi-lô is a whole run of its tokens within one clause and whose Hanji stand at that run's place,
// unless a longer 教典 詞目 found in the same sentence covers that run, or the reading's spelling
// belongs to two or more 教典 詞目.

// at most this many quoted sentences per card (maintainer 2026-12-02)
export const QUOTED_PER_CARD = 3;

// Sentence punctuation, Latin and CJK; hyphens and `--` stay inside their token.
const PUNCTUATION_RE = /[.,!?;:"'“”‘’()（）[\]…—、。，！？；：「」『』《》〈〉]+/gu;
// the token punctuation leaves inside a sentence, so a word's run cannot cross a clause boundary
// unless the word's own spelling has one there (人比人，氣死人)
const BREAK = '|';

// A Tâi-lô sentence or word as its tokens: lowercased, NFC, split on spaces, punctuation inside it
// one BREAK token, punctuation at its ends dropped.
const lower = (text) => text.normalize('NFC').toLowerCase();

export function tokensOf(tl) {
  const tokens = lower(tl).replace(PUNCTUATION_RE, ` ${BREAK} `).split(/\s+/).filter(Boolean);
  while (tokens[0] === BREAK) tokens.shift();
  while (tokens.at(-1) === BREAK) tokens.pop();
  return tokens;
}

// Hanji units, lowercased (a Latin unit is a word written in letters).
const unitsOf = (hanji) => lower(hanji).match(HANJI_UNIT_RE) ?? [];

// A reading as matching sees it: its tokens and Hanji units; `kautian` when it is a 教典 詞目's own
// spelling; `shared` when two or more 教典 詞目 give that spelling (its own, or another's 語音差異
// through otherAccents), so its sense cannot be told.
function wordOf(row) {
  const own = kautianIds(row.official?.sources);
  const shared = new Set([...own, ...(row.official?.otherAccents ?? []).map((o) => o.id)]).size > 1;
  return { row, tokens: tokensOf(row.tl), hanji: unitsOf(row.hanji).join(''), kautian: own.length > 0, shared };
}

// A sentence's tokens with, for each token, where its syllables start among the sentence's Hanji
// units; null when the units and syllables do not pair one to one (none of 教典's 17,872,
// 2026-12-03). HANJI_UNIT_RE counts a token's syllables too: each starts with a Latin letter.
function alignedSentence(hanji, tl) {
  const tokens = tokensOf(tl);
  const units = unitsOf(hanji);
  const offsets = [0];
  for (const token of tokens) offsets.push(offsets.at(-1) + hanjiUnits(token));
  return offsets.at(-1) === units.length ? { tokens, units, offsets } : null;
}

// Every place one of `words` (indexed by first token, byFirst) occurs in `sentence` as a whole
// token run with its Hanji at the same place: [{ word, start, end }].
function matchesIn(sentence, byFirst) {
  const { tokens, units, offsets } = sentence;
  const found = [];
  tokens.forEach((token, start) => {
    for (const word of byFirst.get(token) ?? []) {
      const end = start + word.tokens.length;
      if (end > tokens.length || !word.tokens.every((t, i) => tokens[start + i] === t)) continue;
      if (units.slice(offsets[start], offsets[end]).join('') === word.hanji) found.push({ word, start, end });
    }
  });
  return found;
}

// A match is covered when a longer 教典 詞目 found in the same sentence spans it.
const coveredBy = (match, matches) =>
  matches.some((other) => other.word.kautian && other.end - other.start > match.end - match.start && other.start <= match.start && other.end >= match.end);

// `rows`: compile's merged rows (scripts/compile.js withOfficial); `lines`: official/examples.jsonl.
// → Map headword → [[hanji, tl, 詞目id, row key, 詞目 Hanji], …] for each card (rows sharing a
// headword) with no example of its own: no attestation's and no 教典 例句 of its headword.
// Shortest sentences first, then 詞目id order (then examples.jsonl order); QUOTED_PER_CARD at most.
export function quotedExamples(rows, lines) {
  const ownExamples = new Set(lines.map((line) => line.headword));
  for (const row of rows) if (row.attestations.some((a) => a.examples.length > 0)) ownExamples.add(row.headword);
  // each 教典 詞目's Hanji, from its main reading, for the card's label
  const entryHanji = new Map();
  for (const row of rows) if (row.official?.main) for (const id of kautianIds(row.official.sources)) entryHanji.set(id, row.hanji);
  const words = rows.map(wordOf).filter((word) => word.tokens.length > 0 && word.hanji !== '');
  const byFirst = Map.groupBy(words, (word) => word.tokens[0]);
  const candidates = new Map();
  for (const line of lines) {
    // a sentence names its 詞目 on the card; one whose 詞目 has no main reading would name none
    if (!entryHanji.has(line.id)) continue;
    for (const { hanji, tl } of line.examples) {
      const sentence = alignedSentence(hanji, tl);
      if (!sentence) continue;
      const matches = matchesIn(sentence, byFirst);
      for (const match of matches) {
        const { row } = match.word;
        // a sentence that is the word alone shows nothing about its use (it still covers shorter words)
        if (match.end - match.start === sentence.tokens.length) continue;
        if (ownExamples.has(row.headword) || match.word.shared || coveredBy(match, matches)) continue;
        const list = candidates.get(row.headword) ?? [];
        list.push([hanji, tl, line.id, row.key, entryHanji.get(line.id)]);
        candidates.set(row.headword, list);
      }
    }
  }
  const quoted = new Map();
  for (const [headword, list] of candidates) {
    const picked = new Map();
    for (const example of list.toSorted((a, b) => a[1].length - b[1].length || Number(a[2]) - Number(b[2]))) {
      const sentence = `${example[0]}\n${example[1]}`;
      if (!picked.has(sentence)) picked.set(sentence, example);
      if (picked.size === QUOTED_PER_CARD) break;
    }
    quoted.set(headword, [...picked.values()]);
  }
  return quoted;
}
