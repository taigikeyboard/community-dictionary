# Synthesizes scripts/audio-tts.js's pending list with KaedeTai/gpt-sovits-tw (MIT; roadmap § Word
# audio). The fork does not publish its own inference wrapper (tts_long.py), so this is a minimal
# one: s1 GPT → semantic tokens, s2 v2ProTw SoVITS → 32 kHz wave, voiced after a 3–10 s reference.
#
#   python scripts/tts/gpt_sovits_tw.py <pending.json> <out dir> --repo <GPT-SoVITS clone>
#       --ref <wav> --ref-text <its Tâi-lô> [--device cpu|mps]
#
# The clone needs models/s1_trilingual.ckpt and models/s2_r4_e15.pth (hf KaedeTai/gpt-sovits-tw), and
# GPT_SoVITS/pretrained_models/chinese-hubert-base + sv/pretrained_eres2netv2w24s4ep4.ckpt (hf
# lj1995/GPT-SoVITS). One <audioKey>.mp3 per row; files already in <out dir> are skipped.
import argparse, json, os, sys, time, unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import todo_rows, write_mp3

parser = argparse.ArgumentParser()
parser.add_argument("pending")
parser.add_argument("out")
parser.add_argument("--repo", required=True)
parser.add_argument("--ref", required=True)
parser.add_argument("--ref-text", required=True)
parser.add_argument("--device", default="cpu")
args = parser.parse_args()
# paths resolved before the chdir into the clone, whose modules import from its own root
pending_path, out, ref_wav, device = Path(args.pending).resolve(), Path(args.out).resolve(), str(Path(args.ref).resolve()), args.device
repo = str(Path(args.repo).resolve())
os.chdir(repo)
sys.path[:0] = [repo, f"{repo}/GPT_SoVITS", f"{repo}/GPT_SoVITS/eres2net"]

import torch, torchaudio, librosa
from feature_extractor import cnhubert
from module.models import SynthesizerTrn
from module.mel_processing import spectrogram_torch
from AR.models.t2s_lightning_module import Text2SemanticLightningModule
from text import cleaned_text_to_sequence
from text.cleaner import clean_text
from sv import SV
from sandhi_preprocessor import apply_sandhi


class Attr(dict):
    def __getattr__(self, k):
        v = self[k]
        return Attr(v) if isinstance(v, dict) else v


S1, S2 = "models/s1_trilingual.ckpt", "models/s2_r4_e15.pth"
cnhubert.cnhubert_base_path = "GPT_SoVITS/pretrained_models/chinese-hubert-base"
ssl = cnhubert.get_model().to(device).eval()

dict_s1 = torch.load(S1, map_location="cpu", weights_only=False)
t2s = Text2SemanticLightningModule(dict_s1["config"], "****", is_train=False)
t2s.load_state_dict(dict_s1["weight"])
t2s = t2s.to(device).eval()
max_sec = dict_s1["config"]["data"]["max_sec"]

