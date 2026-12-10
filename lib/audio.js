import { hash16 } from './entry.js';

// Word audio keys and the audio manifest (roadmap § Word audio), shared by the audio scripts and the site.

export const MANIFEST_PATH = 'audio/manifest.tsv';
const COLUMNS = ['audioKey', 'tl', 'source', 'id'];
const MANIFEST_HEADER = COLUMNS.join('\t');

// A reading's spoken form: NFC, lowercase, single spaces, no sentence-final punctuation. Unlike
// normalizeTl, a space stays apart from a hyphen (予伊 `hōo i` and 雨衣 `hōo-i` are separate words).
export const audioText = (tl) => tl.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').replace(/[\s.,!?。，！？]+$/u, '').trim();

// First 16 hex characters of SHA-256 over audioText: a reading's audio file, `<audioKey>.mp3`,
// shared by every reading that sounds the same whatever its Hanji or source.
export const audioKey = (tl) => hash16(audioText(tl));

// Each manifest `source` → the kind of sound it gives: `human` a recording, `tts` a synthesis,
// which the site marks TTS beside the speaker (maintainer 2026-12-04, after NAVER's dictionaries). A
// new source joins here first; compile refuses a manifest row whose source is not listed. The order
// is the priority when two sources give one sound (mergeManifest): 教典, then 台語新詞's and
// 工藝詞庫's recordings (scripts/audio-official.js), then community recordings from the 提供錄音
// issue form (scripts/audio-community.js; 教典 first, maintainer 2026-12-10), synthesis last.
export const AUDIO_SOURCES = {
  kautian: 'human',
  taigitv: 'human',
  kungge: 'human',
  community: 'human',
  tts: 'tts',
};
const RANK = new Map(Object.keys(AUDIO_SOURCES).map((source, i) => [source, i]));
// a source's place in AUDIO_SOURCES order: lower gives the sound
export function sourceRank(source) {
  if (!RANK.has(source)) throw new Error(`audio source "${source}" is not in AUDIO_SOURCES (lib/audio.js)`);
  return RANK.get(source);
}

const byKey = (a, b) => (a.audioKey < b.audioKey ? -1 : a.audioKey > b.audioKey ? 1 : 0);

// manifest text → rows { audioKey, tl, source, id }; tl is the spoken form, audioText(tl) === tl
export function parseManifest(text) {
  const [header, ...lines] = text.split('\n');
  if (header !== MANIFEST_HEADER) throw new Error(`${MANIFEST_PATH}: header "${header}", expected "${MANIFEST_HEADER}"`);
  return lines.filter(Boolean).map((line) => {
    const cells = line.split('\t');
    return Object.fromEntries(COLUMNS.map((column, i) => [column, cells[i]]));
  });
}

export const serializeManifest = (rows) => `${[MANIFEST_HEADER, ...rows.map((row) => COLUMNS.map((column) => row[column]).join('\t'))].join('\n')}\n`;

// The new manifest after a recording source's fresh `rows`: the source's earlier rows give way to
// them, and each sound keeps the row of its first source in AUDIO_SOURCES order (a recording beats
// synthesis, 教典 beats the other recordings), sorted by audioKey.
export function mergeManifest(existing, source, rows) {
  const stray = rows.find((row) => row.source !== source);
  if (stray) throw new Error(`mergeManifest: a ${source} set holds a ${stray.source} row (${stray.tl})`);
  const best = new Map();
  for (const row of [...existing.filter((r) => r.source !== source), ...rows]) {
    const held = best.get(row.audioKey);
    if (!held || sourceRank(row.source) < sourceRank(held.source)) best.set(row.audioKey, row);
  }
  return [...best.values()].sort(byKey);
}

// The manifest with synthesized rows added for sounds it does not hold yet; a sound already in it
// (a recording, or an earlier synthesis) keeps its row.
export function withSynthesized(existing, synthesized) {
  const held = new Set(existing.map((row) => row.audioKey));
  return [...existing, ...synthesized.filter((row) => !held.has(row.audioKey))].sort(byKey);
}
