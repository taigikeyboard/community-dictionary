// What the audio scripts (audio-kautian.js, audio-official.js, audio-community.js, audio-tts.js) share about the bucket:
// the manifest on disk, staged recordings, downloads, which local files the bucket already serves, the upload list for
// wrangler, and the lock a synthesis batch holds.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { AUDIO_SOURCES, MANIFEST_PATH, parseManifest, serializeManifest } from '../lib/audio.js';
import { unpackOfficialRow } from '../lib/official.js';
import { AUDIO_URL } from '../site/config.js';

const execFileAsync = promisify(execFile);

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
// Cloudflare's edge from answering with a 404 it cached before the upload. Without `fileOf`: the
// audioKeys the bucket serves any file for.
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
      if (response.ok && !fileOf) served.add(row.audioKey);
      else if (response.ok) {
        const md5 = createHash('md5').update(readFileSync(fileOf(row))).digest('hex');
        if (response.headers.get('etag')?.replaceAll('"', '') === md5) served.add(row.audioKey);
      } else if (response.status !== 404) throw new Error(`HEAD ${url} → HTTP ${response.status}; rerun when the bucket answers`);
    }
  };
  await Promise.all(Array.from({ length: PROBES }, worker));
  return served;
}

// The staged file of a sound: <source>/mp3/<audioKey>.mp3
export const stagedFile = (row) => join(CACHE, row.source, 'mp3', `${row.audioKey}.mp3`);

// The staged recordings of a sound, { source, audioKey } (downloaded, maybe not uploaded or listed
// yet): audio-tts.js neither synthesizes the sound nor uploads a synthesis over it meanwhile. 教典
// stages elsewhere and is read from its sheet instead, so its mp3/ folder never exists.
const RECORDING_SOURCES = Object.keys(AUDIO_SOURCES).filter((source) => AUDIO_SOURCES[source] === 'human');
export const stagedRecordings = (key) => RECORDING_SOURCES.map((source) => ({ source, audioKey: key })).filter((row) => existsSync(stagedFile(row)));
export const recordingStaged = (key) => stagedRecordings(key).length > 0;

// Held by scripts/tts/batch.sh and audio-community.js for their whole run, never both at once: a
// recording uploaded during a synthesis upload could be overwritten (both use <audioKey>.mp3).
export const AUDIO_LOCK = join(CACHE, 'audio.lock');

// Takes AUDIO_LOCK for this process (released on exit), or throws naming the holder.
export function holdAudioLock(script) {
  mkdirSync(CACHE, { recursive: true });
  try {
    writeFileSync(AUDIO_LOCK, `${process.pid}\n`, { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(`${script}: pid ${readFileSync(AUDIO_LOCK, 'utf8').trim()} holds ${AUDIO_LOCK} (scripts/tts/batch.sh or audio-community.js); run again after it ends, or remove it if neither runs`);
  }
  process.on('exit', () => rmSync(AUDIO_LOCK, { force: true }));
}

// Encodes `input` as mp3 at `output` without metadata or encoder tag (-bitexact), so a fresh encode
// of one file matches the bucket's ETag; `extra` goes after the input (e.g. -vn -ac 1).
export const encodeMp3 = (input, output, extra = []) =>
  execFileAsync('ffmpeg', ['-v', 'error', '-y', '-i', input, ...extra, '-map_metadata', '-1', '-bitexact', '-codec:a', 'libmp3lame', '-q:a', '4', '-f', 'mp3', output]);

const readDist = (name) => JSON.parse(readFileSync(join(ROOT, 'dist', name), 'utf8'));
export const readSearchRows = () => readDist('search.json');
// Every reading's Tâi-lô in dist/ (npm run build first): `search` rows in the order given, then the official ones.
export const distReadings = (search = readSearchRows()) => [...search.map((row) => row.tl), ...readDist('official.json').map((row) => unpackOfficialRow(row).tl)];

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
