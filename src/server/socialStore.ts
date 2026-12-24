// Fire Counsel Social storage — on its OWN new Neon database.
//
// Owner correction (supersedes the build prompt's "reuse the existing Neon"):
// Social does NOT share the Student workspace's DATABASE_URL. Set
// SOCIAL_DATABASE_URL to a NEW Neon project created for Social. The server
// then keeps every entity as a JSONB row in schema `fc_social` on THAT
// database (tables are created on first use; db/social-schema.sql is the
// same DDL for running by hand in the Neon SQL editor).
//
// Without SOCIAL_DATABASE_URL the app runs the seeded pseudo-world in memory
// (`preview_local`) so the product can be explored immediately. In-memory
// state in a Worker isolate is per-isolate and resets — production must set
// SOCIAL_DATABASE_URL. That limitation is stated in /api/health and the UI.
import type { DatabaseDriver } from './database.ts';
import { createSocialSeed } from '../shared/socialSeed.ts';
import type {
  BlockEdge, BookmarkEdge, Conversation, FollowEdge, FriendRequest, Friendship,
  SocialAuditEntry, SocialComment, SocialEvent, SocialGroup, SocialMessage,
  SocialNotification, SocialPost, SocialProfile, SocialReport, SocialState, Story,
} from '../shared/socialTypes.ts';

type CollectionKey = keyof SocialState;
type AnyRow = Record<string, unknown> & { id?: string };

interface CollectionDef { key: CollectionKey; table: string; idOf: (row: AnyRow) => string }

const COLLECTIONS: CollectionDef[] = [
  { key: 'users', table: 'users', idOf: (r) => String(r.id) },
  { key: 'posts', table: 'posts', idOf: (r) => String(r.id) },
  { key: 'comments', table: 'comments', idOf: (r) => String(r.id) },
  { key: 'follows', table: 'follows', idOf: (r) => `${r.followerId}__${r.followingId}` },
  { key: 'friendRequests', table: 'friend_requests', idOf: (r) => String(r.id) },
  { key: 'friendships', table: 'friendships', idOf: (r) => String(r.id) },
  { key: 'blocks', table: 'blocks', idOf: (r) => `${r.blockerId}__${r.blockedId}` },
  { key: 'bookmarks', table: 'bookmarks', idOf: (r) => `${r.userId}__${r.postId}` },
  { key: 'groups', table: 'groups', idOf: (r) => String(r.id) },
  { key: 'events', table: 'events', idOf: (r) => String(r.id) },
  { key: 'stories', table: 'stories', idOf: (r) => String(r.id) },
  { key: 'conversations', table: 'conversations', idOf: (r) => String(r.id) },
  { key: 'messages', table: 'messages', idOf: (r) => String(r.id) },
  { key: 'notifications', table: 'notifications', idOf: (r) => String(r.id) },
  { key: 'reports', table: 'reports', idOf: (r) => String(r.id) },
  { key: 'auditLogs', table: 'audit_logs', idOf: (r) => String(r.id) },
];

export interface SocialStore {
  mode: 'neon_new' | 'preview_local';
  load(): Promise<{ state: SocialState; previousIds: Map<string, Set<string>> }>;
  save(state: SocialState, previousIds: Map<string, Set<string>>): Promise<void>;
}

function emptyState(): SocialState {
  return {
    users: [], posts: [], comments: [], follows: [], friendRequests: [], friendships: [],
    blocks: [], bookmarks: [], groups: [], events: [], stories: [], conversations: [],
    messages: [], notifications: [], reports: [], auditLogs: [],
  };
}

function rowsOf(state: SocialState, key: CollectionKey): AnyRow[] {
  return state[key] as unknown as AnyRow[];
}

function idsByCollection(state: SocialState): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const c of COLLECTIONS) out.set(c.table, new Set(rowsOf(state, c.key).map((r) => c.idOf(r))));
  return out;
}

// ---------- in-memory (preview) ----------

const memoryGlobal = globalThis as unknown as { __fcSocialMemory?: SocialState };
function memoryState(): SocialState {
  memoryGlobal.__fcSocialMemory ??= createSocialSeed();
  return memoryGlobal.__fcSocialMemory;
}

export function createMemorySocialStore(): SocialStore {
  return {
    mode: 'preview_local',
    async load() {
      const state = structuredClone(memoryState()) as SocialState;
      return { state, previousIds: idsByCollection(state) };
    },
    async save(state) {
      memoryGlobal.__fcSocialMemory = structuredClone(state) as SocialState;
    },
  };
}

