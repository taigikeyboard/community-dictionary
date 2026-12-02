# Synthesizes scripts/audio-tts.js's pending list with ga642381/OmniVoice-Taigi-SuiSiann (CC BY-SA
# 4.0, on k2-fsa/OmniVoice, weights CC BY-NC; voice 王秀容, SuiSiann Dataset 0.2.1, CC BY-SA 4.0;
# maintainer pick 2026-12-02, roadmap § Word audio). Input is Tâi-lô in citation tones: the model
# learned tone sandhi from the recordings, so none is applied here.
#
#   python scripts/tts/omnivoice_taigi.py <pending.json> <out dir> [--count N] [--minutes M]
#       [--ref <wav> --ref-text <Tâi-lô>] [--steps N] [--device mps|cpu]
#
# The reference defaults to the clip the model ships (ref/ref.wav, 8.7 s). One <audioKey>.mp3 per
# row; files already in <out dir> are skipped, and --count (N new files) or --minutes (the word
# under way is finished) ends a run early, so a long list runs over several days
# (scripts/tts/batch.sh). Needs `pip install omnivoice` (torch 2.8 on Apple silicon).
import argparse, json, re, sys, time, unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import todo_rows, write_mp3

# the revision every batch uses, so the voice cannot change halfway through the corpus
REVISION = "034d5c0f22eedcccdc70919f3ceb4b6d79a20eb7"
# held back until the maintainer has listened to samples (roadmap § Word audio): a letter or mark
# outside the Tâi-lô the model was trained on — tone 6 (caron) and 9 (double acute), the r of
# ir/er/or finals, POJ's o͘, other Latin letters
TAILO_RE = re.compile(r"^[abeghijklmnopstù́̂̄̍\s,.?!'-]+$")

parser = argparse.ArgumentParser()
parser.add_argument("pending")
parser.add_argument("out")
parser.add_argument("--count", type=int, help="synthesize at most this many rows this run")
parser.add_argument("--minutes", type=float, help="start no new row after this many minutes")
parser.add_argument("--ref")
parser.add_argument("--ref-text")
parser.add_argument("--steps", type=int, default=32)
parser.add_argument("--device", default="mps")
args = parser.parse_args()
# without a transcript OmniVoice transcribes the reference itself (Whisper), a different prompt
if (args.ref is None) != (args.ref_text is None):
    parser.error("--ref and --ref-text go together")

import torch
from huggingface_hub import snapshot_download
from omnivoice import OmniVoice

root = Path(snapshot_download("ga642381/OmniVoice-Taigi-SuiSiann", revision=REVISION))
model = OmniVoice.from_pretrained(str(root), device_map=args.device, dtype=torch.float32)
ref_audio, ref_text = (args.ref, args.ref_text) if args.ref else (str(root / "ref" / "ref.wav"), json.loads((root / "ref" / "ref.json").read_text())["tailo"])
prompt = model.create_voice_clone_prompt(ref_audio=ref_audio, ref_text=ref_text)

out = Path(args.out)
rows = todo_rows(args.pending, out, "omnivoice-taigi")
held = [row["tl"] for row in rows if not TAILO_RE.match(unicodedata.normalize("NFD", row["tl"].lower()))]
todo = [row for row in rows if TAILO_RE.match(unicodedata.normalize("NFD", row["tl"].lower()))][: args.count]
start = time.time()
done, failed = 0, []
for row in todo:
    if args.minutes is not None and time.time() - start >= args.minutes * 60:
        break
    # seeded per row, so a word's take does not depend on its place in the list or on a resume;
    # denoise off as in fine-tuning
    torch.manual_seed(1234)
    try:
        wave = model.generate(text=unicodedata.normalize("NFC", row["tl"]), language="nan", voice_clone_prompt=prompt, denoise=False, num_step=args.steps)[0]
        write_mp3(wave, model.sampling_rate, out / f"{row['audioKey']}.mp3")
    # one bad row must not stop this run or block every later one, which would meet it first
    except Exception as error:
        failed.append(f"{row['tl']}: {error}")
        continue
    done += 1
    if done % 100 == 0:
        print(f"omnivoice-taigi: {done} / {len(todo)}, {(time.time() - start) / done:.2f} s each", flush=True)
print(f"omnivoice-taigi: {done} in {time.time() - start:.0f}s; {len(held)} held back (letters outside Tâi-lô); {len(failed)} failed: {failed[:5]}")
