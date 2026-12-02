# Synthesizes scripts/audio-tts.js's pending list with facebook/mms-tts-nan (CC BY-NC 4.0; roadmap §
# Word audio) from each row's POJ, the alphabet the model was trained on.
#
#   python scripts/tts/mms_nan.py <pending.json> <out dir>
#
# One <audioKey>.mp3 per row; files already in <out dir> are skipped.
import re, sys, time, unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import torch
from common import todo_rows, write_mp3
from transformers import AutoTokenizer, VitsModel

out = Path(sys.argv[2])
todo = todo_rows(sys.argv[1], out, "mms-tts-nan")
tokenizer = AutoTokenizer.from_pretrained("facebook/mms-tts-nan")
model = VitsModel.from_pretrained("facebook/mms-tts-nan").eval()
alphabet = set(tokenizer.get_vocab())
start = time.time()
skipped = []
for row in todo:
    # ⁿ is not in the model's alphabet (nn is); punctuation becomes a pause-free space
    text = re.sub(r"[,.?!;:]+", " ", unicodedata.normalize("NFC", row["poj"]).lower().replace("ⁿ", "nn")).strip()
    # the tokenizer silently drops a letter it does not know (Tâi-lô's r, tone 6/9 marks): skipped
    if not set(text) <= alphabet:
        skipped.append(row["poj"])
        continue
    torch.manual_seed(0)
    with torch.no_grad():
        wave = model(**tokenizer(text, return_tensors="pt")).waveform[0].numpy()
    write_mp3(wave, model.config.sampling_rate, out / f"{row['audioKey']}.mp3")
print(f"mms-tts-nan: {len(todo) - len(skipped)} in {time.time() - start:.1f}s; {len(skipped)} skipped (letters outside the model's alphabet): {skipped[:20]}")
