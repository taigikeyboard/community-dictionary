# Sources and licences

Every dictionary the site shows words from, with its licence (the site's footer links here; word
cards name only the source). How `official/` is built from these files: [`official/README.md`](../official/README.md).

## Official

The files `official/` is built from, as published, copied from TaigiKeyboard's
`dictionary/sources/official` (commit b200f4fea, 2026-11-26) on 2026-12-01 (maintainer: keep the
raw data here). One directory per source, holding its raw file (TaigiKeyboard's
`<source>/data/raw/` without the two inner levels); `node scripts/import-official.js` reads this
directory by default. Each file's git blob SHA is recorded in `official/sources.json`.

| File | Source | Publisher | Licence |
|---|---|---|---|
| `kautian/kautian.ods` | 教育部臺灣台語常用詞辭典 (教典) | 教育部 | CC BY-ND 3.0 TW |
| `taigitv/scrape-20261203T161006Z.json` | 台語新詞辭庫, captured 2026-12-03 from [taigikeyboard/kemdict-data-pts-taigitv](https://github.com/taigikeyboard/kemdict-data-pts-taigitv) ff1c205 (adds each reading's audio URL, `voices`) | 公共電視 公視台語台 | CC BY 4.0 |
| `stti/stti.csv` | 學科術語辭典 | 國家教育研究院 | CC BY-ND 3.0 TW (maintainer 2026-11-30) |
| `kungge/scrape-20251210.json` | 臺灣台語工藝詞庫, captured 2025-12-10 | 國立臺灣工藝研究發展中心 | CC BY-NC 4.0 (maintainer 2026-12-04) |

Copies are verbatim and unchanged (BY-ND and BY-NC allow that with attribution). 工藝詞庫 joined later that
day, once the maintainer gave its licence.

## Contributed lists

Word lists a contributor gave the project, imported as entry files (so they are editable) and kept
here as given. They are shared under the site's data licence, `LICENSE-DATA`, unless the row names
the list's own licence.

| File | List | Contributor | Imported |
|---|---|---|---|
| `khpoo/khpoo.csv` | 腔口差 readings, one `hanji,tl` row each (TaigiKeyboard's khpoo 齒盤補充辭典, `dictionary/sources/supplementary/khpoo/data/raw/khpoo.csv`, blob 2a43662) | 實齋 (maintainer 2026-12-03: agreed to `LICENSE-DATA`) | 2026-12-03, `entries/taigikeyboard/`, `source` `khpoo`, credited to 實齋 |
| `luke871016/*.csv` (6 files) | 建中's 教育部臺灣台語輸入法 詞庫增補 lists, one `漢字,臺灣台語羅馬字` row each after a header ([luke871016/Taigi-Input-method-dictionary-supplement](https://github.com/luke871016/Taigi-Input-method-dictionary-supplement), commit ad55f29; `LKK用字_寫台羅e_詞_20260114.csv` not imported) | 建中 (`luke871016`). Licence: the list's own, [CC BY 4.0](https://github.com/luke871016/Taigi-Input-method-dictionary-supplement/blob/main/LICENSE.md) (copy: `luke871016/LICENSE.md`; maintainer 2026-12-03), not `LICENSE-DATA`: the entries keep it, credit 建中 | 2026-12-03, `entries/luke871016/`, `source` `luke871016` |

## Reference dictionaries

Words the site shows in a result group of their own (roadmap § Reference dictionaries),
copied verbatim from [ChhoeTaigiDatabase](https://github.com/ChhoeTaigi/ChhoeTaigiDatabase)
(commit b33c6a1, 2021-08-09) on 2026-12-02. `scripts/reference.js` reads them at build time into
`dist/reference.json`; nothing here goes into `dictionary.csv` or TaigiKeyboard.
The copies never change; edits made on the site are in `corrections/`.

| File | Dictionary | Credit | Licence |
|---|---|---|---|
| `chhoetaigi/ChhoeTaigi_TaihoaSoanntengTuichiautian.csv` | 台華線頂對照典 | 鄭良偉、楊允言、眾phah字kap校對ê義工; ChhoeTaigi | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `chhoetaigi/ChhoeTaigi_TaioanSitbutMialui.csv` | 台灣植物名彙 (1928) | 佐佐木舜一; 林文政、鄭智程、陳金花、蔣日盈 (digitised); ChhoeTaigi | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |

`reference.json` is adapted from them and shared under the same licence. Changes made: only the
Hanji and Tâi-lô columns are kept (Mandarin, POJ, input and page columns dropped); POJ and 方音符號
are computed from the Tâi-lô by vendor/taigi-converter; each Tâi-lô cell (台華's `KipUnicodeOthers` included) is a reading of
its own; readings are merged by spelling (Hanji + Tâi-lô ignoring case, spaces read as hyphens), 台華
first; a Hanji cell that only repeats one of its row's Tâi-lô cells is left empty; readings with private-use characters or no Tâi-lô are left
out, as are readings the site already holds from contributors or the official dictionaries.

## Word audio

A word card's speaker plays `https://audio.taigikeyboard.tw/<audioKey>.mp3`; `audio/manifest.tsv`
names each file's source (roadmap § Word audio).

| Source | Files | Licence |
|---|---|---|
| `kautian` 教育部臺灣台語常用詞辭典 詞條音檔 | Each 詞目's recording of its main reading, copied byte for byte from `sutiau-mp3.zip` and renamed only | CC BY-ND 3.0 TW, © 中華民國教育部, <https://sutian.moe.edu.tw/> |
| `taigitv` 台語新詞辭庫 讀音 | Each word's recording of a reading, from the site's player as mirrored in [taigikeyboard/kemdict-data-pts-taigitv](https://github.com/taigikeyboard/kemdict-data-pts-taigitv) (`voices`); the published wav re-encoded as mp3, the sound otherwise unchanged. Used where 教典 records no sound | CC BY 4.0 (maintainer 2026-12-04: as the word bank's text), © 公共電視 公視台語台, <https://www.taigitv.org.tw/taigi-words> |
| `kungge` 臺灣台語工藝詞庫 讀音 | Each entry's recording (`audioPath`, mirrored in [taigikeyboard/kanggesu-data](https://github.com/taigikeyboard/kanggesu-data)), copied byte for byte and renamed only; entries listing several words or "/" alternatives left out. Used where 教典 and 台語新詞 record no sound | CC BY-NC 4.0 (maintainer 2026-12-04: as the word bank's text), © 國立臺灣工藝研究發展中心, <https://kanggesu.ntcri.gov.tw/NTCRI_TaigiWebSite> |
| `community` 社群錄音 | Recordings sent through the 提供錄音 issue form, re-encoded as mono mp3, the sound otherwise unchanged. Used where 教典, 台語新詞 and 工藝詞庫 record no sound | CC BY 4.0, © each contributor; the manifest's `id` column names them as `<GitHub login>#<issue>` |
| `tts` 合成音 | Readings no recording above gives, synthesized by [ga642381/OmniVoice-Taigi-SuiSiann](https://huggingface.co/ga642381/OmniVoice-Taigi-SuiSiann) (CC BY-SA 4.0), fine-tuned from [k2-fsa/OmniVoice](https://huggingface.co/k2-fsa/OmniVoice) (weights CC BY-NC), decoded by [Boson AI's Higgs Audio v2 tokenizer](https://huggingface.co/bosonai/higgs-audio-v2-tokenizer) (commercial use by agreement with Boson AI); voice 王秀容 (Ông Siù-iông), [SuíSiann Dataset 0.2.1](https://suisiann-dataset.ithuan.tw/) (CC BY-SA 4.0) | 合成音 (machine-made). The site offers these files under CC BY-NC-SA 4.0, for non-commercial use, with the credits in this row |
