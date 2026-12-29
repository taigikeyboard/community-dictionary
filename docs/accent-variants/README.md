# Accent variants round, 2026-12-01

Decisions of the round in `docs/roadmap.md` § Accent variants on one card, kept so a later pass need
not compare these words again (maintainer 2026-12-01).

| File | What |
|---|---|
| `dropped.tsv` | 45 iTaigi files removed: each repeated an official reading with nothing added (no tags, meaning, examples, note, place, accent the reading lacks) |
| `unmerged.tsv` | 742 Hanji whose readings stay on separate cards: no rule shows them to be accent variants (一字多義, typos, variants 教典 does not list) |
| `ambiguous.tsv` | 6 accent-variant pairs not joined because each side belongs to a different official headword (two 教典 詞目) |
| `kept-slash-hanji.tsv` | 3 iTaigi files with "/" in the Hanji too, left as written |

## Maintainer review (since 2026-12-02)

`decisions.tsv`: one line per verdict from the `/review` skill (a partial join writes a `join` and an `apart` line)
(`.claude/skills/review/SKILL.md`, `scripts/accent-review.js`): date, Hanji, verdict
(`join` / `apart` / `typo` / `unsure`), the readings (` / `), a note. `node scripts/accent-review.js
candidates` skips groups whose every reading has a line here; `apply --write` sets the joined readings'
entry files of one date's joins to one headword (an official one when there is one, else the earliest
reading's), and moves the equivalents and origins (`equivalents/`, `etymologies/`) of each card a join empties onto that headword.

`fixes.tsv`: one line per misspelt reading of a `typo` group (`.claude/skills/review/SKILL.md`
§ Typo fixes, `scripts/typo-fix.js`): date, Hanji, wrong reading, right reading, a note. `apply
--write` folds one date's wrong iTaigi files into the right reading's file (tags and iTaigi names
unioned, earliest date) and deletes them.
