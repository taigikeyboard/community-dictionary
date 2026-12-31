import { execFileSync } from 'node:child_process';
import { ANONYMOUS, foldSearch, headwordOf } from '../site/logic.js';
import { EQUIVALENT_LANGS } from '../lib/equivalents.js';
import { correctionHeadword, CORRECTIONS_DIR, emptyCorrection } from '../lib/corrections.js';
import { ACCENT_OTHER, credit, NOREPLY_RE, PROVENANCES, splitPlaces, taiwanTime } from '../lib/entry.js';

// The word page's 編輯記錄 (roadmap § Edit history): every change to an entry, and to its card's
// equivalents and origins, read from git at build time. The Worker names a form edit's commit `edit <word>`, one entry file each (none when only its
// card's equivalents changed), and those carry the
// editor's login; every other commit is shown as the maintainer's (only someone with write
// access can make one, scripts/validate.js pullRequestMode), without the commit's author name.

const PROJECT_LOGIN = 'taigikeyboard';
const EDIT_RE = /^edit /;
// the login behind a form edit's commit, null for any other commit
const formEditor = (email, subject) => (EDIT_RE.test(subject) && NOREPLY_RE.exec(email)?.[2]) || null;
// the login behind any form submission's: new words, an edit or an origin
const FORM_RE = /^(?:add|edit|etymology of) /;
const formAuthor = (email, subject) => (FORM_RE.test(subject) && NOREPLY_RE.exec(email)?.[2]) || null;
// what a card holds beyond its entries, in the order its change is told
const CARD_FIELDS = [...EQUIVALENT_LANGS, 'etymology'];
const ENTRY_RE = /^entries\/(.+)\.json$/;

// what an entry holds in `field`, as a list of texts; undefined where its schema had no such field
const listOf = {
  hanji: (entry) => [entry.hanji],
  tl: (entry) => [entry.tl],
  accents: (entry) => entry.accents?.flatMap((accent) => (accent === ACCENT_OTHER && entry.place ? splitPlaces(entry.place) : accent)),
  tags: (entry) => entry.tags,
  examples: (entry) => entry.examples?.map(({ hanji, tl }) => [hanji, tl].filter(Boolean).join(' ')),
  // a value the site has no words for is left out
  provenance: (entry) => entry.provenance === undefined ? undefined : [entry.provenance].filter((value) => PROVENANCES.includes(value)),
};
// fields whose change is named without its texts: a headword's ID says nothing to a reader, and the
// site hides the note
const UNSHOWN = ['headword', 'note'];

// What a change to an entry did, as the page shows it: [field, removed, added] per field, two lists of
// texts. A field only one side has came or went with the schema, which is no edit of the word.
export function entryChanges(before, after) {
  const changes = [];
  for (const [field, list] of Object.entries(listOf)) {
    const [old, now] = [before, after].map((entry) => list(entry)?.filter((text) => typeof text === 'string' && text !== ''));
    if (!old || !now) continue;
    const removed = old.filter((text) => !now.includes(text));
    const added = now.filter((text) => !old.includes(text));
    if (removed.length + added.length > 0) changes.push([field, removed, added]);
  }
  for (const field of UNSHOWN) {
    if (before[field] !== undefined && after[field] !== undefined && before[field] !== after[field]) changes.push([field, [], []]);
  }
  return changes;
}

// The texts of the git blobs `ids`, id → text, in one git process.
function objectTexts(git, ids) {
  const out = ids.length === 0 ? Buffer.alloc(0) : git(['cat-file', '--batch'], { input: `${ids.join('\n')}\n` });
  const texts = new Map();
  for (let at = 0; at < out.length; ) {
    const end = out.indexOf(10, at);
    const [id, , size] = out.toString('utf8', at, end).split(' ');
    if (size === undefined) throw new Error(`edits: git has no object ${id}`);
    texts.set(id, out.toString('utf8', end + 1, end + 1 + Number(size)));
    at = end + 1 + Number(size) + 1;
  }
  return texts;
}

