#!/bin/sh
# One day's share of the synthesized word audio (roadmap § Word audio, W4): synthesizes readings
# that have no audio yet, for a time or a number of words, uploads them to R2, adds the files the
# bucket serves to audio/manifest.tsv and pushes it. Run it again another day; it resumes.
#
#   scripts/tts/batch.sh 1h             # for an hour (also 90m), finishing the word under way
#   scripts/tts/batch.sh 300            # 300 words
#   scripts/tts/batch.sh                # 2500 words, about 8 h on the Mac (MPS, ~12 s a word)
#   scripts/tts/batch.sh 0              # no synthesis: upload and push what is already made
#
# Needs .audio-cache/tts/ov-venv (OmniVoice), ffmpeg and the maintainer's wrangler login. The Mac
# stays awake throughout (caffeinate). If synthesis stops early (an error), what it made is still
# uploaded; after a Ctrl-C, `batch.sh 0` uploads it.
set -eu
[ -z "${BATCH_AWAKE:-}" ] && BATCH_AWAKE=1 exec caffeinate -i "$0" "$@"

SHARE=${1:-2500}
case $SHARE in
  *[0-9]h) LIMIT="--minutes $(( ${SHARE%h} * 60 ))" ;;
  *[0-9]m) LIMIT="--minutes ${SHARE%m}" ;;
  *[!0-9]* | '') echo "batch: give a number of words (300) or a time (1h, 90m), not '$SHARE'" >&2; exit 2 ;;
  *) LIMIT="--count $SHARE" ;;
esac
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
CACHE=$ROOT/.audio-cache
MODEL=omnivoice-taigi-suisiann
OUT=$CACHE/tts/$MODEL

# shared with scripts/audio-community.js (AUDIO_LOCK, scripts/audio-bucket.js): a recording uploaded
# during the synthesis upload below could be overwritten (both use <audioKey>.mp3); removed on any exit
LOCK=$CACHE/audio.lock
mkdir -p "$CACHE"
if ! (set -C; echo $$ > "$LOCK") 2>/dev/null; then
  echo "batch: pid $(cat "$LOCK") holds $LOCK (a batch or audio-community.js); remove it if neither runs" >&2
  exit 1
fi
trap 'rm -f "$LOCK"' EXIT
trap 'exit 130' INT TERM

# a recording listed from another checkout must be in the manifest before synthesis is picked and uploaded
git -C "$ROOT" pull -q --rebase --autostash
npm --prefix "$ROOT" run build --silent
node "$ROOT/scripts/audio-tts.js" pending
# shellcheck disable=SC2086 # LIMIT is two words on purpose
HF_HOME=$CACHE/tts/hf "$CACHE/tts/ov-venv/bin/python" -I "$ROOT/scripts/tts/omnivoice_taigi.py" \
  "$CACHE/tts/pending.json" "$OUT" $LIMIT || echo "batch: synthesis stopped early; uploading what it made" >&2

# R2 answers a burst of uploads with 429s: each round uploads what the bucket does not serve yet
uploaded=
for round in 1 2 3 4 5; do
  node "$ROOT/scripts/audio-tts.js" manifest --model "$MODEL" --dir "$OUT"
  if [ "$(cat "$CACHE/upload-tts.json")" = "[]" ]; then uploaded=1; break; fi
  npx --prefix "$ROOT/worker" wrangler r2 bulk put community-dictionary-audio --remote -y \
    -f "$CACHE/upload-tts.json" --ct audio/mpeg --cc "public, max-age=2592000" --concurrency 8 || sleep 60
done
[ -n "$uploaded" ] || echo "batch: some files are not in the bucket yet; the next run uploads them" >&2

cd "$ROOT"
if ! git diff --quiet -- audio/manifest.tsv; then
  npm run build --silent
  npm test --silent
  git commit -q -m "feat(audio): synthesized word audio, batch of $(date +%F)" -- audio/manifest.tsv
fi
# also pushes a batch commit an earlier run made but could not push
if [ -n "$(git rev-list '@{upstream}..HEAD')" ]; then
  git pull -q --rebase --autostash
  git push -q
  echo "batch: manifest pushed"
else
  echo "batch: nothing new to push"
fi

# the bucket serves and the pushed manifest lists these: the local copies are no longer needed
# (pending reads the manifest, not this folder)
removed=0
for key in $(git show '@{upstream}:audio/manifest.tsv' | awk -F'\t' -v m="$MODEL" '$3 == "tts" && $4 == m { print $1 }'); do
  [ -f "$OUT/$key.mp3" ] && rm "$OUT/$key.mp3" && removed=$((removed + 1))
done
echo "batch: removed $removed local file(s) already served and listed"
