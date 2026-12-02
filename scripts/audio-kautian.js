#!/usr/bin/env node
// 教典's word recordings → audio/manifest.tsv rows and an upload set (roadmap § Word audio, W1).
//
//   node scripts/audio-kautian.js [--zip PATH]
//
// Downloads 教典's sutiau-mp3.zip into .audio-cache/ (gitignored) unless --zip names a copy and
// extracts it. Every 詞目 whose 羅馬字音檔檔名 cell names a file gives the sound of its first
// reading (教典 records the main reading only); of several 詞目 for one sound the lowest 詞目id
// gives it. A reading plays the file of its sound, whatever its source.
//
// The manifest holds only sounds the bucket already serves (a HEAD per file), so the site never
// shows an audio button without a file (maintainer 2026-12-02). The rest are cloned byte for byte
// (CC BY-ND 3.0 TW) into .audio-cache/upload/<audioKey>.mp3 and listed in .audio-cache/upload.json
// for wrangler's bulk upload (the maintainer's wrangler login, no R2 API token); run this script
// again after the upload to add them to the manifest:
//
//   npx --prefix worker wrangler r2 bulk put community-dictionary-audio --remote -y \
//     -f .audio-cache/upload.json --ct audio/mpeg --cc "public, max-age=2592000" --concurrency 32
import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { audioKey, audioText, MANIFEST_PATH, mergeManifest, parseManifest, serializeManifest } from '../lib/audio.js';
import { AUDIO_URL } from '../site/config.js';
import { cleanKautianCell, readOdsSheets } from './import-official.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.audio-cache');
const ZIP_URL = 'https://sutian.moe.edu.tw/media/senn/sutiau-mp3.zip';
const HEADWORD_HEADER = ['詞目id', '詞目類型', '漢字', '羅馬字', '分類', '羅馬字音檔檔名'];
// a 羅馬字音檔檔名 cell: `<詞目id>(1)`
const FILE_NAME_RE = /^(\d+)\(1\)$/;

// a 詞目's file inside the zip
const memberPath = (id) => `${Math.floor(Number(id) / 1000)}/${id}(1).mp3`;

// 詞目 sheet (header row first) → manifest rows { audioKey, tl, source: 'kautian', id }, one per
// sound (lowest 詞目id).
export async function kautianRows([header, ...rows]) {
  if (header.join() !== HEADWORD_HEADER.join()) throw new Error(`詞目 sheet: header ${JSON.stringify(header)}, expected ${JSON.stringify(HEADWORD_HEADER)}; the export layout changed`);
  const idBySound = new Map();
  for (const [id, , , tl = '', , fileName = ''] of rows) {
    const match = FILE_NAME_RE.exec(fileName.trim());
    if (!match) continue;
    if (match[1] !== String(id)) throw new Error(`詞目 ${id}: 羅馬字音檔檔名 ${fileName} names another 詞目`);
    const sound = audioText(cleanKautianCell(tl.split('/')[0]));
    if (sound === '') continue;
    const held = idBySound.get(sound);
    if (!held || Number(id) < Number(held)) idBySound.set(sound, String(id));
  }
  return Promise.all([...idBySound].map(async ([tl, id]) => ({ audioKey: await audioKey(tl), tl, source: 'kautian', id })));
}

// The audioKeys of `rows` whose file the bucket serves, PROBES requests at a time. The query string
// keeps Cloudflare's edge from answering with a 404 it cached before the upload.
const PROBES = 32;
async function inBucket(rows) {
  const served = new Set();
  const probe = `?probe=${Date.now()}`;
  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const { audioKey: key } = rows[next++];
      const response = await fetch(`${AUDIO_URL}/${key}.mp3${probe}`, { method: 'HEAD' });
      if (response.ok) served.add(key);
      else if (response.status !== 404) throw new Error(`audio-kautian: HEAD ${AUDIO_URL}/${key}.mp3 → HTTP ${response.status}; rerun when the bucket answers`);
    }
  };
  await Promise.all(Array.from({ length: PROBES }, worker));
  return served;
}

async function download(url, path) {
  mkdirSync(dirname(path), { recursive: true });
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(`${path}.part`));
  renameSync(`${path}.part`, path);
}

// Extracts `zip` into `dir` through a temporary directory, so an interrupted run leaves no `dir`;
// a zip newer than `dir` is extracted again.
function extract(zip, dir) {
  if (existsSync(dir) && statSync(dir).mtimeMs >= statSync(zip).mtimeMs) return;
  const part = `${dir}.part`;
  rmSync(part, { recursive: true, force: true });
  execFileSync('unzip', ['-q', zip, '-d', part]);
  rmSync(dir, { recursive: true, force: true });
  renameSync(part, dir);
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { zip: { type: 'string' } } });
  const zip = values.zip ?? join(CACHE, 'sutiau-mp3.zip');
  if (!existsSync(zip)) await download(ZIP_URL, zip);
  const extracted = join(CACHE, 'sutiau');
  extract(zip, extracted);

  const xml = execFileSync('unzip', ['-p', join(ROOT, 'sources/kautian/kautian.ods'), 'content.xml'], { maxBuffer: 512 * 1024 * 1024 }).toString('utf8');
  const rows = await kautianRows(readOdsSheets(xml, ['詞目']).詞目);
  const missing = rows.filter((row) => !existsSync(join(extracted, memberPath(row.id))));
  if (rows.length === 0 || missing.length > 0) throw new Error(`audio-kautian: ${rows.length} sound(s), ${missing.length} named file(s) missing from ${zip} (first: ${missing[0] && memberPath(missing[0].id)}); the zip layout changed or the zip is not the ODS's release`);

  const served = await inBucket(rows);
  const manifestPath = join(ROOT, MANIFEST_PATH);
  const existing = existsSync(manifestPath) ? parseManifest(readFileSync(manifestPath, 'utf8')) : [];
  const merged = mergeManifest(existing, rows.filter((row) => served.has(row.audioKey)));
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, serializeManifest(merged));

  // staged files are overwritten, never wiped: an upload may still be reading them
  const upload = join(CACHE, 'upload');
  mkdirSync(upload, { recursive: true });
  const pending = rows.filter((row) => !served.has(row.audioKey));
  const pairs = pending.map((row) => ({ key: `${row.audioKey}.mp3`, file: join(upload, `${row.audioKey}.mp3`) }));
  // a copy-on-write clone where the file system has one (APFS), else a copy
  pending.forEach((row, i) => copyFileSync(join(extracted, memberPath(row.id)), pairs[i].file, constants.COPYFILE_FICLONE));
  writeFileSync(join(CACHE, 'upload.json'), JSON.stringify(pairs));
  console.log(`audio-kautian: ${rows.length} sound(s) recorded, ${served.size} in the bucket → manifest ${merged.length} row(s); ${pending.length} to upload (.audio-cache/upload.json)`);
}
