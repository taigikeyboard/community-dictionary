#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { DISCUSSIONS_QUERY, QUESTION_QUERY, QUESTIONS_QUERY, RECENT_COMMENTS_QUERY, TARGET_QUERY } from '../worker/src/discussion.js';
import { blobsQuery, SUBMISSIONS_QUERY } from '../worker/src/submit.js';

// Sends the Worker's own GraphQL operations (worker/src/submit.js) to the live repository through
// `gh api graphql`, so a typo the in-memory fake would accept fails here. Uses the maintainer's gh
// token, not the App's installation token: a permission problem only shows with `make worker-dev`.

// the Worker's own settings (worker/wrangler.jsonc vars, written `"NAME": "value"`)
const wrangler = readFileSync(new URL('../worker/wrangler.jsonc', import.meta.url), 'utf8');
const setting = (name) => new RegExp(`"${name}": "([^"]+)"`).exec(wrangler)?.[1] ?? (() => { throw new Error(`worker/wrangler.jsonc: no ${name}`); })();
const [owner, name] = setting('GITHUB_REPO').split('/');

function run(operationName, query, variables) {
  const args = ['api', 'graphql', '-f', `query=${query}`, '-f', `operationName=${operationName}`];
  // a number goes as a typed field (-F), so GraphQL gets an Int, not a String
  for (const [key, value] of Object.entries({ owner, name, ...variables })) args.push(typeof value === 'number' ? '-F' : '-f', `${key}=${value}`);
  const { data, errors } = JSON.parse(execFileSync('gh', args, { encoding: 'utf8' }));
  if (errors?.length) throw new Error(`${operationName}: ${JSON.stringify(errors)}`);
  return data.repository;
}

const repository = run('Submissions', SUBMISSIONS_QUERY, { base: `refs/heads/${setting('BASE_BRANCH')}` });
const tip = repository.base.target;
console.log(`Submissions: base ${tip.oid.slice(0, 7)}, ${repository.pullRequests.nodes.length} open pull requests`);
// both field variants the Worker sends: text (reads) and oid (existence)
for (const field of ['text', 'oid']) {
  const blobs = run('Blobs', blobsQuery(2, field), { e0: `${tip.oid}:README.md`, e1: `${tip.oid}:entries/nobody/0000000000000000.json` });
  const ok = typeof blobs.f0?.[field] === 'string' && blobs.f1 === null;
  console.log(`Blobs (${field}): README.md ${blobs.f0?.[field] ? 'found' : 'MISSING'}, missing path ${blobs.f1 === null ? 'null' : 'NOT NULL'}`);
  if (!ok) process.exitCode = 1;
}

// the discussion reads (worker/src/discussion.js): the category exists, and a search for a headword
// ID runs (read-only; the two mutations need the App's tokens, so they are checked live in H4)
const target = run('DiscussionTarget', TARGET_QUERY, {});
const category = setting('DISCUSSION_CATEGORY');
const hasCategory = target.discussionCategories.nodes.some((c) => c.name === category);
console.log(`DiscussionTarget: category ${category} ${hasCategory ? 'found' : 'MISSING'}`);
if (!hasCategory) process.exitCode = 1;
const search = JSON.parse(execFileSync('gh', ['api', 'graphql', '-f', `query=${DISCUSSIONS_QUERY}`, '-f', 'operationName=Discussions', '-f', `q=repo:${owner}/${name} in:title 0000000000000000`], { encoding: 'utf8' }));
if (search.errors?.length) throw new Error(`Discussions: ${JSON.stringify(search.errors)}`);
console.log(`Discussions: search ran, ${search.data.search.nodes.length} results`);

// the homepage's newest comments
console.log(`RecentComments: ${run('RecentComments', RECENT_COMMENTS_QUERY, {}).discussions.nodes.flatMap((d) => d.comments.nodes).length} comments read`);

// the 問問題 reads: the category exists, its newest questions list, and one discussion by number
// (the newest of any category: the query's shape is what is checked)
const questionCategory = target.discussionCategories.nodes.find((c) => c.name === setting('QUESTION_CATEGORY'));
console.log(`DiscussionTarget: category ${setting('QUESTION_CATEGORY')} ${questionCategory ? 'found' : 'MISSING'}`);
if (!questionCategory) process.exitCode = 1;
else console.log(`Questions: ${run('Questions', QUESTIONS_QUERY, { categoryId: questionCategory.id }).discussions.nodes.length} listed`);
const newest = run('Newest', 'query Newest($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { discussions(first: 1) { nodes { number } } } }', {}).discussions.nodes[0];
if (newest) console.log(`Question: #${newest.number} ${run('Question', QUESTION_QUERY, { number: newest.number }).discussion.comments.nodes.length} comments`);
else console.log('Question: SKIPPED, the repository has no discussion');
