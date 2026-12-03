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
// new source joins here first; compile refuses a manifest row whose source is not listed.
export const AUDIO_SOURCES = {
  kautian: 'human',
  tts: 'tts',
};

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

// The new manifest: a fresh set of 教典 rows, then every earlier non-教典 row whose sound 教典 does
// not record (a recording beats synthesis), sorted by audioKey.
export function mergeManifest(existing, kautian) {
  const recorded = new Set(kautian.map((row) => row.audioKey));
  const kept = existing.filter((row) => row.source !== 'kautian' && !recorded.has(row.audioKey));
  return [...kautian, ...kept].sort(byKey);
}

// The manifest with synthesized rows added for sounds it does not hold yet; a sound already in it
// (a 教典 recording, or an earlier synthesis) keeps its row.
export function withSynthesized(existing, synthesized) {
  const held = new Set(existing.map((row) => row.audioKey));
  return [...existing, ...synthesized.filter((row) => !held.has(row.audioKey))].sort(byKey);
}