# the published s2 is a full training checkpoint ({model, opt_g, step, epoch}) with no config: the
# fork's v2Pro finetune config gives the architecture
weights = torch.load(S2, map_location="cpu", weights_only=False)["model"]
assert weights["enc_p.text_embedding.weight"].shape[0] == 1033, "not a tw checkpoint"
hps = Attr(json.loads(Path("configs/s2_tai_v2pro_ft.json").read_text()))
hps["model"]["semantic_frame_rate"] = "25hz"
version = hps["model"]["version"] = "v2ProTw"
vq = SynthesizerTrn(hps.data.filter_length // 2 + 1, hps.train.segment_size // hps.data.hop_length, n_speakers=hps.data.n_speakers, **hps["model"])
del vq.enc_q
# the config is borrowed, so every generator weight must load; only the training-time encoder
# (enc_q, deleted above) is left over
loaded = vq.load_state_dict(weights, strict=False)
assert not loaded.missing_keys and all(k.startswith("enc_q.") for k in loaded.unexpected_keys), loaded
vq = vq.to(device).eval()
sv = SV(device, False)
sr = int(hps.data.sampling_rate)


# the fork's g2p writes the symbol UNK for a final it does not know
UNK_ID = cleaned_text_to_sequence(["UNK"], version)[0]


def phones_of(text):
    phones, _, _ = clean_text(unicodedata.normalize("NFC", text), "tw", version)
    return cleaned_text_to_sequence(phones, version)


with torch.no_grad():
    wav16k, _ = librosa.load(ref_wav, sr=16000)
    assert 48000 <= len(wav16k) <= 160000, f"reference must be 3–10 s, is {len(wav16k) / 16000:.1f} s"
    wav16k = torch.cat([torch.from_numpy(wav16k), torch.zeros(int(sr * 0.3))]).to(device)
    prompt = vq.extract_latent(ssl.model(wav16k.unsqueeze(0))["last_hidden_state"].transpose(1, 2))[0, 0].unsqueeze(0)
    # librosa, not torchaudio.load: torchaudio 2.9+ needs torchcodec for that
    audio, sr0 = librosa.load(ref_wav, sr=None, mono=True)
    audio = torch.from_numpy(audio).unsqueeze(0).to(device)
    audio32 = torchaudio.functional.resample(audio, sr0, sr) if sr0 != sr else audio
    refer = spectrogram_torch(audio32, hps.data.filter_length, sr, hps.data.hop_length, hps.data.win_length, center=False)
    sv_emb = sv.compute_embedding3(torchaudio.functional.resample(audio, sr0, 16000))
# the fork ends a reference text without final punctuation with one (inference_webui get_tts_wav)
ref_text = args.ref_text.strip()
phones1 = phones_of(ref_text if ref_text[-1] in ".,?!。，？！" else ref_text + ".")

todo = todo_rows(pending_path, out, "gpt-sovits-tw")
start = time.time()
skipped = []
for n, p in enumerate(todo, 1):
    target = unicodedata.normalize("NFC", apply_sandhi(unicodedata.normalize("NFC", p["tl"]), t2_target=3, t5_target=7, t7_to_t3=True)) + "."
    phones2 = phones_of(target)
    # skipped, not mis-said: tone 6/9 marks (caron, breve, double acute), which the fork's g2p reads
    # as tone 1, and a final it does not know (ere, or, ioo…), which it writes as UNK
    if any(mark in unicodedata.normalize("NFD", p["tl"]) for mark in "\u030c\u0306\u030b") or UNK_ID in phones2:
        skipped.append(p["tl"])
        continue
    # the fork lengthens a text under 6 phones with a leading "." (get_phones_and_bert)
    if len(phones2) < 6:
        phones2 = phones_of("." + target)
    # seeded per row, so a word's take does not depend on its place in the list or on a resume
    torch.manual_seed(42)
    ids = torch.LongTensor(phones1 + phones2).to(device).unsqueeze(0)
    bert = torch.zeros((1, 1024, ids.shape[-1]), device=device)
    with torch.no_grad():
        pred, idx = t2s.model.infer_panel(ids, torch.tensor([ids.shape[-1]], device=device), prompt, bert, top_k=20, top_p=0.6, temperature=0.6, early_stop_num=50 * max_sec)
        pred = pred[:, -idx:].unsqueeze(0)
        wave = vq.decode(pred, torch.LongTensor(phones2).to(device).unsqueeze(0), [refer], speed=1, sv_emb=[sv_emb])[0][0]
    write_mp3(wave.float().cpu().numpy(), sr, out / f"{p['audioKey']}.mp3")
    if n % 200 == 0:
        print(f"gpt-sovits-tw: {n} / {len(todo)}, {(time.time() - start) / n:.2f} s each", flush=True)
print(f"gpt-sovits-tw: {len(todo) - len(skipped)} in {time.time() - start:.1f}s; {len(skipped)} skipped (unknown sound or tone mark): {skipped[:20]}")
