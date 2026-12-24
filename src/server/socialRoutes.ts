// Fire Counsel Social API — registered inside the existing Student workspace
// API (same session auth, same Firebase UID identity, no second login).
// Data lives on the NEW Neon database named by SOCIAL_DATABASE_URL, or in the
// seeded in-memory pseudo-world when that variable is unset (preview_local).
import { z } from 'zod';
import {
  areFriends, canSendMessage, canViewPost, canViewProfile, extractMentions,
  isBlockedBetween, isFollowing, suggestHashtags,
} from '../shared/socialLogic.ts';
import type {
  SocialAiAction, SocialBootstrap, SocialNotificationType, SocialPost,
  SocialProfile, SocialState,
} from '../shared/socialTypes.ts';
import type { AppEnv } from './apiApp.ts';
import { runSocialAi } from './socialAi.ts';
import { ensureSocialProfile, getSocialStore, type SocialStore } from './socialStore.ts';
import { generateId, sanitizeUntrustedText } from './security.ts';

export interface SocialRouteDeps {
  getEnv: (c: any) => AppEnv;
  requireAuth: (c: any) => Promise<{ userId: string; role: string } | null>;
  getWorkspaceUser: (c: any, id: string) => Promise<{ id: string; fullName: string; username?: string; institution?: string; academicLevel?: string; avatarUrl?: string } | null>;
  isSampleMode: (env: AppEnv) => boolean;
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimited(key: string, max: number, windowMs = 60_000): boolean {
  const now = Date.now();
  const cur = rateBuckets.get(key);
  if (!cur || cur.resetAt < now) { rateBuckets.set(key, { count: 1, resetAt: now + windowMs }); return false; }
  if (cur.count >= max) return true;
  cur.count += 1;
  return false;
}

function clean(input: unknown, max: number): string {
  return sanitizeUntrustedText(String(input ?? ''), max).replace(/<[^>]*>/g, '').trim();
}
function cleanList(input: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(input)) return [];
  return input.map((x) => clean(x, maxLen)).filter(Boolean).slice(0, maxItems);
}

