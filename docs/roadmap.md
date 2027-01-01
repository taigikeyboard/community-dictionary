# Community dictionary — roadmap

> **Status**: 2026-11-27 — Phases 0, 1, 2 and 4 done; Worker live at `dict-api.taigikeyboard.tw`; Phase 3 site live with sign-in and submit, Japanese and English UI; "My submissions" (edit) in progress.

## Goal

A git-based community dictionary of Taiwanese words, collected from speakers who are not developers. A contributor signs in with a GitHub account, fills in one form, and presses **Submit**; a pull request is opened for them, merged by itself once the checks pass or by the maintainer (D8). The contributor never sees a fork, a branch or a pull request form.

The site is independent of TaigiKeyboard. The collected words will be imported into TaigiKeyboard as a dictionary source (maintainer 2026-11-25); the import itself is not planned in this roadmap.

## Decisions

Maintainer decisions, 2026-11-20 unless dated otherwise:

| # | Decision |
|---|---|
| D1 | Repository `taigikeyboard/community-dictionary`, site at `taigikeyboard.tw/community-dictionary/`, styled like `taigikeyboard.tw/kautian-mirror/`. Data, site and Worker live in this one repository. |
| D2 | Replaces the paused accent-variation contribution plan in the TaigiKeyboard repository; accent variation is one kind of entry here. |
| D3 | No categories in the data (2026-11-20, replacing an earlier list of 腔口差 / 台語新詞 / 一般詞目補充 / 其他; since 2026-12-02 the site offers two forms, 腔口差 and 新詞, § Two submission forms, while the data stays without categories): one form held all fields, and only Tâi-lô is required. An accent variation fills the accents, a new word the meaning (where it was heard goes in the note), a missing word only Hanji and Tâi-lô. |
| D4 | Contributed data is CC0. No consent checkbox (maintainer 2026-11-20); the CC0 terms must still reach contributors another way before Phase 2 opens submissions (sign-in screen or PR body). |
| D5 | A GitHub account is required for every submission (2026-11-12). No anonymous path. |
| D6 | Submit path = Cloudflare Worker + GitHub sign-in (2026-11-12): contributors are speakers, not developers. |
| D7 | The contributor is the commit author (`<id>+<login>@users.noreply.github.com`), so the account appears in the repository's Contributors. Pull requests are merged with a merge commit or rebase, never squash (2026-11-12). |
| D8 | `AUTO_MERGE` in `worker/wrangler.jsonc` decides who merges a submission pull request: `on`, GitHub does once CI passes, except an edit of someone else's entry (the editor is not its `contributor_id`), which always waits for the maintainer (maintainer 2026-12-29: it overwrites another person's words), and except an edit of one's own entry (maintainer 2026-12-30, to close ways round the review) that others contributed to (someone edited it, or has an entry or an edit on its card), whose text the maintainer changed by a commit of their own (Hanji, Tâi-lô, examples, or an equivalent taken out or replaced; not tags, accents, provenance, the headword or the hidden `note`, nor an equivalent only added), or that the edit moves to another card (a join, a split, or a respelling to or from an official reading; others' origins and equivalents stay with the card), or that takes out an equivalent someone else gave (2026-12-31, § Equivalents on the 修改 form); the Worker reads the site's `cards/` files and `maintained.json`, so what is merged but not deployed yet is not seen, and an edit waits when it cannot read them; correcting one's new words before they are merged is still adding them; `off`, the maintainer reviews and merges it (the only way until 2026-12-24). A change takes a Worker deploy and applies to new submissions. On for now (maintainer 2026-12-28). Romanization is Tâi-lô only; the checks cover format, duplicates, ownership and (maintainer 2026-12-28) the basic spelling of each new reading (§ Phase 1), not whether a word or its reading is right, so while auto-merge is on mistakes are corrected after the merge (an edit, `/audit`, or a revert). Pull requests not opened by the form are still merged by hand (Dependabot has its own workflow). |

| D9 | One JSON file per entry, in one directory per contributor (about 30 contributors expected). |
| D10 | Entry identity = (Hanji, Tâi-lô); accents, meaning and the rest are fields. Different contributors may each submit the same pair — the second is an attestation, not a duplicate. The same contributor cannot submit a pair twice. |
| D11 | Any signed-in contributor can edit any community entry (maintainer 2026-11-28; was own entries only); the original contributor keeps the credit, editors are listed in `editors`. Each edit goes through a pull request and the same checks as a new entry (D8). An edit of someone else's entry, or one that takes out an equivalent someone else gave (2026-12-31), must say why (`reason`, at most 1,000 characters; maintainer 2026-12-30): the 修改 form asks for it, the Worker refuses the edit without it, and it is kept in the pull request body alone, for the reviewer: not in the commit, the entry (`note` stays the contributor's own) or on the site. Withdraw was dropped (maintainer 2026-11-27): a contributor reports a word they want gone. |
| D12 | (Withdrawn 2026-11-20.) A multiple-choice 腔口差 kind (語音差異 / 詞彙差異 / 其他) was added and then removed the same day; categories were later removed altogether (D3). |

Defaults chosen by the plan (not yet confirmed by the maintainer):

- **A dedicated GitHub App**, installed on this repository only.
- **No database** — caps are counted from open pull requests.
- **Code licence** and **repository visibility**: open.

## Architecture

```
browser (GitHub Pages, static)            Cloudflare Worker                 GitHub
──────────────────────────────            ─────────────────                 ──────
"Sign in with GitHub"  ───────────────▶  /login  ── redirect ───────────▶  authorize
                                          /callback ◀── code ─────────────
                                            exchange code (client secret)
                                            GET /user → id, login
                       ◀── session ─────    signed session (id, login)
form → POST /submit    ───────────────▶    validate (shared module)
                                            duplicate + in-review check
                                            mint installation token
                                            create branch, commit, PR  ───▶  pull request
                       ◀── PR URL ──────
```