// ---------- Neon (new database) ----------

const ensured = new WeakSet<DatabaseDriver>();

async function ensureTables(driver: DatabaseDriver): Promise<void> {
  if (ensured.has(driver)) return;
  await driver.pool.query('CREATE SCHEMA IF NOT EXISTS fc_social');
  for (const c of COLLECTIONS) {
    // Table names are fixed constants above (never user input); quoted because
    // GROUPS is a SQL keyword.
    await driver.pool.query(
      `CREATE TABLE IF NOT EXISTS fc_social."${c.table}" (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
    );
  }
  ensured.add(driver);
}

export function createNeonSocialStore(driver: DatabaseDriver): SocialStore {
  const store: SocialStore = {
    mode: 'neon_new',
    async load() {
      await ensureTables(driver);
      const state = emptyState();
      for (const c of COLLECTIONS) {
        const res = await driver.pool.query(`SELECT data FROM fc_social."${c.table}" ORDER BY updated_at ASC`);
        const values = res.rows.map((r) => (typeof r.data === 'string' ? JSON.parse(r.data) : r.data));
        (state[c.key] as unknown[]) = values;
      }
      if (state.users.length === 0 && state.posts.length === 0) {
        const seeded = createSocialSeed();
        await store.save(seeded, idsByCollection(emptyState()));
        return { state: seeded, previousIds: idsByCollection(seeded) };
      }
      return { state, previousIds: idsByCollection(state) };
    },
    async save(state, previousIds) {
      await ensureTables(driver);
      for (const c of COLLECTIONS) {
        const keep = new Set<string>();
        for (const row of rowsOf(state, c.key)) {
          const id = c.idOf(row);
          keep.add(id);
          await driver.pool.query(
            `INSERT INTO fc_social."${c.table}" (id, data) VALUES ($1, $2::jsonb)
             ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
            [id, JSON.stringify(row)],
          );
        }
        const before = previousIds.get(c.table) ?? new Set<string>();
        for (const oldId of before) {
          if (!keep.has(oldId)) await driver.pool.query(`DELETE FROM fc_social."${c.table}" WHERE id = $1`, [oldId]);
        }
      }
    },
  };
  return store;
}

export function getSocialStore(env: { SOCIAL_DB?: DatabaseDriver | null }): SocialStore {
  return env.SOCIAL_DB ? createNeonSocialStore(env.SOCIAL_DB) : createMemorySocialStore();
}

/** Make sure the signed-in student has a social profile (same id = same person). */
export function ensureSocialProfile(
  state: SocialState,
  me: { id: string; fullName: string; username?: string; institution?: string; academicLevel?: string; avatarUrl?: string },
): SocialProfile {
  const existing = state.users.find((u) => u.id === me.id);
  if (existing) {
    existing.displayName = me.fullName || existing.displayName;
    if (me.avatarUrl) existing.avatarUrl = me.avatarUrl;
    if (me.institution && !existing.institution) existing.institution = me.institution;
    if (me.academicLevel && (!existing.academicLevel || existing.academicLevel === '300 Level')) existing.academicLevel = me.academicLevel;
    return existing;
  }
  const profile: SocialProfile = {
    id: me.id,
    username: (me.username || me.fullName || 'student').toLowerCase().replace(/[^a-z0-9_.]+/g, '') || 'student',
    displayName: me.fullName || 'Student',
    headline: [me.academicLevel, me.institution].filter(Boolean).join(' · ') || 'Fire Counsel student',
    bio: '',
    avatarUrl: me.avatarUrl,
    hue: 24,
    institution: me.institution ?? '',
    faculty: 'Faculty of Law',
    academicLevel: me.academicLevel ?? '',
    roleLabel: 'Law Student',
    skills: [],
    interests: [],
    achievements: [],
    website: '',
    verified: false,
    isPseudo: false,
    role: 'member',
    isOnline: true,
    privacy: { profileVisibility: 'public', showInstitution: true, showOnlineStatus: true, allowMessagesFrom: 'everyone' },
    createdAt: new Date().toISOString(),
  };
  state.users.push(profile);
  return profile;
}

// Re-exported so route code has one import surface for entity types.
export type {
  BlockEdge, BookmarkEdge, Conversation, FollowEdge, FriendRequest, Friendship,
  SocialAuditEntry, SocialComment, SocialEvent, SocialGroup, SocialMessage,
  SocialNotification, SocialPost, SocialProfile, SocialReport, Story,
};