// The commits touching `paths`, oldest first: { id, time, login, steps }, `login` as `loginOf(email,
// subject)` tells, `steps` the files `fileOf(path)` knows, as { status: A, M or D, before, after, file }.
function commitsTouching(git, paths, loginOf, fileOf) {
  // a commit's line starts with its id, a file's with ":<mode> <mode> <old id> <new id> <status>"
  const log = git(['log', '--no-renames', '--topo-order', '--reverse', '--raw', '--no-abbrev', '--format=%H%x09%at%x09%ae%x09%s', '--', ...paths]).toString('utf8');
  const commits = [];
  for (const line of log.split('\n')) {
    if (line === '') continue;
    const [first, ...rest] = line.split('\t');
    if (first[0] !== ':') {
      const [time, email, subject = ''] = rest;
      commits.push({ id: first, time: Number(time), login: loginOf(email, subject), steps: [] });
      continue;
    }
    const [, , before, after, status] = first.split(' ');
    const file = fileOf(rest[0]);
    if (file) commits.at(-1).steps.push({ status, before, after, file });
  }
  return commits;
}
const entryCommits = (git) => commitsTouching(git, ['entries'], formEditor, (path) => ENTRY_RE.exec(path)?.[1]);

// A file's name is its word's key, so a respelled word is one file removed and another added. Which
// removed entry each added one was: of the same contributor's, given the same day, the likest (LIKENESS;
// "a/b" split into two files was both of them), on a tie one no other took; on a form edit, which
// changes one entry, the only one. A new entry was none. → [removed, added] pairs.
// The same word first, then its reading, exact or but for tones, spaces and hyphens: a card's readings
// share a headword, so that says the least of which one it was.
const LIKENESS = { word: 16, tl: 8, toneless: 4, hanji: 2, headword: 1 };
function formsOf({ hanji, tl, headword }) {
  const parts = (text) => text.split('/').map((part) => part.trim()).filter(Boolean);
  return {
    word: [...parts(hanji), ...(headword ? [headword] : [])],
    tl: parts(tl),
    toneless: parts(tl).map((part) => foldSearch(part).replaceAll('-', '')),
    hanji: parts(hanji),
    headword: headword ? [headword] : [],
  };
}
function renames(removed, added, isForm) {
  const identity = ({ entry }) => `${entry.contributor_id} ${entry.submitted}`;
  if (isForm && removed.length === 1 && added.length === 1) return identity(removed[0]) === identity(added[0]) ? [[removed[0], added[0]]] : [];
  const namesOf = (step) => Object.entries(formsOf(step.entry)).flatMap(([kind, texts]) => [...new Set(texts)].map((text) => ({ kind, name: `${identity(step)} ${kind} ${text}` })));
  const byName = new Map();
  for (const step of removed) for (const { name } of namesOf(step)) byName.set(name, [...(byName.get(name) ?? []), step]);
  const taken = new Set();
  const matches = added.map((step) => {
    const kinds = new Map();
    for (const { kind, name } of namesOf(step)) for (const was of byName.get(name) ?? []) kinds.set(was, (kinds.get(was) ?? new Set()).add(kind));
    const scores = [...kinds].map(([was, shared]) => ({ was, score: [...shared].reduce((sum, kind) => sum + LIKENESS[kind], 0) }));
    return { step, scores, best: Math.max(0, ...scores.map(({ score }) => score)) };
  });
  // the surest first, so that what they take is known when a tie comes
  return matches.filter(({ best }) => best > 0).sort((a, b) => b.best - a.best).map(({ step, scores, best }) => {
    const likest = scores.filter(({ score }) => score === best).map(({ was }) => was);
    const was = likest.find((each) => !taken.has(each)) ?? likest[0];
    taken.add(was);
    return [was, step];
  });
}

const parseEntry = (text) => {
  try {
    const entry = JSON.parse(text);
    return typeof entry?.hanji === 'string' && typeof entry.tl === 'string' ? entry : null;
  } catch {
    return null;
  }
};

// Every change to each entry file there is now, 'login/key' → [{ time, login, word: [hanji, tl],
// changes }], oldest first, `login` null for the maintainer's; a word keeps its changes when it
// is respelled. An entry no longer there (a duplicate folded into another) has none, having no page.
export const readEdits = (root) => readHistory(root).edits;

