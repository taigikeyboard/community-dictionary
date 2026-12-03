---
name: audit
description: Audit the community dictionary's readings against 教典's own sheets (kautian.ods), the official lines, taigi-corpus and older dictionaries — spelling (羅馬字), tone marks, Hanji↔syllable fit — fix what a rule proves and bring the rest to the maintainer in batches. Use when the maintainer asks to audit, 檢查詞條, 比對教典, 拼寫錯誤, 羅馬字檢查, or runs /audit.
---

# Audit (詞條稽查)

`scripts/audit.js` checks every community reading (one no official line holds) against what 教典
attests (roadmap § Audit). A fix a rule proves is written straight away (`auto`); everything else is
a **review** line Claude judges and the maintainer confirms in batches of 20, as `/accent-review`
does. Verdicts go to `docs/audit/fixes.tsv` (a fix) or `docs/audit/kept.tsv` (the reading stays),
so no reading is asked twice.

Talk to the maintainer in 台灣華語. Data and Tâi-lô stay as written.

Checks so far: 羅馬字 (`spelling`). 漢字, 腔口差 split, 標籤 and quoted 例句 follow (roadmap § Audit
phases); joins stay with `/accent-review`.

## Steps

1. `npm run build` (the script reads `dist/search.json` and `dist/official.json`).
2. `node scripts/audit.js report` — counts: auto fixes, review lines per issue kind.
3. **Auto fixes** (maintainer 2026-12-02: rule-proven fixes need no batch OK):
   `node scripts/audit.js auto` (dry run) lists each fix and what the fold does (new reading, folds
   into the existing file, new file under the official reading); a `refused:` line is a file the fold
   will not touch (a meaning, an accent…): it is not written and shows up in `spelling` as a `tone`
   line. For each `card goes: <hanji> <headword>` line, check the repository's discussions for a
   title ending ` · <headword>` (`gh api graphql`); when one exists, stop and ask the maintainer.
   An `equivalents follow:` line moves that card's 華語 (if any) with its readings; an `equivalents stay:`
   line (its readings fold into two cards) is the maintainer's to move by hand — tell them.
   Then `node scripts/audit.js auto --write` (appends `spelling-auto` lines to `fixes.tsv`, folds
   the files), `npm test`, `npm run build`, commit and push: `fix(data): audit auto tone fixes`.
   Tell the maintainer how many, one line.
