---
name: review
description: Review Taiwanese words whose readings share a Hanji but sit on different cards, and join the accent variants (腔口差) onto one headword. Use when the maintainer asks to review or merge accent variants, 合併腔口, 同一个字無仝腔, or runs /review.
---

# Accent review (腔口合併審查)

Readings that share a Hanji but sit under different headwords show as separate cards. Some are one
word in two accents (紅麴 âng-khak / âng-kiok) and belong on one card; others are different words,
typos or iTaigi glitches. Claude proposes a verdict per group; **the maintainer confirms every batch
before anything is written**. Decisions go to `docs/accent-variants/decisions.tsv`, so no group is
asked twice.

A join changes only the `headword` line of the moving readings' entry files (which card they sit
on); every other field, the file names and each contributor's own file stay as they are. The 華語 /
English / 日本語 and 詞源 of a card the join empties (`equivalents/`, `etymologies/`) move onto the joined card.

Talk to the maintainer in 台灣華語. Data and Tâi-lô stay as written.

## Steps

1. `npm run build` (the script reads `dist/search.json` and `dist/official.json`).
2. `node scripts/accent-review.js candidates --limit 20` — one group a line:
   `紅麴 ‖ 官 âng-khak[官] ‖ âng-kiok (iTaigi)`. `‖` separates headwords (cards); `官` marks an official
   headword or reading; `(…)` who gave it; `「…」` the first line of its note; a leading `[社群]` means a contributor's
   own file (not iTaigi's) could move. The first line says how many groups are left.
3. Judge each group with the rules below and show the maintainer **one table**, most certain first:

   | # | 漢字 | 讀音（每張卡用 ‖ 分開） | 建議 | 理由 |
   |---|---|---|---|---|
   | 1 | 紅麴 | âng-khak[官] ‖ âng-kiok | 合併 | 漳泉 iok~ak，仝聲調 |

   建議 is one of 合併 (join) / 分開 (apart) / 錯字 (typo) / 無確定 (unsure). When only some readings of a
   group join, say which. Mark `[社群]` rows so the maintainer can skip them (leave the join to the
   contributor's own 加一个讀音). Ask the maintainer to reply with the numbers to change, or OK.
4. After the maintainer confirms, append one line per verdict to `docs/accent-variants/decisions.tsv`
   (tab-separated: `date hanji verdict readings note`; verdict `join` / `apart` / `typo` / `unsure`;
   readings joined by ` / `, exactly as listed; for a partial join, one `join` line for the readings that
   join and one `apart` line for the rest). Use today's date: `apply` takes one date's joins.
   A group with two official headwords (two `官` cards): a `join` line may name the readings of only
   one of them; the script refuses a join across two 教典 詞目.
5. `node scripts/accent-review.js apply` (dry run, today's joins): check every file it lists belongs to
   this batch, then `node scripts/accent-review.js apply --write`. The readings take one headword: an
   official one when there is one (it outranks any file), else the headword of the reading with the
   earliest attestation (roadmap § Accent variants on one card). It refuses a join that would leave
   another reading behind on a headword it empties; list that reading too, or mark it apart.
6. `npm test`, `npm run build`, then `make preview` and give the maintainer a word page to check, e.g.
   `http://127.0.0.1:8000/#/word/紅麴/âng-khak` (it goes on to the word's page). Commit and push only after the maintainer's OK (this
   repo pushes straight to main), message like `fix(data): join accent variants, batch N`.
7. Offer the next batch (decided groups drop out of the list). `unsure` groups drop out too; list them
   again with `grep unsure docs/accent-variants/decisions.tsv` when the maintainer wants to revisit.

## Rules for a verdict

**From `docs/roadmap.md` § Accent variants on one card** (the automatic round of 2026-12-01 already
joined what these rules prove alone; what is left needs judgement):

- **合併** when the readings align syllable by syllable with the Hanji and differ only where
  - 教典's 語音差異 lists both syllables for that character,
  - only the tone mark's place differs,
  - a 漳泉 correspondence holds **at equal tone**: initial j~l, j~g; final e~ue~er, eh~ueh~erh,
    i~u~ir, in~un~irn, ionn~iunn, iong~iang, iok~iak, ng~uinn, enn~inn.
- **分開** when 教典 keeps the two syllables as separate one-character 詞目 (這 tse / tsit, 子 tsí / tsú),
  or `--` (neutral tone) differs. Two official headwords are never joined.
- Learning variants from every reading of a 教典 詞目 was deliberately not adopted: 文白 and 又唸作
  pairs (大 tuā / tāi, 人 lâng / jîn) are different words.

**This skill's own guidance** (not in the roadmap; say so in 理由 when you use it):

- 合併 outside the rules above only with a reason the maintainer can check (a 教典 entry listing both,
  a variant the maintainer accepted before in `decisions.tsv`).
- 分開 for a different word written with the same Hanji, or an iTaigi line whose Tâi-lô field holds
  Hanji (一言既出，駟馬難追 ‖ 話講會得出,收袂得入).
- 錯字 when one side is a slip: a missing hyphen (âm-khangku), a stray space, a wrong tone on one
  syllable with no accent behind it (so̍k / sok). A `typo` line only records the verdict; the fix is § Typo fixes' job.
- 無確定 when you would be guessing. Say what would settle it (教典 entry, a speaker's word).

## 教典's own tables first (教典原始分類表)

Every comparison with 教典 goes to the raw sheets of `sources/kautian/kautian.ods`, not only to a
Hanji grep of `official/` (maintainer, 2026-12-02): 詞目 (with its 【文】/【白】/【替】 tags and
詞目類型), 又唸作, 俗唸作, 合音唸作, 語音差異 (ten accents per 詞目) and 詞彙比較 (each accent's word
for a 華語 詞目). Check each syllable where the readings differ, aligned by character:

- the wrong syllable is a 語音差異 or 詞彙比較 reading of that character (𩸙仔 tâi-á 新竹偏泉腔,
  查埔 ta-poo 鹿港/三峽/新竹/臺中) → an accent variant: 合併, never 錯字;
- it is the 【文】 reading of the character (頭 【文】thiô) → a literary reading: 分開 (文白), never 錯字;
- the whole reading is in a sheet for that Hanji (儳腰 sām-io, 詞彙比較 臺北偏泉腔) → that reading is
  attested; cite the sheet and row.

Dump the sheets with `readOdsSheets` (`scripts/import-official.js`) to the scratchpad and search
them; cite as `教典 語音差異 <詞目id>` or `教典 詞彙比較 <華語詞目id> <腔>`.

## Older dictionaries as evidence (舊辭典佐證)

Before calling a group 合併, 錯字 or 無確定, check what other dictionaries record instead of guessing
from memory. [ChhoeTaigiDatabase](https://github.com/ChhoeTaigi/ChhoeTaigiDatabase) is cloned beside
this repo at `~/Workspace/ChhoeTaigiDatabase` (`git clone --depth 1` it there if missing). Its CSVs
carry Tâi-lô (`KipUnicode`, `KipUnicodeOthers`) next to the Hanji (`HanLoTaibunKip` /
`HanLoTaibunPoj`). Look a group up by Hanji and by every reading (readings match case-insensitively):

```bash
python3 -c '
import csv, glob, os, sys
want = set(sys.argv[1:]); fold = str.lower
for f in sorted(glob.glob(os.path.expanduser("~/Workspace/ChhoeTaigiDatabase/ChhoeTaigiDatabase/*.csv"))):
  src = os.path.basename(f)[11:-4]
  if src.startswith("Kauiokpoo"): continue  # 教典: official/ already has it
  for r in csv.DictReader(open(f, encoding="utf-8-sig")):
    han = r.get("HanLoTaibunKip") or r.get("HanLoTaibunPoj") or ""
    tl = [r.get("KipUnicode", "")] + [x for x in r.get("KipUnicodeOthers", "").split("/") if x]
    if han in want or any(fold(t) in map(fold, want) for t in tl):
      print(src, r["DictWordID"], han, " / ".join(t for t in tl if t), (r.get("HoaBun") or "")[:30], sep="\t")
' 紅麴 âng-khak âng-kiok
```

One line a hit: `TaijitToaSutian  849  紅麴  âng-khak`. Sources: TaijitToaSutian 台日大辭典 (1932), KamJitian
甘字典 (1913), MaryknollTaiengSutian (1976) and EmbreeTaiengSutian (1973, both reading only, no
Hanji: matched by reading, `HoaBun` gives the Mandarin), TaihoaSoanntengTuichiautian 台華對照典,
TaioanPehoeKichhooGiku, TaioanSitbutMialui, iTaigiHoataiTuichiautian (the same iTaigi data as
`entries/taigikeyboard/`, so it is no independent evidence).

How to weigh a hit:

- **The official sources in `official/` are the authority** (教典, 公視台語新詞辭庫, 工藝詞庫, 學科術語;
  maintainer, 2026-12-02). The older dictionaries can be wrong (digitisation slips, old spellings,
  the accents of a century ago); they only fill in where the official sources say nothing, and an
  official reading or 詞目 split always wins over them. Say in 理由 when a verdict rests on an older
  dictionary alone.
- Both readings in **one** entry (`KipUnicode` plus `KipUnicodeOthers`) = one word with two readings:
  a checkable reason to 合併.
- Each reading in its own entry of an older dictionary = both readings exist; it argues against 錯字,
  but alone does not prove one word (文白 pairs sit in separate entries too).
- A reading no dictionary has, next to one that many have, supports 錯字.
- Cite what you used in 理由 and the `decisions.tsv` note as `<dictionary> <DictWordID>`, e.g.
  `台日 849 âng-khak`.

Licences differ per dictionary (台日, 甘字典, Maryknoll, Embree: CC BY-NC-SA 3.0 TW; 台華, 白話基礎語句,
植物名彙: CC BY-SA 4.0). They are evidence for a verdict only: never copy their readings, Hanji or
glosses into `entries/` (CC0) or `official/`.

## Typo fixes (錯字修正)

Once the groups are judged, the `typo` ones get fixed in batches of 20 (roadmap § Typo fixes from
the accent review): the wrong iTaigi file folds into the right reading's file and is deleted.

1. `npm run build`, then `node scripts/typo-fix.js list --limit 20`: one group a line,
   `一百 ‖ tsi̍t-pà (iTaigi) / tsi̍t-pah (iTaigi)`; `[官]` official, `{無}` no reading in `dist/`.
2. For each group name every wrong reading and its right one, using § Older dictionaries as evidence (an
   official reading is the right one when it fits; an official reading is never the wrong one).
   Show one table, most certain first:

   | # | 漢字 | 錯 → 正 | 理由 |
   |---|---|---|---|
   | 1 | 一百 | tsi̍t-pà → tsi̍t-pah | 台日 12632 tsi̍t-pah；pà 無腔口根據 |

   A group that looks right after all: propose 無確定 or 分開 instead (a new `decisions.tsv` line).
   Ask the maintainer to reply with the numbers to change, or OK.
3. After the OK, append one line per wrong reading to `docs/accent-variants/fixes.tsv`
   (tab-separated `date hanji wrong right note`, readings exactly as listed, today's date) and any
   new verdict lines to `decisions.tsv`.
4. `node scripts/typo-fix.js apply` (dry run): one line per fix says what happens (folds into the
   existing file, new reading, bare duplicate not written); check each belongs to this batch.
   For each `card goes: <hanji> <headword>` line, check the repository's discussions for a title
   ending ` · <headword>` (`gh api graphql`); tell the maintainer about any found before writing.
   An `equivalents follow:` line moves that card's 華語 and 詞源 (if any) with its readings; an
   `equivalents stay:` line (its readings fold into two cards) is the maintainer's to move by hand —
   tell them. Then `node scripts/typo-fix.js apply --write`. It refuses a wrong file carrying anything but tags
   and iTaigi names, and a right reading held only by a contributor's file: fix those by hand or
   leave them to the contributor.
5. `npm test`, `npm run build`, `make preview`, a word page to check (the right reading's), then
   commit and push after the maintainer's OK: `fix(data): fix accent-review typos, batch N`.

Never write `decisions.tsv` or `fixes.tsv`, or run either `apply --write`, before the maintainer's OK for that batch.
