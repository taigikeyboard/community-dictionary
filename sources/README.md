# Raw official sources

The files `official/` is built from, as published, copied from TaigiKeyboard's
`dictionary/sources/official` (commit b200f4fea, 2026-11-26) on 2026-12-01 (maintainer: keep the
raw data here). One directory per source, holding its raw file (TaigiKeyboard's
`<source>/data/raw/` without the two inner levels); `node scripts/import-official.js` reads this
directory by default. Each file's git blob SHA is recorded in `official/sources.json`.

| File | Source | Publisher | Licence |
|---|---|---|---|
| `kautian/kautian.ods` | 教育部臺灣台語常用詞辭典 (教典) | 教育部 | CC BY-ND 3.0 TW |
| `taigitv/scrape-20260319T144906Z.json` | 台語新詞辭庫, captured 2026-03-19 | 公共電視 公視台語台 | CC BY 4.0 |
| `stti/stti.csv` | 學科術語辭典 | 國家教育研究院 | CC BY-ND 3.0 TW (maintainer 2026-11-30) |
| `kungge/scrape-20251210.json` | 臺灣台語工藝詞庫, captured 2025-12-10 | 國立臺灣工藝研究發展中心 | CC BY-ND 3.0 TW (maintainer 2026-12-01) |

Copies are verbatim and unchanged (BY-ND allows that with attribution). 工藝詞庫 joined later that
day, once the maintainer gave its licence.
