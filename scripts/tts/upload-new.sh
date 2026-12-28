#!/bin/bash
# Uploads the files .audio-cache/upload-tts.json lists (audio-tts.js manifest) to the audio bucket,
# never over a file already there (maintainer 2026-12-28: a synthesis must not replace a recording,
# and both use <audioKey>.mp3): `If-None-Match: *`, which R2 checks atomically
# (developers.cloudflare.com/r2/api/s3/api/). A refused file is named and left out; any other error
# stops the run. Used by .github/workflows/tts-daily.yml.
#
# Needs the aws CLI and, in the environment, R2_ACCOUNT_ID and the keys of an R2 token with Object
# Read & Write on this bucket only (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY).
set -euo pipefail
: "${R2_ACCOUNT_ID:?}" "${AWS_ACCESS_KEY_ID:?}" "${AWS_SECRET_ACCESS_KEY:?}"
# R2 does not take every checksum newer aws CLIs add by default
export AWS_DEFAULT_REGION=auto AWS_REQUEST_CHECKSUM_CALCULATION=when_required

LIST=$(cd "$(dirname "$0")/../.." && pwd)/.audio-cache/upload-tts.json
uploaded=0 refused=0
while IFS=$'\t' read -r key file; do
  if error=$(aws s3api put-object --endpoint-url "https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com" \
    --bucket community-dictionary-audio --key "$key" --body "$file" --if-none-match '*' \
    --content-type audio/mpeg --cache-control 'public, max-age=2592000' 2>&1 >/dev/null); then
    uploaded=$((uploaded + 1))
  elif [[ $error == *PreconditionFailed* ]]; then
    echo "upload-new: $key is already in the bucket, left as it is"
    refused=$((refused + 1))
  else
    echo "upload-new: $key: $error" >&2
    exit 1
  fi
done < <(jq -r '.[] | [.key, .file] | @tsv' "$LIST")
echo "upload-new: $uploaded uploaded, $refused already there"