4. **Review**: `node scripts/audit.js spelling --limit 20 --evidence` — one reading a line:
   `#3 一百 tsi̍t-pà (iTaigi) ‖ syllable: pà ‖ 語料 0 ‖ 舊辭典 TaijitToaSutian 12632 tsi̍t-pah`.
   `(…)` who holds it (iTaigi, or a contributor's login). Issue kinds:
   - `syllable` — a syllable no official source writes (教典's sheets, 新詞, 學科術語, 工藝);
   - `tone` — a tone mark off its Tâi-lô place (moving it gives an attested syllable) that is no
     auto fix: the written form is attested too (an official line's own slip, e.g. 工藝 `hūi`), an
     accent-review decision names the reading, a contributor's file holds it, a capital sits inside
     the syllable, or the fold refused the auto fix (`（自動修正被拒：…）`, reason shown);
   - `pair` — a Hanji the official lines read otherwise, never with this syllable (their readings
     shown as `（官方 …）`);
   - `count` — Hanji units ≠ syllables;
   - `space` — a space beside a hyphen, with the reading without it.
   `語料` counts the reading (Tâi-lô and Pe̍h-ōe-jī) in taigi-corpus; `舊辭典` lists ChhoeTaigi entries
   of that Hanji (of that reading when the Hanji is empty), those with the reading itself first, six
   at most (`另 N 筆` says how many more); `無此字` / `無此讀音` means none. Before calling a reading
   wrong, also look the reading itself up as `/accent-review` § Older dictionaries as evidence does
   (another Hanji may hold it). `—` means the clone is missing (`--corpus DIR`, `--chhoetaigi DIR`).
5. Judge each line with the rules below and show the maintainer **one table**, most certain first:

   | # | 漢字 | 讀音 | 問題 | 建議 | 理由 |
   |---|---|---|---|---|---|
   | 1 | 原璧歸趙 | guân-phik-kui-tiāu | pair 趙 | 改 → guân-phik-kui-tiō | 官方 趙 tiō；台日 16831 |

   建議 is 改 → (the right reading) / 保留 (keep) / 無確定 (unsure). Ask the maintainer to reply with
   the numbers to change, or OK.
6. After the OK, append one line per verdict (tab-separated, today's date, readings exactly as listed):
   - 改 → `docs/audit/fixes.tsv`: `date spelling hanji wrong right note`;
   - 保留 / 無確定 → `docs/audit/kept.tsv`: `date spelling hanji tl note` (note starts `無確定：` for
     an unsure one; `grep 無確定 docs/audit/kept.tsv` lists them to revisit).
   A reading an accent-review `decisions.tsv` line names that you fix: also append a `decisions.tsv`
   line with the same verdict and the readings as they will be spelt (note `audit spelling fix`), so
   `/accent-review` does not list the group again.
7. `node scripts/audit.js apply` (dry run, today's review lines; `spelling-auto` lines were folded when written):
   check each step belongs to this batch. For
   each `card goes: <hanji> <headword>` line, check the repository's discussions for a title ending
   ` · <headword>` (`gh api graphql`) and tell the maintainer before writing. Then
   `node scripts/audit.js apply --write`. A `refused:` line (a wrong file with more than tags and
   iTaigi names, or a contributor's own file — those come in a later phase) is not written; tell the
   maintainer, then replace that line in `fixes.tsv` with a `kept.tsv` line noting `待處理：<reason>`
   so it neither blocks nor repeats. Until then, propose 保留 (`待處理：貢獻者檔案`) rather than 改 for a
   contributor's file.
8. `npm test`, `npm run build`, `make preview`, a word page to check, then commit and push after the
   maintainer's OK: `fix(data): audit spelling, batch N`. Offer the next batch.

Never write `fixes.tsv` or `kept.tsv` review lines, or run `apply --write`, before the maintainer's
OK for that batch.

## Rules for a verdict

- **The official sources are the authority** (教典, 公視台語新詞辭庫, 工藝詞庫, 學科術語; maintainer
  2026-12-02). Go to the raw ODS sheets as `/accent-review` § 教典's own tables first says: 詞目,
  又唸作, 俗唸作, 合音唸作, 語音差異, 詞彙比較, 漢字羅馬字對應, 異用字. Cite `教典 <sheet> <id>`.
- 教典's syllable lists have gaps and slips (羅馬字清單 holds `aì`, `tūa`; lacks some 語音差異
  forms): a missing syllable alone is never enough to call a reading wrong.
- **改** when an official reading or an older dictionary gives the corrected form and nothing attests
  the written one (語料 0, no dictionary), or the slip is mechanical (a space beside a hyphen, a mark
  on the wrong vowel, POJ letters in a Tâi-lô field: `ch` → `ts`, `oa` → `ua`, `o͘` → `oo`).
- **保留** for a reading the issue does not make wrong:
  - a 語音差異 / 詞彙比較 accent form, a 文讀 or 白讀 reading, a 又唸作 / 俗唸作 / 合音唸作 form;
  - names of people and places, loanwords (外來語: `ái-si̍rh-khu-lín-mù`), words iTaigi wrote with a
    borrowed character for its sound (訓用字, 借音字: 沒 bô);
  - an iTaigi line whose Hanji field holds Tâi-lô or a whole sentence (count issues by design).
- When the Hanji looks wrong rather than the reading (汝 lí → 教典 writes 你), choose 保留 with note
  `漢字：…`; the 漢字 check handles it.
- **無確定** when you would be guessing; say what would settle it.
- Weigh the older dictionaries as `/accent-review` § Older dictionaries as evidence does: they fill
  in where the official sources are silent and lose to them; say so in 理由 when a verdict rests on
  them alone. Cite `<dictionary> <DictWordID>`.
- Licences: taigi-corpus sources and the older dictionaries are evidence only; never copy their text,
  readings or glosses into `entries/` (CC0) or `official/`.
