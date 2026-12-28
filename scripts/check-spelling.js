import { isStopTone, parseSyllable } from '../vendor/taigi-converter/src/phonetics.js';
import { toTl } from '../vendor/taigi-converter/src/tl.js';

// Basic Tâi-lô spelling, by vendor/taigi-converter's syllable tables: whether each syllable can be
// written, not whether the reading is right for its Hanji. CI runs it on the readings a submission
// adds (scripts/validate.js), never on the whole tree: older files hold a few such spellings.

// Hyphens, spaces and punctuation separate syllables; digits and Han characters are kept, to report.
const TOKEN_RE = /[\p{L}\p{M}\p{N}]+/gu;
// Latin letters read by name, as in a word written "T-sut"
const LETTERS_RE = /^[A-Z]+$/;

// One written syllable → null when it is Tâi-lô, else what is wrong with it.
function syllableProblem(written) {
  const syllable = written.toLowerCase().normalize('NFC');
  let parsed;
  try {
    parsed = parseSyllable(syllable);
  } catch {
    return `"${written}" is not a Tâi-lô syllable`;
  }
  const [initial, final, tone] = parsed;
  // p, t, k and h endings take tones 4 and 8 only, and no other ending does
  if (isStopTone(final) !== (tone === '4' || tone === '8')) return `"${written}" has a tone its ending cannot take`;
  // the parser also reads Pe̍h-ōe-jī, tone numbers and misplaced marks: Tâi-lô is what comes back unchanged
  const tl = toTl(initial, final, tone);
  return tl === syllable ? null : `"${written}" is written "${tl}" in Tâi-lô`;
}

// A reading's spelling problems, one English line per syllable; [] when every syllable is Tâi-lô.
export function spellingProblems(tl) {
  const syllables = new Set((tl.match(TOKEN_RE) ?? []).filter((token) => !LETTERS_RE.test(token)));
  return [...syllables].map(syllableProblem).filter((problem) => problem !== null);
}
