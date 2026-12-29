import assert from 'node:assert/strict';

// An in-memory GitHub for the Worker: the tests (test/worker.test.js) and the local mock Worker
// (scripts/mock-worker.js) run the real Worker against it.

export const REPO = 'taigikeyboard/community-dictionary';

// A throwaway GitHub App key: the fake GitHub accepts any signed JWT.
export async function pkcs8Pem() {
  const { privateKey } = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign'],
  );
  const der = Buffer.from(await crypto.subtle.exportKey('pkcs8', privateKey)).toString('base64');
  return `-----BEGIN PRIVATE KEY-----\n${der}\n-----END PRIVATE KEY-----\n`;
}

// Git objects in memory: refs → commits → trees (file maps). `gh.branches.get(name)` is the file
// map at a branch tip (mutate main's to seed it); `gh.commits` lists the commits the Worker made,
// each with the tree changes it carried. Enough of the REST and GraphQL APIs for the Worker.
// `user` is who GitHub's /user names for the OAuth token "user-token".
export function fakeGitHub(user = { id: 583231, login: 'octocat' }) {
  const trees = new Map([['t0', new Map()]]);
  const objects = new Map([['c0', { tree: 't0', parents: [] }]]);
  const refs = new Map([['main', 'c0']]);
  const treeChanges = new Map();
  const gh = {
    branches: { get: (name) => (refs.has(name) ? trees.get(objects.get(refs.get(name)).tree) : undefined) },
    commits: [],
    pulls: [],
    calls: [],
    // discussions: { id, number, url, title, author: { login }, createdAt, comments: { nodes } };
    // push one to seed it. `searchable(d)` decides whether search finds it (GitHub's index lags).
    discussions: [],
    searchable: () => true,
    // the OAuth token exchange's expires_in (null: an App whose tokens never expire)
    expiresIn: 28800,
    // user tokens GitHub currently accepts (scoped ones are added as they are made)
    liveTokens: new Set(),
    categories: [{ id: 'DIC_1', name: '詞目討論' }, { id: 'DIC_2', name: '問問題' }],
    // true: the token endpoint refuses to scope (a sign-in then sets no commenting token)
    scopeFails: false,
    // true: GitHub refuses to turn on auto-merge
    autoMergeFails: false,
    // true: discussions are created locked (a first comment on them is refused)
    lockNew: false,
  };
  let clock = 0;
  // discussion numbers are never reused, as on GitHub (a deleted one leaves a gap)
  let lastNumber = 0;
  const now = () => new Date(Date.UTC(2026, 10, 30, 0, 0, clock++)).toISOString();
  const reply = (status, data) => new Response(data === undefined ? null : JSON.stringify(data), { status });
  const shaOf = (text) => `sha-${Buffer.from(text).toString('hex').slice(0, 40)}`;

  const commitNode = (sha) => ({ target: { oid: sha, tree: { oid: objects.get(sha).tree } } });
  // commits on a branch on top of main, as GitHub's commits.totalCount counts them for a pull request
  const commitCount = (branch) => {
    let count = 0;
    for (let sha = refs.get(branch); sha && sha !== refs.get('main'); sha = objects.get(sha).parents[0]) count += 1;
    return count;
  };
  // Answers the operations the Worker sends (worker/src/submit.js, worker/src/discussion.js), by
  // operation name, from the in-memory git state and `gh.discussions`; `gh.pulls` entries may set `head.repo.full_name` to act as a fork.
  function graphql({ operationName, query, variables }, authorization) {
    assert.match(query, new RegExp(`^(query|mutation) ${operationName}\\b`), 'operationName must name the query');
    // a comment (and proving the token first) is the one thing done with a user's (scoped) token,
    // every other call with the App's
    if (operationName === 'Viewer' || operationName === 'AddComment') {
      const token = authorization.replace('Bearer ', '');
      if (!gh.liveTokens.has(token)) return { status: 401 };
      if (operationName === 'Viewer') return { data: { viewer: { login: token.replace('scoped-', '') } } };
      const discussion = gh.discussions.find((d) => d.id === variables.discussionId);
      if (discussion.locked) return { errors: [{ type: 'FORBIDDEN', message: 'locked' }] };
      const comment = { id: `C${discussion.comments.nodes.length + 1}`, body: variables.body, createdAt: now(), url: `${discussion.url}#c${discussion.comments.nodes.length + 1}`, author: { login: token.replace('scoped-', ''), databaseId: 583231 } };
      discussion.comments.nodes.push(comment);
      return { data: { addDiscussionComment: { comment } } };
    }
    assert.equal(authorization, 'Bearer inst-token', `${operationName} must use the installation token`);
    if (operationName === 'Discussions') {
      const [repo, ...words] = variables.q.split(' ');
      assert.equal(repo, `repo:${REPO}`);
      const wanted = words.at(-1);
      return { data: { search: { nodes: gh.discussions.filter((d) => gh.searchable(d) && d.title.includes(wanted)) } } };
    }
    if (operationName === 'Comments') return { data: { nodes: variables.ids.map((id) => gh.discussions.find((d) => d.id === id) ?? null) } };
    if (operationName === 'Discussion') {
      const node = gh.discussions.find((d) => d.id === variables.id);
      return node ? { data: { node } } : { data: { node: null }, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a node with the global id of '${variables.id}'` }] };
    }
    if (operationName === 'CreateDiscussion') {
      assert.ok(gh.categories.some((c) => c.id === variables.categoryId));
      const number = ++lastNumber;
      const category = gh.categories.find((c) => c.id === variables.categoryId);
      const discussion = { id: `D${number}`, number, url: `https://github.com/${REPO}/discussions/${number}`, title: variables.title, body: variables.body, createdAt: now(), author: { __typename: 'Bot', login: 'taigikeyboard' }, category: { name: category.name }, comments: { nodes: [] }, locked: gh.lockNew };
      gh.discussions.push(discussion);
      return { data: { createDiscussion: { discussion } } };
    }
    if (operationName === 'DeleteDiscussion') {
      gh.discussions = gh.discussions.filter((d) => d.id !== variables.id);
      return { data: { deleteDiscussion: { discussion: { id: variables.id } } } };
    }
    if (operationName === 'EnableAutoMerge') {
      if (gh.autoMergeFails) return { data: { enablePullRequestAutoMerge: null }, errors: [{ type: 'UNPROCESSABLE', message: 'Auto merge is not allowed for this repository' }] };
      const pr = gh.pulls.find((p) => p.node_id === variables.pullRequestId);
      pr.autoMerge = /mergeMethod: (\w+)/.exec(query)[1];
      return { data: { enablePullRequestAutoMerge: { pullRequest: { number: pr.number } } } };
    }
    assert.deepEqual([variables.owner, variables.name], REPO.split('/'));
    if (operationName === 'Question' || operationName === 'QuestionTarget') {
      const discussion = gh.discussions.find((d) => d.number === variables.number);
      return discussion ? { data: { repository: { discussion } } } : { data: { repository: { discussion: null } }, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a Discussion with the number of ${variables.number}.` }] };
    }
    if (operationName === 'Questions') {
      const category = gh.categories.find((c) => c.id === variables.categoryId);
      const nodes = gh.discussions
        .filter((d) => d.category.name === category.name)
        .toReversed()
        .map((d) => ({ ...d, isAnswered: Boolean(d.answered), comments: { totalCount: d.comments.nodes.length, nodes: d.comments.nodes.slice(0, 1) } }));
      return { data: { repository: { discussions: { nodes } } } };
    }
    if (operationName === 'RecentComments') {
      // GitHub's updatedAt: the discussion's own date, or its newest comment's
      const updatedAt = (d) => d.comments.nodes.at(-1)?.createdAt ?? d.createdAt;
      const nodes = gh.discussions
        .toSorted((a, b) => updatedAt(b).localeCompare(updatedAt(a)))
        .map((d) => ({ ...d, comments: { nodes: d.comments.nodes.slice(-Number(/comments\(last: (\d+)\)/.exec(query)[1])) } }));
      return { data: { repository: { discussions: { nodes } } } };
    }
    if (operationName === 'DiscussionTarget') return { data: { repository: { id: 'R_1', discussionCategories: { nodes: gh.categories } } } };
    if (operationName === 'Submissions') {
      assert.equal(variables.base, 'refs/heads/main');
      assert.match(query, /orderBy: \{ field: CREATED_AT, direction: DESC \}/);
      const open = gh.pulls.filter((pr) => pr.state === 'open').reverse();
      const start = Number(variables.after ?? 0);
      const nodes = open.slice(start, start + 100).map((pr) => ({
        number: pr.number,
        url: pr.html_url,
        body: pr.body,
        headRefName: pr.head.ref,
        isCrossRepository: pr.head.repo.full_name !== REPO,
        commits: { totalCount: commitCount(pr.head.ref) },
        headRef: refs.has(pr.head.ref) ? commitNode(refs.get(pr.head.ref)) : null,
      }));
      const hasNextPage = start + 100 < open.length;
      return { data: { repository: { base: commitNode(refs.get('main')), pullRequests: { pageInfo: { hasNextPage, endCursor: String(start + 100) }, nodes } } } };
    }
    if (operationName === 'Blobs') {
      const repository = {};
      for (const [name, expression] of Object.entries(variables)) {
        const m = /^e(\d+)$/.exec(name);
        if (!m) continue;
        // the alias, the variable and the field must all be in the query text
        assert.match(query, new RegExp(`f${m[1]}: object\\(expression: \\$e${m[1]}\\) \\{ \\.\\.\\. on Blob \\{ (text|oid) \\} \\}`));
        const [commit, ...rest] = expression.split(':');
        // `<commit or branch>:<path>`, as git's rev syntax reads it
        const text = trees.get(objects.get(refs.get(commit) ?? commit)?.tree)?.get(rest.join(':'));
        repository[`f${m[1]}`] = text === undefined ? null : { text, oid: shaOf(text) };
      }
      return { data: { repository } };
    }
    return { errors: [{ message: `fake GitHub: unknown operation ${operationName}` }] };
  }

  gh.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    const path = url.pathname;
    gh.calls.push(`${method} ${path}`);

    if (url.host === 'github.com' && path === '/login/oauth/access_token') {
      if (body.code !== 'good' || !body.code_verifier) return reply(200, { error: 'bad_verification_code' });
      return reply(200, { access_token: 'user-token', ...(gh.expiresIn !== null && { expires_in: gh.expiresIn }) });
    }
    // the App's token endpoints, with its client ID and secret
    if (path.startsWith('/applications/')) {
      assert.match(init.headers.Authorization, /^Basic /);
      if (path.endsWith('/token/scoped') && method === 'POST') {
        assert.deepEqual([body.target, body.repositories, body.permissions], [REPO.split('/')[0], [REPO.split('/')[1]], { discussions: 'write' }]);
        if (gh.scopeFails) return reply(422, { message: 'cannot scope' });
        const token = `scoped-${user.login}`;
        gh.liveTokens.add(token);
        return reply(200, { token, expires_at: new Date(Date.now() + 8 * 3600_000).toISOString() });
      }
      if (path.endsWith('/token') && method === 'DELETE') {
        gh.liveTokens.delete(body.access_token);
        return reply(204);
      }
    }
    if (path === '/graphql' && method === 'POST') {
      const answer = graphql(body, init.headers.Authorization);
      return answer.status ? reply(answer.status, { message: 'Bad credentials' }) : reply(200, answer);
    }
    if (path === '/user') return reply(200, init.headers.Authorization === 'Bearer user-token' ? user : {});
    if (path === `/repos/${REPO}/installation`) return reply(200, { id: 42 });
    if (path === '/app/installations/42/access_tokens') {
      return reply(201, { token: 'inst-token', expires_at: new Date(Date.now() + 3600_000).toISOString() });
    }
    assert.equal(init.headers.Authorization, 'Bearer inst-token', `${method} ${path} must use the installation token`);
    const rest = path.slice(`/repos/${REPO}`.length);

    if (rest === '/pulls' && method === 'POST') {
      assert.ok(refs.has(body.head), `pull request head ${body.head} must exist`);
      const pr = { number: gh.pulls.length + 1, node_id: `PR_${gh.pulls.length + 1}`, state: 'open', title: body.title, body: body.body, html_url: `https://github.com/${REPO}/pull/${gh.pulls.length + 1}`, head: { ref: body.head, repo: { full_name: REPO } } };
      gh.pulls.push(pr);
      return reply(201, pr);
    }
    let m;
    if ((m = /^\/pulls\/(\d+)$/.exec(rest)) && method === 'PATCH') {
      gh.pulls[Number(m[1]) - 1].body = body.body;
      return reply(200, {});
    }
    if (rest === '/git/trees' && method === 'POST') {
      const files = new Map(trees.get(body.base_tree));
      for (const item of body.tree) {
        if (item.sha === null) files.delete(item.path);
        else files.set(item.path, item.content);
      }
      const sha = `t${trees.size}`;
      trees.set(sha, files);
      treeChanges.set(sha, body.tree.map((item) => [item.sha === null ? 'delete' : 'write', item.path]));
      return reply(201, { sha });
    }
    if (rest === '/git/commits' && method === 'POST') {
      const sha = `c${objects.size}`;
      objects.set(sha, { tree: body.tree, parents: body.parents });
      gh.commits.push({ sha, message: body.message, author: body.author, parents: body.parents, changes: treeChanges.get(body.tree) });
      return reply(201, { sha });
    }
    if ((m = /^\/git\/refs\/heads\/(.+)$/.exec(rest)) && method === 'PATCH') {
      if (!refs.has(m[1])) return reply(404, { message: 'Not Found' });
      if (!body.force && objects.get(body.sha).parents[0] !== refs.get(m[1])) return reply(422, { message: 'Update is not a fast forward' });
      refs.set(m[1], body.sha);
      return reply(200, {});
    }
    if (rest === '/git/refs') {
      const name = body.ref.replace('refs/heads/', '');
      if (refs.has(name)) return reply(422, { message: 'Reference already exists' });
      refs.set(name, body.sha);
      return reply(201, {});
    }
    return reply(404, { message: `fake GitHub: no route ${method} ${path}` });
  };
  return gh;
}
