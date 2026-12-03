#!/usr/bin/env node
// 台語新詞's and 工藝詞庫's word recordings → audio/manifest.tsv rows and an upload set (roadmap §
// Word audio, W5).
//
//   node scripts/audio-official.js
//
// Reads the scrapes in sources/ (the ones import-official.js reads): 台語新詞's `voices[i]` is the
// recording of `pn[i]` (taigikeyboard/kemdict-data-pts-taigitv ff1c205), 工藝詞庫's `audioPath` the
// recording of its entry, used only when the entry gives one reading (a cell listing synonyms or
// "/" alternatives has one file for all of them). Of several words with one sound the lowest id
// gives it. The files are downloaded into .audio-cache/<source>/ (gitignored); 工藝詞庫's mp3 are
// staged byte for byte (CC BY-ND 3.0 TW), 台語新詞's wav become mp3 (CC BY 4.0 allows it).
//
// A sound a higher source in AUDIO_SOURCES holds (教典) is left alone; a synthesized one is
// replaced (maintainer 2026-12-04). As audio-kautian.js, the manifest takes only files the bucket
// already serves; the rest are listed in .audio-cache/upload-official.json for wrangler, then this
// script runs again:
//
//   npx --prefix worker wrangler r2 bulk put community-dictionary-audio --remote -y \
//     -f .audio-cache/upload-official.json --ct audio/mpeg --cc "public, max-age=2592000" --concurrency 8
import { execFile } from 'node:child_process';
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { audioKey, audioText, mergeManifest, sourceRank } from '../lib/audio.js';
import { cleanText } from '../lib/entry.js';
import { CACHE, download, inBucket, readManifest, ROOT, writeManifest, writeUploadList } from './audio-bucket.js';
import { ids, kunggeReadings, scrapePath } from './import-official.js';

const execFileAsync = promisify(execFile);

const KUNGGE_ORIGIN = 'https://kanggesu.ntcri.gov.tw';
const SOURCES = join(ROOT, 'sources');

// [{ source, id, tl, url }] → manifest rows { audioKey, tl, source, id, url }, one per sound (lowest id)
async function soundRows(recordings) {
  const bySound = new Map();
  for (const recording of recordings) {
    const tl = audioText(recording.tl);
    const held = bySound.get(tl);
    if (tl !== '' && (!held || ids.compare(recording.id, held.id) < 0)) bySound.set(tl, { ...recording, tl });
  }
  return Promise.all([...bySound.values()].map(async (row) => ({ audioKey: await audioKey(row.tl), ...row })));
}

// 台語新詞's scrape → its recordings; id `<word id>-<n>` names the word and which of its readings.
// The reading is cleaned as import-official.js cleans it; a reading listing alternatives
// (kué/ké-á, hún-tn̂g(-á)) has one file for all of them and is left out, as 工藝詞庫's are.
const ALTERNATIVES_RE = /[/／()（）]/u;
export function taigitvRecordings(words) {
  return words.flatMap((word) => {
    if (!Array.isArray(word?.pn) || !Array.isArray(word.voices) || word.voices.length !== word.pn.length) {
      throw new Error(`taigitv: word ${word?.id} has no voices for its pn; rescrape with taigikeyboard/kemdict-data-pts-taigitv ff1c205 or later`);
    }
    return word.pn.flatMap((pn, i) => {
      const tl = cleanText(pn);
      return word.voices[i] && !ALTERNATIVES_RE.test(tl) ? [{ source: 'taigitv', id: `${word.id}-${i + 1}`, tl, url: word.voices[i] }] : [];
    });
  });
}

// 工藝詞庫's scrape → its recordings, one per entry that gives exactly one reading
export function kunggeRecordings(words) {
  return words.flatMap((word) => {
    const { readings } = kunggeReadings([word]);
    if (readings.length !== 1 || typeof word.audioPath !== 'string' || word.audioPath === '') return [];
    return [{ source: 'kungge', id: word.entriesBaseId, tl: readings[0].tl, url: new URL(word.audioPath, KUNGGE_ORIGIN).href }];
  });
}

// The staged file of a sound: <source>/mp3/<audioKey>.mp3
const stagedFile = (row) => join(CACHE, row.source, 'mp3', `${row.audioKey}.mp3`);