// The same as `edits`, with `born`: the commit each entry file's word came in with, 'login/key' →
// { id, time }, kept when it is respelled.
export function readHistory(root) {
  const git = (args, options = {}) => execFileSync('git', args, { cwd: root, maxBuffer: 1 << 29, stdio: ['pipe', 'pipe', 'pipe'], ...options });
  const commits = entryCommits(git);
  const needed = commits.flatMap(({ steps }) => {
    const isMixed = steps.some(({ status }) => status === 'A') && steps.some(({ status }) => status === 'D');
    return steps.flatMap(({ status, before, after }) => (status === 'M' ? [before, after] : isMixed ? [status === 'A' ? after : before] : []));
  });
  const texts = objectTexts(git, [...new Set(needed)]);
  // most files are both one change's after and the next one's before
  const entries = new Map([...texts].map(([id, text]) => [id, parseEntry(text)]));
  const byFile = new Map();
  const born = new Map();
  // a respelled word's old file → its new ones
  const movedTo = new Map();
  for (const { id, time, login, steps } of commits) {
    const changed = [];
    const read = (blob) => entries.get(blob);
    const step = (status, blob) => steps.filter((each) => each.status === status).map((each) => ({ ...each, entry: read(each[blob]) }));
    for (const each of steps) if (each.status === 'M') changed.push({ was: each.file, file: each.file, before: read(each.before), after: read(each.after) });
    const removed = step('D', 'before');
    for (const each of steps) if (each.status === 'A') born.set(each.file, { id, time });
    // (a commit that only adds or only removes has none read: nothing to pair)
    const isReadable = ({ entry }) => Boolean(entry);
    for (const [was, now] of renames(removed.filter(isReadable), step('A', 'after').filter(isReadable), login !== null)) {
      changed.push({ was: was.file, file: now.file, before: was.entry, after: now.entry });
      born.set(now.file, born.get(was.file) ?? { id, time });
      movedTo.set(was.file, [...(movedTo.get(was.file) ?? []), now.file]);
    }
    const earlier = new Map(changed.map(({ was }) => [was, byFile.get(was) ?? []]));
    for (const { file } of removed) byFile.delete(file);
    for (const { was, file, before, after } of changed) {
      // merged history cannot be repaired, so a file that cannot be read never stops the build
      let changes = null;
      try {
        changes = entryChanges(before, after);
      } catch {
        console.log(`::warning::edits: commit ${id} left ${file} unreadable; 編輯記錄 skips that change`);
      }
      const edit = changes?.length > 0 ? [{ time, login, word: [after.hanji, after.tl], changes }] : [];
      if (earlier.get(was).length + edit.length > 0) byFile.set(file, [...earlier.get(was), ...edit]);
    }
  }
  // an edit whose branch ran beside a respelling on main is under the old name: on to the new one
  const files = new Set(git(['ls-tree', '-r', '-z', '--name-only', 'HEAD', 'entries']).toString('utf8').split('\0').map((path) => ENTRY_RE.exec(path)?.[1]));
  for (const [file, edits] of [...byFile]) {
    if (files.has(file)) continue;
    byFile.delete(file);
    const seen = new Set([file]);
    for (const old of seen) for (const next of movedTo.get(old) ?? []) seen.add(next);
    for (const next of seen) if (files.has(next)) byFile.set(next, [...new Set([...(byFile.get(next) ?? []), ...edits])].sort((a, b) => a.time - b.time));
  }
  return { edits: byFile, born };
}

const SHARD_RE = /^(?:equivalents\/([a-z]+)|(etymologies))\/[0-9a-f]{2}\.jsonl$/;

