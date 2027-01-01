# Community dictionary

A community dictionary of Taiwanese words: accent variation (腔口差), new words (台語新詞), and words other dictionaries lack. Contributors sign in with GitHub and fill in one form; each submission becomes a pull request, and collected words are imported into TaigiKeyboard.

<https://taigikeyboard.tw/community-dictionary/>

## Structure

| Path | Holds |
|---|---|
| `entries/<login>/<key>.json` | Community readings, one file each |
| `equivalents/<lang>/<hh>.jsonl` | Community 華語 / English / 日本語 equivalents |
| `etymologies/<hh>.jsonl` | Where a loanword was borrowed from, given by the community |
| `official/` | Official readings, generated from `sources/`, read-only |
| `audio/manifest.tsv` | Which recording or synthesized file each word's audio is |
| `sources/` | Raw files of the official and reference dictionaries and of the imported lists |
| `site/`, `worker/` | The static site; the Cloudflare Worker that turns submissions into pull requests |
| `lib/`, `scripts/`, `test/` | Shared data code; build, import and check scripts; tests |
| `docs/` | Design and phase history (`roadmap.md`); review ledgers for accent variants, audits and tags |

`dist/` is build output, not tracked.

## Data

`<key>` = first 16 hex characters of SHA-256 over `hanji + "\n" + tl` (NFC, Tâi-lô lower-cased,
spaces to hyphens). `headword` = 16 hex characters shared by the readings on one card. `<hh>` = a
shard: the first two hex characters of the key or headword.

**Entry** (`entries/`)

| Field | Meaning |
|---|---|
| `tl`, `hanji` | Tâi-lô; Hanji or kana (may be empty) |
| `headword` | The card this reading belongs to |
| `accents`, `place` | 教典's ten accents or 其他 (the site shows each by its region: 鹿港偏泉腔 → 鹿港); `place` is the text for 其他 |
| `tags` | Up to 5 semantic tags; a Latin-letter tag keeps the word's own spelling (`Pokémon`), other words lower case |
| `examples` | Up to 5 `{ hanji, tl }` sentences |
| `note` | The contributor's explanation for the reviewer, including where the word was seen; hidden on the site and its forms for now |
| `provenance` | `""` not said, `heard`, or `coined` |
| `source` | `""` given on the site, or the one-time import it came from: `itaigi`, `khpoo` (實齋's 腔口差 list), `luke871016` (建中's lists); never changes |
| `contributor`, `contributor_id` | GitHub login and id; ownership goes by the id. iTaigi and 實齋's list sit under the project account `taigikeyboard` |
| `credits` | Names credited instead of the login (iTaigi's names, 實齋); empty for words given on the site |
| `submitted` | Date of submission |
| `editors` | Others who changed it, `{ login, id }` |

**Equivalent** (`equivalents/`): `{ headword, value, source }`, one per line; `source` is
`itaigi.tw` or the login that wrote it.

**Etymology** (`etymologies/`): `{ headword, lang, word, source }`, one origin per line; `lang` is an ISO
639 code (`fox`: Formosan languages), `word` the original word, `source` the login that wrote it.

**Official reading** (`official/<hh>.jsonl`): `{ key, hanji, tl, headword, sources: [{ source, id }],
accents, tags }`, plus optional `otherAccents`, `variant` (俗唸作 / 合音唸作) and `main` (the 詞目's
main reading). Alongside: `examples.jsonl` (教典 例句), `equivalents.jsonl` (official 華語),
`etymologies.jsonl` (教典 詞源), `relations.jsonl` (教典 近義 / 反義), `definitions.jsonl` (教典 解說),
`dropped.tsv` (what the import left out). Details: [`official/README.md`](official/README.md).

**Correction** (`corrections/<headword>.json`): what contributors changed on an official card, or on a
reference dictionary's word (its key is then the headword), applied when the site is built; `official/` and
`sources/` stay as imported: `{ headword, readings: { <imported key>: { hanji, tl, accents, place,
tags, editors } }, examples: { removed, added }, removedZh }`.

**Audio** (`audio/manifest.tsv`): `audioKey tl source id`; `source` is `kautian`, `taigitv`,
`kungge` (recordings) or `tts` (synthesized; `id` = model and version).

## Licence

- Code (the site, the Worker, scripts, tests): Apache License 2.0, see [`LICENSE`](LICENSE).
- Community data (`entries/`, `equivalents/`, `etymologies/` and `dictionary.csv`, which the site builds from them): CC0 1.0, see [`LICENSE-DATA`](LICENSE-DATA), except the entries imported from 建中's 輸入法詞庫增補 lists (entries whose `source` is `luke871016`): CC BY 4.0, © 建中, see [`sources/luke871016/LICENSE.md`](sources/luke871016/LICENSE.md).
- Official readings (`official/`): each source's own licence, see [`official/README.md`](official/README.md).
- Reference dictionaries (`sources/chhoetaigi/` and `reference.json`, which the site builds from it): CC BY-SA 4.0, see [`sources/README.md`](sources/README.md).

## Contributors

<a href="https://github.com/taigikeyboard/community-dictionary/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=taigikeyboard/community-dictionary" alt="Contributors" />
</a>