- **Sign-in** uses the GitHub App's user authorization (web application flow with `state` and PKCE `S256`). A GitHub App user token carries no scopes, so the consent screen only asks to verify the account. The token exchange needs the client secret, which is why a Worker exists at all. The Worker reads `id` and `login` once; since H4 (2026-11-30) it narrows the user token to this repository's `discussions: write` (`/token/scoped`), keeps only that narrowed token in an encrypted cookie for commenting (§ Headwords) and drops the full one; it keeps no refresh token.
- **Writing** uses the App's installation token, never the user's token: one submission = one commit = one pull request (maintainer 2026-11-26): the Git Data API builds a tree holding every file of the submission, a commit on it with `author` = the contributor's noreply identity (the App is the committer), and the branch ref pointing at it; then the pull request is opened and, while `AUTO_MERGE` is `on`, auto-merge turned on, except for an edit that waits for the maintainer (D8; with the App's token, since a merge by a workflow's `GITHUB_TOKEN` would not start the Pages deploy; if GitHub refuses, the error is logged and the pull request waits for a merge by hand). (Replaced per-file Contents API commits the same day: one commit per word, about 22 writes for 20 words against GitHub's secondary write limit, and a half-written branch when a call failed.) The App needs `contents: write` and `pull_requests: write` on this repository, and `discussions: write` since H4 (the App creates each headword's discussion).
- **Session** is a short-lived value signed by the Worker (HMAC), carried in an HttpOnly cookie (maintainer 2026-11-26, over a bearer token in `localStorage`): the Worker's subdomain and the site are the same site, so `SameSite=Lax` lets the site's credentialed `fetch` send it while page scripts cannot read it. Every POST checks the `Origin` header.
- **No database.** Rate limits are derived from GitHub state: a cap on open submission pull requests per contributor and in total, counted by branch prefix.
- **Secrets** (Worker only): App private key (PKCS#8 for WebCrypto), client secret, session signing key, and since H4 `TOKEN_KEY` (encrypts the commenter's token cookie).

Verified against GitHub documentation on 2026-11-20: "Generating a user access token for a GitHub App" (authorize parameters, PKCE, empty `scope`) and "Create or update file contents" (`branch`, `author`, `committer`). Re-verify, and verify the Cloudflare Workers APIs used, when Phase 2 starts.

## Data model

One JSON file per entry: `entries/<login>/<key>.json`. `<login>` is the contributor's GitHub login when the entry was first submitted; `<key>` is the first 16 hex characters of SHA-256 over `hanji + "\n" + tl` after normalization (NFC, lowercase Tâi-lô, spaces to hyphens).

```json
{
  "hanji": "八",
  "tl": "pueh",
  "headword": "0a15ee4ada350df8",
  "accents": ["鹿港偏泉腔"],
  "place": "",
  "tags": ["食食"],
  "examples": [{ "hanji": "…", "tl": "…" }],
  "note": "…the contributor's explanation…",
  "provenance": "",
  "source": "",
  "contributor": "octocat",
  "contributor_id": 583231,
  "credits": [],
  "submitted": "2026-11-20",
  "editors": []
}
```

Ownership is `contributor_id`, never the directory name: a contributor who renames their account keeps editing their old entries, and new entries go to a directory under the new login.

| Field | Required | Notes |
|---|---|---|
| `tl` | yes | Tâi-lô |
| `hanji` | no | Hanji or kana; empty when the word has no Hanji |
| `headword` | yes | 16 lowercase hex characters, an opaque label shared by the readings of one headword (§ Headwords, 2026-11-30): the Worker gives a new word a random one, or the joined reading's; files that predate it carry their own key |
| `accents`, `place` | no; `place` when `accents` has 其他 | the ten accents used by the Ministry of Education dictionary, or 其他 with free text (form: a ＋ after the accents, like the tags', opens a floating input; each text becomes one more ticked pill, all stored as 其他 + `place` joined with 、 (南投、永靖); one pill per text since 2026-12-31, when a second text replaced the first; maintainer 2026-11-26, replaces the 其他：… pill, which replaced the 所在 field) |
| `tags` | no | up to 5 semantic tags (maintainer 2026-11-21): the site's list (`site/tags.js`) or the contributor's own, each ≤ 10 characters of Han ideographs, kana, Tâi-lô letters and hyphens; whether an own tag is good Taiwanese is checked at review, as with Tâi-lô (D8) |
| `examples` | no | Example sentences (maintainer 2026-11-20): up to 5, each `{ hanji, tl }` — the sentence in Hanji (or kana) and in Tâi-lô, either may be empty but not both (maintainer 2026-11-26: two columns, several rows like the words). Sentences, so no script rule: punctuation is allowed |
| `note` | no | the contributor's explanation, for the reviewer: not shown on the site and no form asks for it (hidden; an edit keeps it) (2026-12-04, § 解說 folds into 說明, which also removed `meaning`, the 解說) |
| `provenance` | yes (may be empty) | `""` not said, `heard` 聽人講過, `coined` 家己創 ê (2026-11-30); only the contributor changes it (Worker and CI) |
| `source` | yes (may be empty) | `""` for a word given on the site, else the one-time import it came from: `itaigi`, `khpoo` (實齋), `luke871016` (建中); never changes (Worker and CI; § Entry identity, 2026-12-04) |
| `credits` | yes (may be empty) | names a card credits instead of `contributor`, distinct one-line names ≤ 50 characters: iTaigi's names (at least one on every iTaigi word), 實齋; the form does not set it, so a new word carries `[]`; only the contributor changes it (CI). Replaces `display_name` (2026-11-29) and `itaigi_contributors` (2026-11-28) since 2026-12-04 |
| `editors` | yes (may be empty) | everyone else who changed the entry, `{ login, id }` in order of first edit (D11, 2026-11-28) |

Why one file per entry, one directory per contributor:

- Two open pull requests never touch the same file, so submissions never conflict and need no rebase job.
- A contributor's whole contribution is one directory: easy to browse, adopt or exclude as a unit.
- Two contributors attesting the same pair each keep their own file (D10).
- A review shows one small file with named fields.

Duplicate rules (D10), checked by listing the repository tree and the open submission branches for `<key>`:

| Same `<key>` found | Result |
|---|---|
| under the same `contributor_id` | rejected: "already submitted" — edit it instead |
| under other contributors only | accepted; the form first shows who submitted it and asks for a different accent or an added note |

A build step compiles `entries/` into one CSV and the site's search JSON, merging files with the same key into one row that lists every attesting contributor; the compiled files are build output, not tracked.

### Edit (D11)

| Action | Pull request contains |
|---|---|
| Edit, pair unchanged | the same file, modified |
| Edit, Hanji or Tâi-lô changed | new file under the new key + deletion of the old file; duplicate rules run again |
| Edit while the first pull request is still open | one more commit on that pull request's branch |
| Past 20 commits on one open pull request | refused (`cap_contributor`) |

Withdraw was dropped (maintainer 2026-11-27): a contributor who wants an entry gone reports it, and the maintainer removes it.

## Phases

One pull request per phase.

| Phase | Scope | Status |
|---|---|---|
| 0 | This roadmap, README, licences | Done 2026-11-27 — code Apache-2.0 (`LICENSE`), data CC0 1.0 (`LICENSE-DATA`) |
| 1 | Entry schema; one validation module (field limits, character whitelists, normalization, key) used by the site, the Worker and CI; CI job that validates every changed entry and its file name; compile script | Done |
| 2 | Worker: `/login`, `/callback`, `/submit` (new and edit), `/mine` (2026-11-27; `/withdraw` removed the same day), session, caps, pull request creation; tests against a mocked GitHub API | Done 2026-11-26, deployed |
| 3 | Site: the submission form, search over accepted entries, "My submissions" page (edit), "submitted" page with the pull request link; Pages deploy | In progress — sign-in, submit and the "submitted" page live 2026-11-26; "My submissions" (edit, withdraw) next |
| 4 | One-time setup by the maintainer (GitHub App, Worker secrets, DNS), then an end-to-end submission on the live site | Done 2026-11-26 — App 「台語齒盤群眾辭典 TaigiKeyboard」 (slug `taigikeyboard`, bot `taigikeyboard[bot]` = `SUBMIT_APP_LOGIN`; created as `taigi-dictionary-submit`, renamed the same day — a rename changes the slug and bot login, so update the variable with it), public, Worker deployed, test pull request #1 opened by the bot with the contributor as commit author, `validate` passed in submission mode, closed unmerged |

### Phase 1 — schema and checks

- Limits: Hanji ≤ 50 characters, Tâi-lô ≤ 200 (2026-11-28; were 20 and 80), place ≤ 20, each example line ≤ 300, note ≤ 1,000; one line per field except `note`.
- Character whitelists: none for Hanji and Tâi-lô since 2026-11-28 (§ iTaigi merge; were CJK ideographs, kana, Tâi-lô letters and hyphen / Latin letters, tone marks, hyphen, space, tone digits); tags keep theirs.
- CI fails when a file name does not match its content's key, when a field breaks a limit, or when a pull request from the App touches anything outside `entries/`.
- Ownership in CI: for every file a submission commit adds, modifies or deletes, the commit author's id (from the noreply address) must equal the file's `contributor_id` — a second gate behind the Worker's own check.
- Spelling (maintainer 2026-12-28; there was no check before): every syllable of a reading a submission adds must be one `vendor/taigi-converter` writes back unchanged — a known initial and final, a tone its ending can take, the mark in its place, no Pe̍h-ōe-jī spelling or tone number (`scripts/check-spelling.js`). All-capital letters (`T`, `ECMO`) pass; bare numbers, foreign names and Han characters do not. A failure only marks the reading and leaves the pull request open: the converter's rules may be the ones at fault, so nobody rewrites the contributor's entry for it; the maintainer merges by hand once the reading is confirmed. Examples, member pull requests and an edit that keeps its reading are not checked. Whether the reading fits its Hanji is not checked (D8).

Built (2026-11-20). Implementation choices the roadmap did not fix (defaults, open to change):

| Choice | Value |
|---|---|
| Required fields | `tl` only (2026-11-20); `place` when `accents` contains 其他. `hanji` may be empty (many Taiwanese words have no Hanji). |
| Stored text | NFC, LF line endings, trimmed; no control, format or line-separator characters except ZWJ, and (2026-11-28) no U+FFFD, lone surrogates or private-use characters, in every text field. The site and the Worker take form input through `prepareEntry` (clean, then validate); CI runs the strict `validateEntry`, which rejects unclean files. |
| Stored `tl` | Keeps the contributor's case and spaces; only the key normalizes it. |
| File format | `serializeEntry`: fixed field order, two-space indent, final newline. CI rejects any other formatting. |
| Pull request modes | **submission** = opened by the App's bot login (repository variable `SUBMIT_APP_LOGIN`, set in Phase 4) from a branch of this repository: only `entries/`, no merge commits, the spelling of added readings, ownership per commit (2026-11-28, D11): a file the author does not own may only be modified or moved with its identity kept and `editors` = old list + author; new files are the author's own (id and login); every non-add change answers to its previous version. **member** (owner, member, collaborator) = whole-tree check only. **outside** = anyone else: may not change `entries/`. |
| Validator trust | CI runs `scripts/validate.js` from the base revision against the head checkout, so a pull request cannot change its own gate; a change to the validator takes effect after it merges. |
| Directory | Must be a valid GitHub login. A submission that adds a file must put it under `entries/<contributor>/`; existing files stay put after an account rename. One `contributor_id` may hold a key only once across all directories. |
| Compiled CSV | One row per key; list columns joined with `; `, free-text columns join distinct values with a newline; cells starting with `= + - @` get a leading `'`. `search.json` keeps every attestation in full, including `contributor_id`. |

Code: `lib/entry.js` (shared), `scripts/validate.js` (CI), `scripts/compile.js`, `.github/workflows/validate.yml`, tests in `test/`. Node.js ≥ 24.2 (the validator needs no npm packages): `npm test`, `npm run validate`, `npm run compile`. The site build and, since 2026-12-28, the validator use the git submodule `vendor/taigi-converter` (2026-11-21, as kautian-mirror does); clone with `--recurse-submodules` or run `git submodule update --init`.

### Phase 2 — Worker

- The contributor's `id` and `login` come only from GitHub's `/user` response, never from the form.
- Form text never reaches a shell or a template: the entry is `JSON.stringify` output, the commit message and pull request body are built from validated fields.
- Branch `submit/<user id>/<key>`; pull request title `add` / `edit <hanji> <tl>`; no labels.
- One submission may carry up to 20 words (maintainer 2026-11-20): they share accents, tags, place, examples and note; each word is its own entry file, all in one commit and one pull request (branch named after the first word's key, title and commit subject `add <n> words`, the commit body listing the words). The cap counts pull requests, not words.
- Edit: the Worker reads the target file; since 2026-11-28 any signed-in contributor may edit any entry (D11), keeping its contributor and adding the editor to `editors`. A changed pair adds the new file and deletes the old one in the same commit. An edit or withdrawal of an entry still in an open submission is one more commit on that branch (fast-forward only, so a concurrent write fails rather than being lost).
- Caps (initial values): 5 open submissions per contributor, 100 in total. Over the cap, the form says so and nothing is created.
- Errors shown to the contributor are generic ("already submitted", "please try again later").

Built (2026-11-26; maintainer: build and test locally now, deploy together with the GitHub App in Phase 4). Code in `worker/` (its own `package.json` with wrangler, so the Pages build does not install it); tests in `test/worker.test.js` run the Worker against an in-memory GitHub under `npm test`. Verified against GitHub Docs (web application flow with PKCE, App JWT, installation tokens) and Cloudflare Docs (`routes[].custom_domain`) on 2026-11-26.

| Choice | Value |
|---|---|
| Host | `dict-api.taigikeyboard.tw` as a Workers Custom Domain in `worker/wrangler.jsonc` (the zone is on Cloudflare); `workers_dev` off |
| Routes | `GET /login?return=#/…` → GitHub; `GET /callback` → back to `SITE_URL` + that hash route (anything else → `#/`); `GET /session` → `{ id, login }` or 401; `POST /logout`; `POST /submit` (new: `{ words: [{ hanji, tl }], accents, tags, place, examples: [{ hanji, tl }] }` (no `note` since 2026-12-04; an edit keeps the stored one); edit: the same fields for one word plus `path`, and `reason` when the entry is someone else's (D11)); `GET /mine` → `{ submissions: [{ path, entry, pullRequest }] }` (own open submissions) or 401; since H4 `GET /discussion?headword=<id>` and `POST /comment`, since H6 `GET /questions`, `GET /question?number=<n>`, `POST /question` and `POST /answer` (§ Headwords) |
| Responses | `{ pullRequest: { url, number } }`, or `{ error: <code> }` with codes `invalid` (+ `errors` from `lib/entry.js`), `already_submitted` (+ `keys`), `cap_contributor`, `cap_total`, `in_review`, `not_found`, `unchanged`, `signed_out`, `forbidden_origin`, `too_large`, `try_later`, and since H4 `reauth`, `comment_refused` — the site maps codes to Taiwanese text |
| Session | 24 hours, cookie `__Host-session`; the OAuth `state` + PKCE verifier sit in a signed 10-minute `__Host-oauth` cookie (`__Host-`: no sibling subdomain can plant either); each signed value carries its use, so one is never accepted as the other; the GitHub user token is used for `/user` and narrowed for commenting (H4: `__Host-token`, AES-GCM, as long as the shorter of the two GitHub tokens and the session, revoked on sign-out) |
| Installation token | App JWT (`iss` = client ID) → `GET /repos/{repo}/installation` → token limited to this repository and `contents` + `pull_requests` + `discussions: write`; cached per isolate until five minutes before expiry |
| Duplicate check | the target path on the base branch plus the contributor's own open submissions' file lists (roadmap § Worker budget); a file any other open submission touches is refused with `in_review` (2026-11-28) |
| Branch name | `submit/<id>/<key>`, or `submit/<id>/edit-<key>` for an edit that waits for the maintainer (D8; 2026-12-29); `-2`, `-3`… when an open pull request already uses it; a leftover branch of a closed pull request is reset to the base tip |
| Edit | an entry in the contributor's open submission is read from and edited on that branch (no new pull request, no cap check); otherwise from the base branch in a new pull request. An unchanged pair keeps its file, directory and `contributor`; a changed pair moves to `entries/<current login>/` when the owner edits, and stays under the stored contributor's directory when anyone else does (2026-11-28) |
| Pull request body | `Submitted by @<login>` (so GitHub notifies them of the merge), the Hanji / Tâi-lô list, the reason for each edit of someone else's entry (D11), and the CC0 1.0 line (D4) |
| Local run | `make worker-dev` (wrangler dev on 127.0.0.1:8787, `--local-upstream` so the callback URL stays local); secrets in `worker/.dev.vars` from `worker/.dev.vars.example` |
| Abuse limits | The caps, and since 2026-12-24 at most 5 `POST /submit` a minute per account, new words and edits together (`SUBMIT_LIMITER`, counted per Cloudflare location; past it `try_later`). A blocked-ids list and `concurrency` in `validate.yml` were raised by the 2026-11-26 security review (a few accounts can exhaust GitHub's secondary write limit; 20 accounts fill `CAP_TOTAL`; an org block does not reach App-opened pull requests); maintainer 2026-11-26: launch first and observe. While `AUTO_MERGE` is `on` (D8) a submission that merges by itself is open about a minute, so the caps barely limit how much one account adds; the rate limit slows it to 5 submissions a minute, with no daily limit. An edit of someone else's entry stays open until the maintainer merges it: it holds one of the editor's `CAP_PER_CONTRIBUTOR` places and one of `CAP_TOTAL`, and nobody else can edit that entry meanwhile |
| Trusted origin | All of `https://taigikeyboard.tw`, which every org project page shares; script on any of them can act for the signed-in visitor (2026-11-26 review). A dedicated origin would reverse D1 |

### Phase 3 — site

Current state (2026-11-27). Superseded wording and dated decisions live in git history.

- **Build**: static, no bundler; native ES modules, `dist/` mirrors the repo so `site/*.js` imports `../lib/entry.js` directly. `scripts/build-site.js` copies every `site/*.js`, writes the modulepreload list, builds `search.json` (every entry, community and iTaigi alike, since 2026-11-28) and `home.json` (`scripts/home.js`: the newest community words and the 隨機一个詞 pool, built with `official.json`'s rows so every reading and its accents are there), and adds Pe̍h-ōe-jī and 方音符號 at build time through the `vendor/taigi-converter` submodule. No npm dependencies (D3 removed with the bubble map, 2026-12-02). Fonts come from kautian-mirror on the same origin. Local preview: `make preview` (`scripts/serve.js`).
- **Modules**: `app.js` router and page shells; `page.js` frame (title, back button); `data.js` cached loaders; `search-box.js`; `home.js` homepage words; `form.js` widgets; `submit-page.js`; `cards.js` cards; `card-image.js` a card painted as a PNG (複製圖片); `word-parts.js` (incl. contributor pictures); `strings.js` UI text; `logic.js` DOM-free logic shared with the build scripts.
- **Pages** (homepage redesign 2026-12-02: bubble map and statistics removed, maintainer — most dictionary sites show neither): `#/` home — the slogan, a search box, then ruled section heads over cards, each card one link that lifts on hover (maintainer 2026-12-02): 隨機一个詞 (named 今仔日 ê 詞 until 2026-12-04; since 2026-12-04 a random word on each visit, every reading listed with its accents, from the headwords with accents, at most four readings and eleven accents, two tags shown), 新貢獻 ê 詞 (the newest 100 community words, a day's words by commit time since 2026-12-28, 10 a page with 頂一頁 / 後一頁, picture, date and, since 2026-12-30, that time in Taiwan), 上新 ê 留話 (the 4 words or questions commented on last, ruled rows as a forum lists its threads (maintainer 2026-12-29): the last commenter's picture, the name, the comment's first words, who wrote it and when, all on one line (no date on a phone); from the Worker, 2026-12-23), every tag with its Tâi-lô (as 教典's 分類索引). Wide screens put the entry beside the list. `#/search` — 揣詞 page with its own search box (no longer linked from the bar, maintainer 2026-12-02). `#/submit` — the form. `#/tag/<name>`, `#/contributor/<name>` (both in the wide column), card pages, 60 cards then more on scroll; a word's page is a file of its own (§ Word page addresses). Subpages have a back button above the title.
- **Top bar** (2026-12-02): a light site bar — the site name at the left (the way home), 我貢獻 ê 詞 and 問問題 as text links and 提交新詞 the one filled button at the right, with the signed-in greeting; under 48rem the links and greeting fold into a ☰ popover. The announcement strip was removed (maintainer).
- **Sidebar**: 語言, 外觀, 字型, 台羅 / 白話字 / 方音符號 switches. Docked and collapsible on wide screens, a drawer on phones. Choices are `<html data-*>` attributes restored before first paint. 外觀 and the reading switches share kautian-mirror's `settings` key; 字型 and 語言 are this site's own (`community-settings`), since kautian-mirror saves its 芫荽 default into the shared key (2026-11-27).
- **Languages** (2026-11-27): Taiwanese (default), Japanese, English for all interface text and the 27 tag names (`site/strings.js`, `site/tags.js` labels); entry data is never translated. Every Hanji of the Taiwanese text occurs in a 教典 headword (`make check-hanji ODS=kautian.ods`); 台語 is kept although 教典 writes 臺語 (maintainer 2026-11-27).
- **Tags**: 27 semantic tags named with 教典 headwords; the tag is the stored key and the route, translations are display labels. iTaigi pairs were tagged once (教典 categories, then Claude) before they became entries; the tags are part of their entry files.
- **iTaigi**: CC0 words from itaigi.tw's official export; since 2026-11-28 ordinary entries under `entries/taigikeyboard/` (§ iTaigi merge), editable like any other. Cards credit their iTaigi contributors (`credits`, since 2026-12-04; § Entry identity), with a link to iTaigi.
- **Submit**: signed out, the button reads 「登入 GitHub 提交」 and keeps the form in sessionStorage across sign-in; signed in, it posts `/submit` and shows 「提交成功」 with the pull request link. The form validates with `lib/entry.js` first; validation and Worker errors are issue codes worded in the reader's language. One's own earlier pair is a row error; another contributor's asks for one confirmation.
- **Not built yet**: "My submissions" (edit), planned below.

### Phase 4 — maintainer setup

1. Create the GitHub App (callback URL = `https://dict-api.taigikeyboard.tw/callback`; permissions `contents: write`, `pull_requests: write`; install on this repository only), and put its client ID in `worker/wrangler.jsonc` `GITHUB_CLIENT_ID`.
   Set the repository variable `SUBMIT_APP_LOGIN` to its bot login (`<app-slug>[bot]`) so CI treats its pull requests as submissions.
2. Convert the private key to PKCS#8 and store the three secrets with `wrangler secret put`.
3. Point a subdomain of `taigikeyboard.tw` at the Worker.
4. Enable Pages; protect `main` with a ruleset that requires a pull request and does not put the App on the bypass list. Done 2026-11-26: ruleset `require-pr` (pull request, merge or rebase only per D7, required check `validate`, not strict) with repository admins bypassing so the maintainer still pushes to `main` directly (maintainer); `protect-main` (no deletion, no force push) stays without bypass.
5. Make the App public ("Any account"): GitHub lets only members of the owning organization authorize a private App, and contributors are not members. Installations on other accounts are never used — the Worker resolves the installation by `GITHUB_REPO`.

## Best practices alignment

| Mainstream practice | Source | This plan |
|---|---|---|
| Form on a static site → bot opens a pull request, maintainer merges | Staticman (`github.com/eduardoboucas/staticman`) | Phases 2–3 |
| GitHub sign-in for a static site needs a server-side code exchange | GitHub Docs § Generating a user access token for a GitHub App; Simon Willison, "GitHub OAuth for a static site using Cloudflare Workers" | Architecture |
| Least privilege: a GitHub App scoped to one repository, short-lived installation tokens | GitHub Docs § Best practices for creating a GitHub App | Dedicated App |
| Contributors credited by commit author email | GitHub Docs § Why are my contributions not showing up | D7 |
| One record per file to avoid merge conflicts in crowd-edited data | no single mainstream reference; common in data repositories (for example `github/advisory-database`) | Data model |

Deliberately not adopted:

- **GitHub issue form + Actions intake** — the contributor lands on github.com and meets issues (D6).
- **Decap CMS open authoring** — forks under the contributor's account and asks for the `public_repo` scope.
- **Committing with the contributor's own token** — needs a fork or write access.
- **A database or KV store** — GitHub state already answers every question the Worker asks.
- **An automated check that a reading is right for its word** — D8; only basic spelling is checked (§ Phase 1).
- **Fuzzy duplicate detection** — a near-duplicate reading may be the accent difference itself.

## Maintenance round 2026-11-27 — cleanup, refactor, i18n

Source: whole-project review (2026-11-27). Maintainer choices: delete the hidden top-bar search box,
the submit form's "not yet open" mode and the duplicate test run in `pages.yml`; keep the Worker's
edit / withdraw / logout routes for "My submissions"; full refactor in separate commits; preview
through a Node static server.

| Step | Scope | Status |
|---|---|---|
| 1 | Cleanup: `--ease-emphasized` self-reference, dead code and selectors, unused exports, small duplicates, stale comments, `scripts/serve.js` | Done 2026-11-27 |
| 2 | Refactor: split `site/app.js` by job, split `tag-map.js` `draw`, page ids `home` / `search` | Done 2026-11-27 |
| 3 | Validation errors as codes (`lib/entry.js`), one formatter for CI, a message table for the site | Done 2026-11-27 |
| 4 | `build-site` generates the import map and modulepreload list | Done 2026-11-27 |
| 5 | i18n: Taiwanese (default), Japanese, English for UI text and tag names; sidebar 語言 select; every Taiwanese Hanji checked against 教典 (sutian.moe.edu.tw) | Done 2026-11-27 |
| 6 | Docs: README rewrite, Phase 3 section as current state, everything outside UI text and data in English | Done 2026-11-27 |

## My submissions — edit, report, sign out (planned 2026-11-27)

Maintainer decisions 2026-11-27: every action needs a GitHub sign-in; no withdraw (D11 narrows to
edit); the Worker's unused `POST /withdraw` is removed; edits to an open submission are capped at
20 commits per pull request; the whole-origin trust of `taigikeyboard.tw` (Trusted origin, Phase 2)
is accepted ("依據你的建議", after the withdraw route goes, the exposure is edit-only and every edit
waits for review). A contributor who wants a word gone reports it.

| Step | Commit | Scope (grounded in code) |
|---|---|---|
| 1 | `feat(worker)` (done) | Remove `withdraw()` (`worker/src/submit.js`) and its route (`worker/src/index.js` `ACTIONS`) with its tests; `submitEdit` refuses a 21st commit on an open submission (`GET /pulls/{n}` `commits`) with `cap_contributor`; new `GET /mine` → the signed-in contributor's open submissions only (branches `submit/<own id>/`, via `loadState`), as `[{ path, entry, pullRequest: { url, number } }]`, 401 signed out, `no-store`. Tests for each. Deploy with the site. (Calls superseded 2026-11-28 by § Worker budget.) |
| 2 | `feat(site)` (done) | 登出 button (`POST /logout`, already in the Worker) beside the signed-in state on the form and on 我的提交. |
| 3 | `feat(site)` (done) | `#/mine` 我的提交: signed out → sign-in button; signed in → accepted words (`search.json` attestations with the session's `contributor_id`) and words in review (`GET /mine`), as cards. Each own attestation (here and on every card page) gets 修改: the form for that one word, filled from the entry, posting `/submit` with `path`. |
| 4 | `feat(site)` (done) | 回報 on every card: a new GitHub issue from `.github/ISSUE_TEMPLATE/report.yml` (issue form; word, key, source, page URL prefilled through query parameters; reason dropdown; details). GitHub requires a sign-in to file it. |

Security (review 2026-11-27): identity only from GitHub `/user`; signed `__Host-` HttpOnly cookie;
POST checks `Origin`; edits read the stored file from the base branch or the editor's own
submission branch only (since 2026-11-28 anyone may edit, D11); strict `parseEntryPath`; CI re-checks ownership from
the base revision; every edit is a pull request that merges only once those checks pass, by the maintainer's hand unless `AUTO_MERGE` is `on` and the word is all the editor's own (D8). New surface: `GET /mine`
answers only for the session's own id; the sign-out button closes a shared-computer session that
could otherwise edit for 24 hours.

Deliberately not adopted: withdraw (maintainer 2026-11-27); a Worker-filed issue (would need
`issues: write` on the App and its own abuse limits, and the maintainer wants a GitHub sign-in for
every action anyway); reading branch files through raw.githubusercontent.com (cached for minutes,
so a fresh edit would show stale).

## Batch submission — CSV through a GitHub issue (2026-11-27)

Maintainer decisions 2026-11-27: GitHub issue only (no email: an entry needs a GitHub login + id,
and a public mailbox would sit on the site); one word per CSV row, `accents` / `tags` split by `;`,
one example per row; the entry point is the last tip above the 提交新詞 form.

| Piece | Scope (grounded in code) |
|---|---|
| `site/batch-template.csv` | Header `hanji,tl,accents,tags,place,example_hanji,example_tl,note` (`meaning` until 2026-12-04) + one sample row; copied to `dist/` by `scripts/build-site.js`. |
| `.github/ISSUE_TEMPLATE/batch.yml` | Issue form: CSV textarea (paste or attach a `.csv`), CC0 checkbox. The issue author is the contributor. |
| `site/submit-page.js` `submitTips` | 「若有準備 CSV 檔案，請來遮 ap-lóo，用這个範本阮較好處理。」 as the last tip above the new-word form (not on 修改). |
| `scripts/import-batch.js` | `make import-batch ISSUE=12` (or `CSV=… LOGIN=…`): reads the issue via `gh`, looks up the author's id, runs every row through `prepareEntry`, writes `entries/<login>/<key>.json` only when no row fails (else lists each problem by line). The maintainer commits on a branch and opens a PR with `Closes #12` — member mode in `scripts/validate.js`, so ownership checks do not apply; `MAX_WORDS` (form cap) does not apply either. |

## Open editing — anyone edits any community entry (2026-11-28)

Maintainer decisions 2026-11-28: any signed-in GitHub account may edit any community entry, through
a pull request like every other change (D11 widens from "own entries" to "any entry"); iTaigi words
(`data/itaigi.json`) stay out of this slice; the original contributor keeps the credit and every
other editor is listed in a new `editors` field, shown on the card as 修改：<login>; a changed pair
stays under the original contributor's directory; on a card that merges several attestations the
pencil edits the signed-in person's own attestation, else the earliest one.

| Piece | Scope (grounded in code) |
|---|---|
| `lib/entry.js` | New last field `editors`: `[{ login, id }]`, distinct ids, never the entry's own `contributor_id`. `nextEditors(entry, user)` appends the editor once (owner edits leave it unchanged). The 11 committed entry files get `"editors": []`. |
| `worker/src/submit.js` | `ownedTarget` → `editTarget`: no `not_owner`; reads the editor's own open submission that touches the path, else the base branch. Identity fields (`contributor`, `contributor_id`, `submitted`) always come from the stored entry; `editors` from `nextEditors`. A changed pair goes to `entries/<contributor>/` (the owner's current login when the owner edits, as before); the duplicate check runs for the entry's `contributor_id`. Branch `submit/<editor id>/<key>`, so caps count the editor. `listOwn` lists every entry on the editor's own branches. |
| `scripts/validate.js` | Submission ownership per commit: a file whose `contributor_id` is not the commit author may only be modified (identity fields kept, `editors` = the old list plus the author) or moved (deleted, with an added file in the same commit carrying the same identity); a plain add or delete stays the owner's. |
| site | 修改 on every community card, signed in or not (the edit page asks for a sign-in); 修改：<editors> after the byline; a contributor's page also lists words they edited; the edit page loads any collected entry; the form's own-pair check uses the entry's contributor, not the editor. |

Deliberately not adopted: editors derived from git history at build time (maintainer commits such as
batch imports would show up as edits, and the Pages build would need full history). The edit history
the word page shows since 2026-12-30 does come from git (§ Edit history); `editors` stays as it is.

## Worker budget — constant GitHub calls per request (2026-11-28)

Maintainer 2026-11-28: the Worker runs on the Cloudflare Workers Free plan (50 subrequests and
10 ms CPU per request); its use must not grow with the number of words (iTaigi's ~18k entries are
next) nor with the queue of open submissions. Before: a submission listed every open pull request's
files (one call each), read the base branch's whole recursive tree plus a blob per matching key,
and `GET /mine` read each own file separately. Pre-implementation review 2026-11-28: go with
revisions (all adopted below).

GraphQL fields verified against the live repository (`make graphql-check` sends the Worker's own
two operations through `gh api graphql`; a missing `object(expression:)` is plain null).

| Request | GitHub calls (installation token: +2 once per isolate-hour) |
|---|---|
| New submission (≤ 20 words) | `Submissions` + `Blobs` (oid of the ≤ 20 target paths on main) + `Blobs` (the words' official shards, for the official headword; 2026-12-29) → `POST /git/trees`, `POST /git/commits`, `POST /git/refs` (+ `PATCH` to reset a closed pull request's leftover branch), `POST /pulls`, `EnableAutoMerge` when on = 7–9 (+1 `Blobs` when the form joins a headword, +1 `Blobs` reading the equivalents shards when the form has equivalents, § Equivalents from the form) |
| Edit | `Submissions` + `Blobs` (the target, from the editor's own submission head or main) (+ `Blobs` for a changed pair's new path) → tree, commit, then a new branch + `POST /pulls` (+ `EnableAutoMerge` when on and the word is all the editor's own, D8), or (`PATCH /pulls/{n}` when the file list grows or the edit carries a reason, D11) + fast-forward `PATCH` of the editor's branch = 5–9 (+1 `Blobs` when the edit joins a headword; +2–3 files from the site and, for a changed pair, 1 `Blobs` for an edit of one's own entry with auto-merge on, +1 `Blobs` when it extends a pull request that merges by itself) |
| 加詞源 (§ Etymology) | `Submissions` + `Blobs` (the reading) (+ `Blobs`, an entry file's official shard) + `Blobs` (the etymologies shard) → tree, commit, branch, `POST /pulls` (+ `EnableAutoMerge` when on) = 7–9 |
| `GET /mine` | `Submissions` (+ one `Blobs` read of every own file, `<head oid>:<path>`) = 1–2 |

Open pull requests are read newest first, 100 to a GraphQL page (each page past the first is one
more `Submissions` call); past 3 pages (fork spam) requests fail closed (`try_later`, logged). `CAP_TOTAL` stays 100. `test/worker.test.js` counts the calls of a
20-word submission, an edit of someone else's entry and `/mine` with 50 open submissions and with none: the same 8 / 6 / 2 with auto-merge on (an edit of one's own entry: 7).

| Piece | Code |
|---|---|
| `worker/src/github.js` | `graphql(token, operationName, query, variables)`; a response with `errors` throws. `apiOrNull` removed. |
| File list in the pull request body | `<!-- community-dictionary-files ["entries/…", …] -->`: every entry path the submission's commits wrote or deleted. Written on create; on an extending edit that adds a path or carries a reason (D11), the body is updated before the branch moves (a request that dies in between leaves the list too long, or a reason whose edit never landed). Two edits sent at once, one of them a pair change, on one submission can still leave it one path short (the later body wins, the earlier branch move wins); CI stays the gate, and there is no compare-and-swap on a body without another call. Whether a listed path still exists is read from the branch (gone after the editor's own pair change → `not_found`, skipped by `/mine`). The last marker counts; every path must pass `parseEntryPath`; a body without one touches nothing silently (an old Worker's pull request: see Deploy), a broken one touches nothing and is logged. Only the App and the maintainer can edit a bot pull request's body; CI stays the real gate. |
| `worker/src/submit.js` | `snapshot()` (`Submissions`: base commit + tree; open pull requests from this repository's `submit/` branches with body, commit count, head commit + tree) and `blobs()` (`Blobs`) replace `openSubmissions`, `filesOf`, `commitCount`, `tip`, `readEntry`, `ownedOnBase`. Duplicate check (D10) = the target path `entries/<login>/<key>.json` exists on main (whoever's file it is) or is in the contributor's own open submissions' lists (their edits of other people's entries do not count). Commits start from the snapshot's commit and tree. |
| Behaviour change | A key held under an older login directory after an account rename passes the Worker; CI (`checkTree` → `duplicatePairErrors` on the pull request head) refuses it, and the site's form warns first (`duplicateStatus` matches by `contributor_id`). A submission's earlier path stays "touched" after a later pair change, so the owner moving back onto it is refused (a non-owner's move back is allowed). |
| `test/fake-github.js` | `POST /graphql` answers `Submissions` and `Blobs` by operation name from the in-memory git state; dead REST routes removed; `PATCH /pulls/{n}` added. |

Deploy: no open `submit/` pull requests may exist when the new Worker goes live (bodies from the
old Worker carry no file list) — checked with `gh pr list` right before `npm --prefix worker run deploy`.
Dogfood: after deploy, the Workers dashboard's CPU time and wall time for one 20-word submission (and, since 2026-12-04, one 20-word submission with 10 values in each of 華語, English, 日本語: merging shards costs CPU per word × language × shard size; measured locally 1.2–4.8 ms for 20 zh shards) and one `/mine`, also once several submissions are open (GraphQL wall time grows with the queue even though the call count does not).

Deliberately not adopted: GraphQL `createCommitOnBranch` (one call, but the commit author is the
App, which breaks D7 and the CI ownership check by noreply address); the pull request files listing
in GraphQL (no previous path for renames); caching file lists per head sha in KV (state to keep in
sync, and Free-plan KV writes are capped at 1,000 a day); folding `Blobs` into `Submissions`
(one call fewer, but one query text per request shape).

## iTaigi merge — every iTaigi word becomes an ordinary entry (2026-11-28)

Maintainer decisions 2026-11-28: every iTaigi word becomes an entry under the organisation account
`taigikeyboard` (id 241070258), so anyone can edit it like any other entry (D11); the iTaigi
contributor names stay on the entry; the Hanji / Tâi-lô character rules are dropped for everyone
("不需要檢查格式，全部收" — slashes, spaces, punctuation all accepted; still one line, NFC, trimmed,
no control characters, no U+FFFD or private-use characters; lengths raised to Hanji 50 / Tâi-lô
200); slash variants stay as written (split into readings 2026-12-01, § Accent variants on one card); garbled characters are auto-fixed and rows still invalid are
left out and listed (8 rows: 2 with U+FFFD in the Tâi-lô, 6 with private-use Hanji — "先不收，列出清單");
of the 57 export rows the snapshot dropped, all but the 12 with an empty 羅馬字 come back
(「除了羅馬字欄是空的以外…都可以救回來」, plus 生番仔𡳞脬, whose Tâi-lô sits in the Hanji field after a
full-width space); one list orders community words first, then the rest by case- and tone-free
Tâi-lô (「社群詞優先，再照台羅字母」).

Measured 2026-11-28 (`data/itaigi.json` + itaigi.tw's official export; pre-implementation review
simulated the migration): 18,103 snapshot rows; the dropped 57 = 9 Tâi-lô with only accented
letters (`ê-á`, `î`: `scripts/itaigi.js` tested `[A-Za-z]`), 12 with Hanji and Tâi-lô swapped (5
land on existing keys once swapped), 24 Mandarin → Taiwanese Hanji with no reading (kept as
written: Hanji = the Mandarin, Tâi-lô = the Taiwanese Hanji, for editors to fix), 12 empty. Expected
result: 17,934 files, 8 rows left out; no key shared with a community entry; at most 4 tags and 3
names per key; longest Hanji 44, Tâi-lô 146.

| Step | Commit | Scope (grounded in code) |
|---|---|---|
| 1 | `feat(schema)` | `lib/entry.js`: new last field `itaigi_contributors` (names as itaigi.tw shows them: distinct one-line strings ≤ 50 characters, no control characters; `[]` on every community entry); `checkText` loses its `script` parameter and Hanji / Tâi-lô get a garbled rule (U+FFFD, private use) instead; `SCRIPT_RULES` keeps only the Hanji rule for tags (`checkTags`); `hanji_needs`, `tl_script`, `tl_needs` issue codes go; `LIMITS` hanji 50, tl 200; `credit(attestation)` → the names a card, the stats, the CSV, a contributor page and the form show (`itaigi_contributors` when non-empty, else `contributor`). The 11 community files get `"itaigi_contributors": []`. Worker: identity (new words `[]`, edits keep the stored list); words reach GitHub text safely — the pull request body lists them in a fenced code block, title and commit subject are cut to 60 characters with `@` and `#` replaced by full-width forms (now that the character rules no longer keep them out: no mention, no issue link). CI: `itaigi_contributors` joins the identity fields a next version keeps; a new entry carries `[]`. Callers: `scripts/import-batch.js`, `scripts/mock-worker.js`, `site/logic.js` `formToRaw` and `duplicateStatus`, `test/fixtures.js`, `test/entry.test.js`. `scripts/romanize.js` gives no Pe̍h-ōe-jī / 方音符號 for a Tâi-lô without a Latin letter. |
| 2 | `feat(data)` | `scripts/migrate-itaigi.js` (rerunnable; clears `entries/taigikeyboard/` first; deleted in step 3): `data/itaigi.json` rows plus the recovered export rows (downloaded as `scripts/import-itaigi.js` does; tags `[]`): accented-only Tâi-lô kept, swapped pairs swapped back, 生番仔𡳞脬 split at its full-width space, Mandarin rows as written → auto-fix (`ı`→`i`, U+2011→`-`, `ⁿ`→`nn`, drop U+200B) → merge by key (first spelling, tags and names in first-seen order) → `prepareEntry` → `entries/taigikeyboard/<key>.json` (`submitted` 2026-11-28, `editors` []). Asserts the expected counts (17,934 written, 8 left out) and prints every row left out with its issues; the commit body lists them. |
| 3 | `refactor(site)` | One data source: `compile` turns every entry into `search.json` rows, ordered community first, then by case- and tone-free Tâi-lô (`foldSearch`), then Hanji; `build-site` stops writing `itaigi.json`. `site/data.js` drops `loadItaigiIndex`; `loadRows` returns rows indexed once (`indexRows`: folded Tâi-lô, `/` variants, syllable tails, as `indexItaigi` does today); `searchRows` ranks every row exact → prefix → rest (today's `searchItaigi`), and `findExisting` uses it; `searchTags`' own-tag set is computed once; `wordsWithTag` / `wordsByContributor` / `wordsSpelled` return one list (contributor match by `credit`; spelling match by `pairKey`, so links to merged spellings still find their word); `cardList` takes it. Cards: the byline uses `credit`, an iTaigi word adds the · iTaigi link, 修改 like any entry. `scripts/tag-map.js`, `scripts/stats.js`: rows only, credits by `credit` (the GitHub faces leave out entries with iTaigi names; 匿名 unchanged); `compile` CSV contributors column by `credit`. Delete `data/itaigi.json`, `scripts/itaigi.js`, `scripts/import-itaigi.js`, `scripts/migrate-itaigi.js`, the `.classify-cache` ignore line if unused. Docs and comments that describe two sources. Tests follow. |

Steps 2 and 3 land in one push (step 2 alone would show every iTaigi word twice). Deploy: no open
`submit/` pull requests (old-format entries would fail `compile` after the schema change); push,
then `npm --prefix worker run deploy`.

Sizes (built 2026-11-28): `search.json` 6.55 MB raw / 874 KB gzip for 17,945 words (before: `itaigi.json` 1.86 MB / 566 KB + `search.json`
5 KB); parse ≈ 17 ms and index ≈ 32 ms on desktop. It is now also loaded where only the small
`search.json` was: the form's word rows and duplicate check, 我貢獻 ê 詞, the 修改 page. CI's
`checkTree` reads ~17,900 files in under half a second. The Worker only reads named paths
(§ Worker budget).

Also left out by the maintainer's rule (empty 羅馬字): 11 export rows, two of which hold a reading in
the Hanji field (`la̋ng-jióng`, `ta̋ng-jióng`); re-add by hand if wanted.

Known and left as is: `submitted` is the migration date for every iTaigi entry (the export has no
dates); near-identical keys (`--` versus a space) can now coexist, as 43 groups already do; one
open pull request per edit against the cap of 5 per contributor; the export's 華語 gloss stayed out
(no Mandarin on the site) until § Equivalents brought it back as `equivalents/zh/` (2026-12-03).

Deliberately not adopted: keeping iTaigi as a separate read-only source with a "補充" button
(maintainer chose direct editing); one entry per iTaigi contributor (the organisation account holds
one file per key, D10, and the names ride along); re-classifying the recovered rows' tags with
`claude -p` (editors can add tags); an `ITAIGI_ACCOUNT` constant in shared code (a non-empty
`itaigi_contributors` is the one marker; the account appears only in the migration script);
dropping empty fields from `search.json` (2% of gzip).

## Headwords, accent reports and discussion (planned 2026-11-30)

Source: Discord thread 「接提案2，提案3: 一个替代 iTaigi ê community」 (2026-11-28 – 2026-11-30). A
contributor asked for (a) one headword holding several readings, each reading with its own accents,
any number of readings per accent (出來 tshuaih / tshaih; 鵝卵石's two readings); (b) "we say it
this way here too" on an existing reading; (c) a mark for "heard it" versus "coined it"; (d) a
discussion under every headword, so a rare accent is asked about instead of voted "odd" as on
iTaigi; (e) a place to ask about a word the dictionary lacks. Maintainer decisions 2026-11-30:
accounts are GitHub accounts only, commenting needs a sign-in (keeps bots out), comments live in
GitHub Discussions reached through the existing GitHub App and Worker (not giscus: a second OAuth
consent, an iframe the site cannot style); readings group by a headword ID, not by Hanji (one word
may be written several ways; two words may share Hanji); 芋圓字典 keeps consuming word data only — the
discussion stays on the site and GitHub, its outcome reaches the data through the usual pull request.

Pre-implementation review 2026-11-30: go with revisions; every finding is folded in below.

### Today (grounded in code)

| Need | What exists | Gap |
|---|---|---|
| (a) | Entry identity = (Hanji, Tâi-lô) key (`lib/entry.js:176` `entryKey`); `compile` groups files by that key into one row (`scripts/compile.js:22-29`); each attestation keeps its own `accents` | Two readings are two keys → two rows, two cards; nothing links them |
| (b) | A second contributor may submit the same pair; it becomes an attestation (D10, `duplicatePairErrors` `lib/entry.js:381`) | Only through the full form, retyping the word |
| (c) | — (`note` free text) | no field |
| (d), (e) | Reports are GitHub issues from an issue form (§ My submissions step 4); the Worker never touches issues or discussions; the App has `contents` + `pull_requests` only (`worker/src/github.js:105`) | no discussion |
| sign-in | Worker reads `id` + `login` once and drops the user token (`worker/src/index.js:77-79`) | posting as the user needs the user token |

### Design

**Headword ID = a label.** New entry field `headword`: 16 lowercase hex characters, opaque. A new
headword gets a random ID from the Worker (`crypto.getRandomValues`), so it never depends on the
founding reading's spelling: a Tâi-lô fix, a merge or a split never leaves another file pointing at
a vanished ID, and a later word with the same pair does not silently join an old group. Migration:
every existing file gets `"headword": "<own key>"` (labels like any other; rerunnable script, deleted
after). Checks:

- `checkTree`: shape only (no tree-wide "dangling" rule — two green pull requests merged in turn
  must never turn main red; the `validate` check is not strict, line 210).
- No existence rule in `scripts/validate.js` (dropped while building H2): "exists in the parent tree
  or is fresh" admits every value, and in submission mode the Worker is the only writer — it copies a
  joined reading's ID or draws a random one; the form never sends an ID.
- `compile`: a row (key) takes the earliest attestation's `headword`, as it takes its spelling;
  `search.json` writes `headword` only when it differs from `key` (+72 KB gzip otherwise).

**Joining, not retyping.** The form never sends a headword ID. It sends `join: <entry path>` (an
existing reading); the Worker reads that file from main in one more `Blobs` call and copies its
`headword` (absent `join` → a new random ID; a joined file without a valid ID is refused). The
commit message names the reading joined, or says the reading splits off, in words instead of 16 hex
characters for the reviewer (D8); per commit, so a later edit on the same pull request cannot leave
it stale. A row follows its earliest attestation's headword, so 阮遮嘛按呢講, 加一个讀音 and
修改's 仝一个詞目 / 家己一个詞目 aim at the earliest attestation (the site's `earliestPath`), and the 詞目
field shows only when editing it. 提交新詞 sends no `join` for a pair someone already holds: the new
attestation gets its own random ID, which the row ignores (H3, 2026-11-30).

**Provenance.** New entry field `provenance`: `""` (not said), `heard` (聽人講過), `coined` (家己創
ê) — not `origin`, which collides with the HTTP `Origin` checks in greps and logs. A first-person
claim, so `scripts/validate.js` lets only the contributor change it (the `display_name` rule,
`validate.js:87-88`). Existing files get `""`.

**阮遮嘛按呢講.** A button on every reading opens the form prefilled with that reading's Hanji and
Tâi-lô and `join` = its path, with accents, 這个講法 and 說明 only (maintainer 2026-11-30; 說明 hidden 2026-12-04); it posts the existing `/submit` (an attestation,
D10). One's own reading shows 修改 instead. Still a pull request and a maintainer merge (D8); each
one counts against `CAP_PER_CONTRIBUTOR` (5 open, `worker/wrangler.jsonc:20`).

**加一个讀音.** A button on the headword card opens the form with the headword's Hanji and `join` =
one of its readings; the contributor types the new Tâi-lô and accents.

**Merging and splitting.** The edit form gets 「仝一个詞目」: a search box over `search.json` (Hanji
or Tâi-lô, so variant spellings can be joined, not only same-Hanji rows — 563 Hanji are shared by
1,199 rows today) that picks another reading → `join`. 「家己一个詞目」 asks the Worker for a fresh
random ID, which works for any reading, the first one included. Any editor may do either (D11).

**Discussion.** One GitHub Discussion per headword in a category 詞目討論.

- **The App creates the discussion** with its installation token, as giscus does
  (`pages/api/discussions/index.ts`, `getAppAccessToken`): the title is built by the Worker from the
  stored entry through `safeLabel` (`worker/src/submit.js:83`) plus `· <headword ID>`. Users only
  comment, with their own token. A visitor who is the discussion author could retitle or delete it;
  the bot as author closes that. Lookup accepts only results authored by the App whose title ends in
  `· <id>`, so a hand-made discussion with a copied title is ignored.
- **Reads happen on a word page and on the homepage**: the homepage's newest comments cost one
  Worker request a view and at most one GitHub read a minute per Cloudflare location. Never per card
  view, which would spend the Worker's 100,000 requests a day and the installation token's 5,000
  points an hour that `/submit` and `/mine` share.

| Request | Who | GitHub calls |
|---|---|---|
| `GET /discussion?headword=<id>` | anyone, no sign-in | id checked `^[0-9a-f]{16}$` before any query (else the route is an open search proxy); 1 GraphQL `search(type: DISCUSSION, …)` with the 30 newest comments; cached 60 s in the Cloudflare Cache API under a key built from the id alone (the response itself is `no-store` toward the browser; CORS headers added per request, so a curl without `Origin` cannot poison it); `ctx.waitUntil` for the put; rate limit per IP (Workers Rate Limiting binding, confirmed in H1) |
| `POST /comment {headword, discussion?, body}` | signed in | without `discussion`: the search (uncached), then `createDiscussion` by the App when none exists; then `addDiscussionComment` with the user's token. Answers the discussion ID and the new comment; the site appends it and sends `discussion` on later posts, so a retry never makes a second discussion |
| `GET /questions`, `GET /question?number=<n>`, `POST /question {title, body}`, `POST /answer {question: <number>, body}` (H6) | anyone / signed in | on-site form (maintainer 2026-11-30, over a github.com link: contributors are speakers, not developers), named 問問題 on the site and on GitHub (maintainer 2026-11-30: 提問 is not in the Taiwanese dictionary). Built (deviation): the list reads `repository.discussions(categoryId)`, the newest 100, and shows the App's newest 30 (anyone may open a discussion in the category; theirs are skipped) — 2 calls (`DiscussionTarget`, `Questions`), no search, so a new question shows at once and no `category:` qualifier is relied on; one question = 1 call (`Question` by number, its oldest 30 comments); an answer = 2 (`QuestionTarget`, `AddComment`); all three reads cached and limited like `/discussion`. Asking = `Viewer` proof, then `createDiscussion` by the App in the Q&A category 問問題 (title as typed: one line, 80 characters, the `checkText` rules; a fixed body naming the asker's login and ID), then the question text as the asker's first comment with their token, so the words are theirs and GitHub notifies them of answers; a first comment that fails deletes the empty discussion. `QUESTION_LIMITER` (1 a minute per account) instead of `COMMENT_LIMITER`, which `/answer` shares with `/comment`. Only the App's discussions in that category count; a question is never taken for a headword discussion, nor the reverse |
| `GET /comments` (2026-12-23) | anyone | the homepage's 上新 ê 留話: the 4 headwords or questions commented on last, each once with its newest comment's author, date, link and, since 2026-12-29, `preview` (its text on one line, ≤ 200 characters) and `authorId` (for the picture), from the 30 discussions updated last (1 call, `RecentComments`; hidden comments and hand-made discussions left out); cached and limited like `/discussion`, forgotten on every post. The site reads the word's page back from the discussion title (`site/logic.js` `parseWordLabel`) |

- **User token, scoped.** At `/callback` the user token is exchanged through
  `POST /applications/{client_id}/token/scoped` for one limited to this repository and
  `discussions: write` (without it, the token reaches App permissions ∩ the user's access, which for
  the maintainer includes `contents: write`). Only the scoped token is kept, in a second `__Host-`
  HttpOnly cookie, AES-GCM-encrypted under a new secret `TOKEN_KEY`, with the user ID inside and
  checked against the session. A token exchange without `expires_in` (expiry turned off on the App)
  is refused. No refresh token: an expired token answers `reauth`; the site keeps the typed comment
  (as `saveDraft` keeps a form) and sends the person through `/login` — GitHub skips the consent
  screen for an App already authorized. Sign-out clears both cookies and revokes the token
  (`DELETE /applications/{client_id}/token`).
- **Trusted origin.** § My submissions accepted the whole-origin trust of `taigikeyboard.tw` because
  every edit waits for review; a comment is published at once under the visitor's name, so any
  script on any `taigikeyboard.tw` page could post as a signed-in visitor. Accepted (maintainer
  2026-11-30): every page on the origin is the maintainer's own static site, and the scoped token
  limits misuse to a comment GitHub moderation can hide or delete.
- **Comments are plain text.** The site renders `body` as text with line breaks (never `bodyHTML`),
  cut at 2,000 characters (comments written on github.com have no limit); a comment sent by email
  reply loses its quoted email and `--` signature; author login + avatar +
  date; 「佇 GitHub 看」 links to the discussion for older comments, edits, reactions and reports.
- **Moderation is GitHub's**: hide, lock, delete, block a user from the organisation, interaction
  limits. The Worker adds a 2,000-character body limit and the `Origin` check every POST has
  (`worker/src/index.js:116`).
- **Search lag**: measured in H1. The returned discussion ID (above) covers one person's retry;
  two people's first comments inside the lag window can still make two discussions — the panel
  shows every App-authored match, oldest first.
- **App permission**: `discussions: write` (installation token creates discussions; user tokens
  comment); `installationToken` asks for it (`worker/src/github.js:105`).

### Phases

Maintainer steps: done 2026-11-30 — Discussions enabled, category 詞目討論 (open-ended), App
`discussions: write` accepted on the installation. Before H4: `wrangler secret put TOKEN_KEY`, and a
local callback URL on the App for `make worker-dev`.

| Phase | Commit | Scope (grounded in code) | Status |
|---|---|---|---|
| H0 | `docs` | This section + project memory | Done 2026-11-30 |
| H1 | — | Folded into H4 (maintainer 2026-11-30: H2 and H3 do not depend on it; the checks run at H4's start through `make worker-dev` and the normal sign-in, no Device Flow). Live checks, extending `scripts/graphql-check.js`: (1) the App creates a discussion with its installation token; (2) a real App user token, scoped via `/token/scoped`, runs `addDiscussionComment` — a community report says Discussions mutations can fail with "Resource not accessible by integration" for App user tokens; if so, stop and re-plan; (3) search finds the discussion by a 16-hex ID, including an all-digit ID, and how long the index lags; (4) what a comment author can do to the discussion; (5) Workers Rate Limiting binding on the Free plan | Moved to H4 |
| H2 | `feat(schema)` | `lib/entry.js`: `headword` (after `tl`), `provenance` (after `note`), issue codes; `checkTree` shape; `scripts/validate.js` owner-only `provenance`; Worker: `join` read in `Blobs`, random ID otherwise, edits keep the headword unless the body joins or splits; `compile` / CSV / `search.json`; migration script for ~17,950 files. Callers: `scripts/import-batch.js` (a batch row gets its own random ID; several readings of one new headword in a batch stay out of scope), `scripts/mock-worker.js`, `site/logic.js` `formToRaw`, `test/fixtures.js`, `test/entry.test.js`, `test/worker.test.js`, `test/scripts.test.js`; CSV `headword` is the last column. New issue codes (`not_headword_id`, `join_and_split`) fall to `issue.other` on the site until H3 sends `join` / `split` and adds their strings. Deploy: `gh pr list` shows no open `submit/` pull request right before the push and again right before `npm --prefix worker run deploy` (an old-Worker pull request stays green but would break main and the Pages build when merged; close and resubmit it); keep the push-to-deploy window short; `scripts/migrate-headword.js` stays until then as the one-command repair (deleted 2026-11-30 once no old-format pull request was open) | Done 2026-11-30 |
| H3 | `feat(site)` | Headword cards: `site/cards.js` groups rows by `headword` after search ranking — a group sits where its best-ranked reading sits, the 60-card paging (`cards.js:140`) counts groups; `wordsSpelled` (`site/app.js:63`, `cards.js:224`), `site/search-box.js`, `site/mine-page.js:27,103` (rebuilds entries from rows), `scripts/stats.js` and `scripts/tag-map.js:41` (count readings or headwords — stays readings), `test/cards.test.js`. Form: 阮遮嘛按呢講, 加一个讀音, 仝一个詞目 search, 家己一个詞目, provenance choice; `join` survives the sign-in round trip (`site/form.js` `saveDraft` / `takeDraft`, `site/logic.js:219` `parseRoute`, `site/submit-page.js:170`) | Done 2026-11-30 — maintainer UI choices: one card per headword with readings stacked, 阮遮嘛按呢講 as a text button, its form = accents + 這个講法 + 說明, provenance as two exclusive pills; routes `#/attest/<login>/<key>`, `#/add/<login>/<key>`; drafts keyed per page |
| H4 | `feat(worker)` | First H1's live checks (stop and re-plan if a scoped App user token cannot comment); then scoped encrypted user-token cookie, revoke on sign-out, `GET /discussion`, `POST /comment`, cache, rate limit, `reauth`; `fetch(request, env, ctx)`; `test/fake-github.js` answers the new operations; call counts tested as in § Worker budget. Docs made true again: roadmap Architecture (user token dropped) and Phase 2, `worker/src/github.js:3-4`, `worker/src/index.js:78` | Done 2026-11-30, Worker deployed (version 97f4345c), tested live instead of `make worker-dev` (maintainer 2026-11-30: no traffic yet): the App created discussion #10 (`author.__typename` Bot, login `taigikeyboard`, category 詞目討論), a scoped user token commented, `GET /discussion` found it through search; Rate Limiting bindings deploy on the Free plan. Still open: comment from a non-member account. Built: Viewer call proves the user token before the App creates anything; `COMMENT_LIMITER` per account, `DISCUSSION_LIMITER` per IP after the cache, `DISCUSSION_MISS_LIMITER` per location on cache misses (bindings required, fail closed); the scoped token's own `expires_at` bounds the cookie; NOT_FOUND → 404, FORBIDDEN → `comment_refused`; bot + category filter on discussions. Live-check list adds: `author.__typename`/login of the App's bot in GraphQL, `category:`/`author:` search qualifiers, Rate Limiting on the Free plan, `/token/scoped` for a non-member |
| H5 | `feat(site)` | Discussion panel on the headword card: closed by default, loads on open (fetch without credentials for reads), write when signed in, comment kept across `reauth` | Code done 2026-11-30 — deviation (on top of review): the discussion sits on the word page only, under the cards, loading with the page (not a panel on every card that loads on open: a panel opening inside the card grid would move the cards around it); box above the list; a second `reauth` straight after a sign-in shows `discuss.noToken` instead of looping |
| H6 | `feat(worker)` + `feat(site)` | 提問 page: list, ask (also offered when a search finds nothing), answers shown as on the headword panel; maintainer step: Q&A category 提問 | Code done 2026-11-30 — renamed 問問題 (maintainer). #/questions: ask box (title prefilled from `?ask=`, which the 揣詞 page's line under its box carries) then the newest questions, both drawn once the session is known; #/questions/<n>: the question, the answer box, the answers; a 問問題 button in the top bar. Deviations: see the route table (no search). Sign-in return no longer percent-encodes an already-encoded hash twice (also broke the word page's sign-in since H5). 已經解決 shows only when a maintainer marks an answer (the bot, not the asker, authors the discussion). Maintainer step: Q&A category 問問題 |

### Best practices alignment

| Mainstream practice | Source | This plan |
|---|---|---|
| Page comments stored in GitHub Discussions; the App creates the discussion, the visitor's own App user token comments; App permission Discussions read-write | giscus (`github.com/giscus/giscus`, `pages/api/discussions/index.ts`) | Discussion |
| Narrow a GitHub App user token to one repository and the permissions needed | GitHub REST § Create a scoped access token (`POST /applications/{client_id}/token/scoped`) | User token |
| Keep a token server-side or in an encrypted HttpOnly cookie, never readable by page scripts | OWASP Session Management Cheat Sheet § Cookies | User token |
| Stable opaque IDs for dictionary headwords, readings as children | no single file reference (Wiktionary and 教典 both key entries by ID with several readings) | Headword ID |

Rules: `planning.md` § Grounded in actual code (tables above), § No redundant fallback (H1's
fallback is a re-plan, not a second path kept alive); `code-review-rules.md` §5 (callers per phase).

Deliberately not adopted:

- **giscus embed** — second OAuth consent, iframe styling, a third party in the path.
- **Our own account system or comment store** — maintainer: GitHub accounts only; moderation comes free.
- **Grouping by Hanji** — homographs and variant spellings (maintainer 2026-11-30).
- **Headword ID = the founding reading's key** — breaks on a Tâi-lô fix, on merging the founder, and lets a re-added old pair join silently (review 2026-11-30).
- **A tree-wide dangling-ID check** — two green pull requests could turn main red (review 2026-11-30).
- **Users creating discussions** — the author could retitle or delete them; the App creates them.
- **Comments in the app** — 芋圓字典 has no discussion area; its product line stays (maintainer 2026-11-30).
- **Votes (按呢講好 / 怪怪)** — the thread's point: votes push rare accents out; discussion replaces them.
- **A refresh token** — would need storage that outlives the cookie; one silent re-sign-in is cheaper.
- **Loading discussions per card view** — Worker request and GitHub point budgets.
- **Listing a category's discussions** to map IDs — grows with the number of headwords (§ Worker budget).

## Official base words (planned 2026-11-30)

Maintainer decisions 2026-11-30: words from the official dictionaries under the TaigiKeyboard
repository (`dictionary/sources/official/`) come in as **base headwords**; contributors add accent
readings (腔口差), 阮遮嘛按呢講 attestations and discussion beside them, while the official reading
itself keeps its own licence and stays **read-only**. Sources: 教典 (kautian, CC BY-ND 3.0 TW), 台語新詞
(taigitv, CC BY 4.0), 學科術語 (stti, CC BY-ND 3.0 TW per the maintainer 2026-11-30; TaigiKeyboard's `SOURCES.md:127`
records 政府資料開放授權條款 1.0 from an in-app credits screen); 工藝詞庫 (kungge) stays out (no licence statement; added 2026-12-01, § Official tags). 教典 rows: 詞目 +
又唸作 + 語音差異 accent readings; 名 / 姓 (19.4k rows) stay out. Refresh: a weekly GitHub Action,
fingerprint check first, opens a pull request through the App when something changed; the maintainer
merges.

Pre-implementation review 2026-11-30: go with revisions; findings folded in below (numbers measured
on kautian.ods captured 2026-11-26).

### Today (grounded in code)

| Piece | Today | Gap |
|---|---|---|
| Rows | `scripts/compile.js:24` `groupEntries` groups `entries/` files by key; a row takes its earliest attestation's spelling and `headword` | no row without a contributor file; `compile.js:37` `[].every(fromItaigi)` is true, so an empty row would sort as iTaigi |
| Site rows | `site/logic.js:162` `earliestLogin` reads `row.attestations[0]`; callers `site/cards.js:162,177`, `site/submit-page.js:98,110,141`, `site/discussion.js:104`; `duplicateStatus` `site/logic.js:383` | throws on an attestation-less row; on a shared row names a file whose stored headword is not the official one |
| Cards | `site/cards.js:113-123` merges every attestation's accents, meaning, notes into one section | an official source line would read as vouching for community claims |
| CSV | `compile.js:97` writes every row to `dist/dictionary.csv`, CC0, for TaigiKeyboard's import | official rows must stay out |
| Stats | `scripts/stats.js:31,36-38,78` `words` / `lengths` count rows | official rows would lift the homepage total from 17.9k to ≈53.8k |
| Payload | `search.json` 874 KB gzip (`site/data.js:29-32` loads it whole) | +35,887 official-only rows = +1.66 MB gzip (≈2.53 MB total); parse + index ≈59 → ≈160 ms desktop |
| Worker | `worker/src/submit.js:255` `entryLocation` (callers: join `:272`, edit `path` `:332`, `discussion.js:147`); `readEntry` `:262` parses the whole blob | cannot point at an official reading; widening it would also let an edit target one |
| CI | `.github/workflows/validate.yml:46-53` passes no head ref; `scripts/validate.js:21-25` `pullRequestMode`; outside mode `:110-114` guards only `entries/` | cannot tell an import PR; nothing guards `official/` |
| kautian ODS | 詞目 29,592 / 又唸作 1,781 / 語音差異 407 rows; 詞目id unique integers in `office:value` (no text, so `scripts/check-hanji.js:23` cannot read it); 語音差異 columns = `lib/entry.js:8` `ACCENTS` in order | 羅馬字 `/` lists (3,294 詞目, 164 又唸作); 2,051 Tâi-lô cells with 【白】/【文】/【俗】; 892 詞目 without Tâi-lô; 語音差異 134 comma lists, 26 empty; 22 又唸作 like `Iûnn-bîng-suann(陽明山)`; 402 keys under several 詞目id |
| taigitv / stti | raw `taigitv/data/raw/scrape-*.json` has unique `id` (2,157 words); raw `stti/data/raw/stti.csv` unique 序號 (4,650); cleaned CSVs carry `hanzi, tl` only | 98 taigitv + 33 stti rows have no Hanji; one stti row holds U+E705 |

### Design

**Snapshot, not entries.** Official readings live in `official/<hh>.jsonl` (256 shards by the first
two hex characters of the row key; ≈156 lines, ≤ 30 KB each, 6.4 MB total), sorted by key, one
line per reading: `{ key, hanji, tl, headword, sources: [{ source, id }], accents }`, plus
`otherAccents` when another 詞目's accents share the spelling (Import rules), `variant` for a
俗唸作 / 合音唸作 reading and `main: true` on the first reading of a 詞目 cell (教典's 主音讀) — the upstream
ID lets CI recompute the headword, a reviewer trace a line, and the card link to the 教典 entry. Not
under `entries/`: no contributor, no editing (BY-ND), D10's duplicate rules untouched.
`official/README.md`: every source, licence, URL, and the changes the importer makes (markers
stripped, `/` lists split, synonyms split, rows dropped); `official/sources.json`: input blob SHAs
and row counts of the last import. `README.md` and (O4) the site's licence line: CC0 covers
`entries/`; `official/` keeps each source's licence; the site's search files mix both.

**Import rules (kautian).** Own ODS reader (`office:value` for 詞目id). Tâi-lô cells: split `/`
lists into readings; strip 【白】/【文】/【俗】 and a trailing `(漢字)`; 語音差異 cells split on commas,
empty cells skipped. Hanji: strip `【…】`; the one `、` cell keeps its first form. 詞目 without Tâi-lô:
dropped. A key under several 詞目id: the lowest 詞目id owns it. Rows failing the entry text rules are
dropped and listed, never fail the run. The importer asserts sheet row counts against the last
import's ±10 % (a changed export layout stops the run instead of emptying `official/`).

**Headword IDs.** 16 hex of SHA-256 over `<source>\n<upstream id>`: kautian `詞目id` (又唸作 and
語音差異 join their 詞目); taigitv the scrape `id`, stti `<序號>-<n>` (a 序號 row lists
synonyms, each its own headword) — read from the raw files (the cleaned CSVs drop the IDs and
rewrite spellings). 語音差異: each accent column's reading becomes a reading of
the 詞目 headword with that accent; equal readings of one 詞目 merge accents. A reading whose key another 詞目
owns (毛 811 宜蘭 moo = 毛 14664 moo; 120 of 4,179 accent cells, 26 詞目, 2026-12-01) keeps its
accents in the line's `otherAccents` [{ source, id, accents }] instead of `accents`; the site shows
them as a view row (that 詞目's source and accents, no attestations) after the 詞目's own readings
(`site/logic.js` `headwordGroups`). 恩 5953 and 除 6795 own no line, so no card shows theirs.
Known limits: the view row shares the key, so its 阮遮嘛按呢講 attests that key (the other 詞目's
row), and its share / word-page link opens the spelling's page, which lists the owning 詞目 only. Same key in two sources → one
reading, headword by priority kautian > taigitv > stti, `sources` lists both. Known limit: a taigitv /
stti word later added to 教典 changes headword; readings joined to the old ID stay on their own card
(no alias table). Likewise an import that adds a key a community row already holds moves that row to
the official headword: readings joined to its old headword, and its discussion, stay with the old
one (at launch none had joined readings or a discussion).

**Rows and cards.** `groupEntries` takes official readings as rows with `official` set and possibly
no attestations. One function `joinTarget(row)` (site) returns `official/<key>` for an official row,
else the earliest attestation's path; 阮遮嘛按呢講, 加一个讀音, 仝一个詞目 and the discussion use it, so every
new attestation stores the official headword. A shared row shows the official spelling first and
the official accents ahead of the community's in the one 腔口 row, and names the sources (教典, …)
in the byline after the contributors given on the site; an official-only row's byline is its sources
alone. Bylines (maintainer 2026-12-04, fewer repeated sources): on an official row the official
sources stand in for one-time imports (iTaigi, 實齋, 建中: their names and the iTaigi link); 匿名
(not a person) is never named; a reading whose byline repeats the one above it on the
card shows none. 修改's 詞目 field is hidden on a shared row (the
official headword wins anyway). `duplicateStatus` names the source when no person holds the pair.
Ordering: community rows, then iTaigi, then official-only.

**CSV and stats.** `dictionary.csv`: attestations only, each row with its attestation's own
spelling; official-only rows skipped. Stats count community words only.

**Worker.** `checkReadingPath` accepts `official/<key>` (anchored `^[0-9a-f]{16}$`) or an entry
path, used only by join and discussion; edit keeps `entryLocation`. `readReading` reads the shard by
one `Blobs` call and picks the line by key (shards ≤ 30 KB, so no truncation check). Deploy order: Worker before the site (the old Worker answers
`not_entry_path`). `scripts/mock-worker.js:59,85`, `test/fake-github.js` follow.

**CI.** `validate.yml` passes the head ref through `env`; `validate.js` import mode = head branch
`official/*` by `SUBMIT_APP_LOGIN`, touching `official/` only; outside and submission modes refuse
`official/`. `lib/official.js` checks each line: shape, text rules, key and headword recomputed.

**Refresh.** `.github/workflows/official-import.yml`, weekly. First a fingerprint check, as
kautian-mirror's `scripts/fetch-upstream.mjs` does (maintainer 2026-11-30): the GitHub API gives the
upstream `main` commit and the git blob SHA of each input (`kautian/data/raw/kautian.ods`,
`taigitv/data/raw/scrape-*.json`, `stti/data/raw/stti.csv`); when all match `official/sources.json`'s
record, the run stops — no download, no pull request. Otherwise the files are downloaded from
`raw.githubusercontent.com` at that commit, each re-hashed against its blob SHA (mismatch → fail),
saved flattened as `<dir>/<source>/<file>` (§ raw sources below), `node scripts/import-official.js
<dir>` writes the shards and the new SHAs, and when `official/` changed: branch `official/<date>`,
commit, PR. As `kautian-watch.yml`: no new run while an import PR is open (a `GITHUB_TOKEN` push would not trigger `validate`); the App token is minted last, contents
read + pull-requests write, from a second private key kept as Actions secrets (maintainer step).

### Maintainer answers to the review (2026-11-30)

1. Payload: two files loaded together — community rows in `search.json`, official-only rows in
   `official.json`; both fetched in parallel and cards drawn once both are in (no layout shift,
   [[no-layout-shift]]). Not preloaded (built): the homepage needs no rows until something is searched
   (2026-12-03: preloaded on the pages that draw from them, § Faster cold start).
   Shared-key rows stay in `search.json` with their official fields, the contributed spelling in
   `spelled` where it differs (for 修改). Within a card the attested reading comes first, as rows are
   ordered (community, iTaigi, official-only).
2. stti: same licence as 教典, CC BY-ND 3.0 TW (maintainer 2026-11-30) — read-only like 教典; README
   records it as the maintainer's statement.
3. Homepage word total: community words only (stats filter official-only rows).
4. 附錄 (詞目類型 附錄, 2,363 詞目 rows: stations, old place names): imported. All five 詞目類型
   (主詞目 15,558, 臺華共同詞 5,548, 單字不成詞者 3,106, 近反義詞不單列詞目者 3,017, 附錄 2,363) come in.

### Phases

| Phase | Commit | Scope | Status |
|---|---|---|---|
| O0 | `docs` | This section + project memory | Done 2026-11-30 |
| O1 | `feat(data)` | `scripts/import-official.js`, `lib/official.js`, `official/` shards + README + `sources.json` + `dropped.tsv`, `validate.js` + `validate.yml` import mode, outside mode refuses `official/`, tests. Inert: nothing reads `official/` yet, so it lands alone | Pushed b02e2995 2026-12-01 (validate, pages green) — 40,026 readings (kautian 33,980, taigitv 2,209, stti 3,837) in 256 shards, 921 dropped (892 詞目 without Tâi-lô, 22 又唸作 naming another word, 3 stti cells that do not pair, 4 stti rows with control or private-use characters); `validate` reads them in ≈0.5 s. Decisions while building: raw files for all three sources (maintainer 2026-12-01, after review found the cleaned CSVs drop and rewrite words); stti `id` = `<序號>-<word number>` with a syllable-matching split of each synonym cell (`pairWords`); a key several 詞目id share goes to the 詞目 sheet first (then 又唸作, 語音差異), then the lowest id; the licence note sits in `README.md` + `official/README.md`, not in `LICENSE-DATA` (bare CC0 legal text); row counts in `official/sources.json`, a move past ±10 % stops the import (`--force`); `lib/official.js` is copied to the site and modulepreloaded by `build-site` (every `lib/*.js` is) before O4 uses it |
| O2 | `feat(build)` | `compile` / `searchRow` / CSV / ordering, `official.json` split, stats community-only | Pushed 34871b3c 2026-12-01 with Worker daf19d37 (CI green, live checked) — 17,946 rows in `search.json` (933 KB gzip; 3,288 share a key with an official reading and carry `official`), 36,738 in `official.json` packed as arrays (1.62 MB gzip; objects were 1.71 MB — the 16-hex key and headword are ~0.8 MB of it and do not compress); desktop parse + index 71 → ≈280 ms (Node) |
| O3 | `feat(worker)` | `checkReadingPath` / `readReading`, shard read, join + discussion, mock-worker; deploy | Pushed 34871b3c 2026-12-01 with Worker daf19d37 (CI green, live checked) — `checkReadingPath` / `readReading` in `worker/src/submit.js`; `findReading` back in `lib/official.js`; graphql-check not extended (shards ≤ 30 KB, far under Blob.text truncation) |
| O4 | `feat(site)` | `site/data.js` loads `search.json` + `official.json` in parallel, `joinTarget`, official line and spelling on cards, no 修改 / hidden 詞目 field, `duplicateStatus`, licence line, strings nan/ja/en | Pushed 34871b3c 2026-12-01 with Worker daf19d37 (CI green, live checked) — routes `#/attest/<key>`, `#/add/<key>` (an older link with a login still opens); `joinTarget` replaces `earliestLogin` / `earliestPath`; 提交新詞 on an official-only pair says 「{word}：{source} 有收錄」 |
| O5 | `ci` | weekly import workflow: blob-SHA fingerprint check (stop when unchanged), verified download, import, PR; maintainer secrets; `validate.js:123` import mode allows only `official/`, so it must also allow `sources/` for the PR to pass | On hold — maintainer 2026-12-01: after the site is tuned |

O2–O4 land in one push, Worker deployed first (O2 alone crashes the site: `earliestLogin` on an
empty row). O5 after.

### Best practices alignment

| Mainstream practice | Source | This plan |
|---|---|---|
| Keep third-party data under its own licence in its own directory, with a notice naming source, licence and changes made | CC BY 4.0 §3(a)(1)(B) (indicate modifications); BY-ND 3.0 §4 (no adaptations shared) | `official/` + README; read-only; official text on its own line |
| Scheduled data refresh opens a pull request for review; skip when inputs unchanged | TaigiKeyboard `.github/workflows/kautian-watch.yml`; kautian-mirror `scripts/fetch-upstream.mjs` | O5 |
| Stable upstream IDs over spelling-derived keys | roadmap § Headwords "Deliberately not adopted" (founding-reading key) | `<source>\n<upstream id>` hash |

Rules: `planning.md` § Grounded in actual code, § No redundant fallback (one row builder, one
`joinTarget`); `code-review-rules.md` §5 (callers per phase).

Deliberately not adopted:

- **Official words as `entries/` files under an account** — editable (BY-ND) and D10 duplicate rules against them.
- **kungge** — no licence statement (maintainer 2026-11-30); reversed 2026-12-01 once the maintainer gave CC BY-ND (§ Official tags).
- **名 / 姓 sheets, 詞彙比較** — names crowd search; 詞彙比較 is keyed by 華語 words.
- **TaigiKeyboard's cleaned CSVs** — they drop the upstream IDs, words over 4 syllables (185 taigitv words) and rewrite spellings (lowercase, brackets, hyphens); built first in O1 and replaced (maintainer 2026-12-01: raw files).
- **Hanji as the taigitv / stti headword ID** — 98 + 33 Hanji-less rows would form one headword each.
- **Building the snapshot at Pages build time** — the Worker needs the readings on `main` to join.
- **Official rows in `dictionary.csv`** — TaigiKeyboard imports them from the sources directly.
- **An alias table for headword moves between sources** — rare; documented as a known limit.

## Accent variants on one card (2026-12-01)

Maintainer ask 2026-12-01: readings of one word in different accents belong on one card; accent
variants share the Hanji and differ in Tâi-lô. iTaigi's import gave every file its own headword, so
台語 Tâi-gír and 台語 "Tâi-gí/Tâi-gú" sat on two cards. One data round,
`scripts/migrate-accent-variants.js` (rerunnable, dry run by default; deleted once pushed):

- **Slash readings split** (maintainer choice): 932 iTaigi files holding "a/b" become one file per
  reading on the original headword. A part is a whole reading only when its syllables match the Hanji
  characters; 44 half-written ones (`kóng Tâi-gí/gú`) are expanded by hand in the script's `HAND`
  table; 3 with a slash in the Hanji too stay as written. Parts landing on one key fold (tags and iTaigi
  names unioned, earliest date).
- **Variants grouped per Hanji**: readings align character by syllable and differ only where
  (a) 教典's 語音差異 lists both syllables for that character, (b) only the tone mark's place differs, or
  (c) a 漳泉 correspondence holds at equal tone (initial j~l, j~g; final e~ue~er, eh~ueh~erh,
  i~u~ir, in~un~irn, ionn~iunn, iong~iang, iok~iak, ng~uinn, enn~inn) — never when 教典 keeps the two
  syllables as separate one-character 詞目 (這 tse / 這 tsit, 子 tsí / 子 tsú); `--` must match. A group with
  an official reading takes its headword (maintainer choice); otherwise the earliest file's. Two
  official headwords are never joined (6 pairs listed). Same-Hanji readings that fit no rule stay on
  their own cards and are listed for the maintainer (一字多義, typos, variants 教典 does not list).
- **Bare duplicates dropped** (maintainer rule): an iTaigi file whose key an official reading holds
  and that adds nothing (no tags, meaning, examples, note, place, accent the reading lacks) is removed — 45 files.
  Files with tags stay (the tags were auto-assigned, but the maintainer kept them).

Result (decision lists in `docs/accent-variants/`): 17,946 → 18,771 files; 1,089 cards gained readings (190 rule joins; the rest are iTaigi's own slash groups and keys 教典 holds). 3,247 of the 5,256 changed files only store the official headword compile already gave their row (`scripts/compile.js:72`). Old `#/word/<hanji>/<a/b>` links open an
empty page; the form still accepts "/" (not changed).

Deliberately not adopted: learning variants from every reading of a 教典 詞目 (文白 and 又唸作 pairs —
大 tuā/tāi, 人 lâng/jîn — joined different words: 543 of 2,778 教典 same-Hanji pairs under different 詞目; the shipped rules: 59 of 2,908, mostly 文白 like 子 tsí/tsú).

## Official tags (2026-12-01)

Maintainer ask 2026-12-01 (「檢查有沒有匯入 tags」 → 「匯入」, recommended defaults taken): official
lines carry `tags`, the site tags their source's categories map to (`scripts/official-tags.js`):
教典 詞目 分類 through the map iTaigi was tagged with (86735cf7, plus 林業鐵路 stations), 台語新詞辭庫
word tags through a hand map; 學科術語 subject columns are left out (too coarse). Topic-only taigitv
tags map to none (countries hold 拜登 and 漢堡, 流行語 社畜, 生物 木棉花). A line takes the tags of every
word spelled so (中和: district, station and the chemistry verb), never of another 詞目's 語音差異. No cap
(iTaigi was capped at 2): 401 lines carry three or more. 24,252 of 40,026 readings get tags.

Cards and tag pages show them (`site/logic.js` `rowTags`); the word of the day shows contributors'
tags only (`scripts/home.js`), so official words do not swamp community ones. (The bubble map that
counted them the same way was removed 2026-12-02.)
`official.json` puts tags last in a packed row, so a cached page from before reads the new file
(1.69 → 1.72 MB gzip). The Worker reads lines by key only (`findReading`); no deploy.

Raw sources kept in this repository (maintainer 2026-12-01): `sources/<source>/` holds each input
file verbatim (TaigiKeyboard's `<source>/data/raw/` flattened, maintainer 2026-12-02; blob SHAs equal
`official/sources.json`, whose paths are relative to `sources/`), and `node scripts/import-official.js`
reads it by default. The weekly import (O5, on hold) should refresh this copy along with `official/`,
saving each upstream `<source>/data/raw/<file>` as `sources/<source>/<file>`.

工藝詞庫 (kungge) joins as the fourth official source (maintainer 2026-12-01: CC BY-ND — corrected 2026-12-04 to CC BY-NC; recorded as the
maintainer's statement; TaigiKeyboard's SOURCES.md finds only the site's image licence, BY-NC-ND,
which is why § Official base words left it out). Raw `scrape-20251210.json` copied verbatim; 1,209
words → 1,189 readings, 985 its own and 204 shared (the earlier source's headword wins); 6
syllable-level "/" cells split; 18 cells listing two synonyms split by ；become one headword each (id
`B1015-2`, as 學科術語's). Tools and equipment tagged 家私, so 10 shared readings gain it (暗號, a
hallmark stamp in 工藝詞庫). Priority kautian > taigitv > stti > kungge. Card bylines skip a source a
cached older page does not know.

Tag review against 教典 (maintainer 2026-12-02, 「根據教典的標籤分類,review現有詞彙的標籤」,
recommended options taken): the 附錄 俗諺 (分類 首字一畫 … 首字其他筆畫) now map to 俗語, 470 official
lines; the 百家姓 (bare stroke counts) stay untagged (2026-12-03: now 姓名). 俗語 means 俗諺 and fixed 熟語 (four-character
idioms, figurative phrases), not ordinary words. Community files compared with the 教典 line of their
reading or headword: 2,211 of 2,341 agree; 80 iTaigi files corrected by a confirmed list (63 ordinary
words lose 俗語, 17 take 教典's category, as 被 → 家私, 欱 → 食食); 40 are left with no tag. A tag the
教典 line has and the file lacks needs no fix (`rowTags` shows both). The 15,392 iTaigi files with no
教典 reading keep their Claude-assigned tags; a full review was not taken up.

## Two submission forms — 腔口差 and 新詞 (planned 2026-12-02)

Maintainer ask 2026-12-02: two forms, one for 腔口差 (the same word, its readings in different
accents) and one for ordinary and new words. Revises D3 at the UI only: the data stays without
categories (maintainer choice 2026-12-02 — no `kind` field; a 腔口差 submission shows in its data as
readings sharing one headword, each with accents).

### Today (grounded in code)

| Need | What exists | Gap |
|---|---|---|
| Each reading its own accents | `accents` / `place` are form-wide: `readShared` (`site/form.js:301`), `draftEntry` takes them from the body (`worker/src/submit.js:93-97`) | tsuí 偏漳 + tsí 偏泉 cannot go in one submission |
| Readings of a new word on one card | A submission without `join` draws one random headword per word (`worker/src/submit.js:319`) | Three readings of a new word land on three cards |
| Readings of an existing word | 加一个讀音 `#/add/<key>` (`site/submit-page.js:110`, `READING_ROUTE_RE` `site/logic.js:293`) joins the headword; accents still form-wide | as above |
| Site check per word | `checkBatch` spreads `{ ...shared, ...word }` (`site/logic.js:406`) | takes a word's own accents, but drops the row from non-Hanji/Tâi-lô errors (`site/logic.js:408-409`) |

### Design

Pre-implementation review 2026-12-02: go with revisions; every finding is folded in below.

**Routes.** `#/submit` = a choice of two (the site bar's 提交新詞 button points there):
腔口差 → `#/submit/accent` (a new headword), 新詞 → `#/submit/word`. `#/add/<key>` is the 腔口差 form
with that reading's headword chosen (maintainer 2026-12-02: one reading form, not two); picking a
headword in `#/submit/accent` navigates there, so the hash carries the `join` across the sign-in
round trip. `#/attest/<key>` (阮遮嘛按呢講) unchanged. Drafts stay keyed by hash.

**腔口差 form** (`#/submit/accent`, `#/add/<key>`):

1. 詞目 — on `#/submit/accent`, a search over the loaded rows by Hanji or Tâi-lô (`searchRows`), one
   match per headword in a popover floating under the box (no layout shift); picking a reading saves
   what is typed as the target page's draft and goes to `#/add/<its key>`. Not found →
   the contributor types the Hanji; the readings found a new headword together. On `#/add/<key>` the
   lead names the headword and its readings are listed as plain text with their accents (no link:
   leaving the form drops typed rows, `site/search-box.js:16-18`).
2. Readings: its own list (not `pairList`, which is wired to Hanji + Tâi-lô inputs): one row each =
   Tâi-lô + its own accent pills (+ ＋ for 其他), pill names suffixed per row so `FormData` keeps
   rows apart; errors on the row's own line. At least one accent per row (maintainer 2026-12-02):
   a `checkBatch` option, site only — the Worker and CI keep accepting an entry without accents (D3).
   Hanji is one field for all rows, prefilled from the chosen headword and editable.
3. A typed pair that already exists is refused on its row, on `#/add/<key>` too (its row follows its
   earliest attestation's or the official headword, `scripts/compile.js:34,72`, so it would not join
   this one): the row says to press 阮遮嘛按呢講 on its card. The old 加一个讀音 let a pair others hold
   through after one confirmation (`form.attestedAdvice`); that attestation never moved headword.
4. Shared: 這个講法 (provenance), 說明 (hidden 2026-12-04). No 解說 / 例句 / 標籤 — they belong to the headword.

**新詞 form** (`#/submit/word`): today's 提交新詞 form unchanged in fields; 腔口 stays optional
(maintainer 2026-12-02). Several words in it still each get their own headword (they are different
words of one meaning, `form.wordsHint`).

**Worker** (`submitNew`): a word carrying `accents` takes `accents` and `place` from the word as a
pair (`place` defaults to `""`, never the body's — a mixed pair fails `place_without_other`); new body
flag `sameHeadword: true` → without `join`, every word takes one fresh ID (with `join` the joined
headword wins as today), and the commit message says `readings of one new headword`. An old Worker
ignores both silently (green pull request, empty accents, one card per reading), so **deploy the
Worker first**, then push the site.

### Phases (one branch `feat/two-forms`, worktree `../community-dictionary-forms`)

| Phase | Commit | Scope | Status |
|---|---|---|---|
| F0 | `docs` | This section; D3 note | Done 88021235 |
| F1 | `feat(worker)` | per-word `accents` + `place` pair, `sameHeadword` + commit note; `test/worker.test.js` | Done b96be833 (not deployed) |
| F2 | `feat(site)` | chooser `#/submit`, `#/submit/accent` + `#/add`, `#/submit/word`; reading list with per-row accent pills; `checkBatch` per-row accent errors + required-accent option; draft adds per-word `accents` / `place`; existing-pair refusal; strings nan/ja/en (labels checked with `scripts/check-hanji.js`); comments made true (`site/app.js:82-84`, `site/logic.js:281`, `site/submit-page.js:31-33,102-104`, `site/form.js:344-345`, `worker/src/submit.js:92`); `test/site.test.js`; `scripts/mock-worker.js` ports from `MOCK_PORT` / `SITE_PORT` (a worktree previews beside the main checkout) | Code done, post-impl review + /simplify folded in (shared `readingPage`, `sendSubmission`, `matchesPopover` `href`; `checkBatch` row errors = fields the word carries) |

### Best practices alignment

No mainstream reference covers splitting a dictionary submission form by contribution kind; the
choice follows the maintainer. Rules: `planning.md` § Grounded in actual code (table above),
`code-review-rules.md` §5 (callers: `site/submit-page.js`, `site/form.js`, `site/logic.js`
`parseRoute` / `checkBatch`, `worker/src/submit.js`, tests; `scripts/mock-worker.js` runs the real Worker, only its ports change).

Deliberately not adopted:

- **A `kind` field in entries** — 18k-file migration and CI rules for a distinction the data already shows.
- **Requiring accents in the Worker / CI** — would make a category part of the data (D3).
- **Keeping 加一个讀音 as a separate form** — two forms for one job.
## 詞彙比較 accents (2026-12-02)

Maintainer ask 2026-12-02: 「根據教典原始資料,補充字詞腔調tags」. The 教典 ODS sheet 詞彙比較
(12,271 rows: 華語詞目id, 華語詞目, 腔, 漢字, 羅馬字 — the word each of the ten accents uses for a
Mandarin word) is read as a fourth 教典 sheet by `scripts/import-official.js` (`kautianReadings`,
`mergeReadings`). Maintainer chose the middle scope: existing readings plus new readings of one 詞目.

| 詞彙比較 row's (Hanji, Tâi-lô) key | Result |
|---|---|
| a 教典 reading holds the key | the row's accent joins that line's `accents` (sources, spelling, headword unchanged) |
| no line holds it; exactly one 詞目 with a Tâi-lô reading has that Hanji | a new reading of that 詞目 (`sources` kautian + its 詞目id, its tags) |
| no line holds it; no 詞目 or several 詞目 have that Hanji | dropped, listed in `official/dropped.tsv` (`詞彙比較 <華語詞目> <腔>: …`, one line per row) |
| only another source (stti, taigitv, kungge) holds it | dropped, listed — an accent there would read as that source's |

詞彙比較 candidates rank after every other candidate, so they never take a key's spelling or
headword. A cell's usage note in brackets (柴梳 `tshâ-se(大)`, `（透）中晝`) is left out of the reading.
詞目 without Tâi-lô (近反義詞不單列詞目者, no 教典 page) own no 詞彙比較 row. Result: 1,980 lines gained
7,999 accents; 1,191 new readings; 2,148 rows dropped (1,964 no 詞目, 113 several 詞目, 71 on
other-source keys); no existing line changed headword, sources, spelling or tags. Rows whose Hanji
several 詞目 share still join a 教典 line holding their key (the line's own headword; maintainer scope). The 華語詞目 was not imported (no Mandarin on the site) until § Equivalents put it in `official/equivalents.jsonl` (2026-12-03).

## 俗唸作, 合音唸作 and 例句 (2026-12-02)

Maintainer ask 2026-12-02: analyse the 教典 sheets 語音差異, 詞彙比較, 俗唸作, 合音唸作, 又唸作 for
missing 腔口差, and add 例句 to the words. Audit (grounded in the ODS and official/ at 5af1e769):

| Sheet | Rows | Already on the site | Gap |
|---|---|---|---|
| 語音差異 | 4,179 accent cells | all 4,179 (`accents` / `otherAccents`) | none |
| 又唸作 | — | imported since O1 | none |
| 詞彙比較 | 12,271 | joined per § 詞彙比較 accents | 1,964 rows (1,357 words) with no 詞目 — kept dropped (maintainer: keep the middle scope) |
| 俗唸作 | 55 (56 readings) | 4 + 1 community | 51 readings (危險 uî-hiám, 避 phiah …) |
| 合音唸作 | 48 (49 readings) | 13 + 2 community | 34 readings (查某人 tsőo-lâng, 來去 laih …) |
| 例句 | 17,907 for 10,795 詞目 | none | all |

Maintainer choices (2026-12-02, all the recommended options):

- 俗唸作 / 合音唸作 readings join their 詞目 as 又唸作 readings do (rank after 又唸作, before
  語音差異) and carry a label: an optional line field `variant` (`俗唸作` | `合音唸作`), set when such
  a candidate is the line's own 詞目 and the line's spelling is not the 詞目's own reading. The card
  shows the label after the reading.
- 例句 go to `official/examples.jsonl`, one line per headword `{headword, source, id, examples:
  [{hanji, tl}]}`, sorted by headword, examples in 義項id then 例句順序 order. The 華語 column, the
  義項 解說 (imported since 2027-01-02, § 教典 definitions) and the audio file names are not imported. A 詞目 that heads no line (no Tâi-lô, or its
  readings all belong to a lower 詞目id) has nowhere to show them: dropped and listed in
  `official/dropped.tsv`.
- Loaded on the word page only: each key's card in `dist/cards/<kk>.json` carries its headword's
  examples as `[[hanji, tl], …]` (§ Faster cold start C2; before it, `dist/examples/<hh>.json` by
  headword prefix); the word page has them before drawing the card (no layout shift), and lists every official example in the 例句
  row of the first reading 教典 credits (the 詞目's `main` reading leads a card, then community readings), after the
  community's. No cap (community's 5 is a form limit); the official example limit is 1,000
  characters (the longest 教典 Tâi-lô is 451).

Result: 42,202 → 42,290 lines (88 new readings, 3 of them already community readings; 17 existing
lines gained `variant` only, nothing else changed); 105 lines carry `variant`; 10,779 headwords
hold 17,872 examples; 35 example rows of 13 homograph 詞目 dropped (閣 10907 under 10906, 甲 1848
under 1847: their spelling's line belongs to the lower 詞目id). CI requires `examples.jsonl` once
`official/` holds shards.

No Worker change: it reads official lines with `findReading` only. Homepage / search payloads
grow by the `variant` field alone.

## Typo fixes from the accent review (planned 2026-12-02)

Maintainer ask 2026-12-02 (「繼續」 after the last accent-review group, recommended options taken):
the 181 `typo` lines of `docs/accent-variants/decisions.tsv` name a group, not which reading is the
slip. Fix them in batches of 20 like the accent review: Claude proposes `wrong → right` per group,
the maintainer confirms, a script writes.

### Today (grounded in code)

- An entry file is `entries/<login>/<entryKey(hanji, tl)>.json` (`lib/entry.js:198`), so a new
  Tâi-lô means a new file name.
- `headword` is an opaque label shared by a card's readings, never derived from a spelling
  (`lib/entry.js:52`); no file needs to carry the label as its key, and a discussion is keyed by it
  (`worker/src/discussion.js:83`). Deleting or renaming a file leaves every other file's
  `headword` valid.
- All 180 typo groups (181 lines; 查某囡仔 judged twice) hold iTaigi files only: one attestation per reading, contributor
  `taigikeyboard`, no contributor's own file (counted over `dist/search.json` at 17822821).

### Design

- `docs/accent-variants/fixes.tsv`: `date hanji wrong right note`, one line per wrong reading. A
  group that should stay as written gets a new `unsure` / `apart` line in `decisions.tsv` instead.
- `scripts/typo-fix.js` (pre-impl review 2026-12-02 folded in):
  - `list [--limit N] [--offset N]`: `typo` lines no later line of the Hanji sharing a reading overrides, of Hanji no fix line names.
  - `apply [--date D] [--write]`: one date's lines, folded in file order into one in-memory state
    keyed by target path, every planned file checked with `checkEntryFile` before the first write.
    Readings are found by `entryKey` (case and spaces folded). Refused: both spellings share a key;
    a `wrong` named twice, or in no `typo` line of its Hanji (a misspelt line is never "already applied");
    `right` is another line's `wrong`; `wrong` is official or a contributor's own; the wrong file
    carries anything but tags and iTaigi names (none of the 181 groups does); `right` is held only by
    a contributor's file; the target file on disk has no iTaigi names. The dry run says per line what
    happens (fold, new reading, bare duplicate not written).
  - One fold for every case: the target is `entries/<wrong's login>/<key(right)>.json` when it
    exists (tags and iTaigi names unioned, earliest `submitted`), else the wrong file with
    `tl = right` and the right reading's headword (its own when `right` is no reading yet). The
    wrong file is deleted. A new file under an official reading that ends with no tags is a bare
    duplicate (§ Accent variants) and is not written.
  - A line whose wrong file is gone and whose right reading is in `dist/` or on disk is "already
    applied": skipped, so a second batch of the same date and a rerun work.
  - The dry run lists `card goes: <hanji> <headword>` for every headword left with no reading:
    254 of the 268 non-official readings are alone on their card. Discussions are keyed by the
    headword title suffix (`worker/src/discussion.js:85`); check the listed ones on GitHub before
    `--write`.
- `#/word/<hanji>/<wrong>` links open an empty page, as after § Accent variants.
- The accent-review skill gains the steps; verdicts stay in `decisions.tsv`.

### Best practices alignment

- `planning.md` § No redundant fallback: one fold path for every case, no "try rename, else delete".
- `round-workflow.md` § Test scope: the script is the rerunnable proof; dry run by default like
  `accent-review.js apply`; `test/scripts.test.js` covers the plan, refusals and a rerun.
- Deliberately not adopted: rewriting old links to the new reading (no redirect table exists; the
  last data round accepted the same breakage); fixing contributors' files (they own their readings;
  the skill leaves joins and fixes on them to the contributor); folding meanings or other text
  (no typo file carries any; a hand fix is cheaper than a conflict rule).

## Two-level tags (planned 2026-12-02)

Maintainer ask 2026-12-02: compare the tags of 教典, 公視台語台新詞辭庫 and iTaigi, weigh merging and
splitting → 「標籤基本上是盡量擴增,分類越細越好」. Recommended options taken: two levels (today's
groups + finer children), children named with 教典 headwords, iTaigi files matched to 教典 get the
children automatically and the rest keep their group, 台語新詞 tags of 20+ words become children.

Survey (official lines and `entries/taigikeyboard/` at f1dd6897): no merge candidate — the highest
co-occurrence between two tags is 0.13 of the smaller (植物 + 食食, 0.44, is vegetables tagged both on
purpose). Split candidates: 家私 holds clothing, jewellery, sewing and make-up (教典 衣帽鞋襪 172,
理容、化妝 96, 縫紉洗熨 90, 珠寶飾品 32; 台語新詞 美妝 ~400 words); 宗教 is 55 % 婚喪喜慶 (宗教 + 親情
co-occur 131 times, wedding words). 教典 categories with no tag today (詞目 whose only categories
they are): 副詞 353, 生活狀況 273, 生養老死 211, 空間方位 182, 交際應酬 146, 連詞、介詞 90,
代名詞 71, 助詞、嘆詞 40, 廢棄物 32, 詈語 15, 疑問詞 13. iTaigi's Claude-assigned tags lean: 俗語 5.3×
and 人物 2.7× the official share, 親情 0.35×, 頭路 0.54×.

### Today (grounded in code)

- `site/tags.js`: 27 flat tags `{ name, tl, ja, en }`; `TAG_NAMES` order is the order official lines
  store (`lib/official.js:125-126` rejects other tags or another order).
- Contributors: up to 5 tags (`lib/entry.js:38`), the site's or their own (≤ 10 Han characters).
- Official lines: `scripts/official-tags.js` maps ~100 教典 分類, station / county categories (regex),
  首字N畫 and 台語新詞 titles onto the 27.
- Readers: `site/logic.js:102` `searchTags`, `:125` `rowTags`, `:132` `wordsWithTag`; card foot
  `site/cards.js:129,161`; home index `site/home.js:54`; form pills `site/form.js:202`; search box
  `site/search-box.js:25`; tag page `site/app.js:69`; labels `site/strings.js:579`; word of the day
  `scripts/home.js:65` (contributors' tags only); CSV `scripts/compile.js:106`.

### Design

- `site/tags.js`: `TAGS` lists groups `{ name, tl, ja, en, children: [{ name, tl, ja, en }] }`;
  `TAG_NAMES` is every name, each group followed by its children. Names are unique across both levels,
  教典 headwords, ≤ 10 characters. A group may have no children. Today's 27 names stay (they are stored
  keys and routes).
- New groups: 穿插 (家私's clothing, jewellery, sewing, make-up; 台語新詞 美妝), 風俗 (宗教's 婚喪喜慶,
  plus 相關器具、活動), 方位 (空間方位), and a function-word group (副詞, 連詞、介詞, 代名詞, 助詞、嘆詞,
  疑問詞; 教典 has no 虛詞 / 助詞 headword, so its name is picked in phase 1). 交際應酬 and 生養老死
  become children; their group is picked in phase 1.
- Children: one per 教典 meaning category (two merged where a reader would not tell them apart) and
  per 台語新詞 title with 20+ words, synonyms folded (野球 = 棒球, 目睭 = 眼睛, 動物伴 = 寵物).
  地號名's children: 舊地名, 河川, 山脈, 海港, 廟宇, one child for station lines, one for counties.
- Storage: entries and official lines store the narrowest tag that fits; a group is stored when no
  child fits (iTaigi files outside 教典 keep today's tags). No group is stored beside its own child.
- Reading: `wordsWithTag(rows, group)` matches the group or any child; a group's tag page lists its
  children as links above the cards; `searchTags` matches both levels; the card foot shows stored
  tags as today.
- Home index: each group, its children inline after it (教典 分類索引's two levels), static.
- Form: group pills as today; a group with children gets a ▸ that opens its children's pills in a
  floating panel (as the ＋ input floats), so nothing below moves (no layout shift).
- Labels: `ja` / `en` for every child, drafted with the names in phase 1.

Pre-implementation review 2026-12-02: go with revisions, folded in here.

- Form (`site/form.js:202-214`): every child checkbox exists from the start, ticked from the draft, so
  修改 on a retagged file keeps its children (`readShared`, `form.js:364`) and typing a child's name
  under ＋ ticks it (`form.js:206`). The group pill shows a size-neutral "children picked" state;
  ticking a child unticks its group (as `provenanceGroup`, `form.js:193`). The panel spans the
  `.pills` block at the group's row, `max-height` + `overflow-y` like `.matches`
  (`styles.css:179`); ▸ sits beside the label, not inside it.
- Search box: tags get their own small cap above the words, and children match by name / label
  exact or prefix only (`site/logic.js:109-114` matches `en` substrings and Tâi-lô syllables; at ~170
  names "s" would list ~100 tags before the first word, and Enter opens row 0).
- Group beside its child: one helper in `site/tags.js` drops a group whose child is present; used by
  `inTagOrder` (official lines, since 教典 may give a child where 台語新詞 or 工藝詞庫 gives the group:
  453 lines) and `rowTags` (a contributor's group tag beside the line's child); `tagsErrors`
  (`lib/official.js:124`) rejects a group beside its child. Contributors' files are not policed.
- One by-name map exported from `site/tags.js` for `strings.js:579`, `app.js:70`,
  `search-box.js:26` (top-level lookups would miss children).
- Names: T1 checks every name with `check-hanji.js`'s `readHeadwords`. Only 41 of 199 教典
  categories and 35 of 61 台語新詞 titles (20+ words) are headwords themselves; 副詞, 連詞, 介詞,
  助詞, 嘆詞, 疑問詞, 舊地名, 廟宇 are not. Grammar terms need a maintainer ruling (an accepted list
  like `check-hanji.js:17`, or no such children). T2 tests names: unique, ≤ 10 characters, accepted by
  `prepareEntry`, no space (`lib/official.js:247,257` join on spaces), non-empty `tl` / `ja` / `en`.
- Order: today's 27 keep their relative order in `TAG_NAMES` (else multi-tag official lines fail
  `lib/official.js:126`). T2 and T3 push together (every push deploys, `.github/workflows/pages.yml`;
  T2 alone shows ~140 empty child pages); T4 right after. T3 updates `test/official.test.js:89-100,
  131-153` and `test/site.test.js:307`.
- Sources of truth: `docs/tags/children.tsv` is T1's worksheet only; from T2 `site/tags.js` holds the
  list and `scripts/official-tags.js` the source maps. The CSV (`scripts/compile.js:106`) keeps stored
  tags. No Worker deploy (`worker/src/submit.js` bundles `tags.js` but uses `findReading` only).
- T4 after the typo-fix batches (`scripts/fold.js:73` unions tags, so a later fold could rejoin a
  group and its child), or rerun after them. Simulated: 3,401 files match (3,281 by key, 120 by
  headword), 2,666 tags swap, at most 4 tags on a file.

### Phases

| Phase | Type | Scope | Status |
|---|---|---|---|
| T0 | admin | this section, project memory | Done 2026-12-02 |
| T1 | admin | `docs/tags/children.tsv` (`group child tl ja en sources`): Claude proposes ~25 children a batch from the 教典 categories and 台語新詞 titles, the maintainer confirms; new groups' names | Done 2026-12-02: 114 children in 28 groups, 4 new groups (`docs/tags/groups.tsv`); all four batches confirmed as proposed |
| T2 | `feat(site)` | two-level `TAGS` from the confirmed sheet; by-name map; group-beside-child helper (`rowTags`, `inTagOrder`, `tagsErrors`); `wordsWithTag`, `searchTags` with its own cap, home index (children without Tâi-lô), form panel, tag page children, labels; name tests. Pushed together with T3 | Done 2026-12-02 on local branch `tags-t2`, unpushed until T3 joins it. Post-impl review: the panel shuts on focus out and resize, has role group, the › names picked children, Escape ignores IME, a draft with a group beside its child keeps the child; a word typed in full lists before the tags (Enter opens it) |
| T3 | `feat(data)` | `scripts/official-tags.js` maps to children; `import-official.js` rerun (tags only change, checked line by line as for 首字N畫) | Done 2026-12-02: 24,194 of 42,290 lines retagged, no other field changed, no old group lost (moves 家私 → 穿插, 宗教 → 風俗); new categories add 副詞 702, 風俗 562, 車站 539, 人生 452, 方位 424, 交陪 308. 新詞 titles under 20 words folded: 鼻子 筋肉 肌肉 → 人體, 眼睛 目睭 → 外貌 (重巡, 烏目箍: looks), 動物伴用品 → 用具, 水果 肉 黃豆製品 → 食物, 馬鈴薯 → 點心 (馬鈴薯片, 馬鈴薯球). Only 孽譎仔話 (contributors only) has no line |
| T4 | `feat(data)` | `scripts/retag-itaigi.js` (rerunnable, dry run by default, `checkEntryFile` before the first write): an iTaigi file whose reading or headword has a 教典 line swaps each tag G for the children of that line's 教典 categories whose group is G, or was G before T3 (a five-row moved-from table: 衣帽鞋襪, 珠寶飾品, 理容、化妝, 縫紉洗熨 from 家私; 婚喪喜慶 from 宗教), so a 衣帽鞋襪 word's 家私 becomes its 穿插 child; a G no category gives stays; result deduplicated, in `TAG_NAMES` order; contributors' files untouched. Files without a 教典 line keep today's groups (1,085 stay 家私, 386 宗教; a listed review of those two is the bounded follow-up) | Done 2026-12-02: 3,443 iTaigi files have a 教典 line (3,315 by key, 128 by headword); 1,701 change (1,968 group tags swapped; 171 whose tags would only reorder left as written), at most 4 tags on a file; 家私 → 穿插 child on 35, 宗教 → 風俗 on 16; a rerun changes nothing |

After T4 (maintainer 2026-12-03): five more children, 姓名 (人物), 公司 (生理), 機關 (社會), 標點 (讀冊),
歌 (𨑨迌). Official lines reach them by the 百家姓 categories (二畫 … 其他筆畫 → 姓名), 台語新詞 人名 →
姓名 (was 身份), and a by-Hanji list in `scripts/official-tags.js` (`WORD_CHILDREN`: the child replaces
its listed broader tags). Reimport: 42,290 lines, tags only — 姓名 337, 機關 75, 歌 26, 標點 25, 公司 5.

T1 rulings (maintainer 2026-12-02, recommended options taken):

- Grammar terms: an accepted list of non-headword names, as `check-hanji.js:17` keeps one — 副詞,
  連詞, 助詞, 疑問詞, read 文讀 (代名詞 and 數詞 are headwords). Group 語詞 (gí-sû).
- 交際應酬 → 交陪 under 社會; 生養老死 → 人生 under 人物.
- New groups 穿插 after 家私, 風俗 after 宗教, 方位 and 語詞 after 形容. 風俗, 方位, 外來語 have no
  children.
- Station-line categories give 車站 (交通) and 地號名; a group beside a child of another group is
  allowed.
- Left at group level (no fitting headword, or one 教典 category is the whole group): 時間節令,
  舊地名, 動物形體、行為, 爬蟲、兩棲類, 其他動物, 植物形體、狀態, 婚喪喜慶, 相關器具、活動,
  一般動詞-行為 / 靜態 / 活動動詞. 台語新詞 titles under 20 words fold into a related child or the
  group (田徑, 滑輪運動: no headword).
- A combined 教典 category keeps one child, labelled for both halves (數詞 = 數詞、量詞, 色水 =
  顏色、氣味, 戲劇 = 戲劇、音樂).

### Best practices alignment

- `planning.md` § No redundant fallback: one tag list; a group is derived from its child, never stored
  beside it.
- `code-review-rules.md` §4: a `children` array, no tree library or tag table.
- `feedback` no layout shift: the children panel floats.
- Mainstream: SKOS `broader` / `narrower` concept schemes (store the narrowest concept, infer the
  broader) and 教典's own two-level 分類索引; no reference index in this repository to cite by line.
- Deliberately not adopted: a third level; renaming today's 27 (stored keys, routes); Claude
  re-tagging the 15,392 iTaigi files without a 教典 line (not taken up; their group tags stay valid).

## Audit — check every word against 教典 and real text (planned 2026-12-02)

Maintainer ask 2026-12-02: 「一個 audit skill，根據教典 kautian.ods 各個表格、taigi-corpus、taigi-typing
等真實的資料，比對例句、標籤、腔口差、羅馬字、漢字，自動處理合併拆分、拼寫錯誤，補充缺少的例句、腔口差」.

Maintainer choices (2026-12-02):

- **Mixed automation**: a fix a rule fully proves is written straight away and logged; a judgement
  call (join, split, wrong spelling, Hanji swap) goes to the maintainer in batches of 20, as
  `/accent-review` does.
- **Examples**: only 教典 例句, quoted verbatim with attribution; taigi-corpus and taigi-typing are
  evidence only.
- **Scope: every entry** — iTaigi files and contributors' own files; contributors' files only through
  the review batches, never an automatic fix.
- **One new `/audit` skill** (`scripts/audit.js`, one subcommand per check); `/accent-review` and
  `scripts/typo-fix.js` stay.

### Today (grounded in code)

- Entries: 18,682 files; 18,670 under `entries/taigikeyboard/` (iTaigi), 12 contributors' own. No
  iTaigi file has `examples`; 3 contributor files do.
- `official/` is rebuilt from `sources/` alone by `scripts/import-official.js` (every `.jsonl`
  rewritten, `:393-396`); `lib/official.js:217,228-229` requires an examples line's headword to be
  its 教典 詞目's own and unique. Read today: 詞目, 又唸作, 俗唸作, 合音唸作, 語音差異, 詞彙比較
  (`KAUTIAN_SHEETS`, `:84`), 例句 (`:153`). Not read: 漢字羅馬字對應 (20,107 rows), 異用字 (3,126),
  羅馬字清單 (3,155), 義項, 名, 姓, 近義/反義.
- 羅馬字清單 is a token list, not a syllable inventory (pre-impl review): 76 non-syllables (`1940`,
  `la55`, kana), 教典's own slips (`aì`, `tūa`), and 79 of 747 語音差異 syllables missing (`gír`).
  漢字羅馬字對應 likewise misses 330 of 4,179 aligned 語音差異 pairs and is lowercase only.
- Keys: `entryKey` hashes NFC Hanji + lowercased, hyphenated Tâi-lô (`lib/entry.js:188,198`): any
  Hanji, tone or space→hyphen change is a new file. CI already enforces NFC and trim (`:291`).
- The 漳泉 variant rules are prose only (`.claude/skills/review/SKILL.md`); their code
  went with `migrate-accent-variants.js` (a5b71cea). `findCandidates` (`accent-review.js:51`)
  relists a Hanji on two headwords unless `decisions.tsv` covers it.
- `typo-fix.js` folds a wrong iTaigi file into the right one (`scripts/fold.js` since A1): tags unioned (`fold.js:73`), refuses a file
  with `accents` or other content (`MUST_BE_EMPTY`, `:15,65`) and contributors' files (`:54`, `:70`).
  Both review queues (accent-review, typo-fix) are empty.
- Community readings equal to a 語音差異 / 詞彙比較 cell: 718; 521 already show the accents through
  their official line (`site/logic.js:157`); the other 197 are 詞彙比較 rows the import dropped on
  purpose (§ 詞彙比較 accents, middle scope). So no automatic accent rule.
- Evidence: `~/Workspace/taigi-corpus/data/normalized/*.jsonl`, ChhoeTaigiDatabase CSVs (as
  `/accent-review`), `~/Workspace/taigikeyboard/corpus/taigi-typing/exampleSentences.js` (= the 例句
  sheet; cross-check only).
- § Two-level tags T4 runs in another session; the tag check starts after it.

### Design

`scripts/audit.js <check> [--limit N] [--offset N]` reads `dist/search.json` and the ODS (parsed per
run, 0.45 s; no cache); `--evidence` adds taigi-corpus counts (Tâi-lô and Pe̍h-ōe-jī) and
ChhoeTaigi entries by Hanji and by reading (a missing clone → `—`). `audit.js report` prints counts
per check. Syllable and Hanji↔syllable sets: 羅馬字清單 ∪ 漢字羅馬字對應 ∪ every official line's
readings (語音差異 adds nothing beyond those lines), lowercased, non-syllables dropped — **soft
evidence** (review), never proof alone. `HANJI_UNIT_RE` exported from `import-official.js` and reused.

| Check | Auto (iTaigi only, logged in `docs/audit/fixes.tsv` as check `spelling-auto`) | Review (batches of 20) |
|---|---|---|
| 羅馬字 | tone mark on the wrong vowel **only when** the fixed syllable is in the set and the written one is not, no accent-review decision names the reading and the fold accepts it alone (57 today) | the other tone-placement cases (POJ `bóe`, 教典 `ere` forms); space beside a hyphen (60; segmentation); a syllable not in the set (308 files); a Hanji↔syllable pair 漢字羅馬字對應 never gives (913); syllable count ≠ Hanji count (122); `--` (輕聲) is never touched |
| 漢字 | — | a 異用字 of a 教典 詞目 with the same Tâi-lô (24 whole-word hits); a Tâi-lô 教典 holds under another Hanji |
| 腔口差 | — | join candidates (`accent-review.js candidates`, unchanged); split candidates: a card whose readings fit no variant rule (rules rebuilt in code from the skill's prose, `lib/variants.js`, shared with accent-review), excluding `join` lines and iTaigi slash groups |
| 標籤 | — | tags no 教典 / 台語新詞 category of the Hanji supports while one gives others |
| 例句 | derived at compile, nothing stored (below) | — |

- **One fold, one ledger**: the fold moves from `typo-fix.js` to `scripts/fold.js` (behaviour-freeze
  refactor, `test/scripts.test.js:572-650` unchanged; typo-fix keeps its own decisions.tsv refusal as `refuse`).
  Audit fixes and auto fixes go through it; ledger `docs/audit/fixes.tsv` (`date check hanji wrong right
  note` since A2; A3 adds the right Hanji), readings judged to stay in `docs/audit/kept.tsv` (`date
  check hanji tl note`); a reading an accent-review decision names gets no auto fix (it would leave
  that `decisions.tsv` line naming a gone spelling); typo-fix's `fixes.tsv` stays as history. The fold gains: Hanji may change;
  `accents` unioned; tags through `withoutCoveredGroups` (`site/tags.js:281`); the moved file takes
  the target row's headword; a contributor's file is deleted and re-added under its own login (path =
  key) keeping contributor, id, date, display name and provenance, editors via `nextEditors`
  (`lib/entry.js:344`) with the maintainer taken from `gh api user` at run time (`{login,
  id}`; this round's maintainer `siansiansu`, 33391637); this supersedes § Typo fixes' "fixing
  contributors' files" exclusion for audit fixes; refused when that contributor already holds the target key (`check-tree.js:27`).
- **Split**: writes an `apart` line in `decisions.tsv` (so `findCandidates` stops relisting it) and
  gives the split-off readings a new headword on every attestation file; refuses an official-keyed
  row; the dry run lists the old headword's discussions (`worker/src/discussion.js:83`).
- **例句 at compile** (`scripts/compile.js`): a card with no example of its own gets 教典 例句 in
  which the word is a whole run of space-separated tokens in the Tâi-lô and its Hanji is in the
  sentence; at most 3 per card (maintainer 2026-12-02: the recommended number, 「要符合語意」);
  each sentence keeps its 詞目id so the card links the 教典 page. Meaning rules: a match covered by a
  longer 教典 詞目 also in the sentence (a 熟語 spanning several tokens) is not used; a reading two or
  more 教典 詞目 share (同形詞, 閣 10906 / 10907) quotes no other 詞目's sentence, since the sense
  cannot be told; shortest sentences first, then 詞目id order.
  Whole-token matching today: 13,094 copies on 4,389 cards (3,502 教典 詞目 without own 例句, 726
  community, 161 other official); 74 cards > 20 (這个 258).
  Built (A5, 2026-12-03; `scripts/quoted-examples.js`): the word's Hanji must stand where its
  Tâi-lô run is (sentence Hanji units paired 1:1 with syllables; an unpaired sentence quotes
  nothing — none today); a run never crosses punctuation unless the word's own spelling has it
  (人比人，氣死人); a sentence that is the word alone is no example of it but still covers shorter
  words; a spelling another 詞目's 語音差異 gives (otherAccents) counts as shared. Quoted sentences
  ride in the card files (`dist/cards/<kk>.json`, § Faster cold start C2) as `[hanji, tl, 詞目id, row key, 詞目 Hanji]` and show under the
  reading they were found for with a 教典〈詞目〉 link. Result: 5,207 sentences on 3,075 cards.
- `official/` never edited for a 教典 mistake (BY-ND); findings go to `docs/audit/official.tsv`.
- Every write: dry run by default, `--write`, every planned file through `checkEntryFile` and the
  tree duplicate check before the first write, rerunnable.

### Phases

One branch per phase in a scratchpad worktree (shared working directory); pushed to main after test
+ build pass.

| Phase | Type | Scope | Status |
|---|---|---|---|
| A0 | admin | this section, project memory | Done 2026-12-02 |
| A1 | `refactor(scripts)` | `scripts/fold.js` extracted from typo-fix, behaviour frozen | Done 2026-12-02 |
| A2 | `feat(scripts)` | one `headwordOf` (`site/logic.js:153`; accent-review's copy and fold.js's import of it go); `scripts/audit.js` skeleton, syllable sets, evidence lookup, `report`, `.claude/skills/audit/SKILL.md`; 羅馬字 check (auto + review) | Done 2026-12-02 |
| A3 | `feat(scripts)` | fold: named policy options (contributor files, `MUST_BE_EMPTY`) defaulting to today's, a separate right Hanji, accents, tag dedupe, contributors' files; 漢字 check | Pending |
| A4 | `feat(scripts)` | `lib/variants.js` (漳泉 rules in code), split candidates + apply | Pending |
| A5 | `feat(site)` | 例句 derived at compile, word page label + 教典 link | Done 2026-12-03 |
| A6 | `feat(scripts)` | 標籤 review check, after T4 | Pending |
| A7 | `fix(data)` | first full run: auto fixes, then review batches | Pending |

### Best practices alignment

- `planning.md` § No redundant fallback: one fold, one ledger for audit fixes; a missing corpus is
  reported, not replaced.
- `code-review-rules.md` §2: variant rules in one module used by accent-review and the audit;
  `HANJI_UNIT_RE` and `headwordOf` reused. §4: no ODS cache.
- `round-workflow.md` § Refactor: A1 freezes typo-fix's behaviour under its existing tests.
- No mainstream reference index here; 教典's own sheets are the authority, as soft evidence where
  they have gaps.
- Deliberately not adopted: corpus / taigi-typing sentences as examples (NC, unknown or page-only
  licences); stored quoted examples in `official/` (CI invariants; `official/` must not depend on
  `entries/`); automatic accents from 詞彙比較 (redundant or reverses the middle-scope decision);
  NFC / double-space rules (CI already enforces); automatic fixes to contributors' files or Hanji.

## Word audio — 教典 recordings, synthesized for the rest (planned 2026-12-02)

Maintainer ask 2026-12-02: 「替每一個台語詞建立合成音，如果教典本身有提供音檔，則直接使用，如果沒有，則使用合成音」.

Maintainer choices (2026-12-02):

- The site is non-commercial, so non-commercial (CC BY-NC) TTS weights are acceptable.
- 「合成音」 is stated once in the site's licence statement, not on each card.
- Audio lives in Cloudflare R2 (same account as the Worker), not in git or GitHub Pages.

### Today (grounded in code)

- No audio anywhere in the repo or site.
- Readings: `official/*.jsonl` (42,290 lines with `sources`), `entries/` (18,682 files); the site
  loads `dist/search.json` and `dist/official.json` (`site/data.js:25,27`, written by
  `scripts/compile.js:158-159`).
- 教典 publishes word audio as one zip, `https://sutian.moe.edu.tw/media/senn/sutiau-mp3.zip`
  (305 MB, modified 2026-12-01): 22,298 files named `<詞目id / 1000>/<詞目id>(1).mp3`, main reading
  and 通行腔 only (教典 音檔說明: 「各種異讀、方言差異暫不提供音檔」). Licence CC BY-ND 3.0 TW, as the
  text (`official/README.md`).
- The 詞目 sheet's 羅馬字音檔檔名 column names each file (`<詞目id>(1)`, 22,298 cells = the zip's
  members). Distinct sounds recorded (first reading per 詞目): 20,895; official lines they cover:
  about 22,200 of 42,290. The rest — 又唸作 / 俗唸作 / 合音唸作 / 語音差異 / 詞彙比較 readings, the other
  sources, and nearly every community entry — need synthesis (about 40,000 distinct readings
  before dedupe).
- Card buttons (before W2): `cardActions` (`site/cards.js:72`) — 修改, 複製詞目, 分享連結, 回報. The footer links
  `official/README.md` as the official readings' licence statement (`site/index.html:158`).
- Keys: `normalizeTl` + `hash16` (`lib/entry.js:187,192`); `normalizeTl` folds spaces into hyphens.
- The Worker's Cloudflare account serves `dict-api.taigikeyboard.tw` (`worker/wrangler.jsonc`), so
  the zone can also serve an R2 bucket on a custom domain.

### Design

- **One file per reading, keyed by sound**: `audioKey = hash16(audioText(tl))` (`lib/audio.js`, with the manifest reader):
  NFC, lowercase, single spaces, no sentence-final punctuation; unlike `normalizeTl` a space stays
  apart from a hyphen (予伊 `hōo i` ≠ 雨衣 `hōo-i`). Two readings with the same spoken form share
  one file, whatever their Hanji or source. Object path `<audioKey>.mp3` in one public R2
  bucket on `audio.taigikeyboard.tw`.
- **Manifest** `audio/manifest.tsv` (git-tracked, CC0 except the facts it records): `audioKey  tl
  source  id` — source `kautian` (id = 詞目id), `taigitv` (id = word id-reading n), `kungge` (id =
  entriesBaseId) or `tts` (id = model name + version). The build reads
  it; no request to R2 at build time.
- **教典 files are uploaded unchanged** (BY-ND): same bytes, renamed only. Every 詞目 with a file gives
  the sound of its first reading, lowest 詞目id first, from the sheet alone (W1 review: an official
  line keeps one 詞目id per source, so matching through `sources` lost 14 recordings, 女 `lú`,
  關山 `Kuan-san`). Every reading whose sound no recording gives is synthesized.
- **台語新詞 and 工藝詞庫 recordings** (W5, maintainer 2026-12-04): `scripts/audio-official.js` takes
  台語新詞's per-reading `voices` (taigikeyboard/kemdict-data-pts-taigitv ff1c205; wav → mp3) and
  工藝詞庫's `audioPath` (byte for byte) for sounds 教典 does not record. Priority is
  `AUDIO_SOURCES` order: 教典 > 台語新詞 > 工藝詞庫 > tts; a recording replaces a synthesis at the same
  key (`mergeManifest(existing, source, rows)`). Readings listing alternatives get no file (one
  recording covers several readings; synthesis skips them too); readings whose publisher link 404s keep
  synthesis. The raw files are also mirrored in the two data repos (公視 wav as FLAC).
- **Synthesis** (`scripts/audio-tts.js`, runs locally): every distinct `audioText` in
  `dist/search.json` + `dist/official.json` not yet in the manifest, as Tâi-lô in citation tones
  (`scripts/tts/omnivoice_taigi.py`); readings with Hanji or symbols in the Tâi-lô are left out,
  and readings with letters outside the Tâi-lô the model learned (tone 6/9 marks, the r of
  ir/er/or finals, POJ o͘, other Latin letters; about 1,000) are held back until the maintainer has
  listened to samples (`modelCanSay`). Both show no button. New words: `.github/workflows/tts-daily.yml`
  synthesizes them every day at about 03:23 Taiwan time on a GitHub runner (CPU, 1 to 2 minutes a
  word) and pushes the manifest to `main` (maintainer 2026-12-28, replacing "by hand on the Mac, no
  schedule" of 2026-12-02). `scripts/tts/batch.sh` stays for a large import (Mac, about 12 s a word).
  Until its audio is made a word shows no button.
- **The daily run never replaces a file** (maintainer 2026-12-28): it synthesizes only a sound that the
  manifest, 教典's sheet and the bucket all lack (`pending --absent`), its publish job picks again from
  the `main` of that moment, and the upload is conditional (`scripts/tts/upload-new.sh`,
  `If-None-Match: *`, checked by R2 atomically). A key in the bucket but not in the manifest is named
  in the run's summary and left alone. `audio-community.js` still replaces a synthesis with a recording.
- **Site**: `compile.js` marks a row `audio: <manifest source>` when its key is in the manifest (`withAudio`;
  official.json's packed row gains a trailing `"kautian"` / `"tts"`, 2026-12-04; a 詞目's `main` reading adds one more `"1"`
  after it, 2026-12-03, ≈1% of official.json gzip); a speaker-icon button sits right
  after the reading's Tâi-lô (maintainer 2026-12-02; the homepage's cards too since 2026-12-04, a new
  word's row with its first reading's only; `site/word-parts.js` `audioItem`), with no UI text in any language (its
  `aria-label` is the Tâi-lô it plays). The key is hashed when the button is drawn, so a tap calls `play()` on
  `https://audio.taigikeyboard.tw/<audioKey>.mp3` inside its gesture (iOS); one shared `Audio`.
  Cards without audio show no button, and a tap never moves the others
  (`feedback_no_layout_shift`).
- **Source mark** (maintainer 2026-12-04, after a user's suggestion citing NAVER's dictionaries):
  `AUDIO_SOURCES` in `lib/audio.js` maps each manifest source to its kind, `human` or `tts`; a `tts`
  sound shows a small grey 「TTS」 beside its speaker (not 「合成」, maintainer's wording). A new
  source (e.g. community recordings) is one line there; compile refuses an unlisted source.
- **Community recordings** (W6, maintainer 2026-12-04: 「頁面可以加一個增加錄音的按鈕，讓使用者上傳，
  上傳後我自己再手動處理就好」): a reading no human recording covers (no audio, or `tts` only) shows
  a microphone right after its audio (`recordLink`, `site/cards.js`). It opens the 提供錄音 issue
  form `.github/ISSUE_TEMPLATE/recording.yml` with the word and page filled in; the contributor
  attaches the file (GitHub takes `.mp3` / `.wav`, and phone videos `.mp4` / `.mov`; not `.m4a`,
  so the form says to record a video or zip it), names an
  accent if they like, and releases it under CC BY 4.0 (maintainer pick 2026-12-04). No Worker or
  R2 change: the maintainer listens and adds accepted files by hand. Why an issue form: the batch
  CSV path already works this way, GitHub sign-in is the anti-bot gate
  (`project_discussion_auth`), and GitHub hosts the attachment.
- **Community recordings into the manifest** (W7, maintainer 2026-12-10: 「教典優先」): source
  `community` (human), ranked after 教典, 台語新詞 and 工藝詞庫 and before `tts`. The maintainer runs
  `node scripts/audio-community.js <file> --tl <reading> --by <login> --issue <n>`: it refuses a
  reading no word has and a sound a higher source gives (listed, in 教典's sheet, or staged), encodes
  mono mp3, uploads with `wrangler r2 object put`, stages it in `.audio-cache/community/mp3/` and
  lists the row once the bucket serves it (id `<login>#<issue>`, the CC BY 4.0 credit). A synthesis
  never overwrites a recording, though both share the bucket key `<audioKey>.mp3`:
  `audio-tts.js pending` skips sounds the manifest, 教典's sheet or a staged recording holds;
  `audio-tts.js manifest` neither lists nor uploads a synthesis whose sound a recording holds; and
  `batch.sh` pulls before it picks sounds, and it and `audio-community.js` each hold
  `.audio-cache/audio.lock` for their whole run, so neither starts while the other runs (a recording
  uploaded mid-upload could be overwritten).
  Edge and browser caches (`max-age=2592000`) may keep playing a replaced synthesis for up to 30 days,
  as with W5. Not yet decided: showing the credit on the card itself.
- **Licence statement**: `sources/README.md` § Word audio, the page the site footer links — 教典
  recordings (CC BY-ND 3.0 TW, unchanged), 「合成音」 for the rest with the model, its upstream terms
  and the voice's credit.
- **Model choice** by pilot (W3): `KaedeTai/gpt-sovits-tw` and `facebook/mms-tts-nan` were tried on
  100 readings that have 教典 recordings; the maintainer then picked
  `ga642381/OmniVoice-Taigi-SuiSiann` (below).

### Phases

| Phase | Type | Scope | Status |
|---|---|---|---|
| W0 | admin | this section, project memory | Done 2026-12-02 |
| W1 | `feat(scripts)` | `scripts/audio-kautian.js`: zip (gitignored cache) → manifest rows + upload list; bucket `community-dictionary-audio` on `audio.taigikeyboard.tw` (wrangler, 2026-12-02); upload with `wrangler r2 bulk put` (the wrangler login, no API token) | Done: code cc30b052, all 20,895 recordings in manifest fc52f018 |
| W2 | `feat(site)` | `audio: true` in compile (`audio: <source>` + TTS mark 2026-12-04), play button, licence statement (教典 part) | Live (a4465c49, e92a96ea); manifest lists only files the bucket serves |
| W3 | `feat(scripts)` | `scripts/audio-tts.js` pilot: both models on 100 readings; maintainer listens and picks | Done (2fd7370a); maintainer picked OmniVoice-Taigi-SuiSiann 2026-12-02 |
| W4 | `feat(data)` | full synthesis with the picked model, upload, manifest rows, licence statement (合成音 part) | In progress: licence in `sources/README.md`; synthesis running |
| W5 | `feat(scripts)` | `scripts/audio-official.js`: 台語新詞 + 工藝詞庫 recordings replace synthesis; `mergeManifest` by source rank; licence rows | Done 2026-12-04: code 41339f457, manifest 6b88bd50e (2,218 台語新詞 + 943 工藝詞庫, 56 tts replaced) |
| W6 | `feat(site)` | 提供錄音 microphone + issue form (community recordings, added by hand) | Done 2026-12-04 |
| W7 | `feat(scripts)` | `scripts/audio-community.js`: `community` source after the official recordings, before `tts`; synthesis never uploaded over a recording | Done 2026-12-10 |
| W8 | `ci` | `.github/workflows/tts-daily.yml`: daily synthesis of new words on a GitHub runner, never over an existing file; the model runs in a job without secrets, a second job uploads and pushes with an R2 token for the one bucket and a deploy key (environment `audio`) | Live 2026-12-28: the trial (10 words, 127 s each) accepted by the maintainer; first run 97b0be2e0 made 22 words (73 s each) and listed 21, one reading being edited meanwhile; R2 refused a second upload to one key (run 52232852963) |

**Picked model (maintainer 2026-12-02): `ga642381/OmniVoice-Taigi-SuiSiann`**, replacing an
earlier pick of gpt-sovits-tw voiced after 教典 recordings. Why: it holds no 教典 audio (gpt-sovits-tw
was trained mostly on 教典 例句 and was voiced after 教典 recordings, CC BY-ND), and it takes Tâi-lô in
citation tones and says the sandhi it learned from SuiSiann's recordings, where gpt-sovits-tw r4
needs a rule-based sandhi pass whose output (T7 → T3 in particular) strayed from 教典's recordings.
Terms: fine-tune CC BY-SA 4.0 on OmniVoice weights CC BY-NC 4.0 → synthesized audio is shared as
CC BY-NC-SA 4.0 with credit (`sources/README.md`). Voice: 王秀容, the clip the model ships. Runs on
the Mac (MPS) at about 12 s a word with its 8.7 s reference and 32 steps; a 3.45 s cut of the same
clip at a pause ("Kin-kì bîn-ì tiâu-tsa, gōo siânn it ê bîn-tsiòng") and 16 steps take about 3.3 s.
The maintainer chose the full reference and 32 steps (the model card's settings), run in daily
shares. Revision pinned (`034d5c0f`), so the voice stays the same across batches. Manifest id
`omnivoice-taigi-suisiann`.

### Best practices alignment

- `planning.md` § No redundant fallback: one manifest decides each reading's file; the site never
  tries a 教典 URL and falls back to synthesis.
- `code-review-rules.md` §2: keys reuse `normalizeTl` / `hash16`; POJ through the existing
  converter. §4: no audio player library — one `Audio` element.
- No mainstream reference index here; 教典's own audio notes are the authority on coverage.
- Deliberately not adopted: hotlinking sutian.moe.edu.tw (unknown URL stability, load on a
  government site); audio in git or GitHub Pages (≈ 0.6 GB); re-encoding 教典 files (BY-ND); 教典 例句 audio (outside the current slice).

## Reference dictionaries — 台華線頂對照典 and 台灣植物名彙 (planned 2026-12-02)

Maintainer ask 2026-12-02: 「評估納入 taigi-corpus 台語詞，網頁載入時間不能有明顯延遲」; after the
evaluation the maintainer took every recommendation (「照建議」): **台華線頂對照典 + 台灣植物名彙**
only (台日大辭典 and the Hanji-less dictionaries stay out), **a separate file loaded after the main
data**, **site only — not sent to TaigiKeyboard's keyboard dictionary** until the share-alike licence
is settled.

Pre-implementation review 2026-12-02: go with revisions; findings folded in below.

### Today (grounded in code)

- taigi-corpus `data/normalized/*.jsonl` keeps one headword line per row (`corpus/aggregators/chhoetaigi.py`
  `_compose_entry`: first non-empty of the headword fields), so Hanji and Tâi-lô cannot be told apart;
  it reads the same ChhoeTaigiDatabase CSVs (`~/Workspace/ChhoeTaigiDatabase`, commit b33c6a1,
  2021-08-09), which carry `KipUnicode`, `KipUnicodeOthers`, `HanLoTaibunKip` (台華) /
  `HanLoTaibunPoj` (植物名彙).
- 台華 (CC BY-SA 4.0, 鄭良偉 / 楊允言, distributed by ChhoeTaigi): 91,339 rows, one per Mandarin
  sense; 13,304 rows give one other reading in `KipUnicodeOthers` (阿母 a-bó | a-bú; no separators,
  one syllable-count mismatch); 3,669 rows (DictWordID 90004 on) have empty `KipUnicode`; 111 hold
  private-use characters (`readingIssues` control_character); 211 Tâi-lô with spaces, 1,243
  capitalised (proper nouns); 1,012 rows have no Han character in the Hanji column, 852 of them
  equal to the Tâi-lô (`ā-khú-lih`). 植物名彙 (CC BY-SA 4.0, 1928, 佐佐木舜一; digitised by 林文政、
  鄭智程、陳金花、蔣日盈): 1,722 rows, all capitalised.
- Against the site's 57,233 keys (`dist/search.json` + `dist/official.json`, 2026-12-02): **50,560
  new readings** (台華 49,714 with `KipUnicodeOthers`, 植物名彙 846). Known near-duplicates: 131
  differ from a main row only by `--` or a hyphen, 5,758 share a main row's Tâi-lô under other Hanji
  (鴨土珠 / 鴨塗珠).
- Load today: `site/data.js:32` `loadRows` waits for `search.json` (987 KB gzip) and `official.json`
  (1.8 MB gzip); seven callers (`app.js:57`, `mine-page.js:73,102`, `accent-page.js:113`,
  `submit-page.js:234,300`, `search-box.js:68`). The search box loads on the first keystroke
  (`search-box.js:66-75`; since 2026-12-03 on entering it, § Faster cold start). Node, desktop: reference parse 8 ms, index 51 ms, +1.9 ms per keystroke.
- `findExisting` (`site/logic.js:318-319`) dedupes by `row.key`, so it cannot serve key-less rows;
  `searchRows` can. In the search box `exact` is never true (`logic.js:312` needs a non-empty `tl`),
  so the exact-before-tags order (`search-box.js:54-60`) is dead today — outside this slice.
- Packed as `[hanji, tl, source, poj, tps]`: 50,560 rows ≈ **826 KB gzip**.

### Design

**Raw sources in the repo.** `sources/chhoetaigi/ChhoeTaigi_TaihoaSoanntengTuichiautian.csv`
(9.6 MB) and `ChhoeTaigi_TaioanSitbutMialui.csv` (152 KB), verbatim; `sources/README.md` (today
"Raw official sources") covers both kinds and names upstream, commit, licence, credits.

**Built, not snapshotted.** Read-only and never joined by the Worker (until one is edited, since 2026-12-31:
§ Everything shown is editable), so no `official/`-style
snapshot, no CI line checks: `scripts/reference.js` (called by `compile`; throws when a CSV is
missing) reads the two CSVs and writes `dist/reference.json`, packed rows `[hanji, tl, source, poj,
tps]` in Tâi-lô order. Per row: `KipUnicode` and, for 台華, `KipUnicodeOthers` as its own row (no
link between the two: the card shows one reading). NFC + trim; spelling kept as written (capitals,
spaces, 漢羅); Hanji equal to the Tâi-lô becomes `''` before the key is computed; a reading failing
`readingIssues` (empty Tâi-lô, private use) is dropped and counted in the build log. A reading whose
`entryKey` is already a community or official key is left out, so a key is in exactly one file;
when a contributor later adds it, the next build drops it from `reference.json`. Same key in both
sources → one row, 台華 first. The Mandarin column is not read (no Mandarin on the site).

**Loading.** `site/data.js` exports `loadReference` (own `cachedJson` + `indexRows`); it is never
chained inside `loadRows`. Only `matchesPopover`'s `load()` under `isSearch` starts it, after
`loadRows` resolves — so main results appear as fast as today, and cards, forms, 我貢獻 and the
accent page never download it. The reference group: `searchRows(referenceIndex, query, 50)` (own
cap, so the popover adds at most 50 rows), last, with no heading row (maintainer 2026-12-03: the
search menu has no group headings; until then a 其他辭典 label row); `panel.hidden` counts it. On arrival the group is
appended without redrawing the main rows, so an arrow-key pick survives; later keystrokes redraw
both. The popover floats, so the late group never moves the page ([[no-layout-shift]]). The form's
word rows (duplicate check) ignore reference rows: a word only a reference dictionary lists is still
a new community word.

**Reference page.** A reference row links to `#/ref/<hanji>/<tl>` (`parseRoute`'s `word` branch,
`logic.js:298`, extended to take `ref`), which loads `reference.json` alone and draws its `h1` at
once (`app.js:173-174`). It shows a `referenceCard` (`cards.js`, own small renderer): Hanji, Tâi-lô,
POJ / 方音符號, copy + share (split out of `cardActions`, `cards.js:72`), and a source line —
dictionary name linked to its site + "CC BY-SA 4.0" linked to the licence. No 阮遮嘛按呢講, 加一个讀音,
修改 (added 2026-12-31), 回報 or discussion. A link whose word is no longer in `reference.json` (a contributor added it;
its key now lives in the main files by construction) replaces itself with `#/word/<same parts>` — a
hand-over to the file that holds the key, not a fallback chain. The main word page never loads
`reference.json`.

**Licence (CC BY-SA 4.0 §3).** Maintainer 2026-12-02 (after launch): no licence on cards — every card names its source by a two-character short name (教典 新詞 術語 工藝 台華 植物, full name on hover), and the homepage footer's one link 「Sources and licences」 (`sources/README.md`) names every source's licence; `README.md` § Licence gains a bullet: `sources/chhoetaigi/` and the built
`reference.json` are CC BY-SA 4.0, credited as upstream words it (台華: 鄭良偉、楊允言; 植物名彙:
佐佐木舜一 + the four digitisers; ChhoeTaigi as distributor), changes made: Mandarin column dropped,
rows merged by spelling, romanisation-only Hanji blanked. Comments that say "official" only
(`site/index.html:145-149`, `lib/official.js:19`, `cards.js:114`) updated. `dictionary.csv` never
includes reference rows.

### Phases

| Phase | Type | Scope | Status |
|---|---|---|---|
| R0 | admin | this section, project memory | Done 2026-12-02 |
| R1 | `feat(build)` | `sources/chhoetaigi/` + `sources/README.md` + README licence bullet, `scripts/reference.js`, `compile` writes `dist/reference.json` (header comments `compile.js:9-12,138`), tests (dedupe against keys, Others row, Hanji = Tâi-lô blanked, issue drop, packing, missing CSV throws) | Pushed 65e1b2f2 2026-12-02 (validate, pages green) — 50,564 rows (台華 49,718, 植物名彙 846), 879 KB gzip on the wire; dropped 3,669 empty Tâi-lô + 111 private use; 130 rows keep a Han-less Hanji (POJ-style leftovers like beh / bueh: kept as written, maintainer not asked); dedupe by `pairText` (lib/entry.js, the text `entryKey` hashes) instead of hashing 106k readings; one Tâi-lô order shared with `orderRows` (`orderReference`) |
| R2 | `feat(site)` | `loadReference`, search box 其他辭典 group (own cap, append on arrival, label skipped by `options()`), `#/ref/` route + `referenceCard` + hand-over, licence on card, comments, strings nan/ja/en (labels checked against 教典); tests: `parseRoute` `#/ref/` round trip, key-less `searchRows`, label skipped, reference card has no attest / add / edit / report | Pushed 515bc484 2026-12-02 with R1 (validate, pages green; live checked after the 10-minute Pages cache: first results 2.0 s, 其他辭典 at 2.8 s, word page never fetches reference.json) — reference.json fetched only after search.json + official.json (headless Chrome); word page never fetches it; indexed in 5k-row slices (a ≈210 ms long task at 4× CPU throttle gone; keystrokes P50 ≈40 ms, max ≈150 ms while it lands); packed file not kept after indexing; review fix: keystrokes before the main data no longer append the group several times (`test/search-box.test.js`) |

R1 and R2 land in **one push** (Pages deploys `dist/` on every push; R1 alone would publish BY-SA
rows with nothing reading them yet, but keep attribution and use together). No Worker deploy.
Acceptance: Chrome DevTools 4× CPU throttle + Fast 4G — first search results no later than today;
typing stays smooth while `reference.json` arrives and is indexed.

### Best practices alignment

- `planning.md` § No redundant fallback: reference rows are a separate, labelled result set, not a
  "main found nothing → try reference" path; the `#/ref/` → `#/word/` hand-over follows the one file
  that holds the key.
- [[no-layout-shift]]: the late group appends inside a floating popover, picks kept.
- CC BY-SA 4.0 §3(a): attribution, licence link, indication of changes, on the card and in README.
- `code-review-rules.md` §2: reuses `indexRows`, `searchRows`, `entryKey`, `readingIssues`,
  `romanize`, `parseCsv`; §3: `referenceCard` instead of flags through `readingSection`; §4: no
  shards or server search until the measured cost asks for it.

Deliberately not adopted:

- **Merging into `official.json`** — +826 KB on the critical path of every search and word page.
- **Chaining `loadReference` inside `loadRows`** — seven callers would download it.
- **Linking a word's `KipUnicodeOthers` reading on its card** — needs a sixth packed field; 1,646 of
  the pairs are split across files anyway.
- **Prefix shards / Worker search** — Hanji substring search would need every character indexed
  (shards) or new infrastructure (Worker).
- **台日大辭典** (NC-SA, 1932 vocabulary), **Maryknoll / Embree / 白話基礎語句 / 甘字典** (no Hanji
  column, many sentences), **taigi-corpus prose** (texts, not words; later word-frequency evidence
  only).
- **Attesting or discussing reference words** — needs a Worker path and a keyed snapshot; not asked.

## 實齋's 腔口差 list (2026-12-03)

Maintainer ask 2026-12-03: import 實齋's accent-variant readings (TaigiKeyboard's khpoo 齒盤補充辭典,
4,202 `hanji,tl` rows, no accents, meaning or tags), copied verbatim to `sources/khpoo/khpoo.csv`.
Maintainer choices (recommended options taken): credited as the `taigikeyboard` account with
`display_name` 實齋 (the shared-account use of display names); `accents` left empty (the list does
not say which accent); 實齋 agreed to `LICENSE-DATA`.

`scripts/import-khpoo.js` (one-off, dry run by default, deleted once pushed): 4,129 new readings;
69 whose key an official reading or an entry already holds are left out (nothing to add), 4 rows
repeat. Headwords follow § Accent variants on one card — readings of one Hanji join when they align
character by syllable and differ by 教典 語音差異 or a 漳泉 correspondence — plus tone 6 ~ 7 (泉腔
陽上: 士 sǐr ~ sū; the list writes 720 tone-6 readings; 教典 writes tone 6 only for 鹿港). A new reading joins the one
existing headword it fits (528 groups, e.g. 梳 sere under 教典's se / sue; 弓 kirn kept apart from 教典's 弓 king, bow, which a 弓蕉 語音差異 would have joined), new readings fitting none
share a new headword (2,310), fitting two (20, e.g. 書 sir: 教典's su / si and tsu) get a new one.
Existing files are not changed. 646 Hanji still have readings on separate cards: 584 reach
`/accent-review` (listed as `[社群]`, but these are the maintainer's to judge, not 實齋's), 62 sit only on
official headwords besides the new one and stay as they are. 203 rows are Japanese loanwords written in kana (アルミ a-lú-mih), kept as written.
`entries/taigikeyboard/` no longer means iTaigi only: each file credits iTaigi names or a display name (since 2026-12-04: `source` `itaigi` or `khpoo`, names in `credits`; § Entry identity).
The homepage newest words leave out the `taigikeyboard` account (iTaigi and imported lists; maintainer 2026-12-03; since 2026-12-04 every file with a `source`, § Entry identity), so the list stays the 11 contributors' words instead of 100 of 實齋's; search ranking (`scripts/compile.js` community-first tier) still counts these readings as community ones.

## 建中's 輸入法詞庫增補 lists (2026-12-03)

Maintainer ask 2026-12-03: import [luke871016/Taigi-Input-method-dictionary-supplement](https://github.com/luke871016/Taigi-Input-method-dictionary-supplement)
(建中's additions to 教育部臺灣台語輸入法's 詞庫, commit ad55f29, CC BY 4.0) except
`LKK用字_寫台羅e_詞_20260114.csv`, credited to `luke871016` (建中's own account), without moving the
homepage newest words. Six lists, 3,752 `漢字,臺灣台語羅馬字` rows, no accents, meaning or tags,
copied verbatim to `sources/luke871016/`: 數字_時間_日期 2,233, 行政區 898, 一府五院 215,
內政部菜市仔名 201, 教典僻智識 112, 台_臺 93.

`scripts/import-luke871016.js` (one-off, the 實齋 import's rules, deleted once pushed): 2,717 new
readings; 766 whose key an official reading or an entry already holds are left out, 268 rows repeat.
Headwords as in § 實齋's 腔口差 list: 27 groups join an existing headword (二十 lī-tsa̍p under
jī-tsa̍p, 壯圍鄉 -hiang under 教典's -hiong), 2,107 are new, none ambiguous; 一个 it ê is kept off
tsi̍t ê's card (counting 一 it, not the same word). One typo fixed on import: 韻頭 `ūn-thâu-` →
`ūn-thâu`; one row left out, 原住民族委員會, whose reading column repeats the Hanji. Kept as written:
台北101 `Tâi-pak 101` (digits) and 北門嶼 `Pàng-sū` (two syllables for three Hanji). 81 Hanji still have readings on separate cards for `/accent-review` (衛生福利部 Uī- ‖ Uē-,
內政部 Luē- ‖ Lāi-). Existing files are not changed.

Licence (maintainer 2026-12-03): the list's own CC BY 4.0 (`sources/luke871016/LICENSE.md`), not
`LICENSE-DATA`; `README.md` § Licence names these entries as the exception, so anything built from
them (`dictionary.csv`, TaigiKeyboard) credits 建中.

Homepage newest words: the import's attestations stay out (until 2026-12-04 by account and import
day, `IMPORTED_LISTS`; since then by `source` `luke871016`, § Entry identity), so their own 9 words
from 2026-11-27 stay and the list keeps its 11 words instead of 100 of the import's.
Later fixes to these files are by hand: `scripts/fold.js` only rewrites iTaigi files.
Since 2026-12-04 these files carry `source` `luke871016`, which the licence goes by (§ Entry identity).

## 教典's main reading leads a card (2026-12-03)

Maintainer 2026-12-03: 「for 字卡，如果有一字多音的狀況，則教典主條目的通用腔放第一個，只有影響排序，不影響內容」.
The main reading is the first 羅馬字 of the 教典 詞目 sheet's cell (`ke` of `ke/kue`), chosen over the
reading 語音差異 marks 高雄混合腔 (403 headwords differ, e.g. 手錶仔 tshiú-pió-á vs tshiú-piór-á).
`import-official.js` writes `main: true` on that line (28,356 lines); `headwordGroups` (site/logic.js)
puts it first on the card, every other reading keeps `search.json`'s order. A key two 詞目 share goes
to the lower 詞目id (Import rules), so a higher 詞目 whose first reading lost its key (吳, 鐘, 郭, … 9
headwords) has no `main` line and keeps the old order. Only cards: 加一个讀音 / 腔口差 lists still use
`search.json`'s order.

## Generated examples — one written sentence for every card without one (planned 2026-12-03)

Maintainer ask 2026-12-03: 「依據 taigi-corpus、taigi-typing、真實的文章和教典、公視新詞等官方的辭典，
生成例句，需要符合語意，但不要和真實的文章一模一樣」.

Maintainer choices (2026-12-03):

- **A5 first**: 教典 例句 derived at compile (§ Audit, A5) fill the cards they fit; generated
  sentences fill only cards still without any example.
- **A contributor's own example wins**: a reading with an example in any attestation gets none
  generated.
- **In-session batches**, as the word audio: a cue runs one batch; Claude writes the sentences from
  the references, a script checks them. No API script.
- **One sentence per reading** (its most common sense).
- Storage and card label: not answered directly (asked 2026-12-03); default below = the
  recommended option (own file, small 生成 label), to confirm before G1.

### Today (grounded in code)

- Community examples live in each attestation's `examples` (`lib/entry.js`); 3 contributor files
  hold one; no iTaigi file does. Official examples: `official/examples.jsonl` per 教典 headword
  (10,779), written to `dist/examples/<hh>.json` by `scripts/compile.js:150-158` (superseded by
  § Faster cold start C2: `dist/cards/`, `site/data.js loadCard`), fetched per
  headword on the word page (`site/data.js:72-79`, `site/app.js:60-61`) and listed after the
  community's in the 例句 row of the first reading 教典 credits (`site/cards.js:16-25,171,229-237`).
- Spelling evidence: `syllablesOf`, `align`, `kautianEvidence` (`scripts/audit.js:47-132`).
- References on this machine: `~/Workspace/taigi-corpus/data/normalized/*.jsonl` (24 sources, incl.
  `moe_kautian`, `pts_taigitv`, `icorpus`), `~/Workspace/taigikeyboard/corpus/taigi-typing/`
  (`articles.js`, `exampleSentences.js`), `sources/taigitv/` (公視 新詞 + topic tags),
  `official/examples.jsonl`.

### Design

- **Store**: `generated/examples.jsonl`, one line per reading `{key, hanji, tl, example: {hanji,
  tl}, date}` sorted by key (the card row's key), never in `entries/` (contributor data) or
  `official/` (rebuilt from sources). Licence: the site's data licence (`LICENSE-DATA`), written by
  Claude from references, stated in `sources/README.md`.
- **Shown**: compile adds them to the reading's examples on the word page, after the community's
  and 教典's, with a small 生成 label; a reading that gains a contributor or 教典 example drops its
  generated one at compile (the line stays until a cleanup run).
- **`scripts/examples-gen.js`**:
  - `pending [--limit N]`: readings with no example after A5, community first (contributor files,
    then iTaigi), then 公視 新詞, 學科, 工藝, then 教典 詞目 without 例句; `EXAMPLES_FIRST=<display
    name>` as `AUDIO_FIRST`.
  - `context <key>`: the word, meaning, tags, 公視 topic tags, and up to 8 real sentences holding it
    (教典 例句, corpus, taigi-typing), so the sense is the attested one.
  - `check <file>`: rejects a sentence unless the word's Hanji is in its Hanji and its Tâi-lô is a
    whole run of tokens in its Tâi-lô; Hanji units align with syllables (`align`); every syllable is
    in the official set (`kautianEvidence`); ≤ 30 Hanji; and it shares no run of 6 syllables with any
    reference sentence (the copy guard: like real text, never the same).
  - `add <file>`: writes checked lines.
- **Skill** `.claude/skills/examples/SKILL.md`: cue 「繼續例句」 = one batch of 200 readings:
  `pending` → `context` per word → Claude writes one sentence each (Tâi-lô by 教典 rules, 本調,
  sense from the references, everyday register) → `check` → fix rejects or skip → `add` → test +
  build → commit + push.

### Phases

| Phase | Type | Scope | Status |
|---|---|---|---|
| G0 | admin | this section, project memory | Done 2026-12-03 |
| A5 | `feat(site)` | § Audit A5 (教典 例句 derived at compile); status kept there | — |
| G1 | `feat(site)` | `generated/examples.jsonl` schema + CI check, compile, 生成 label | Pending |
| G2 | `feat(scripts)` | `examples-gen.js` pending / context / check / add, skill | Pending |
| G3 | `feat(data)` | batches (「繼續例句」) | Pending |

### Best practices alignment

- `planning.md` § No redundant fallback: one example row, three ordered sources (community, 教典,
  generated); no "else" path.
- `code-review-rules.md` §2: `syllablesOf`, `align`, `kautianEvidence` reused from `audit.js`;
  `pending` mirrors `audio-tts.js pending`.
- No mainstream reference for generated dictionary examples; the copy guard follows plagiarism
  checkers' n-gram overlap idea.
- Deliberately not adopted: quoting corpus sentences (NC / unknown licences; § Audit); an API batch
  script (maintainer: in-session); several sentences per reading (maintainer: one).

## Equivalents — 華語, English, 日本語 beside the data (planned 2026-12-03)

Maintainer ask 2026-12-03: 「我希望 raw data 收對應華語、英語、日語的欄位」.

Maintainer choices (2026-12-03):

- **Layers**: the community's words and the official snapshot, in separate directories (「維持目前分開
  放」); the reference dictionaries stay as they are.
- **Sidecar files keyed by the card's headword** (i18n style), not fields in each entry file.
- **One equivalent per line** (Open Multilingual Wordnet style), each with its source.
- **Shown on the card** (「iTaigi 已經有華語資料的可以放在網站卡片」, 「一起顯示」): every card
  (word page; tag and contributor pages since 2026-12-04) lists its 華語, official first, then iTaigi's and the community's. This lifts the 2026-11-21
  "no Mandarin on the site" for the card's 華語 line.
- **BY-ND cells may be split** into one value each (「BY-ND 的格子可以拆」).
- **`meaning` stays the Taiwanese 解說**; equivalents written into it move out. (Removed 2026-12-04, § 解說 folds into 說明.)
- Default (not asked): an outside pull request may not change `equivalents/`; a submission may only
  add to it since § Equivalents from the form (2026-12-04), and take values out of one card since
  § Equivalents on the 修改 form (2026-12-31).

### Today (grounded in code)

- A card's headword is its compiled row's: the earliest attestation's (`scripts/compile.js:39`),
  replaced by the official reading's (`scripts/compile.js:89`), read by `headwordOf`
  (`site/logic.js:176`). 48 entry files carry a `headword` field that differs from their card's.
- A card's headword changes or empties through `/accent-review` joins
  (`scripts/accent-review.js:134-139`), `fold.js` (`vanishing`, `scripts/fold.js:123-132`), the
  Worker's join / split / pair edit (`worker/src/submit.js:341-342,375-376,393-410`), and re-import:
  a rank flip (`scripts/import-official.js:283-286,316`), 學科's and 工藝's positional ids (`:231`,
  `:271`). Official IDs are stable per (source, id) (`lib/official.js:97,127`).
- The pattern to follow: `official/examples.jsonl` (`lib/official.js:78,222-251`), checked through
  `scripts/check-tree.js:33,59` by both tree gates (`scripts/validate.js:157`,
  `scripts/compile.js:167-171`), written to `dist/examples/<hh>.json` (since § Faster cold start C2: `dist/cards/`)
  (`scripts/compile.js:155-160`), fetched on the word page only (`site/data.js:72-85`,
  `site/app.js:61`).
- `dictionary.csv` is community-only CC0 (`scripts/compile.js:15-16`, `README.md:10`); `toCsv`
  receives rows before official headwords apply (`scripts/compile.js:185`).
- `meaning`: 12 of 25,495 files; 2 `luke871016` files (form submissions, `4f45bb5ca`, CC0) hold
  「對應英語「complain」、對應華語「抱怨」」.
- iTaigi's export (111,592 rows, 20,309 crowdsourced) carries `華語`; the snapshot dropped it
  (`8b1bb3148`). How its rows became files: `1f993fd21:scripts/migrate-itaigi.js` (`fixText`,
  `recoveredRows`), `1868b36de:scripts/migrate-accent-variants.js` (`/` split, `HAND`, `KEEP`), then
  `docs/accent-variants/fixes.tsv`, `docs/audit/fixes.tsv`. At most 8 values per card, ≤ 33 chars.
- Official Mandarin: 教典 詞彙比較 `華語詞目` (`concept`, `scripts/import-official.js:143-148`;
  9,243 rows on their own 詞目's line, 880 by key with no owner, 2,148 dropped; 20 odd concepts:
  4 `（第N筆）`, 11 other notes, 5 、-lists); 新詞 `zh` (176 words with 、); 工藝
  `chineseCharacters` (27 cells ；/、); 學科 `學科術語` (17 cells with 、 or / that are not lists).
  No source carries English or Japanese.

### Design

- **Headword** = the card's, official IDs included — never an entry file's field.
- **Community** `equivalents/<lang>/<hh>.jsonl` (`zh`, `en`, `ja`), one line per equivalent:
  `{"headword","value","source"}`; `source` = `itaigi.tw` or the GitHub login at write time (credit
  only, never permission). Value: one line, cleaned, ≤ `EQUIVALENT_LIMIT` (50). Sorted by headword
  in code-unit order, a card's values in the order given (issue 87, 2026-12-29; before: by value);
  (headword, value) once per file. `LICENSE-DATA` (iTaigi's CC0).
- **Official** `official/equivalents.jsonl`, written by `import-official.js`, one line per upstream
  word: `{"headword","source","id","values"}`, sorted by headword, `SOURCE_ORDER`, id (code-unit order);
  (headword, source, id) unique; the headword must be some line's. A value attaches to the headword
  of the line holding the candidate's key; a 詞彙比較 concept only when its row's one 詞目 is that
  line's. Cells: 新詞, 工藝, 詞彙比較 split on 、 ；; 學科 kept whole; 詞彙比較 `（第N筆）` stripped,
  other notes kept; every 工藝 synonym takes its cell's whole list.
- **Checks**: `checkEquivalents(root)` (form, limits, sort, shard; one JSONL loop shared with
  `examples.jsonl`) from both tree gates; `validate.js` outside mode refuses `equivalents/`.
- **Compile**: `dictionary.csv` gains `zh,en,ja` (community only, newline-joined, looked up through a
  key → card headword map; the CSV's own `headword` column keeps the entry's, so 48 rows differed until § Entry identity S2, 2026-12-04);
  each card's `{ zh, en, ja }` (official first, each value once) on its first row in search.json /
  official.json (E6; E5's `dist/equivalents/<hh>.json` removed). A community line whose headword no card holds is an **orphan**:
  skipped, logged as `::warning::` (never an error).
- **Tools keep lines with their card** (E2): `planJoin` and `planFolds` return `{from, to}` headword
  pairs; one shared function moves every language's lines, the target's same value wins, shards are
  re-sorted, an emptied shard is deleted; a headword folding into two cards keeps its lines, printed.

### Phases

| Phase | Type | Scope | Status |
|---|---|---|---|
| E0 | admin | this section, project memory | Done 2026-12-03 |
| E1 | `feat(data)` | `equivalents/` format, `checkEquivalents` in both gates, outside-mode refusal, CSV columns + orphan log; 2 `luke871016` meanings moved; `README.md`, roadmap § Fields `meaning` | Done 2026-12-03, db80e85f6 |
| E2 | `feat(scripts)` | accent-review / fold move lines; skill + `docs/accent-variants/README.md` text | Done 2026-12-03, db80e85f6 |
| E3 | `feat(data)` | iTaigi 華語 (one-off script replaying `fixText`, `recoveredRows`, `HAND`/`KEEP`, both fixes.tsv; unmatched listed, exact count asserted; script deleted after) | Done 2026-12-03, db80e85f6 |
| E4 | `feat(data)` | `official/equivalents.jsonl`; `official/README.md`, `import-official.js:251-252`, roadmap § 詞彙比較 / iTaigi text | Done 2026-12-03, db80e85f6 |
| E5 | `feat(site)` | `dist/equivalents/`, word page card's 華語 line (ja / en: same values, labels in the UI language) | Done 2026-12-03, db80e85f6 |
| E6 | `feat(site)` | 華語 search (§ Search by Mandarin): equivalents in the row files, `dist/equivalents/` removed, search box 華語 group | Done 2026-12-03, fb20624bf |
| E7 | `feat(site)` | English / 日本語 searched too (case-free); search menu group headings (華語, 其他辭典) removed | Done 2026-12-03, d25e925ec |
| E8 | `feat(submit)` | § Equivalents from the form | Done 2026-12-04, dbf201358 |
| E9 | `feat(submit)` | § Equivalents on the 修改 form | Done 2026-12-31 |

### Equivalents from the form (E8, 2026-12-04)

Maintainer ask 2026-12-04: 「提交表單，需要提供欄位輸入對應華語、日語、英語」. Choices (2026-12-04):
the 新詞 form only; one field per language, several values split on 、; CI lets a submission add
lines only, credited to its author, on the headwords of entries the same commit writes.

- **Form** (`site/form.js` `equivalentGroup`, `site/submit-page.js`): a 對應 ê 華語、英語、日語
  group after 解說, on the 新詞 form only (修改 since 2026-12-31, below;
  阮遮嘛按呢講 and 腔口差 have none). The fields ride the sign-in draft.
- **Shared checks** (`lib/equivalents.js`): `splitEquivalents` (、 , ; ；, cleaned, each once;
  a full-width ， stays in its sentence since 2026-12-29),
  `prepareEquivalents` (`{ zh?, en?, ja? }` lists → cleaned values + issues on `zh` / `en` / `ja`:
  ≤ `MAX_FORM_EQUIVALENTS` (10) values, each ≤ `EQUIVALENT_LIMIT`), used by the site and the Worker;
  `equivalentLines.add` (`lib/card-lines.js`) merges into a shard (the shard's own line wins), and is
  shared with `scripts/equivalents.js`.
- **Worker** (`submitNew`): the body's `equivalents` go on every word's card headword (its new ID,
  or the joined reading's), source = the login; one more Blobs call reads the shards from the base
  branch, and the shard texts join the submission's one commit. The pull request body lists the
  values; its file marker stays entry files only, so `refuseInReview` never blocks on a shard.
- **CI** (`scripts/validate.js`; since 2026-12-31 the 修改 form also takes values out, below): per submission commit (`commitCardLineErrors`), a shard is
  added or modified, never cut, reordered or deleted, and each new line names the commit author; over the whole
  pull request (`headCardLineErrors`, base..head), each added line sits on the headword of an entry
  file the pull request leaves written at its head, so a later split cannot strand it.
- **A pair already given** (2026-12-29): a word whose pair someone already submitted, sent without
  `join`, keeps its own new headword while its card takes the earliest attestation's
  (`scripts/compile.js` `groupEntries`). Compile puts its equivalents and origin on that card
  (`onTheirCards`); lines whose files sit on several cards stay orphans, logged.
- **Official pairs** (maintainer 2026-12-29): a new word whose pair an official dictionary has takes
  the official headword in its file and its equivalents (`officialHeadwords` in
  `worker/src/submit.js`; it outranks a joined headword, as compile does). 燒 sio and 邀 io,
  submitted before this, were moved by hand. An edit that changes a word into an official pair still
  keeps its headword.
- **Merge conflicts**: two open submissions writing the same shard conflict on merge (about 1 in 256
  per pair per language; `equivalents/en` holds 2 shards and `equivalents/ja` none, so two first
  values in one new shard always add/add-conflict). CI refuses merge commits on a submission branch,
  so the fix is a rebase of the later branch onto main.
- **Deploy**: the Worker first (`npm --prefix worker run deploy`; it accepts bodies without
  `equivalents`), then push the site: a site live before the Worker sends `equivalents` that the old
  Worker drops silently. The order change of 2026-12-29 went the other way, main first: the old CI
  refuses a shard whose values are not sorted.

### Equivalents on the 修改 form (E9, 2026-12-31)

A user reported that the 修改 form had nothing to correct the 華語 with; maintainer 2026-12-31: 「三欄會當加、
改、刣，官方的值袂當改；「解說」維持關掉」.

- **Form**: the same three fields, filled with the community's values of the entry's card. The card's
  official 華語 are listed above the field, not to be changed (`officialZh` in the card files, how many
  lead the merged list); a community value an official source gives too is left out of the field, as
  taking it out changes nothing on the page. A reason is asked for from the start when someone
  else gave a value, and needed only when one is taken out.
- **Values keep their order**: a changed value is one taken out and one added at the card's end. New
  values anywhere else would let two pull requests adding the same one merge without a conflict and
  leave it twice, which fails the check on main.
- **Worker**: signed-in `GET /equivalents?path=&reading=` gives the values with their sources, from the
  editor's open submission when it touched the entry; `/submit` takes `equivalents: { added, removed }`
  with the same `reading`. An entry not merged yet has them on its own headword, where
  the 新詞 form put them; for a merged one the card is the official headword of the pair, else that of `reading`
  (`joinTarget`; its key must be the entry's, or an edit of one's own entry could write on another card). A value the card no longer has, or already has, is no change. Not together
  with a join or a split. An edit of the equivalents alone is an edit: another editor joins
  `editors`, and the file list names the entry.
- **Review** (D8, D11): taking out a line whose `source` is not the editor's login needs a reason and
  waits. The login only ever adds that wait: one's own lines go by the card's contributor ids as every edit does, and
  correcting an unmerged new word waits too when it takes out a merged line.
- **CI**: a submission commit may take lines out of one card; the lines left keep their order. In a
  pull request that adds words an equivalent still sits on an entry it writes; in any other, on any
  reading's headword.
- **`maintained.json`**: a value taken out by a form edit's commit is not the maintainer's correction
  (`scripts/edits.js` `correctedEquivalents`).
- **Limits**: a card with official readings alone has
  no 修改 page. A second attestation's own values, kept on its own headword, show on the card but not in
  the fields (one card, 摃坩仔 kòng-khann-á). Two open edits of one card through different readings may conflict on merge.
- **Deploy**: the Worker first; the new form needs `GET /equivalents`.

### Search by Mandarin (E6, maintainer 2026-12-03: 「評估可以搜尋華語」, auto mode)

Measured 2026-12-03 (production gzip: search.json 1,358 KB + official.json 1,927 KB; local Node):

| Layout | Added gzip | Requests |
|---|---|---|
| **In the row files** (chosen): a card's equivalents on its first row | +202 KB (+6.6%) | 0 |
| A separate `{headword: [value]}` index | +470 KB (the 16-hex IDs are over half) | +1 |

Built (same build with and without the new fields, gzip -9): search.json +153 KB, official.json +60 KB
(+213 KB). A Tâi-lô query also meets Latin 華語 values (LED, a小調) and, since E7, English ones (any
substring), listed under the words.

Zh index build 3–7 ms, a query 0.25–0.5 ms over 26,371 cards (the Taiwanese search: 3–6 ms).

- **Compile**: one merge (official first, then community, each value once, per language) gives each
  card `{ zh, en, ja }`; the card's first row (search.json rows, then official.json's) carries the
  non-empty lists as `equivalents` `{ zh?, en?, ja? }` (search.json row field; official.json's packed
  tail one `"value\nvalue"` cell per language after `main`, cut like the other optional slots).
  `dist/equivalents/`, `equivalentsFile`, `loadEquivalents` and the `kind` field go (the site never
  read `kind`; the word page loses its second per-headword fetch).
- **Word page**: the card's equivalents come from its rows (the one carrying them), first reading,
  after 解說; since 2026-12-04 on every card page (tag, contributor), not the word page only (maintainer
  report: contributor page showed no 華語).
- **Search box** (`isSearch` only, any query): under the words and tags, above the reference words,
  the cards whose 華語, then English, then 日本語 (E7, maintainer 2026-12-03: 「如果英語、日語也有
  data也可以搜尋」) equals, starts with, then holds the query, case-free, in row order, skipping
  cards listed above; each line the card's leading reading (`headwordGroups`, 教典's main first)
  and the matching values (「喙 tshuì 嘴巴」); at most 50 per language. No heading rows (maintainer
  2026-12-03: 「搜尋選單不需要「華語」、「其他辭典」等標題分類」): the values after a reading say why
  it is listed.

### Best practices alignment

- One row per (concept, word) in a per-language file keyed by concept ID: Open Multilingual
  Wordnet's `wn-data-<lang>.tab`; locale sidecars: gettext `.po`, CLDR.
- `code-review-rules.md` §2: the `examples.jsonl` layout and check loop; the cards' values ride the
  rows the site already loads (E6), so no fetch path of their own.
- `code-review-rules.md` §5: every path that empties a headword moves its lines (E2) or is logged.
- `planning.md` § No redundant fallback: official and community values merge once, at compile.
- Deliberately not adopted: `zh/en/ja` fields in every entry file; one line per headword with a
  list (PR conflicts, no per-value source); one mixed file with a `kind` field (the importer would
  rewrite shared files, CI would judge per line); per-sense equivalents (`meaning` has no senses);
  the reference dictionaries' Mandarin (maintainer: not this round).

## Latency monitoring (2026-12-03)

Maintainer 2026-12-03: 「我希望CI能夠測量網站latency」, 「檢查載入頁面速度、搜尋框搜尋速度等等」,
on GitHub's free minutes (public repository: GitHub-hosted runners are free). One round.

- **Live latency** (`scripts/latency.js`, `.github/workflows/latency.yml`): headless Chromium
  (Playwright, installed in the job only; the site keeps no dependencies) against the live site,
  daily at 11:17 Taiwan time and after each successful `pages` deploy. Each run is a fresh context
  (cache off) under one fixed throttle: 9 Mbps down, 1.5 Mbps up, 150 ms RTT, CPU ×4 (fixed numbers,
  not a DevTools preset). Measured, median of 5 runs: homepage first byte and word of the day shown;
  揣詞 cold until 「嘴巴」 lists 喙; a word page cold until its card shows; per keystroke (食, tsia̍h,
  嘴巴, father, a) the input handler's time and the time to the frame after the redraw, once every
  word (reference dictionaries included) is in; the
  transfer size of home / search / official / reference.json. Output: the job summary, one JSON
  line a run on the `latency-data` branch (written by a second job, the only one holding a write
  token), `::warning::` over `BUDGET_MS` (never a failure: shared machines vary run to run).
- **Size budget** (`scripts/size-budget.js`, `validate.yml` on every pull request and push): the
  built `dist/` data files' gzip -9 size against `BUDGET_KB` (≈1.2× the 2026-12-03 build for the three
  big files); over budget fails the check, and a raise lands on `main` first. Run from the base revision, so a pull request cannot raise its own budget.
- First measurement (2026-12-03, one local run, Apple silicon, throttled as above): first byte
  519 ms, homepage 1,354 ms, 揣詞 cold 5,473 ms, word page cold 5,216 ms, keystrokes 34–67 ms;
  search.json 1,474 KB, official.json 1,941 KB, reference.json 855 KB transferred.

| Phase | Type | Scope | Status |
|---|---|---|---|
| L1 | `feat(ci)` | `scripts/latency.js`, `latency.yml`, `scripts/size-budget.js`, `validate.yml` step | Done 2026-12-03, eee9061e9 (first CI run after the deploy: first byte 176 ms, homepage 683 ms, 揣詞 cold 5,511 ms, word page 5,470 ms, keystroke frames 67–150 ms; `BUDGET_MS` set from it) |
| L2 | `feat(ci)` | Discord #ci-alerts: `ALERT_MS` (home 2 s, 揣詞 8 s, word 4 s, keystroke 300 ms) over in two runs in a row, or a failed run; `latency.yml` `alert` job, `latency.js --sustained` | Done 2026-12-03 (maintainer: 「連續兩次超標才送」; needs secret DISCORD_CI_ALERTS_WEBHOOK) |

### Best practices alignment

- Lab measurement under a fixed throttle for trends, budgets on bytes for gates: web.dev
  performance budgets (resource-size budgets are stable, timing in shared CI is noisy).
- `code-review-rules.md` §9: the maintainer asked for numbers, so signposts and medians are in scope;
  timings warn, only sizes fail.
- Deliberately not adopted: Lighthouse CI (its page-load scores miss the search flow); real-user
  monitoring (a third-party beacon on the page; maintainer's call, not this round); a GitHub Pages
  site for charts (the JSON lines suffice until a trend is wanted).

## Faster cold start (2026-12-03)

Maintainer 2026-12-03: 「依據你的建議」 — after § Latency monitoring's first CI run (揣詞 and a word page
cold ≈5.5 s), do (1) start the word files earlier, then (2) a word page loads only its own card.
Measured cold (throttled as § Latency monitoring, local gzip server): HTML + 28 modules ≈0.9 s, the
two word files 3.3 MB gzip ≈3.4 s (bandwidth-bound), parse + index + draw ≈0.5 s.

- **C1 — earlier start.** `index.html`'s inline script preloads `search.json` + `official.json` on
  the routes whose page draws from every word as it renders (揣詞, a word, tag or contributor page,
  貢獻者, 阮遮嘛按呢講 / 加一个讀音; 我貢獻 and 修改 only when signed in, so not preloaded);
  `test/site.test.js` checks the list against `parseRoute`. 揣詞 starts `loadRows` as it renders;
  the homepage search box starts it on focus. Measured: the files start at 0.18 s instead of 1.1 s,
  done 0.06–0.16 s sooner (the link is the limit, not the start); for a reader who types a few
  seconds after landing, the words are already loading.
- **C2 — a word page loads its card only.** `dist/cards/<kk>.json` by row-key prefix (`lib/entry.js
  cardsFile`, all 256 written so any key finds its file), `{ key: { rows, examples? } }` from
  `scripts/compile.js writeCards`: `rows` the key's headword's rows plus the rows lending it readings
  (`official.otherAccents`), in load order and in their search.json / official.json form,
  `examples` the headword's 教典 例句 (own or quoted) as `dist/examples/` held them. `site/data.js
  loadCard` hashes (Hanji, Tâi-lô) with `entryKey`, fetches that file once, unpacks and indexes the
  rows as `loadRows` does; the word page runs `wordsSpelled` + `headwordGroups` on them unchanged (since 2026-12-29
  `unpackCard` groups them)
  (checked against every row: 9,179 sampled keys and all 24 lenders give the same groups, examples
  identical). `dist/examples/`, `examplesFile`, `loadExamples`, `writeExamples` removed; the word
  page is no longer preloaded. `make preview-mock` rewrites the card files with its fake rows;
  pages.yml refuses them in `dist/cards/`. Size (2026-12-03): 28 KB gzip on average, 34 KB the
  largest (`size-budget.js` `cards/*.json` 42), 7.3 MB in all. Trade-off: 修改 / 阮遮嘛按呢講 /
  加一个讀音 from a cold word page now load every word on their own page. First CI run after the
  deploy (f09a53643): word page 5,207 → 780 ms, 揣詞 5,226 → 5,147 ms (C1's run: 5,511 → 5,226);
  `BUDGET_MS` re-based on it.

| Phase | Type | Scope | Status |
|---|---|---|---|
| C1 | `perf(site)` | route preload in `index.html`, 揣詞 `loadRows` on render, search box loads on focus, route test | Done 2026-12-03 |
| C2 | `perf(site)` | `dist/cards/`, `loadCard`, word page from it | Done 2026-12-03 |

## Entry identity — `source` and `credits` (2026-12-04)

Maintainer 2026-12-04: 「itaigi一定要自己一個欄位嗎？標示 sources 不就好了?」, 「iTaigi是一次性匯入,
之後都不會有新資料了」, then 「ok, fix it, goal: 欄位優雅整潔」 (option `source` + `credits`, and the
48 stale headwords found in the same review).

### Today (grounded in code)

Three imports, each marked a different way, none by a field that says "imported":

| Import | Files | Marked by | Read at |
|---|---|---|---|
| iTaigi (2026-11-28) | 18,637 under `taigikeyboard/` | non-empty `itaigi_contributors` | `lib/entry.js:325` `fromItaigi`; `scripts/validate.js:105,113` |
| 實齋's 腔口差 list (2026-12-03) | 4,129 under `taigikeyboard/` | `display_name` 實齋 + the account | `scripts/home.js:22` `IMPORT_ACCOUNT_ID` |
| 建中's lists (2026-12-03) | 2,717 of the 2,726 under `luke871016/` | account + `submitted` day | `scripts/home.js:25` `IMPORTED_LISTS`; `README.md` § Licence |

Two fields credit names instead of the login: `display_name` (one name; only 實齋's files use it)
and `itaigi_contributors` (several). `lib/entry.js:326` `credit` picks between them. Both imports
are closed: no new iTaigi, 實齋 or 建中 list rows will arrive.

48 `taigikeyboard/` files share their key with an official reading but keep a headword of their own
(41 their own key, from before § Headwords); `scripts/compile.js:91` gives the row the official
headword, so the cards are right and the files are not.

### Design

```json
{
  "hanji": "八", "tl": "pueh", "headword": "0a15ee4ada350df8",
  "accents": [], "place": "", "tags": [], "examples": [], "note": "",
  "provenance": "",
  "source": "",
  "contributor": "octocat", "contributor_id": 583231, "credits": [],
  "submitted": "2026-11-20", "editors": []
}
```

- **`source`**: the import a file came from, `""` for a word given on the site. Closed list
  `SOURCES = ['', 'itaigi', 'khpoo', 'luke871016']` in `lib/entry.js`: short ids like the official
  sources' `kautian`; `khpoo` and `luke871016` are also their `sources/<name>/` directories (iTaigi
  came from itaigi.tw's export and has none). Never changes after the file is written (Worker keeps
  it, `validate.js` refuses a change).
- **`credits`**: the names a card credits instead of `contributor`, `[]` for words given on the site. Replaces
  `display_name` and `itaigi_contributors`: distinct one-line names ≤ 50 characters
  (`CREDIT_LIMIT`, not a `LIMITS` key: `LIMITS` lists the text fields). `source: "itaigi"` needs
  at least one name, so `credit()` never falls back to the project account for an iTaigi word.
- **New submissions** carry `source: ""` and `credits: []` (Worker writes them; `validate.js`
  refuses anything else: stricter than before, when a new entry could carry a display name;
  the owner can still add credits in a later commit, so it is consistency with the Worker, not a
  guard). A changed pair is matched to its old file by contributor id and `source`.
- **Order**: `place` moves beside `accents` (it is 其他's text); identity reads source → who →
  credited names → when → editors. The CSV's column order does not change.
- **Readers**: `fromItaigi` keeps its name, now `source === 'itaigi'` (the iTaigi link, the 貢獻者
  page's iTaigi section, search tier, audit, accent-review, fold, retag); `credit` = `credits` when
  non-empty, else `[contributor]`; `scripts/home.js` leaves out every attestation with a `source`
  (drops `IMPORT_ACCOUNT_ID`, `IMPORTED_LISTS`); home picture `id` null when `credits` is
  non-empty; `scripts/audio-tts.js` `AUDIO_FIRST` matches a credited name.
- **Behaviour kept**: on today's data every card, search order, homepage list, contributor page,
  home picture and the CSV are the same (pre-impl review mapped all 25,495 attestations: no
  difference in `credit`, `fromItaigi`, the homepage's imported set or the picture id).
- **Behaviour changed (labelled)**: (a) the contributor of iTaigi files (the `taigikeyboard`
  organisation, which no one signs in as) may change their `credits`, as any contributor may their
  display name today; (b) `AUDIO_FIRST` can also name an iTaigi name; (c) the homepage rule is "no
  imported list", no longer "not the project account": a word the project account gives on the site
  would show. (d) A tab opened before the deploy reads new `search.json` / card files with the old
  `fromItaigi` and shows the load-error line until reloaded (accepted: a reload cures it).

Migration `scripts/migrate-source.js` (one-off, rerunnable, committed with S1 for review, deleted with S2): every entry
file → new field set; `source` from today's markers (non-empty `itaigi_contributors`; account
241070258 with display name 實齋; account 8628439 on 2026-12-03), asserting 18,637 / 4,129 / 2,717
and none overlapping; `credits` = `itaigi_contributors` or `[display_name]` or `[]`.

S2: the 48 files take their official reading's headword. No card changes (`compile.js:91` already
shows them under it); `dictionary.csv`'s `headword` column changes for these 48 rows (it is written
from the file, `compile.js:271`), so § Equivalents' "48 rows differ" note goes. 石磨仔 tsio̍h-bō-á
(iTaigi's slang for a lesbian, joined with tsio̍h-buâ-á in `1868b36de`) has shown on 教典's 石磨仔
card since the 工藝 import; S2 writes that split into the file and tsio̍h-buâ-á keeps
`fb777e8b8afa1771` and its 華語 女同性戀. The drift can come back: an official import touches
`official/` only and the override is silent, so S2 is a one-off that may need repeating.

### Phases

| Phase | Type | Scope | Status |
|---|---|---|---|
| S1 | `refactor(schema)` | `lib/entry.js` fields, `SOURCES`, `checkCredits`, `fromItaigi`, `credit`; `worker/src/submit.js`, `site/logic.js` `formToRaw`, `scripts/{validate,home,fold,audio-tts,import-batch,mock-worker}.js`; tests (incl. `test/tags.test.js`); migration run over `entries/`; comments; `README.md`, `sources/README.md`, roadmap § Data model | Done 2026-12-04 |
| S2 | `fix(data)` | 48 headwords → official; `scripts/migrate-source.js` deleted | Done 2026-12-04 |

Deploy: `gh pr list` empty just before the push; push, then `npm --prefix worker run deploy` at
once; list again and close any old-schema pull request opened in between. Rebuild `dist/` before
any `/audit`, `/accent-review`, fold or audio batch (a stale `dist/` reads every row as non-iTaigi).

### Best practices alignment

- `rules/code-review-rules.md` §2 (one marker per fact instead of three), §5 (callers listed above).
- `rules/planning.md` § No redundant fallback: `credit` reads one list instead of choosing between two.
- Deliberately not adopted: credits in a sidecar keyed by entry key (a spelling edit changes the key
  and would drop the names; inside the file the Worker carries them); dropping iTaigi's names
  (removes the 貢獻者 page's iTaigi section and card bylines); `source` on equivalents' shape
  (`itaigi.tw` / login stays, it names a writer, not an import).

## Tags for untagged imports (2026-12-04)

Maintainer 2026-12-04: fill the imported files that had no tags (4,269: 實齋 4,129, iTaigi 129, 建中
11; the 2 site words are their contributors'). 1,535 filled: 644 inherit their card's tags (official
reading on the same key, else the card's official readings — homographs already sit on separate
cards — else tagged sibling entries; two passes), 908 classified by Claude from Hanji, Tâi-lô and
華語, strict (unsure → empty), then reviewed: 17 reverted to empty (tags taken from another card's
reading), 18 retagged to agree with their card. Elements: 礦物 only for resource metals (鋁 鋅 鎢 汞
鈾 鉑 鉻 鋰, as 教典's 資源礦物), other element characters 科學. 2,734 stay untagged, mostly rare
single characters and 泉腔 variants. Side effect: the word-of-the-day pool (`scripts/home.js`, tagged
words) grows, so most daily slots change.

## 華語 equivalents that were not 華語 (2026-12-04)

Maintainer 2026-12-04 (「apply」): `equivalents/zh/` lines from iTaigi whose value is not 華語, as
listed in `docs/equivalents/zh-cleanup.tsv` (action, shard, line at the time, value, word): 26
deleted (iTaigi contributor names from a shifted export column, 注音, Tâi-lô), 281 moved to
`equivalents/en/` (Pokémon's English names, English words), 39 kept (brands and acronyms Mandarin
writes as is: 7-11, LED, YouTube, Google, Python …; 匿名 on 隱名 / 藏名 / 覕名). Left for a separate
round: 22 of the deleted lines sit on iTaigi cards whose own columns are shifted (`hanji` holds the
華語, `tl` the Taiwanese Hanji, e.g. 反芻 / 翻石).

## 解說 folds into 說明 (2026-12-04)

Maintainer 2026-12-04: 「我覺得解說欄位有點不必要」, then 「ok」 to folding it into 說明 (`note`).
Since § Equivalents a card has its own 華語 / English / 日本語 lines and 例句 carry usage, so the
one free-text field left is 說明; 10 of 25,495 files hold a `meaning`, all with an empty `note`.

### Today (grounded in code)

`meaning` is read at: `lib/entry.js:29,77,377` (limit 100, field, check); `worker/src/submit.js:19`
`ENTRY_FIELDS`; `site/submit-page.js:191,204` (form field), `site/form.js:438`, `site/logic.js:411`
`formToRaw`; `site/cards.js:192` (解說 line); `site/home.js:25,47` (今仔日 ê 詞 sense, newest-words
line) fed by `scripts/home.js:53-91` (community slot every 7th day = a community word with a
meaning); `scripts/compile.js:22,128` (CSV column); `scripts/import-batch.js:20,75`,
`site/batch-template.csv`, `.github/ISSUE_TEMPLATE/batch.yml:13` (大批提交 columns);
`scripts/accent-review.js:100,104` (「…」 in review lines); `scripts/fold.js:16` `MUST_BE_EMPTY`;
`scripts/mock-worker.js`; `site/strings.js` `field.meaning`. TaigiKeyboard does not read
`dictionary.csv` yet (no source for it in its `dictionary/`), so the CSV column can go.

### Design

- `meaning` leaves the schema (`FIELDS`, `LIMITS`, checks), the Worker's `ENTRY_FIELDS`, the form,
  `formToRaw`, the card, the CSV, the 大批提交 columns (an old CSV with `meaning` fails loudly:
  unknown column), `field.meaning` strings, mock words (their text moves to `note`).
- Maintainer 2026-12-04, during the work: 「說明是給reviewer看的，保留，只是網站不需要顯示」 — the
  note stays in the data and the CSV but no card or homepage shows it; then 「說明欄位都隱藏，如果真的有
  需要我以後再打開」 — no form shows the 說明 field either (新詞, 阮遮嘛按呢講, 腔口差), an edit keeps the
  stored note (Worker), and `form.attestedAdvice` asks for a different accent or example instead of a
  note; and 今仔日 ê 詞
  picks from every word alike (「所有詞隨機挑選」: no community days, `COMMUNITY_EVERY` goes), the
  same eligibility (all Hanji, ≤ 6 characters, a site tag). The newest words keep their row height
  and lose the meaning line. On a card the 華語 / English / 日本語 lines follow the accents.
- accent-review lines show a community contributor's note's first line in 「…」 instead of the meaning; fold keeps
  refusing a file with a note (`MUST_BE_EMPTY` loses `meaning`).
- Migration (one-off script, committed and deleted in the same push): every entry file loses
  `meaning`; the 8 meaningful ones move into the empty `note` (鵝卵石 ×5's 表面金滑…, 蛤玖仔,
  ha̋i-hàu, 出來 tshuaih); 落缽's 邋遢 becomes a 華語 equivalent of its card (`a479504c9cb0fd44`,
  source `madmaxieee`); 講一聲's 講一聲 (the word itself) is dropped.
- Behaviour changed (labelled): no 解說 field or line; no 說明 line on cards (the 8 moved
  explanations are kept in the files for reviewers, no longer on the site); CSV loses its
  `meaning` column (no reader counts columns yet); the word-of-the-day pool reshuffles.
- Deploy: `gh pr list` empty; push, wait for Pages, then `npm --prefix worker run deploy`, then
  list again. Between push and Worker deploy, the old Worker writes `meaning: ""` and its pull
  request fails CI loudly (unknown field), nothing lost. A tab opened before the deploy and not
  reloaded sends 解說 (dropped) and its 說明 (stored, or `""` on an edit, visible in the pull request).
- Batch CSV keeps its `note` column: the maintainer reads batch issues, so a note there still reaches
  the reviewer; it is the only way in while the forms hide the field. `field.note` stays in
  `site/strings.js` for error labels and for turning the field back on.

### Phases

| Phase | Type | Scope | Status |
|---|---|---|---|
| M1 | `refactor(schema)` | everything above, tests, migration (`scripts/migrate-meaning.js`, deleted after), `README.md`, roadmap § Data model; Worker deploy | Done 2026-12-04 |

### Best practices alignment

- `rules/code-review-rules.md` §2 (one free-text field instead of two overlapping), §5 (callers
  above). Deliberately not adopted: keeping `meaning` in the schema but hidden from the form (a
  field nobody can fill stays a dead column); showing 華語 equivalents in its place on the homepage
  (a separate design choice, not asked).

## 師大台文 Pokémon names (2026-12-04)

Maintainer 2026-12-04: the 269 iTaigi entries credited 師大台文 looked like Pokémon names; check their
華語 / English, retag the Pokémon ones `Pokémon` and add 日本語 from real data, never made up.

- Check: every entry's iTaigi English equivalent is a species name in PokeAPI
  (`data/v2/csv/pokemon_species_names.csv` at commit `5787c890a4`, 2026-12-03; language 9 `en`):
  269 of 269, after folding the apostrophe (iTaigi `Farfetch'd`, PokeAPI `Farfetch’d`). 217 華語
  match PokeAPI's `zh-hant` name; the other 52 are the older Taiwanese translations of the same
  species (艾比郎 = 快拳郎 Hitmonchan, 乘龍 = 拉普拉斯 Lapras), the English settling it.
- 日本語: PokeAPI's `ja` name of that species (language 11; identical to `ja-hrkt` for all 269), one
  `equivalents/ja` line per card (268 cards: 三尾牛's two readings share one), source
  `taigikeyboard`. Ledger with the species ID per line, by headword: `docs/equivalents/pokemon-ja.tsv`.
- Tags: `Pokémon`, a contributor tag (valid in the tag script: Latin letters with a tone mark), not
  a site tag. 21 cards keep the tags of a real Taiwanese sense beside it: nine whose 華語 also names
  one (著猴 中邪, 幼齒, 牛屎龜 獨角仙, 皮皮, 爛糊糊, 蠓仔水 防蚊液, 滾蛟龍, 歹物仔 鬼, 睏大豬 睡懶覺) and
  twelve real words, most with an official reading on the card (狡怪, 加鵻, 菜鳥仔, 火雞母, 鼓吹花,
  拳頭師, 飯匙銃, 大眾爺, 龜山島, 掠交替, 石敢當, 有應公). The other 248 lose their earlier tags (動物,
  植物…, which described the Pokémon) and, without a site tag, leave the 今仔日 ê 詞 pool.
  Official tags on a card are untouched.
- Site group (maintainer 2026-12-04, later that day): `Pokémon` joined `site/tags.js` as a group of
  its own, last, so the homepage index lists it; no entry changed. Its reading is its name, which
  `tagReading` leaves off the tag page and the search box rather than repeat.
- Latin-letter tags, case (maintainer 2026-12-04: 「英文標籤大小寫使用根據最佳實踐」): a tag
  keeps the word's own spelling — a proper noun as its owner writes it (`Pokémon`, not `pokemon`),
  any other word in lower case, as a Tâi-lô tag already is. Lower-casing everything (Stack Overflow,
  GitHub topics) suits technical keywords but would misspell a name shown to readers; Mastodon's
  hashtags match without regard to case and keep the written form for display. Tags here are compared
  exactly, so `pokemon` would be a second tag; `Pokémon` is the only Latin tag today (2026-12-04),
  so nothing merges them. If a case variant turns up, the fix is the Mastodon one: one identity per
  case-folded tag (not accent-folded: Tâi-lô tone marks tell words apart), shown in its most-used
  spelling.

## Search engines — a plain page per word (2026-12-29)

Every page of the app is a hash route, and search engines drop the fragment, so the whole dictionary
was one address to them. `scripts/word-pages.js` (run by `scripts/build-site.js`) writes plain HTML
beside the app, from `dist/cards/`:

- `word/…`: a page per card (§ Word page addresses). Search engines are given only those with an
  equivalent or an example (36,177 of 52,952): a word and its reading alone is thin content, so the
  rest say `noindex` and are in no list or sitemap.
- `tags/<tag>.html`, the site's tags, 300 words a page: a group holds its children's words, as in the
  app.
- `words/<syllable>.html`, by toneless first syllable: every word has one, about 17% have no tag. The
  homepage footer's "All words" is the way in for a crawler.
- `sitemap.xml` lists them all (37,318 addresses), split under an index past the 50,000 one file may
  hold.

Same look and functions as the app (maintainer 2026-12-29): the site bar is cut from `site/index.html`
by the build, and the cards are drawn by `site/cards.js` itself over a small stand-in for the DOM
(`scripts/static-dom.js`), an icon button leaving an empty box of its size. Once the text is in,
`site/plain/plain.js` adds the sidebar (`dist/shell.html`) and loads `site/app.js`, whose `renderPlain`
puts the live card and the discussion in the text's place, at the same places on screen. If a script or the
data fails to load, the text stays. `<base>` puts every relative address at the site root, so each link
goes to the app. Signing in to comment comes back through the word's old hash link: the Worker only
returns to hash routes. A crawler (by its user agent) is left with the text: rendering 35,000 pages
with their discussions would use up the Worker's shared limit on discussion reads.

Decisions (maintainer 2026-12-29): one page a word rather than only grouped pages, since people search
for a single word; tag pages beside them. No author pages: they reach 19% of the words, and most authors
have fewer than five.

Capacity: 339 MB of files with a page for every card (219 MB before); the first deployment, 36,700
files, took 46 s. GitHub Pages allows 1 GB a site and 10 minutes a deployment
(<https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits>).

Deliberately not adopted: moving the app's other pages to path routes (GitHub Pages has no rewrites); a second set of card templates for the build (it would
drift from the app's).

## Word page addresses (2026-12-29)

Maintainer: a word's address was a long percent-encoded string of Hanji
(`#/word/h%C3%B3o-suh%E7%AE%A1/h%C3%B2o-s%C3%B9-k%C3%B3ng`); use a conventional, search-friendly one.
Now `word/hoo-suh-kong-71049a20`, one address for readers and search engines both:

- **Form** (`site/logic.js` `wordPath`): toneless Tâi-lô, a-z and hyphens, at most 60 characters, then
  the first 8 characters of a reading's key. The key is needed: 13,584 of 52,952 cards share their
  toneless Tâi-lô with another, 8,628 even with tones.
- **Which reading** (`pageReading`): the one that founded the headword, else the official one leading the
  card, so a reading added later leaves the address as it was.
- **A page per card**, as the app's was: words sharing a spelling (香 hiunn, 香 phang) no longer share one.
  The app's links go to these files, so opening a word is a page load, not a redraw.
- **Old links**: `#/word/<hanji>/<tl>` goes on to the page (`renderWordLink`). `404.html` finds a page whose
  Tâi-lô part changed by its key, and the first addresses, `word/<hanji>.html` (live for some hours on
  2026-12-29), by the word (`renderMissing`). A corrected spelling makes a new key, so its old address
  finds nothing, as its hash link did.
- **Not covered**: tag pages (`#/tag/…`, `tags/<tag>.html`), contributors' and the reference dictionaries'
  words (`#/ref/…`) keep their addresses.

## Etymology — where a loanword came from (2026-12-29)

A user's report: some loanwords say nothing of their origin, so nobody knows where they came from.
Maintainer choices (2026-12-29): all three steps below; the cards with no origin are left to
contributors through the form, which offers the languages as a list (no origins researched or
generated by the maintainer's tools).

Before: 741 cards tagged 外來語, none with an origin. After, 493 cards show one: 264 from 教典 (173 of
them tagged 外來語), 229 loanwords written in kana. 339 tagged cards still have none.

1. **教典's** (`official/etymologies.jsonl`): the 義項 解說 that say 借自 / 源自 a language
   (`originsIn`, `scripts/import-official.js`). A 解說 naming a language its list lacks gives none.
2. **Kana** (`cardEtymologies`, `scripts/compile.js`): a 外來語 card whose Hanji holds kana (おもちゃ, 食パン)
   shows that spelling as its Japanese origin, unless a Japanese one is given. Worked out at build
   time, never stored.
3. **The community's** (`etymologies/<hh>.jsonl`, `lib/etymologies.js`): one line per origin, keyed by
   the card's headword as `equivalents/` is, through the shared `lib/card-lines.js`. Given on the 新詞
   form (optional), or by 加詞源 (`#/etymology/<key>`, `POST /etymology`) on a card already there. A card
   may hold several (日語 バター, 英語 butter).

- **Card**: 詞源 after the equivalents, on every card page; the origins ride on the card's first row
  (`etymology`, as `equivalents` do). 加詞源 shows on cards tagged 外來語 only; an untagged loanword gets
  the tag through 修改 first.
- **CI**: a submission only adds lines, credited to its author, each on a headword some reading has at
  the pull request's head (in one that adds words an equivalent must be on an entry it writes; 加詞源 writes none).
- **`dictionary.csv`** gains a last column `etymology`, the community's only.
- A join or a fold moves a card's origins with its equivalents (`moveCardLines`).
- **One at a time**: two open pull requests adding to one shard conflict on merge, so an origin is refused
  (`in_review`) while another open submission adds to the same shard; the shard is in the file marker.
- **Not covered**: a mixed Taiwanese spelling (ワイア索) counts as Japanese in step 2; 我貢獻 ê 詞 lists entry files, so an open 加詞源 pull request is not in it. Correcting
  or removing an origin is the maintainer's, by hand (回報問題 reports one).
- **Deploy**: the Worker first (`npm --prefix worker run deploy`), then push the site: a site live before
  the Worker gets a 404 from `/etymology`, and the old Worker drops a new word's origin silently. Between
  the two, the old CI refuses a pull request with an origin, so push right after.

## Synonyms and antonyms (2026-12-29)

教典's 近義 and 反義 on the word page, links to each word's own page. Maintainer choice (2026-12-29):
教典's only, no form field: a typed word has to be matched to the right card, and each pair reviewed.

- **Data**: six 教典 sheets (義項 or 詞目 on either side) → `official/relations.jsonl`, by 詞目id. 8,520
  cards have some; pairs with a 詞目 that has no card (mostly 近反義詞不單列詞目者, no Tâi-lô) are left out.
- **Limit**: a card does not tell its word's 義項 apart, so a word with several meanings lists the 近義 of
  all of them together.
- **Built into the word page's card files only** (`cardRelations`, `scripts/compile.js`): the homepage
  and the search files do not grow. The largest card file goes from 35 to 37 KB of its 42 KB budget.

## 教典 definitions (2027-01-02)

A word like 莿桐 (教典 8917: no example, no 華語) showed its reading and tags alone, though 教典 explains it.
Maintainer 2027-01-02: 「匯入 22,980 條解說，只在詞頁顯示；投稿和修改表單不變」. This lifts the 2026-12-02 choice to
leave 義項 解說 out; § 解說 folds into 說明 (the community's field) stands.

- **Data**: the 義項 sheet's 詞性 and 解說, as written → `official/definitions.jsonl`, by 詞目: 17,615
  headwords, 22,980 解說, and 318 more of 詞目 spelled and read as another whose card it is (閣 koh
  又、再、還 under 閣 koh 樓房; 27 of 主詞目, 291 of 附錄), listed after that one's, the same text once: 17,739 cards in all. 10,750 詞目 with a card have none in
  教典 itself (單字不成詞者, 臺華共同詞, 近反義詞不單列詞目者).
- **Shown** on the word page, on the reading 教典 credits (beside its source, as 例句), ahead of 華語;
  numbered when there are several. Nobody can edit them: no form holds them.
- **In the word page's card files only** (`cardDefinitions`, `scripts/compile.js`), as 近義 / 反義: the homepage
  and the search files do not grow, and 解說 are not searched. The largest card file goes from 39 to 45 KB;
  its budget from 42 to 54 KB.
- **Search engines**: unchanged. Which pages they are given (an equivalent or an example, `isListed`) and
  the pages' descriptions do not count 解說.

## Edit history (2026-12-30)

Maintainer 2026-12-30: show an entry's edits on its word page; then, the same day, every change must have
a record with its time, drawn as a tree like git's log. A closed 編輯記錄 under the card lists them,
newest first: date and time (Taiwan), who, what changed (old and new), and the day each
entry came in (an entry records no time). A card nothing was changed on has none.

- **Source: git, at build time.** `scripts/edits.js` compares every entry file before and after each
  commit that changed it. No new data file, no schema change; the Pages checkout already has the full
  history (`scripts/home.js`). It takes some seconds of the build.
- **Who.** A form edit is an `edit …` commit authored with the editor's noreply address: it shows that
  login. Any other commit can only come from someone with write access (`scripts/validate.js`
  `pullRequestMode`) and shows 維護者, never the commit's author name, which may be a person's real one.
- **What counts.** Hanji, Tâi-lô, accents, tags, examples, provenance; a headword change and a change of
  the hidden `note` are named without their content. A field the schema gained, lost or renamed is no
  change of the word.
- **The card's equivalents and origins** too (maintainer 2026-12-31: 「台語詞卡的資料改動，編輯記錄都要有」):
  `readCardEdits` compares each shard's values by headword before and after each commit, whoever's submission
  (`add …`, `edit …`, `etymology of …`) or the maintainer's. A submission that changed the entry as well is one
  change; one of the card alone names no reading. Left out: the commit that first filled `equivalents/`
  (2026-12-03, the data gaining a field) and the values a card's first word came with, which are part of
  收入辭典; on a card others' words or an official reading were on, they are a change. A new order of the
  same values is none.
- **Not in it**: the official dictionaries' data (`official/`, the weekly import) and audio.
- **Respelled words.** A file is named by its word's key, so a respelling removes one file and adds
  another; they are paired by contributor, date given, and the likest word and reading, and the history goes
  along (to both files of a split "a/b"). A duplicate folded into another entry loses its history.
- **Not the reason** asked for an edit of someone else's entry (D11): it is for the reviewer (maintainer
  2026-12-30), so it stays in the pull request, out of the commit, the entry and the site.
- **Where it is stored.** In the word's page as text, and in `dist/edits/`, 256 files by key prefix,
  which the app fetches only for a page whose text has an 編輯記錄: `dist/cards/` had no room (39 of 42 KB).
  `dist/maintained.json` lists the contributors' entries whose text the maintainer changed, for the Worker (D8).
- A commit whose file cannot be read is skipped with a warning, never an error.
- Deliberately not adopted: a history file per entry (one more file and check for each edit, for what
  git already holds), and a link to GitHub's file history (it breaks at a respelling).

## Editing official readings (2026-12-31)

Maintainer 2026-12-31: 「教育部辭典、台語新詞辭典等匯入的辭典，與其他提交詞一樣可以編輯」. This replaces the
read-only rule of § Official base words for the four sources of `official/` (教典, 台語新詞, 學科術語,
工藝詞庫). The reference dictionaries (台華, 植物名彙) have no headwords of their own; they became editable the same day,
§ Everything shown is editable below.

### Today (grounded in code)

| Piece | Today |
|---|---|
| Card | `site/cards.js:192` the 修改 button edits an attestation; an official-only reading has none |
| Worker | `worker/src/submit.js` `submitEdit` → `entryLocation`: entry files only |
| CI | `scripts/validate.js` `validatePullRequest`: a submission may not touch `official/` |
| Import | `scripts/import-official.js` `main` deletes and rewrites every `official/*.jsonl` |
| Size | `official/examples.jsonl` 2.6 MB, `equivalents.jsonl` 0.9 MB: too large for a Worker to read and rewrite per edit |

### Design

**The import stays as imported; an edit is a correction beside it.** `corrections/<headword>.json`, one
file per card, applied when the site is built, so a new import never undoes an edit, and deleting the
file restores the source's text:

```json
{
  "headword": "247463b1c4b29b1b",
  "readings": { "53a5ceeea77f3771": { "hanji": "", "tl": "", "accents": [], "place": "", "tags": [], "editors": [{ "login": "", "id": 1 }] } },
  "examples": { "removed": [], "added": [] },
  "removedZh": []
}
```

- `readings` is keyed by the reading's key **in `official/`**, whatever it is respelled to, and holds the
  whole reading after the edit. An edit always writes the reading it was made from, crediting its editor.
- `examples` and `removedZh` belong to the card, as differences: the official files stay unread, and a
  reviewer sees what changed. A changed example is one removed and one added. A new 華語 goes to
  `equivalents/`, as from every other form, credited to the editor.
- **Compile**: `applyCorrections` (`lib/corrections.js`) runs on what `checkOfficial` returns; everything after
  it reads the corrected readings, examples and 華語, except that other cards quote imported examples only. A corrected reading no one attests is stored in
  `search.json` as an object (`official.importedKey` its key in `official/` when respelled, `official.editors`,
  `official.place`); `official.json` keeps its packed form, so an older open page still reads it.
- **Site**: 修改 on an official-only reading opens `#/edit-official/<key>`: the 修改 form with the words, the
  equivalents (official 華語 in the field), examples, accents, tags and the reason; no 詞目 or 這个講法. On a
  reading that is both official and attested the button edits the attestation as before, and that page
  links to the official one. The byline adds 修改：login before the source.
- **Worker**: `/submit` with `path: "official/<key>"`; `GET /official-edit?path=` gives the reading, the
  card's differences and the community's equivalents from the editor's open submission, else main. Always
  with a reason, always merged by the maintainer (D8, D11: someone else's words). A spelling another
  official reading has is refused. The file list names the correction, so one is in review at a time.
- **CI**: a submission commit may add or change one correction, of one reading, its editors the old list
  plus the author; whole-tree checks: canonical form, keys that are that headword's official readings, the
  spelling of a changed Tâi-lô. A correction that does not apply (an import dropped the reading, or its new
  spelling is another official reading's) is left out with a warning, so merged data always builds; it is
  an error only in the pull request that writes it.
- **Respelled readings** keep their key in `official/` as identity: page address, joins, discussion and edits
  go by it (`officialKey`). The build publishes `respelled.json`, from which the Worker knows which card a
  spelling is on now.
- **Limits**: an edit adds at most 5 examples, whatever the card has (up to 26); a reading imported with 6
  tags (11 of them) keeps them.
- **編輯記錄**: read from git over `corrections/`, the first change against the official reading.

Known limits: respelling a reading that also carries another 詞目's accents (`otherAccents`, 36)
takes them off that other card; the pull request body says so. An official reading cannot change its 詞目.

### Best practices alignment

`code-review-rules.md` §5 (every consumer of official readings goes through one function), `planning.md`
§ No redundant fallback (one direction: import → corrections → site). Local overrides kept apart from vendored data
follow the patch queues of Debian (`debian/patches`), which re-apply over each new upstream import.

Deliberately not adopted: **editing `official/` in place** (the importer rewrites it; the card-level files are
too large for the Worker), **copying an edited reading into `entries/`** (it needs a contributor, and
the project account already holds that key for many iTaigi words).

Deploy: the Worker first, then the site.

Reviewed before the code 2026-12-31 (go with changes): the respelled index, a review bypass (one's own entry
respelled onto a corrected spelling), a build that a later import could stop, examples past the form's limit
and the page address of a respelled word came from that review.

### Everything shown is editable (maintainer 2026-12-31: 「都可以開放修改」)

The three things the first slice left closed: the reference dictionaries' words (台華線頂對照典, 台灣植物名彙),
official examples over 300 characters, and readings a card borrows from another 詞目.

- **Reference words** use the same `corrections/` file. Such a word has no headword of its own, so its
  headword is its key: `corrections/<key>.json` with that one key in `readings`. Its form is
  `#/edit-official/<key>`, linked from its `#/ref/` page.
  - *Build*: `scripts/reference.js` turns each corrected one into an official reading `{ key, hanji, tl,
    headword: key, sources: [{ source, id: '' }], accents: [], tags: [] }`, added to the imported readings before
    `applyCorrections`; everything after treats it as one. So an edited word leaves `reference.json` for
    `search.json` and has a word page, card, history and joins. One not edited stays as it was: a row of
    `reference.json`, no page of its own, nothing more to load.
  - *Worker*: it cannot read the 9.6 MB CSV, so the build writes `dist/reference/<hh>.json`, `{ key: [hanji, tl,
    source] }`, for the words `reference.json` has and the corrected ones. `readReading` looks there when the shard in
    `official/` has no such key. CI checks the correction against the CSV itself.
  - `respelled.json` lists every edited reference word, respelled or not, so a new word of that spelling joins
    its card.
  - Contributors' words come first. As an official reading an edited reference word would outrank the headword
    of an entry of its spelling, old or new, and take that entry off its card, so an edit of a word they gave
    on another card is not applied (`applyEdits`): a warning in the build, an error in the pull request that
    writes it. The form refuses such a respelling before that.
  - Until it is edited a reference word takes nothing but an edit: joins, origins and comments answer
    `not_found`, since it has no card to hold them.
- **Long examples**: an official card's added examples take the import's limit (1000 characters), so a long one
  can be corrected. The check is one function in `lib/corrections.js`, used by the form and the Worker.
- **Borrowed readings** link to the form of the reading that lends them; the edit is on that 詞目's card,
  and its form says so. The borrowing word's own accents for it (`otherAccents`, 36 readings) are not part of the edit.

Reviewed before the code 2026-12-31 (go with changes): the old spelling returning to the reference words, an
import that gains the word later, CI and the history needing the same reading list (`applyEdits`), and the form
for a word with no card came from that review. The review of the code found the entry taken off its card, and
the joins to a word without one.