// Every change to what a card holds beyond its entry files, its equivalents (equivalents/) and origins
// (etymologies/): headword → [{ id, time, login, changes }], oldest first; `id` the commit,
// `login` whose form submission it was, else null, `changes` as entryChanges gives them. The commit that first filled equivalents/ is left out: the data gained a field,
// no card was changed.
export function readCardEdits(root) {
  const git = (args, options = {}) => execFileSync('git', args, { cwd: root, maxBuffer: 1 << 29, stdio: ['pipe', 'pipe', 'pipe'], ...options });
  const fieldOf = (path) => {
    const shard = SHARD_RE.exec(path);
    return shard && (shard[1] ?? 'etymology');
  };
  const commits = commitsTouching(git, ['equivalents', 'etymologies'], formAuthor, fieldOf);
  const setup = commits.find(({ steps }) => steps.some(({ file }) => file !== 'etymology'));
  if (setup) setup.steps = setup.steps.filter(({ file }) => file === 'etymology');
  const texts = objectTexts(git, [...new Set(commits.flatMap(({ steps }) => steps.flatMap(({ status, before, after }) => [...(status === 'A' ? [] : [before]), ...(status === 'D' ? [] : [after])])))]);
  // merged history cannot be repaired, so a line that cannot be read never stops the build
  const read = (line) => {
    try {
      const { headword, value, lang, word } = JSON.parse(line);
      return [{ headword, text: value ?? `${lang} ${word}` }];
    } catch {
      console.log(`::warning::edits: an unreadable equivalents or etymologies line in history is skipped: ${line.slice(0, 80)}`);
      return [];
    }
  };
  // most shards are both one change's after and the next one's before
  const parsed = new Map([...texts].map(([id, text]) => [id, Map.groupBy(text.split('\n').filter(Boolean).flatMap(read), ({ headword }) => headword)]));
  const byHeadword = new Map();
  for (const { id, time, login, steps } of commits) {
    const changed = new Map();
    for (const { before, after, file: field } of steps.sort((a, b) => CARD_FIELDS.indexOf(a.file) - CARD_FIELDS.indexOf(b.file))) {
      const [old, now] = [before, after].map((id) => parsed.get(id) ?? new Map());
      for (const headword of new Set([...old.keys(), ...now.keys()])) {
        const [had, has] = [old, now].map((lines) => (lines.get(headword) ?? []).map(({ text }) => text));
        const [removed, added] = [had.filter((text) => !has.includes(text)), has.filter((text) => !had.includes(text))];
        if (removed.length + added.length > 0) changed.set(headword, [...(changed.get(headword) ?? []), [field, removed, added]]);
      }
    }
    for (const [headword, changes] of changed) byHeadword.set(headword, [...(byHeadword.get(headword) ?? []), { id, time, login, changes }]);
  }
  return byHeadword;
}

// The headwords whose equivalents the maintainer corrected: a commit that came through no form took out a
// value the card had (`cardChanges`, readCardEdits).
export const correctedEquivalents = (cardChanges) =>
  new Set([...cardChanges].filter(([, list]) => list.some(({ login, changes }) => login === null && changes.some(([field, removed]) => field !== 'etymology' && removed.length > 0))).map(([headword]) => headword));

// The contributors' entries whose text the maintainer changed, 'login/key' sorted (maintainer
// 2026-12-30: the words, their readings, examples and equivalents; not tags, accents or the like): by
// `edits` (readEdits), or `corrected` (correctedEquivalents) names the card of their row (`rows`,
// dist/search.json). The project account's are left out: an edit of one waits for everyone else anyway
// (D8).
const TEXT_FIELDS = ['hanji', 'tl', 'examples'];
export function maintainedEntries(edits, rows, corrected) {
  const changed = [...edits].filter(([, list]) => list.some(({ login, changes }) => login === null && changes.some(([field]) => TEXT_FIELDS.includes(field)))).map(([file]) => file);
  const onCorrected = rows.filter((row) => corrected.has(row.headword ?? row.key)).flatMap((row) => row.attestations.map((a) => `${a.contributor}/${row.key}`));
  return [...new Set([...changed, ...onCorrected])].filter((file) => !file.startsWith(`${PROJECT_LOGIN}/`)).sort();
}

// Whether a change to a card (readCardEdits) came with the card's first words: values given on the form with
// a new word are part of its coming in, on a card others had before they are a change.
function isFirst({ id, time }, group, born) {
  if (group.some((row) => row.official)) return false;
  const words = group.flatMap((row) => row.attestations.map((a) => born.get(`${a.contributor}/${row.key}`)));
  return words.some((word) => word?.id === id) && words.every((word) => word?.time >= time);
}

// A card's 編輯記錄, newest first: each change to the entries its readings (`group`) attest, as { date,
// login, word, changes }, `date` with its time; each change to its equivalents and origins (`ofCards`:
// `changes`, readCardEdits by the card's headword, `born`, readHistory's, and `corrections`, readCorrectionEdits'), in the entry's change when one
// submission made both, else alike but with an empty `word`, being of no one reading; and each entry coming in, { date, names, word,
// changes: [] }, `date` the day alone (all an entry records), `names` whom it credits. A card nothing
// was ever changed on has none.
export function cardEdits(group, edits, { changes: cardChanges = new Map(), born = new Map(), corrections = new Map() } = {}) {
  const own = group.flatMap((row) => row.attestations.map((a) => ({ a, word: [row.hanji, row.tl], edits: edits.get(`${a.contributor}/${row.key}`) ?? [] })));
  const ofCard = (cardChanges.get(headwordOf(group[0])) ?? []).filter((change) => !isFirst(change, group, born));
  const corrected = corrections.get(headwordOf(group[0])) ?? [];
  if (ofCard.length === 0 && corrected.length === 0 && own.every((entry) => entry.edits.length === 0)) return [];
  // one change split into two files of this card (a "/" spelling) is on both
  const list = [...new Set(own.flatMap((entry) => entry.edits)), ...corrected];
  for (const { time, login, changes: more } of ofCard) {
    const same = list.filter((edit) => edit.time === time && edit.login === login);
    if (same.length === 1) list[list.indexOf(same[0])] = { ...same[0], changes: [...same[0].changes, ...more] };
    else list.push({ time, login, word: [], changes: more });
  }
  const changes = list.reverse().sort((a, b) => b.time - a.time);
  const added = own.map(({ a, word }) => ({ date: a.submitted, names: credit(a).filter((name) => name !== ANONYMOUS), word, changes: [] }));
  // on one day the changes come above the entries coming in: the sort keeps this order
  const day = ({ date }) => date.slice(0, 10);
  return [...changes.map(({ time, ...edit }) => ({ date: taiwanTime(time * 1000), ...edit })), ...added].sort((a, b) => (day(a) < day(b) ? 1 : day(a) > day(b) ? -1 : 0));
}

