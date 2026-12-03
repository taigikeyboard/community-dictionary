// What the audio scripts (audio-kautian.js, audio-official.js, audio-tts.js) share about the bucket: the manifest on
// disk, downloads, which local files the bucket already serves, and the upload list for wrangler.
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { MANIFEST_PATH, parseManifest, serializeManifest } from '../lib/audio.js';
import { AUDIO_URL } from '../site/config.js';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CACHE = join(ROOT, '.audio-cache');
const manifestPath = join(ROOT, MANIFEST_PATH);

export const readManifest = () => (existsSync(manifestPath) ? parseManifest(readFileSync(manifestPath, 'utf8')) : []);

export function writeManifest(rows) {
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, serializeManifest(rows));
}

// The audioKeys of `rows` whose local file (`fileOf(row)`) the bucket serves, PROBES requests at a
// time. The bucket's ETag (the MD5 of a single-part upload, which `wrangler r2 bulk put` makes)
// must match the local file's, so a key holding another file (a synthesis 教典 now records,
// another model's take) counts as not served and is uploaded again. The query string keeps
// Cloudflare's edge from answering with a 404 it cached before the upload.
const PROBES = 32;
export async function inBucket(rows, fileOf) {
  const served = new Set();
  const probe = `?probe=${Date.now()}`;
  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const row = rows[next++];
      const url = `${AUDIO_URL}/${row.audioKey}.mp3`;
      const response = await fetch(url + probe, { method: 'HEAD' });
      if (response.ok) {
        const md5 = createHash('md5').update(readFileSync(fileOf(row))).digest('hex');
        if (response.headers.get('etag')?.replaceAll('"', '') === md5) served.add(row.audioKey);
      } else if (response.status !== 404) throw new Error(`HEAD ${url} → HTTP ${response.status}; rerun when the bucket answers`);
    }
  };
  await Promise.all(Array.from({ length: PROBES }, worker));
  return served;
}

// Downloads `url` to `path` through a .part file, so an interrupted run leaves no file; a file
// already there is kept. A 404 gives false when `missingOk` (a publisher link that broke), else
// every failed answer throws; `timeoutMs` bounds the whole transfer (small files only).
export async function download(url, path, { missingOk = false, timeoutMs } = {}) {
  if (existsSync(path)) return true;
  mkdirSync(dirname(path), { recursive: true });
  const response = await fetch(url, timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {});
  if (missingOk && response.status === 404) return false;
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(`${path}.part`));
  renameSync(`${path}.part`, path);
  return true;
}

// Writes .audio-cache/<name> for `wrangler r2 bulk put`: each row's file under <audioKey>.mp3.
export function writeUploadList(name, rows, fileOf) {
  writeFileSync(join(CACHE, name), JSON.stringify(rows.map((row) => ({ key: `${row.audioKey}.mp3`, file: fileOf(row) }))));
}
