#!/usr/bin/env node
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENTRIES_DIR, parseEntryPath, serializeEntry } from '../lib/entry.js';

// One-off migration (roadmap § Headwords, phase H2; delete after it lands): every entry file gets
// `headword` = its own key (each reading its own headword until someone joins them) and
// `provenance` = "" (not said). Rerunnable: a file that already has the fields keeps them.

const dir = join(process.cwd(), ENTRIES_DIR);
let changed = 0;
let files = 0;
for (const login of readdirSync(dir)) {
  for (const file of readdirSync(join(dir, login))) {
    const path = `${ENTRIES_DIR}/${login}/${file}`;
    const location = parseEntryPath(path);
    if (!location) throw new Error(`${path}: not an entry path`);
    files++;
    const text = readFileSync(join(dir, login, file), 'utf8');
    const entry = JSON.parse(text);
    const next = serializeEntry({ ...entry, headword: entry.headword ?? location.key, provenance: entry.provenance ?? '' });
    if (next === text) continue;
    writeFileSync(join(dir, login, file), next);
    changed++;
  }
}
console.log(`migrate-headword: ${changed} of ${files} entry files updated`);
