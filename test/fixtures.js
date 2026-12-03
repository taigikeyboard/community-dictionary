import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Shared test fixture: a valid entry with an accent, and its key.

// trace: sha256("八\npueh") = 0a15ee4ada350df8…, cross-checked with node:crypto createHash
export const KEY = '0a15ee4ada350df8';

export const accentEntry = () => ({
  hanji: '八',
  tl: 'pueh',
  headword: KEY,
  accents: ['鹿港偏泉腔'],
  tags: ['食食'],
  place: '',
  meaning: '',
  examples: [],
  note: '鹿港講 pueh。',
  provenance: '',
  contributor: 'octocat',
  contributor_id: 583231,
  display_name: '',
  submitted: '2026-11-20',
  editors: [],
  itaigi_contributors: [],
});

// a throwaway directory, removed after the test
export function tempRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'community-dictionary-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
