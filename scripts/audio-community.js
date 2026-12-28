#!/usr/bin/env node
// A community recording from the 提供錄音 issue form → R2 and an audio/manifest.tsv row (roadmap §
// Word audio, W7).
//
//   node scripts/audio-community.js <file> --tl <reading> --by <GitHub login> --issue <number>
//
// The maintainer downloads the issue's attachment (.mp3, .wav, or a phone video .mp4 / .mov) and
// runs this once, after `npm run build` (it waits out scripts/tts/batch.sh, AUDIO_LOCK): the file is encoded
// as mono mp3 without metadata, uploaded with the maintainer's wrangler login, staged in
// .audio-cache/community/mp3/<audioKey>.mp3 (gitignored) once the bucket serves it, and listed;
// then commit audio/manifest.tsv. Pull first: .github/workflows/tts-daily.yml may have listed a
// synthesis of the sound; if the push conflicts on its row, keep the `community` one. The row's id `<login>#<issue>` is the CC BY 4.0 credit the form
// promises.
//
// Priority: AUDIO_SOURCES order (lib/audio.js): a sound a higher source gives (listed, in 教典's
// sheet, or staged) is refused; a synthesis or an earlier community take is replaced.
import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { audioKey, audioText, mergeManifest, sourceRank } from '../lib/audio.js';
import { distReadings, encodeMp3, holdAudioLock, inBucket, readManifest, ROOT, stagedFile, stagedRecordings, writeManifest } from './audio-bucket.js';
import { readKautianRows } from './audio-kautian.js';

const SOURCE = 'community';
const LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

// The manifest row for a community recording of `tl`, or an error naming why it cannot be one: an
// empty reading or one no word has (`readings`, spoken forms), a bad login or issue, or a sound a
// higher source gives (`higher`: { source, audioKey } rows listed or not).
export async function communityRecordingRow({ readings, higher }, { tl, by, issue }) {
  const sound = audioText(tl ?? '');
  if (sound === '') throw new Error('audio-community: --tl is empty; give the reading in Tâi-lô');
  if (!readings.has(sound)) throw new Error(`audio-community: no word reads "${sound}"; give the reading as the card spells it (space ≠ hyphen), after npm run build`);
  if (!LOGIN_RE.test(by ?? '')) throw new Error(`audio-community: --by "${by}" is not a GitHub login`);
  if (!/^[1-9]\d*$/.test(issue ?? '')) throw new Error(`audio-community: --issue "${issue}" is not an issue number`);
  const key = await audioKey(sound);
  const held = higher.find((row) => row.audioKey === key && sourceRank(row.source) < sourceRank(SOURCE));
  if (held) throw new Error(`audio-community: ${sound} already has a ${held.source} recording, which comes first; nothing changed`);
  return { audioKey: key, tl: sound, source: SOURCE, id: `${by}#${issue}` };
}

// The manifest with `row` added: it replaces a synthesis or an earlier community take of its sound.
export const withCommunityRecording = (manifest, row) =>
  mergeManifest(manifest, SOURCE, [...manifest.filter((r) => r.source === SOURCE && r.audioKey !== row.audioKey), row]);

if (import.meta.main) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { tl: { type: 'string' }, by: { type: 'string' }, issue: { type: 'string' } } });
  if (positionals.length !== 1) {
    console.error('usage: node scripts/audio-community.js <file> --tl <reading> --by <GitHub login> --issue <number>');
    process.exit(2);
  }
  holdAudioLock('audio-community');
  const readings = new Set(distReadings().map(audioText));
  const manifest = readManifest();
  // 教典's sheet and staged recordings come first too, though not listed yet (the rank check drops a community take)
  const higher = [...manifest, ...(await readKautianRows()), ...stagedRecordings(await audioKey(values.tl ?? ''))];
  const row = await communityRecordingRow({ readings, higher }, values);
  const file = stagedFile(row);
  const encoded = `${file}.part`;
  mkdirSync(dirname(file), { recursive: true });
  // -vn drops a phone video's picture
  await encodeMp3(positionals[0], encoded, ['-vn', '-ac', '1']);
  execFileSync('npx', ['--prefix', join(ROOT, 'worker'), 'wrangler', 'r2', 'object', 'put', `community-dictionary-audio/${row.audioKey}.mp3`, '--remote',
    '--file', encoded, '--content-type', 'audio/mpeg', '--cache-control', 'public, max-age=2592000'], { stdio: 'inherit' });
  if (!(await inBucket([row], () => encoded)).has(row.audioKey)) {
    throw new Error(`audio-community: the bucket does not serve ${encoded} as ${row.audioKey}.mp3 yet; rerun the same command`);
  }
  // staged only once served: a failed run leaves no staged file to hold synthesis back
  renameSync(encoded, file);
  writeManifest(withCommunityRecording(manifest, row));
  console.log(`audio-community: ${row.tl} (${row.audioKey}) by ${row.id} → audio/manifest.tsv; listen on the site, then commit the manifest`);
}
