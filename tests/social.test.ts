// Fire Counsel Social: API + offline AI helpers + pseudo-user admin flow.
// Runs entirely on the in-memory preview store (no DATABASE_URL /
// SOCIAL_DATABASE_URL), which is the same seeded pseudo-world the UI shows.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApiApp } from '../src/server/apiApp.ts';
import { fixGrammarLocal, generateIdeasLocal, canViewPost } from '../src/shared/socialLogic.ts';
import { createSocialSeed } from '../src/shared/socialSeed.ts';

const SECRET = 'test-secret-that-is-longer-than-32-characters';
const app = createApiApp(
  () => ({ SESSION_SECRET: SECRET, ALLOW_SAMPLE_SIGN_IN: 'true' } as never),
  { realtimeMode: 'polling' },
);

let token = '';
async function call(method: string, url: string, body?: unknown, authed = true) {
  const res = await app.request(url, {
    method,
    headers: {
      ...(authed && token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
}

test('local grammar helper fixes common student-draft mistakes', () => {
  const { text, changes } = fixGrammarLocal('i dont think the the student was happy. he were tired');
  assert.match(text, /^I don't think the student/);
  assert.ok(changes.length >= 2);
  assert.ok(generateIdeasLocal('consideration').length >= 6);
});

test('visibility rules: private posts and blocked authors stay hidden', () => {
  const state = createSocialSeed();
  const privatePost = {
    ...state.posts[0], id: 'x-private', audience: 'private' as const, authorId: 'pseudo-victor',
  };
  assert.equal(canViewPost(state, 'someone-else', privatePost), false);
  assert.equal(canViewPost(state, 'pseudo-victor', privatePost), true);
});

test('social API: health, sample sign-in, bootstrap with pseudo world', async () => {
  const health = await call('GET', '/api/health', undefined, false);
  assert.equal(health.status, 200);
  assert.equal(health.body.social.mode, 'preview_local');
  assert.equal(health.body.social.configured, false);

  const unauth = await call('GET', '/api/social/bootstrap', undefined, false);
  assert.equal(unauth.status, 401);

  const signIn = await call('POST', '/api/auth/sample', {}, false);
  assert.equal(signIn.status, 200);
  token = signIn.body.token;
  assert.ok(token);

  const boot = await call('GET', '/api/social/bootstrap');
  assert.equal(boot.status, 200);
  assert.equal(boot.body.me.isPseudo, false);
  assert.ok(boot.body.profiles.some((p: any) => p.id === 'pseudo-chioma' && p.isPseudo === true));
  assert.ok(boot.body.posts.some((p: any) => p.type === 'article'));
  assert.ok(boot.body.posts.some((p: any) => p.type === 'reel'));
  assert.ok(boot.body.groups.length >= 3);
  assert.ok(boot.body.stories.length >= 3);
  assert.equal(boot.body.mode, 'preview_local');
});

test('social API: AI grammar help works offline and reports its fixes', async () => {
  const res = await call('POST', '/api/social/ai', { action: 'grammar', text: 'i dont understand consideration. it is not clear to me' });
  assert.equal(res.status, 200);
  assert.equal(res.body.mode, 'local');
  assert.match(res.body.text, /^I don't understand consideration\./);
  assert.ok(res.body.changes.length >= 1);

  const ideas = await call('POST', '/api/social/ai', { action: 'ideas', topic: 'fundamental rights enforcement' });
  assert.equal(ideas.status, 200);
  assert.ok(ideas.body.items.length >= 6);
});

test('social API: post, react, comment, poll, follow, group, message, report', async () => {
  const created = await call('POST', '/api/social/posts', {
    type: 'post', body: 'Testing the new Social feed — what is your hardest consideration problem question?', tags: ['ContractLaw'], category: 'Contract Law',
  });
  assert.equal(created.status, 200);
  const postId = created.body.post.id;

  const commented = await call('POST', `/api/social/posts/${postId}/comments`, { body: 'Promissory estoppel in High Trees is the classic trap.' });
  assert.equal(commented.status, 200);

  const reacted = await call('POST', `/api/social/posts/${postId}/react`, { kind: 'insightful' });
  assert.equal(reacted.status, 200);
  assert.equal(reacted.body.reactionsByUser[reacted.body && 'user-hillary'] ?? Object.values(reacted.body.reactionsByUser)[0], 'insightful');

  const followed = await call('POST', '/api/social/follow', { targetId: 'pseudo-chioma' });
  assert.equal(followed.status, 200);
  assert.equal(followed.body.following, true);

  const joined = await call('POST', '/api/social/groups/grp-ng-network/join', {});
  assert.equal(joined.status, 200);

  const conv = await call('POST', '/api/social/conversations', { targetId: 'pseudo-chioma' });
  assert.equal(conv.status, 200);
  const sent = await call('POST', `/api/social/conversations/${conv.body.conversation.id}/messages`, { body: 'Hello Chioma, want to swap moot notes?' });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.message.body, 'Hello Chioma, want to swap moot notes?');

  const reported = await call('POST', '/api/social/reports', { targetType: 'post', targetId: postId, reason: 'Spam or scam', details: 'test report' });
  assert.equal(reported.status, 200);

  const pollVote = await call('POST', '/api/social/posts/post-poll-1/vote', { optionId: 'opt-2' });
  assert.equal(pollVote.status, 200);
});

test('social admin: overview counts pseudo users and deletion cascades (sample preview admin)', async () => {
  const before = await call('GET', '/api/social/admin/overview');
  assert.equal(before.status, 200);
  assert.ok(before.body.counts.pseudoProfiles >= 8);
  assert.ok(before.body.pseudoUsers.some((u: any) => u.id === 'pseudo-kingsley'));

  const del = await call('DELETE', '/api/social/admin/users/pseudo-kingsley');
  assert.equal(del.status, 200);
  assert.equal(del.body.wasPseudo, true);

  const after = await call('GET', '/api/social/admin/overview');
  assert.ok(!after.body.pseudoUsers.some((u: any) => u.id === 'pseudo-kingsley'));
  assert.ok(!after.body.users.some((u: any) => u.id === 'pseudo-kingsley'));

  const purge = await call('POST', '/api/social/admin/purge-pseudo', {});
  assert.equal(purge.status, 200);
  assert.ok(purge.body.deleted >= 7);

  const finalOverview = await call('GET', '/api/social/admin/overview');
  assert.equal(finalOverview.body.counts.pseudoProfiles, 0);
});
