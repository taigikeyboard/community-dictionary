#!/usr/bin/env node
// Synthesized audio for every reading no recording gives (教典, 台語新詞, 工藝詞庫) (roadmap § Word audio, W3–W4).
//
//   node scripts/audio-tts.js pending [--limit N]
//     → .audio-cache/tts/pending.json: [{ audioKey, tl, poj }] for each spoken form in dist/search.json and
//       dist/official.json (npm run build first) that has no manifest row, no 教典 recording and no staged 台語新詞 / 工藝詞庫 recording
//   python scripts/tts/<model>.py .audio-cache/tts/pending.json .audio-cache/tts/<model>/
//     → one <audioKey>.mp3 per row; a rerun skips files already there
//   node scripts/audio-tts.js manifest --model <id> --dir .audio-cache/tts/<model>
//     → manifest rows (source tts, id = model) for the files the bucket serves; the rest listed in
//       .audio-cache/upload-tts.json for `wrangler r2 bulk put` (as audio-kautian.js's list); run it
//       again after the upload. Run it before the next `pending`, which rewrites the list it reads.
//
// A manual batch on the maintainer's Mac, no schedule (maintainer 2026-12-02); scripts/tts/batch.sh
// runs all three steps for one day's share.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { audioKey, audioText, withSynthesized } from '../lib/audio.js';
import { unpackOfficialRow } from '../lib/official.js';
import { CACHE, inBucket, readManifest, ROOT, writeManifest, writeUploadList } from './audio-bucket.js';
import { readKautianRows } from './audio-kautian.js';
import { recordingStaged } from './audio-official.js';
import { romanize } from './romanize.js';

const KEY_FILE_RE = /^([0-9a-f]{16})\.mp3$/;
// a reading no model can say as written: no Latin letter, any Hanji in the Tâi-lô field, iTaigi's
// "/"-joined alternatives, digits, a parenthesised note, other symbols, or a cut-off word
const UNSPEAKABLE_RE = /^[^\p{Script=Latin}]*$|\p{Script=Han}|[/／0-9()（）+;─―…]|-$/u;

// The spoken forms of `tls` that neither the manifest nor 教典 holds and a model can say, once
// each, as [{ audioKey, tl }] in first-seen order.
export async function pendingSounds(tls, manifestRows, kautianSounds) {
  const held = new Set([...manifestRows.map((row) => row.tl), ...kautianSounds]);
  const pending = [...new Set(tls.map(audioText))].filter((tl) => !UNSPEAKABLE_RE.test(tl) && !held.has(tl));
  return Promise.all(pending.map(async (tl) => ({ audioKey: await audioKey(tl), tl })));
}

async function pending(limit) {
  const json = (name) => JSON.parse(readFileSync(join(ROOT, 'dist', name), 'utf8'));
  // AUDIO_FIRST=<display_name>: that contributor's words synthesize first (first-seen order below)
  const first = process.env.AUDIO_FIRST;
  const byFirst = (row) => (first && row.attestations?.some((a) => a.display_name === first) ? 0 : 1);
  const search = json('search.json').sort((a, b) => byFirst(a) - byFirst(b));
  const tls = [...search.map((row) => row.tl),...json('official.json').map((row) => unpackOfficialRow(row).tl)];
  const kautianSounds = (await readKautianRows()).map((row) => row.tl);
  // POJ for models trained on it (mms-tts-nan); romanize gives "" when it equals the Tâi-lô
  const rows = (await pendingSounds(tls, readManifest(), kautianSounds))
    // a 台語新詞 / 工藝詞庫 recording staged but not in the manifest yet: not synthesized meanwhile
    .filter((row) => !recordingStaged(row.audioKey))
    .slice(0, limit).map((row) => ({ ...row, poj: romanize(row.tl).poj || row.tl }));
  mkdirSync(join(CACHE, 'tts'), { recursive: true });
  writeFileSync(join(CACHE, 'tts', 'pending.json'), JSON.stringify(rows));
  console.log(`audio-tts: ${rows.length} sound(s) to synthesize → .audio-cache/tts/pending.json`);
}

async function manifest(model, dir) {
  const pendingRows = JSON.parse(readFileSync(join(CACHE, 'tts', 'pending.json'), 'utf8'));
  const tlByKey = new Map(pendingRows.map((row) => [row.audioKey, row.tl]));
  const keys = readdirSync(dir).map((name) => KEY_FILE_RE.exec(name)?.[1]).filter(Boolean);
  const unlisted = keys.filter((key) => !tlByKey.has(key)).length;
  // a key the manifest holds keeps its row (withSynthesized), so it is neither probed nor uploaded
  const existing = readManifest();
  const held = new Set(existing.map((row) => row.audioKey));
  const rows = keys.filter((key) => tlByKey.has(key) && !held.has(key)).map((key) => ({ audioKey: key, tl: tlByKey.get(key), source: 'tts', id: model }));
  const fileOf = (row) => resolve(dir, `${row.audioKey}.mp3`);
  const served = await inBucket(rows, fileOf);
  const merged = withSynthesized(existing, rows.filter((row) => served.has(row.audioKey)));
  writeManifest(merged);
  const unserved = rows.filter((row) => !served.has(row.audioKey));
  writeUploadList('upload-tts.json', unserved, fileOf);
  console.log(`audio-tts: ${rows.length} new file(s) of ${model} in ${basename(dir)}, ${served.size} in the bucket → manifest ${merged.length} row(s); ${unserved.length} to upload (.audio-cache/upload-tts.json)${unlisted ? `; ${unlisted} file(s) not in pending.json skipped` : ''}`);
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { limit: { type: 'string' }, model: { type: 'string' }, dir: { type: 'string' } } });
  const [command] = positionals;
  const limit = values.limit === undefined ? Infinity : Number(values.limit);
  if (!(limit > 0)) throw new Error(`audio-tts: --limit ${values.limit}: give a positive number`);
  if (command === 'pending') await pending(limit);
  else if (command === 'manifest' && values.model && values.dir) await manifest(values.model, values.dir);
  else {
    console.error('usage: node scripts/audio-tts.js pending [--limit N] | manifest --model <id> --dir <dir>');
    process.exitCode = 2;
  }
}
