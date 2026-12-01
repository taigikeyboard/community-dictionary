---
name: accent-review
description: Review Taiwanese words whose readings share a Hanji but sit on different cards, and join the accent variants (腔口差) onto one headword. Use when the maintainer asks to review or merge accent variants, 合併腔口, 同一个字無仝腔, or runs /accent-review.
---

# Accent review (腔口合併審查)

Readings that share a Hanji but sit under different headwords show as separate cards. Some are one
word in two accents (紅麴 âng-khak / âng-kiok) and belong on one card; others are different words,
typos or iTaigi glitches. Claude proposes a verdict per group; **the maintainer confirms every batch
before anything is written**. Decisions go to `docs/accent-variants/decisions.tsv`, so no group is
asked twice.

A join changes only the `headword` line of the moving readings' entry files (which card they sit
on); every other field, the file names and each contributor's own file stay as they are.

Talk to the maintainer in 台灣華語. Data and Tâi-lô stay as written.

## Steps

1. `npm run build` (the script reads `dist/search.json` and `dist/official.json`).
2. `node scripts/accent-review.js candidates --limit 20` — one group a line:
   `紅麴 ‖ 官 âng-khak[官] ‖ âng-kiok (iTaigi)`. `‖` separates headwords (cards); `官` marks an official
   headword or reading; `(…)` who gave it; `「…」` its meaning; a leading `[社群]` means a contributor's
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
   `http://127.0.0.1:8000/#/word/紅麴/âng-khak`. Commit and push only after the maintainer's OK (this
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
  syllable with no accent behind it (so̍k / sok). Typos are only recorded; fixing a reading renames its
  file and its links, so it is a separate job.
- 無確定 when you would be guessing. Say what would settle it (教典 entry, a speaker's word).

Never write `decisions.tsv` or run `apply --write` before the maintainer's OK for that batch.