export function registerSocialRoutes(app: any, deps: SocialRouteDeps) {
  const { getEnv, requireAuth, getWorkspaceUser, isSampleMode } = deps;

  async function loadFor(c: any): Promise<{
    env: AppEnv; store: SocialStore; state: SocialState;
    previousIds: Map<string, Set<string>>; meId: string; me: SocialProfile;
    isAdmin: boolean;
  } | null> {
    const auth = await requireAuth(c);
    if (!auth) return null;
    const env = getEnv(c);
    const store = getSocialStore(env);
    const { state, previousIds } = await store.load();
    const workspaceUser = await getWorkspaceUser(c, auth.userId).catch(() => null);
    const me = ensureSocialProfile(state, workspaceUser ?? { id: auth.userId, fullName: 'Student' });
    const isAdmin = auth.role === 'admin' || isSampleMode(env);
    return { env, store, state, previousIds, meId: auth.userId, me, isAdmin };
  }

  async function save(ctx: NonNullable<Awaited<ReturnType<typeof loadFor>>>) {
    await ctx.store.save(ctx.state, ctx.previousIds);
  }

  function notify(state: SocialState, userId: string, type: SocialNotificationType, actorId: string | undefined, targetId: string | undefined, summary: string) {
    if (userId === actorId) return;
    state.notifications.push({
      id: generateId('notif'), userId, type, actorId, targetId,
      summary: clean(summary, 220), read: false, createdAt: new Date().toISOString(),
    });
  }

  function audit(state: SocialState, actor: SocialProfile, action: string, target: string, detail: string) {
    state.auditLogs.push({
      id: generateId('aud'), actorId: actor.id, actorName: actor.displayName,
      action, target, detail: clean(detail, 300), createdAt: new Date().toISOString(),
    });
  }

  function visibleBootstrap(ctx: NonNullable<Awaited<ReturnType<typeof loadFor>>>): SocialBootstrap {
    const { state, meId, me, store } = ctx;
    const profiles = state.users.filter((u) => canViewProfile(state, meId, u) || u.id === meId);
    const visibleIds = new Set(profiles.map((p) => p.id));
    const posts = state.posts.filter((p) =>
      (p.status === 'published' || p.authorId === meId) && visibleIds.has(p.authorId) && canViewPost(state, meId, p));
    const postIds = new Set(posts.map((p) => p.id));
    const comments = state.comments.filter((cm) => postIds.has(cm.postId) && !cm.deleted && visibleIds.has(cm.authorId));
    const follows = state.follows.filter((f) =>
      f.followerId === meId || f.followingId === meId ||
      profiles.some((p) => p.id === f.followingId && p.privacy.profileVisibility === 'public'));
    const friendships = state.friendships.filter((f) => f.userA === meId || f.userB === meId);
    const friendRequests = state.friendRequests.filter((r) => r.fromUserId === meId || r.toUserId === meId);
    const blocks = state.blocks.filter((b) => b.blockerId === meId || b.blockedId === meId);
    const conversations = state.conversations.filter((cv) => cv.participantIds.includes(meId));
    const convIds = new Set(conversations.map((cv) => cv.id));
    const day = 86_400_000;
    return {
      mode: store.mode,
      meId,
      me,
      profiles,
      posts,
      comments,
      follows,
      friendRequests,
      friendships,
      blocks,
      bookmarks: state.bookmarks.filter((b) => b.userId === meId),
      groups: state.groups.filter((g) => g.visibility === 'public' || g.memberIds.includes(meId) || g.adminIds.includes(meId) || g.pendingIds.includes(meId)),
      events: state.events.filter((e) => e.visibility === 'public' || (e.groupId ? state.groups.find((g) => g.id === e.groupId)?.memberIds.includes(meId) : false)),
      stories: state.stories.filter((s) => visibleIds.has(s.authorId) && Date.now() - +new Date(s.createdAt) < 2 * day),
      conversations,
      messages: state.messages.filter((m) => convIds.has(m.conversationId)),
      notifications: state.notifications.filter((n) => n.userId === meId).sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)),
      reports: state.reports.filter((r) => r.reporterId === meId),
      serverTime: new Date().toISOString(),
    };
  }

  const fail = (c: any, status: number, message: string) => c.json({ error: message }, status);

  // ---------- read ----------

  app.get('/api/social/bootstrap', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    await save(ctx); // persists a newly-created "me" profile too
    return c.json(visibleBootstrap(ctx));
  });

  app.get('/api/social/search', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const q = clean(c.req.query('q') ?? '', 120).toLowerCase();
    const boot = visibleBootstrap(ctx);
    if (!q) return c.json({ profiles: [], posts: [], groups: [], tags: [] });
    const has = (...fields: string[]) => fields.some((f) => f.toLowerCase().includes(q));
    const profiles = boot.profiles.filter((p) => p.id !== ctx.meId && has(p.displayName, p.username, p.institution, p.headline, ...p.skills, ...p.interests)).slice(0, 20);
    const posts = boot.posts.filter((p) => has(p.title ?? '', p.body, p.category, ...p.tags)).slice(0, 30);
    const groups = boot.groups.filter((g) => has(g.name, g.description, g.category)).slice(0, 20);
    const tagSet = new Set<string>();
    for (const p of boot.posts) for (const t of p.tags) if (t.toLowerCase().includes(q.replace(/^#/, ''))) tagSet.add(t);
    return c.json({ profiles, posts, groups, tags: [...tagSet].slice(0, 12) });
  });

  // ---------- posts ----------

  const PostBody = z.object({
    type: z.enum(['post', 'article', 'question', 'discussion', 'poll', 'achievement', 'reel']).default('post'),
    title: z.string().max(200).optional(),
    subtitle: z.string().max(300).optional(),
    body: z.string().max(12000),
    coverImage: z.string().max(400000).optional(),
    mediaUrls: z.array(z.string().max(400000)).max(4).optional(),
    videoUrl: z.string().max(2000).optional(),
    videoPoster: z.string().max(400000).optional(),
    references: z.string().max(2000).optional(),
    tags: z.array(z.string().max(60)).max(10).optional(),
    category: z.string().max(80).optional(),
    groupId: z.string().max(120).optional(),
    audience: z.enum(['public', 'followers', 'friends', 'group', 'private']).optional(),
    pollOptions: z.array(z.string().max(140)).min(2).max(4).optional(),
    status: z.enum(['published', 'draft']).optional(),
    aiAssisted: z.boolean().optional(),
  });

  app.post('/api/social/posts', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    if (rateLimited(`post:${ctx.meId}`, 30)) return fail(c, 429, 'You are posting too quickly. Slow down a little.');
    const parsed = PostBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success || !parsed.data.body.trim()) return fail(c, 400, 'Write something first — the post body is empty.');
    const d = parsed.data;
    if (d.type === 'poll' && !d.pollOptions?.length && !(d.body.includes('\n') && d.body.split('\n').filter(Boolean).length >= 2)) {
      return fail(c, 400, 'A poll needs at least two options.');
    }
    if (d.groupId) {
      const group = ctx.state.groups.find((g) => g.id === d.groupId);
      if (!group?.memberIds.includes(ctx.meId)) return fail(c, 403, 'Only group members can post in this group.');
    }
    const now = new Date().toISOString();
    const autoTags = d.tags?.length ? cleanList(d.tags.map((t) => t.replace(/^#/, '')), 10, 60) : suggestHashtags(`${d.title ?? ''} ${d.body}`, 5).map((t) => t.replace(/^#/, ''));
    const post: SocialPost = {
      id: generateId('post'),
      authorId: ctx.meId,
      type: d.type,
      title: clean(d.title, 200) || undefined,
      subtitle: clean(d.subtitle, 300) || undefined,
      body: clean(d.body, 12000),
      coverImage: d.coverImage && (d.coverImage.startsWith('data:image/') || /^https?:\/\//.test(d.coverImage) || d.coverImage.startsWith('/')) ? d.coverImage : undefined,
      mediaUrls: (d.mediaUrls ?? []).filter((u) => u.startsWith('data:image/') || /^https?:\/\//.test(u) || u.startsWith('/')).slice(0, 4),
      videoUrl: d.videoUrl && /^https?:\/\//.test(d.videoUrl) ? d.videoUrl : undefined,
      videoPoster: d.videoPoster && (d.videoPoster.startsWith('data:image/') || /^https?:\/\//.test(d.videoPoster) || d.videoPoster.startsWith('/')) ? d.videoPoster : undefined,
      references: clean(d.references, 2000) || undefined,
      tags: autoTags,
      category: clean(d.category, 80) || 'General',
      groupId: d.groupId || undefined,
      audience: d.groupId ? 'group' : (d.audience ?? 'public'),
      pollOptions: d.pollOptions?.map((text) => ({ id: generateId('opt'), text: clean(text, 140), voterIds: [] })),
      status: d.status ?? 'published',
      reactionsByUser: {},
      repostUserIds: [],
      views: 0,
      aiAssisted: Boolean(d.aiAssisted),
      createdAt: now,
      updatedAt: now,
    };
    ctx.state.posts.unshift(post);
    // Mentions -> notifications (never for blocked authors).
    for (const handle of extractMentions(post.body)) {
      const mentioned = ctx.state.users.find((u) => u.username.toLowerCase() === handle.toLowerCase());
      if (mentioned && !isBlockedBetween(ctx.state.blocks, ctx.meId, mentioned.id)) {
        notify(ctx.state, mentioned.id, 'mention', ctx.meId, post.id, `${ctx.me.displayName} mentioned you`);
      }
    }
    await save(ctx);
    return c.json({ ok: true, post });
  });

  app.patch('/api/social/posts/:id', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const post = ctx.state.posts.find((p) => p.id === c.req.param('id'));
    if (!post) return fail(c, 404, 'Post not found');
    if (post.authorId !== ctx.meId && !ctx.isAdmin) return fail(c, 403, 'You can only edit your own posts.');
    const body = await c.req.json().catch(() => ({}));
    if (typeof body.title === 'string') post.title = clean(body.title, 200) || undefined;
    if (typeof body.subtitle === 'string') post.subtitle = clean(body.subtitle, 300) || undefined;
    if (typeof body.body === 'string' && body.body.trim()) post.body = clean(body.body, 12000);
    if (typeof body.category === 'string') post.category = clean(body.category, 80) || post.category;
    if (typeof body.status === 'string' && ['published', 'draft', 'archived'].includes(body.status)) post.status = body.status as SocialPost['status'];
    if (Array.isArray(body.tags)) post.tags = cleanList(body.tags, 10, 60);
    post.updatedAt = new Date().toISOString();
    await save(ctx);
    return c.json({ ok: true, post });
  });

  app.delete('/api/social/posts/:id', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const post = ctx.state.posts.find((p) => p.id === c.req.param('id'));
    if (!post) return fail(c, 404, 'Post not found');
    if (post.authorId !== ctx.meId && !ctx.isAdmin) return fail(c, 403, 'You can only delete your own posts.');
    post.status = 'removed';
    post.updatedAt = new Date().toISOString();
    audit(ctx.state, ctx.me, 'post.remove', post.id, `Removed post “${(post.title ?? post.body).slice(0, 80)}”`);
    await save(ctx);
    return c.json({ ok: true });
  });

  app.post('/api/social/posts/:id/view', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const post = ctx.state.posts.find((p) => p.id === c.req.param('id'));
    if (post && post.authorId !== ctx.meId) { post.views += 1; await save(ctx); }
    return c.json({ ok: true });
  });

  app.post('/api/social/posts/:id/react', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const post = ctx.state.posts.find((p) => p.id === c.req.param('id'));
    if (!post || post.status === 'removed') return fail(c, 404, 'Post not found');
    if (isBlockedBetween(ctx.state.blocks, ctx.meId, post.authorId)) return fail(c, 403, 'This author is blocked.');
    const body = await c.req.json().catch(() => ({}));
    const kind = body.kind === 'insightful' || body.kind === 'applaud' ? body.kind : 'like';
    if (post.reactionsByUser[ctx.meId] === kind) delete post.reactionsByUser[ctx.meId];
    else post.reactionsByUser[ctx.meId] = kind;
    if (post.reactionsByUser[ctx.meId]) {
      notify(ctx.state, post.authorId, post.type === 'article' ? 'article' : 'reaction', ctx.meId, post.id,
        `${ctx.me.displayName} ${kind === 'applaud' ? 'applauded' : kind === 'insightful' ? 'found your post insightful' : 'liked your post'}`);
    }
    await save(ctx);
    return c.json({ ok: true, reactionsByUser: post.reactionsByUser });
  });

  app.post('/api/social/posts/:id/repost', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const post = ctx.state.posts.find((p) => p.id === c.req.param('id'));
    if (!post) return fail(c, 404, 'Post not found');
    const idx = post.repostUserIds.indexOf(ctx.meId);
    if (idx >= 0) post.repostUserIds.splice(idx, 1);
    else {
      post.repostUserIds.push(ctx.meId);
      notify(ctx.state, post.authorId, 'repost', ctx.meId, post.id, `${ctx.me.displayName} reposted your post`);
    }
    await save(ctx);
    return c.json({ ok: true, repostUserIds: post.repostUserIds });
  });

  app.post('/api/social/posts/:id/bookmark', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const post = ctx.state.posts.find((p) => p.id === c.req.param('id'));
    if (!post) return fail(c, 404, 'Post not found');
    const existing = ctx.state.bookmarks.findIndex((b) => b.userId === ctx.meId && b.postId === post.id);
    if (existing >= 0) ctx.state.bookmarks.splice(existing, 1);
    else ctx.state.bookmarks.push({ userId: ctx.meId, postId: post.id, createdAt: new Date().toISOString() });
    await save(ctx);
    return c.json({ ok: true, bookmarked: existing < 0 });
  });

  app.post('/api/social/posts/:id/vote', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const post = ctx.state.posts.find((p) => p.id === c.req.param('id'));
    if (!post?.pollOptions) return fail(c, 404, 'Poll not found');
    const body = await c.req.json().catch(() => ({}));
    const option = post.pollOptions.find((o) => o.id === body.optionId);
    if (!option) return fail(c, 400, 'Choose one of the poll options.');
    for (const o of post.pollOptions) o.voterIds = o.voterIds.filter((v) => v !== ctx.meId);
    option.voterIds.push(ctx.meId);
    await save(ctx);
    return c.json({ ok: true, pollOptions: post.pollOptions });
  });

  app.post('/api/social/posts/:id/comments', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    if (rateLimited(`comment:${ctx.meId}`, 40)) return fail(c, 429, 'You are commenting too quickly.');
    const post = ctx.state.posts.find((p) => p.id === c.req.param('id'));
    if (!post || post.status === 'removed') return fail(c, 404, 'Post not found');
    if (isBlockedBetween(ctx.state.blocks, ctx.meId, post.authorId)) return fail(c, 403, 'This author is blocked.');
    const body = await c.req.json().catch(() => ({}));
    const text = clean(body.body, 2000);
    if (!text) return fail(c, 400, 'Write a comment first.');
    const comment = {
      id: generateId('com'), postId: post.id,
      parentId: typeof body.parentId === 'string' && ctx.state.comments.some((x) => x.id === body.parentId) ? body.parentId : undefined,
      authorId: ctx.meId, body: text, reactionsByUser: {}, createdAt: new Date().toISOString(),
    };
    ctx.state.comments.push(comment);
    notify(ctx.state, post.authorId, 'comment', ctx.meId, post.id, `${ctx.me.displayName} commented on your post`);
    if (comment.parentId) {
      const parent = ctx.state.comments.find((x) => x.id === comment.parentId);
      if (parent) notify(ctx.state, parent.authorId, 'comment', ctx.meId, post.id, `${ctx.me.displayName} replied to your comment`);
    }
    await save(ctx);
    return c.json({ ok: true, comment });
  });

  app.post('/api/social/comments/:id/react', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const comment = ctx.state.comments.find((x) => x.id === c.req.param('id'));
    if (!comment) return fail(c, 404, 'Comment not found');
    if (comment.reactionsByUser[ctx.meId]) delete comment.reactionsByUser[ctx.meId];
    else comment.reactionsByUser[ctx.meId] = true;
    await save(ctx);
    return c.json({ ok: true, reactionsByUser: comment.reactionsByUser });
  });

  app.delete('/api/social/comments/:id', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const comment = ctx.state.comments.find((x) => x.id === c.req.param('id'));
    if (!comment) return fail(c, 404, 'Comment not found');
    const post = ctx.state.posts.find((p) => p.id === comment.postId);
    if (comment.authorId !== ctx.meId && post?.authorId !== ctx.meId && !ctx.isAdmin) return fail(c, 403, 'You cannot delete this comment.');
    comment.deleted = true;
    comment.body = '';
    await save(ctx);
    return c.json({ ok: true });
  });

  // ---------- connections ----------

  app.post('/api/social/follow', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const body = await c.req.json().catch(() => ({}));
    const targetId = clean(body.targetId, 160);
    const target = ctx.state.users.find((u) => u.id === targetId);
    if (!target || target.id === ctx.meId) return fail(c, 400, 'Choose a student to follow.');
    if (isBlockedBetween(ctx.state.blocks, ctx.meId, targetId)) return fail(c, 403, 'This user is blocked.');
    const idx = ctx.state.follows.findIndex((f) => f.followerId === ctx.meId && f.followingId === targetId);
    if (idx >= 0) ctx.state.follows.splice(idx, 1);
    else {
      ctx.state.follows.push({ followerId: ctx.meId, followingId: targetId, createdAt: new Date().toISOString() });
      notify(ctx.state, targetId, 'follow', ctx.meId, ctx.meId, `${ctx.me.displayName} followed you`);
    }
    await save(ctx);
    return c.json({ ok: true, following: idx < 0 });
  });

  app.post('/api/social/friend-request', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const body = await c.req.json().catch(() => ({}));
    const targetId = clean(body.targetId, 160);
    const target = ctx.state.users.find((u) => u.id === targetId);
    if (!target || target.id === ctx.meId) return fail(c, 400, 'Choose a student.');
    if (areFriends(ctx.state.friendships, ctx.meId, targetId)) return fail(c, 400, 'You are already friends.');
    if (isBlockedBetween(ctx.state.blocks, ctx.meId, targetId)) return fail(c, 403, 'This user is blocked.');
    const pending = ctx.state.friendRequests.find((r) => r.status === 'pending' &&
      ((r.fromUserId === ctx.meId && r.toUserId === targetId) || (r.fromUserId === targetId && r.toUserId === ctx.meId)));
    if (pending) return fail(c, 400, 'A friend request is already pending between you.');
    ctx.state.friendRequests.push({ id: generateId('fr'), fromUserId: ctx.meId, toUserId: targetId, status: 'pending', createdAt: new Date().toISOString() });
    notify(ctx.state, targetId, 'friend_request', ctx.meId, ctx.meId, `${ctx.me.displayName} sent you a friend request`);
    await save(ctx);
    return c.json({ ok: true });
  });

  app.post('/api/social/friend-respond', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const body = await c.req.json().catch(() => ({}));
    const request = ctx.state.friendRequests.find((r) => r.id === clean(body.requestId, 160) && r.toUserId === ctx.meId && r.status === 'pending');
    if (!request) return fail(c, 404, 'Friend request not found');
    if (body.accept) {
      request.status = 'accepted';
      ctx.state.friendships.push({ id: generateId('fs'), userA: request.fromUserId, userB: ctx.meId, createdAt: new Date().toISOString() });
      if (!isFollowing(ctx.state.follows, ctx.meId, request.fromUserId)) ctx.state.follows.push({ followerId: ctx.meId, followingId: request.fromUserId, createdAt: new Date().toISOString() });
      if (!isFollowing(ctx.state.follows, request.fromUserId, ctx.meId)) ctx.state.follows.push({ followerId: request.fromUserId, followingId: ctx.meId, createdAt: new Date().toISOString() });
      notify(ctx.state, request.fromUserId, 'friend_accept', ctx.meId, ctx.meId, `${ctx.me.displayName} accepted your friend request`);
    } else {
      request.status = 'rejected';
    }
    await save(ctx);
    return c.json({ ok: true });
  });

  app.post('/api/social/unfriend', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const body = await c.req.json().catch(() => ({}));
    const targetId = clean(body.targetId, 160);
    ctx.state.friendships = ctx.state.friendships.filter((f) => !((f.userA === ctx.meId && f.userB === targetId) || (f.userA === targetId && f.userB === ctx.meId)));
    await save(ctx);
    return c.json({ ok: true });
  });

  app.post('/api/social/block', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const body = await c.req.json().catch(() => ({}));
    const targetId = clean(body.targetId, 160);
    if (!ctx.state.users.some((u) => u.id === targetId) || targetId === ctx.meId) return fail(c, 400, 'Choose a student to block.');
    if (body.action === 'unblock') {
      ctx.state.blocks = ctx.state.blocks.filter((b) => !(b.blockerId === ctx.meId && b.blockedId === targetId));
    } else {
      if (!ctx.state.blocks.some((b) => b.blockerId === ctx.meId && b.blockedId === targetId)) {
        ctx.state.blocks.push({ blockerId: ctx.meId, blockedId: targetId, createdAt: new Date().toISOString() });
      }
      ctx.state.follows = ctx.state.follows.filter((f) => !((f.followerId === ctx.meId && f.followingId === targetId) || (f.followerId === targetId && f.followingId === ctx.meId)));
      ctx.state.friendships = ctx.state.friendships.filter((f) => !((f.userA === ctx.meId && f.userB === targetId) || (f.userA === targetId && f.userB === ctx.meId)));
    }
    await save(ctx);
    return c.json({ ok: true });
  });

  // ---------- groups & events ----------

  app.post('/api/social/groups', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const body = await c.req.json().catch(() => ({}));
    const name = clean(body.name, 120);
    if (!name) return fail(c, 400, 'Give the group a name.');
    const group = {
      id: generateId('grp'), name,
      description: clean(body.description, 600),
      category: clean(body.category, 80) || 'General',
      visibility: body.visibility === 'private' ? 'private' as const : 'public' as const,
      rules: cleanList(body.rules, 8, 200),
      memberIds: [ctx.meId], pendingIds: [], adminIds: [ctx.meId],
      hue: Math.floor(Math.random() * 360), createdAt: new Date().toISOString(),
    };
    ctx.state.groups.unshift(group);
    await save(ctx);
    return c.json({ ok: true, group });
  });

  app.post('/api/social/groups/:id/join', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const group = ctx.state.groups.find((g) => g.id === c.req.param('id'));
    if (!group) return fail(c, 404, 'Group not found');
    const body = await c.req.json().catch(() => ({}));
    // Group admins approve pending requests.
    const approving = clean(body.approveUserId, 160);
    if (approving && group.adminIds.includes(ctx.meId)) {
      group.pendingIds = group.pendingIds.filter((id) => id !== approving);
      if (!group.memberIds.includes(approving)) group.memberIds.push(approving);
      notify(ctx.state, approving, 'group', ctx.meId, group.id, `You were accepted into ${group.name}`);
      await save(ctx);
      return c.json({ ok: true, group });
    }
    if (group.visibility === 'private') {
      if (!group.pendingIds.includes(ctx.meId) && !group.memberIds.includes(ctx.meId)) group.pendingIds.push(ctx.meId);
      for (const adminId of group.adminIds) notify(ctx.state, adminId, 'group', ctx.meId, group.id, `${ctx.me.displayName} asked to join ${group.name}`);
    } else if (!group.memberIds.includes(ctx.meId)) {
      group.memberIds.push(ctx.meId);
      notify(ctx.state, group.adminIds[0], 'group', ctx.meId, group.id, `${ctx.me.displayName} joined ${group.name}`);
    }
    await save(ctx);
    return c.json({ ok: true, group });
  });

  app.post('/api/social/groups/:id/leave', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const group = ctx.state.groups.find((g) => g.id === c.req.param('id'));
    if (!group) return fail(c, 404, 'Group not found');
    group.memberIds = group.memberIds.filter((id) => id !== ctx.meId);
    group.pendingIds = group.pendingIds.filter((id) => id !== ctx.meId);
    if (group.adminIds.includes(ctx.meId)) group.adminIds = group.adminIds.filter((id) => id !== ctx.meId);
    if (group.memberIds.length && group.adminIds.length === 0) group.adminIds = [group.memberIds[0]];
    await save(ctx);
    return c.json({ ok: true, group });
  });

  app.post('/api/social/events/:id/rsvp', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const ev = ctx.state.events.find((e) => e.id === c.req.param('id'));
    if (!ev) return fail(c, 404, 'Event not found');
    const body = await c.req.json().catch(() => ({}));
    const mode = body.mode === 'interested' ? 'interested' : body.mode === 'none' ? 'none' : 'attending';
    ev.attendingIds = ev.attendingIds.filter((id) => id !== ctx.meId);
    ev.interestedIds = ev.interestedIds.filter((id) => id !== ctx.meId);
    if (mode === 'attending') ev.attendingIds.push(ctx.meId);
    if (mode === 'interested') ev.interestedIds.push(ctx.meId);
    await save(ctx);
    return c.json({ ok: true, event: ev });
  });

  app.post('/api/social/stories', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const body = await c.req.json().catch(() => ({}));
    const caption = clean(body.caption, 200);
    if (!caption) return fail(c, 400, 'Add a caption to your story.');
    const story = {
      id: generateId('story'), authorId: ctx.meId, caption,
      imageUrl: typeof body.imageUrl === 'string' && (body.imageUrl.startsWith('data:image/') || body.imageUrl.startsWith('http') || body.imageUrl.startsWith('/')) && body.imageUrl.length <= 400000 ? body.imageUrl : undefined,
      hue: typeof body.hue === 'number' ? body.hue : ctx.me.hue,
      viewedBy: [], createdAt: new Date().toISOString(),
    };
    ctx.state.stories.push(story);
    await save(ctx);
    return c.json({ ok: true, story });
  });

  app.post('/api/social/stories/:id/view', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const story = ctx.state.stories.find((s) => s.id === c.req.param('id'));
    if (story && !story.viewedBy.includes(ctx.meId)) { story.viewedBy.push(ctx.meId); await save(ctx); }
    return c.json({ ok: true });
  });

  // ---------- messages ----------

  app.post('/api/social/conversations', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const body = await c.req.json().catch(() => ({}));
    const targetId = clean(body.targetId, 160);
    const target = ctx.state.users.find((u) => u.id === targetId);
    if (!target) return fail(c, 404, 'Student not found');
    if (!canSendMessage(ctx.state, ctx.meId, target)) return fail(c, 403, `${target.displayName} is not accepting messages from you right now.`);
    const existing = ctx.state.conversations.find((cv) => !cv.isGroup && cv.participantIds.length === 2 && cv.participantIds.includes(ctx.meId) && cv.participantIds.includes(targetId));
    if (existing) return c.json({ ok: true, conversation: existing });
    const conversation = {
      id: generateId('conv'), isGroup: false,
      participantIds: [ctx.meId, targetId], mutedBy: [], updatedAt: new Date().toISOString(),
    };
    ctx.state.conversations.push(conversation);
    await save(ctx);
    return c.json({ ok: true, conversation });
  });

  app.post('/api/social/conversations/:id/messages', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    if (rateLimited(`msg:${ctx.meId}`, 60)) return fail(c, 429, 'You are messaging too quickly.');
    const conversation = ctx.state.conversations.find((cv) => cv.id === c.req.param('id'));
    if (!conversation?.participantIds.includes(ctx.meId)) return fail(c, 404, 'Conversation not found');
    const other = conversation.participantIds.find((id) => id !== ctx.meId);
    if (other && isBlockedBetween(ctx.state.blocks, ctx.meId, other)) return fail(c, 403, 'This user is blocked.');
    const body = await c.req.json().catch(() => ({}));
    const text = clean(body.body, 3000);
    if (!text) return fail(c, 400, 'Write a message first.');
    const message = {
      id: generateId('msg'), conversationId: conversation.id, senderId: ctx.meId, body: text,
      reactionsByUser: {}, readBy: [ctx.meId], createdAt: new Date().toISOString(),
    };
    ctx.state.messages.push(message);
    conversation.updatedAt = message.createdAt;
    for (const pid of conversation.participantIds) {
      if (pid !== ctx.meId) notify(ctx.state, pid, 'message', ctx.meId, conversation.id, `${ctx.me.displayName} sent you a message`);
    }
    await save(ctx);
    return c.json({ ok: true, message });
  });

  app.post('/api/social/conversations/:id/read', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const conversation = ctx.state.conversations.find((cv) => cv.id === c.req.param('id'));
    if (!conversation?.participantIds.includes(ctx.meId)) return fail(c, 404, 'Conversation not found');
    for (const m of ctx.state.messages) {
      if (m.conversationId === conversation.id && !m.readBy.includes(ctx.meId)) m.readBy.push(ctx.meId);
    }
    await save(ctx);
    return c.json({ ok: true });
  });

  // ---------- profile, notifications, reports ----------

  app.patch('/api/social/profile', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const body = await c.req.json().catch(() => ({}));
    const me = ctx.me; // identity/role/isPseudo are never client-editable
    if (typeof body.headline === 'string') me.headline = clean(body.headline, 160);
    if (typeof body.bio === 'string') me.bio = clean(body.bio, 500);
    if (typeof body.institution === 'string') me.institution = clean(body.institution, 160);
    if (typeof body.faculty === 'string') me.faculty = clean(body.faculty, 120);
    if (typeof body.academicLevel === 'string') me.academicLevel = clean(body.academicLevel, 60);
    if (typeof body.roleLabel === 'string') me.roleLabel = clean(body.roleLabel, 80);
    if (typeof body.website === 'string') me.website = clean(body.website, 200);
    if (typeof body.hue === 'number' && Number.isFinite(body.hue)) me.hue = Math.round(body.hue) % 360;
    if (Array.isArray(body.skills)) me.skills = cleanList(body.skills, 12, 60);
    if (Array.isArray(body.interests)) me.interests = cleanList(body.interests, 12, 60);
    if (Array.isArray(body.achievements)) me.achievements = cleanList(body.achievements, 8, 160);
    if (body.privacy && typeof body.privacy === 'object') {
      const p = body.privacy;
      if (['public', 'connections', 'private'].includes(p.profileVisibility)) me.privacy.profileVisibility = p.profileVisibility;
      if (typeof p.showInstitution === 'boolean') me.privacy.showInstitution = p.showInstitution;
      if (typeof p.showOnlineStatus === 'boolean') me.privacy.showOnlineStatus = p.showOnlineStatus;
      if (['everyone', 'followers', 'friends'].includes(p.allowMessagesFrom)) me.privacy.allowMessagesFrom = p.allowMessagesFrom;
    }
    await save(ctx);
    return c.json({ ok: true, me });
  });

  app.post('/api/social/notifications/read-all', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    for (const n of ctx.state.notifications) if (n.userId === ctx.meId) n.read = true;
    await save(ctx);
    return c.json({ ok: true });
  });

  app.post('/api/social/reports', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const body = await c.req.json().catch(() => ({}));
    const targetType = clean(body.targetType, 30);
    if (!['post', 'comment', 'user', 'group', 'message'].includes(targetType)) return fail(c, 400, 'Say what you are reporting.');
    const report = {
      id: generateId('rep'), reporterId: ctx.meId, targetType: targetType as never,
      targetId: clean(body.targetId, 160), reason: clean(body.reason, 200) || 'Inappropriate content',
      details: clean(body.details, 800), status: 'open' as const, createdAt: new Date().toISOString(),
    };
    ctx.state.reports.push(report);
    await save(ctx);
    return c.json({ ok: true, report });
  });

  // ---------- AI writing help ----------

  app.post('/api/social/ai', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    if (rateLimited(`ai:${ctx.meId}`, 20)) return fail(c, 429, 'AI help is resting for a moment — try again in a minute.');
    const body = await c.req.json().catch(() => ({}));
    const actions: SocialAiAction[] = ['grammar', 'improve', 'shorten', 'expand', 'ideas', 'titles', 'outline', 'summary', 'hashtags', 'bio', 'explain', 'draft', 'reply'];
    const action = (actions.includes(body.action) ? body.action : 'grammar') as SocialAiAction;
    const result = await runSocialAi(ctx.env, {
      action,
      text: clean(body.text, 6000),
      topic: clean(body.topic, 500),
      tone: ['professional', 'friendly', 'academic', 'bold'].includes(body.tone) ? body.tone : 'professional',
    });
    return c.json(result);
  });

  // ---------- Social Admin (separate admin.html page) ----------

  function adminGuard(c: any, ctx: NonNullable<Awaited<ReturnType<typeof loadFor>>>) {
    return ctx.isAdmin ? null : fail(c, 403, 'Social Admin is for Fire Counsel administrators. (In local preview with sample sign-in, admin actions are allowed so you can try the manager.)');
  }

  app.get('/api/social/admin/overview', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const denied = adminGuard(c, ctx);
    if (denied) return denied;
    const { state, store } = ctx;
    const nameOf = (id: string) => state.users.find((u) => u.id === id)?.displayName ?? id;
    return c.json({
      mode: store.mode,
      counts: {
        profiles: state.users.length,
        pseudoProfiles: state.users.filter((u) => u.isPseudo).length,
        realProfiles: state.users.filter((u) => !u.isPseudo).length,
        posts: state.posts.filter((p) => p.status === 'published').length,
        articles: state.posts.filter((p) => p.status === 'published' && p.type === 'article').length,
        comments: state.comments.filter((x) => !x.deleted).length,
        groups: state.groups.length,
        conversations: state.conversations.length,
        messages: state.messages.length,
        openReports: state.reports.filter((r) => r.status === 'open').length,
      },
      pseudoUsers: state.users.filter((u) => u.isPseudo).map((u) => ({
        ...u,
        postCount: state.posts.filter((p) => p.authorId === u.id).length,
        commentCount: state.comments.filter((x) => x.authorId === u.id).length,
      })),
      users: state.users.map((u) => ({
        id: u.id, username: u.username, displayName: u.displayName, headline: u.headline,
        institution: u.institution, isPseudo: u.isPseudo, role: u.role, verified: u.verified,
        postCount: state.posts.filter((p) => p.authorId === u.id && p.status === 'published').length,
      })),
      reports: state.reports.slice().reverse().map((r) => ({
        ...r, reporterName: nameOf(r.reporterId),
        targetSummary: r.targetType === 'post' ? (state.posts.find((p) => p.id === r.targetId)?.title ?? state.posts.find((p) => p.id === r.targetId)?.body.slice(0, 120) ?? r.targetId)
          : r.targetType === 'user' ? nameOf(r.targetId) : r.targetId,
      })),
      auditLogs: state.auditLogs.slice(-40).reverse(),
    });
  });

  app.delete('/api/social/admin/users/:id', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const denied = adminGuard(c, ctx);
    if (denied) return denied;
    const targetId = c.req.param('id');
    if (targetId === ctx.meId) return fail(c, 400, 'You cannot delete your own profile from the admin manager.');
    const target = ctx.state.users.find((u) => u.id === targetId);
    if (!target) return fail(c, 404, 'Profile not found');
    const s = ctx.state;
    const postIds = new Set(s.posts.filter((p) => p.authorId === targetId).map((p) => p.id));
    s.posts = s.posts.filter((p) => p.authorId !== targetId);
    s.comments = s.comments.filter((cm) => cm.authorId !== targetId && !postIds.has(cm.postId));
    s.messages = s.messages.filter((m) => m.senderId !== targetId);
    s.conversations = s.conversations.filter((cv) => !cv.participantIds.includes(targetId));
    s.follows = s.follows.filter((f) => f.followerId !== targetId && f.followingId !== targetId);
    s.friendRequests = s.friendRequests.filter((r) => r.fromUserId !== targetId && r.toUserId !== targetId);
    s.friendships = s.friendships.filter((f) => f.userA !== targetId && f.userB !== targetId);
    s.blocks = s.blocks.filter((b) => b.blockerId !== targetId && b.blockedId !== targetId);
    s.bookmarks = s.bookmarks.filter((b) => b.userId !== targetId && !postIds.has(b.postId));
    s.notifications = s.notifications.filter((n) => n.userId !== targetId && n.actorId !== targetId);
    s.stories = s.stories.filter((st) => st.authorId !== targetId);
    for (const g of s.groups) {
      g.memberIds = g.memberIds.filter((id) => id !== targetId);
      g.pendingIds = g.pendingIds.filter((id) => id !== targetId);
      g.adminIds = g.adminIds.filter((id) => id !== targetId);
      if (g.memberIds.length && !g.adminIds.length) g.adminIds = [g.memberIds[0]];
    }
    s.groups = s.groups.filter((g) => g.memberIds.length > 0);
    s.users = s.users.filter((u) => u.id !== targetId);
    audit(s, ctx.me, target.isPseudo ? 'admin.delete_pseudo_user' : 'admin.delete_user', targetId,
      `Deleted ${target.isPseudo ? 'pseudo' : ''} profile ${target.displayName} (@${target.username}) and their social content`);
    await save(ctx);
    return c.json({ ok: true, deleted: target.displayName, wasPseudo: target.isPseudo });
  });

  app.post('/api/social/admin/purge-pseudo', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const denied = adminGuard(c, ctx);
    if (denied) return denied;
    const s = ctx.state;
    const pseudoIds = new Set(s.users.filter((u) => u.isPseudo).map((u) => u.id));
    if (!pseudoIds.size) return c.json({ ok: true, deleted: 0 });
    const postIds = new Set(s.posts.filter((p) => pseudoIds.has(p.authorId)).map((p) => p.id));
    s.posts = s.posts.filter((p) => !pseudoIds.has(p.authorId));
    s.comments = s.comments.filter((cm) => !pseudoIds.has(cm.authorId) && !postIds.has(cm.postId));
    s.messages = s.messages.filter((m) => !pseudoIds.has(m.senderId));
    s.conversations = s.conversations.filter((cv) => !cv.participantIds.some((id) => pseudoIds.has(id)));
    s.follows = s.follows.filter((f) => !pseudoIds.has(f.followerId) && !pseudoIds.has(f.followingId));
    s.friendRequests = s.friendRequests.filter((r) => !pseudoIds.has(r.fromUserId) && !pseudoIds.has(r.toUserId));
    s.friendships = s.friendships.filter((f) => !pseudoIds.has(f.userA) && !pseudoIds.has(f.userB));
    s.blocks = s.blocks.filter((b) => !pseudoIds.has(b.blockerId) && !pseudoIds.has(b.blockedId));
    s.bookmarks = s.bookmarks.filter((b) => !pseudoIds.has(b.userId) && !postIds.has(b.postId));
    s.notifications = s.notifications.filter((n) => !pseudoIds.has(n.userId) && !(n.actorId && pseudoIds.has(n.actorId)));
    s.stories = s.stories.filter((st) => !pseudoIds.has(st.authorId));
    for (const g of s.groups) {
      g.memberIds = g.memberIds.filter((id) => !pseudoIds.has(id));
      g.pendingIds = g.pendingIds.filter((id) => !pseudoIds.has(id));
      g.adminIds = g.adminIds.filter((id) => !pseudoIds.has(id));
      if (g.memberIds.length && !g.adminIds.length) g.adminIds = [g.memberIds[0]];
    }
    s.groups = s.groups.filter((g) => g.memberIds.length > 0);
    s.users = s.users.filter((u) => !pseudoIds.has(u.id));
    audit(s, ctx.me, 'admin.purge_pseudo_users', 'fc_social', `Deleted ${pseudoIds.size} pseudo demo profiles and their content`);
    await save(ctx);
    return c.json({ ok: true, deleted: pseudoIds.size });
  });

  app.post('/api/social/admin/reseed-pseudo', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const denied = adminGuard(c, ctx);
    if (denied) return denied;
    const { createSocialSeed } = await import('../shared/socialSeed.ts');
    const seed = createSocialSeed();
    const have = new Set(ctx.state.users.map((u) => u.id));
    const missing = seed.users.filter((u: SocialProfile) => !have.has(u.id));
    for (const u of missing) ctx.state.users.push(u);
    const havePosts = new Set(ctx.state.posts.map((p) => p.id));
    for (const p of seed.posts) if (!havePosts.has(p.id)) ctx.state.posts.push(p);
    const haveComments = new Set(ctx.state.comments.map((x) => x.id));
    for (const cm of seed.comments) if (!haveComments.has(cm.id)) ctx.state.comments.push(cm);
    const haveGroups = new Set(ctx.state.groups.map((g) => g.id));
    for (const g of seed.groups) if (!haveGroups.has(g.id)) ctx.state.groups.push(g);
    audit(ctx.state, ctx.me, 'admin.reseed_pseudo', 'fc_social', `Restored ${missing.length} pseudo demo profiles`);
    await save(ctx);
    return c.json({ ok: true, restored: missing.length });
  });

  app.post('/api/social/admin/reports/:id/resolve', async (c: any) => {
    const ctx = await loadFor(c);
    if (!ctx) return fail(c, 401, 'Authentication required');
    const denied = adminGuard(c, ctx);
    if (denied) return denied;
    const report = ctx.state.reports.find((r) => r.id === c.req.param('id'));
    if (!report) return fail(c, 404, 'Report not found');
    const body = await c.req.json().catch(() => ({}));
    const action = body.action === 'dismiss' ? 'dismissed' : 'resolved';
    report.status = action;
    report.resolutionNote = clean(body.note, 400);
    report.resolvedBy = ctx.meId;
    report.resolvedAt = new Date().toISOString();
    if (body.removeContent && report.targetType === 'post') {
      const post = ctx.state.posts.find((p) => p.id === report.targetId);
      if (post) { post.status = 'removed'; post.updatedAt = new Date().toISOString(); }
    }
    if (body.removeContent && report.targetType === 'comment') {
      const cm = ctx.state.comments.find((x) => x.id === report.targetId);
      if (cm) { cm.deleted = true; cm.body = ''; }
    }
    audit(ctx.state, ctx.me, `admin.report_${action}`, report.id, clean(body.note, 300) || `Report on ${report.targetType} ${report.targetId} ${action}`);
    await save(ctx);
    return c.json({ ok: true, report });
  });
}