// Whether a recording of this sound is staged (downloaded, maybe not uploaded yet): audio-tts.js
// does not synthesize it meanwhile.
export const recordingStaged = (key) => RECORDING_SOURCES.some((source) => existsSync(stagedFile({ source, audioKey: key })));
const RECORDING_SOURCES = ['taigitv', 'kungge'];

// Downloads each row's file, a few at a time, and stages it: an mp3 as published (a clone where the
// file system has one), anything else (wav) encoded by ffmpeg without metadata (-bitexact), so a
// fresh encode matches the bucket's ETag. Returns the rows whose link the publisher broke (404),
// which keep their synthesis.
const FETCHES = 8;
async function stage(rows) {
  const missing = new Set();
  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const row = rows[next++];
      const extension = new URL(row.url).pathname.split('.').pop().toLowerCase();
      const original = join(CACHE, row.source, 'original', `${row.id}.${extension}`);
      if (!(await download(row.url, original, { missingOk: true, timeoutMs: 120_000 }))) {
        missing.add(row);
        continue;
      }
      const staged = stagedFile(row);
      if (existsSync(staged)) continue;
      mkdirSync(dirname(staged), { recursive: true });
      if (extension === 'mp3') copyFileSync(original, staged, constants.COPYFILE_FICLONE);
      else {
        await execFileAsync('ffmpeg', ['-v', 'error', '-y', '-i', original, '-map_metadata', '-1', '-bitexact', '-codec:a', 'libmp3lame', '-q:a', '4', '-f', 'mp3', `${staged}.part`]);
        renameSync(`${staged}.part`, staged);
      }
    }
  };
  await Promise.all(Array.from({ length: FETCHES }, worker));
  return missing;
}

// Each source's rows, { source: rows } in AUDIO_SOURCES order, without the sounds an earlier
// source holds: in the manifest (教典) or among these rows, served yet or not.
export function addable(existing, rowsBySource) {
  const taken = new Set();
  const result = {};
  for (const [source, rows] of Object.entries(rowsBySource).sort(([a], [b]) => sourceRank(a) - sourceRank(b))) {
    for (const row of existing) if (sourceRank(row.source) < sourceRank(source)) taken.add(row.audioKey);
    result[source] = rows.filter((row) => !taken.has(row.audioKey));
    for (const row of result[source]) taken.add(row.audioKey);
  }
  return result;
}

if (import.meta.main) {
  const read = (source) => JSON.parse(readFileSync(join(SOURCES, scrapePath(SOURCES, source)), 'utf8'));
  const recordings = { taigitv: taigitvRecordings(read('taigitv')), kungge: kunggeRecordings(read('kungge')) };
  let manifest = readManifest();
  const bySource = addable(manifest, { taigitv: await soundRows(recordings.taigitv), kungge: await soundRows(recordings.kungge) });
  const unserved = [];
  for (const [source, all] of Object.entries(bySource)) {
    const missing = await stage(all);
    const rows = all.filter((row) => !missing.has(row));
    const served = await inBucket(rows, stagedFile);
    // a listed sound the bucket no longer matches would lose its button (and its synthesis is gone):
    // most likely the staged files were encoded anew by another ffmpeg, not a bucket change
    const lost = manifest.filter((row) => row.source === source && !served.has(row.audioKey));
    if (lost.length > 0) throw new Error(`audio-official: ${lost.length} ${source} row(s) in the manifest, first ${lost[0].tl}, do not match the bucket; restore .audio-cache/${source}/ (or re-upload it) before writing the manifest`);
    const live = [];
    for (const row of rows) (served.has(row.audioKey) ? live : unserved).push(row);
    manifest = mergeManifest(manifest, source, live);
    console.log(`audio-official: ${source} ${recordings[source].length} recording(s), ${rows.length} sound(s) to give (${missing.size} link(s) the publisher broke), ${served.size} in the bucket`);
  }
  writeManifest(manifest);
  writeUploadList('upload-official.json', unserved, stagedFile);
  console.log(`audio-official: manifest ${manifest.length} row(s); ${unserved.length} to upload (.audio-cache/upload-official.json)`);
}