// Every edit of an official card (corrections/, roadmap § Editing official readings): headword → [{ time,
// login, word, changes }], oldest first, as readEdits gives an entry's; `readings`: official/'s, what a
// reading's first edit changed.
export function readCorrectionEdits(root, readings) {
  const git = (args, options = {}) => execFileSync('git', args, { cwd: root, maxBuffer: 1 << 29, stdio: ['pipe', 'pipe', 'pipe'], ...options });
  const steps = commitsTouching(git, [CORRECTIONS_DIR], formEditor, correctionHeadword).flatMap(({ steps, ...commit }) =>
    steps.map(({ status, before, after, file }) => ({ ...commit, headword: file, before: status === 'A' ? null : before, after: status === 'D' ? null : after })),
  );
  const texts = objectTexts(git, [...new Set(steps.flatMap(({ before, after }) => [before, after].filter(Boolean)))]);
  const imported = new Map(readings.map((reading) => [reading.key, reading]));
  const byHeadword = new Map();
  for (const { id, time, login, headword, before, after } of steps) {
    // merged history cannot be repaired, so a file that cannot be read never stops the build
    try {
      const [was, now] = [before, after].map((blob) => (blob ? JSON.parse(texts.get(blob)) : emptyCorrection(headword)));
      const list = correctionChanges(was, now, imported).map((edit) => ({ time, login, ...edit }));
      byHeadword.set(headword, [...(byHeadword.get(headword) ?? []), ...list]);
    } catch (err) {
      console.log(`::warning::edits: commit ${id} left ${CORRECTIONS_DIR}/${headword}.json unreadable (${err.message}); 編輯記錄 skips that change`);
    }
  }
  return byHeadword;
}

// What one commit did to a card's correction, as [{ word, changes }]: one per reading changed, the card's
// examples and 華語 with the first (`word` empty when no reading was).
function correctionChanges(was, now, imported) {
  const list = [];
  for (const key of new Set([...Object.keys(was.readings), ...Object.keys(now.readings)])) {
    const reading = imported.get(key);
    // a reading a later import dropped has nothing to compare its first edit with
    const [before, after] = [was, now].map(({ readings }) => readings[key] ?? (reading && { ...reading, place: '' }));
    if (!before || !after) continue;
    const changes = entryChanges(before, after);
    if (changes.length > 0) list.push({ word: [after.hanji, after.tl], changes });
  }
  const without = (list, others) => list.filter((text) => !others.includes(text));
  const texts = ({ removed, added }) => [removed, added].map((examples) => listOf.examples({ examples }));
  const [[wasRemoved, wasAdded], [nowRemoved, nowAdded]] = [was, now].map(({ examples }) => texts(examples));
  const ofCard = [
    ['zh', without(now.removedZh, was.removedZh), without(was.removedZh, now.removedZh)],
    // a value is out when it was newly taken out, or was added by an edit and is no longer
    ['examples', [...new Set([...without(nowRemoved, wasRemoved), ...without(wasAdded, nowAdded)])], [...new Set([...without(nowAdded, wasAdded), ...without(wasRemoved, nowRemoved)])]],
  ].filter(([, removed, added]) => removed.length + added.length > 0);
  if (ofCard.length === 0) return list;
  const [first = { word: [], changes: [] }, ...rest] = list;
  return [{ ...first, changes: [...first.changes, ...ofCard] }, ...rest];
}
