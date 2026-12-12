/**
 * Phase 0 TDD Specification Tests for J & JK Creators Firestore Security Rules.
 * Run against Firebase Local Emulator Suite when @firebase/rules-unit-testing is available.
 */
export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  actor: { uid: string; emailVerified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Identity spoofing on story create',
    operation: 'create',
    path: 'stories/story-spoof',
    actor: { uid: 'attacker', emailVerified: true },
    payload: { ownerId: 'victim', title: 'Spoofed Story' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email blocked from creating story',
    operation: 'create',
    path: 'stories/story-unverified',
    actor: { uid: 'u1', emailVerified: false },
    payload: { ownerId: 'u1', title: 'Unverified' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Shadow field rejected on story create',
    operation: 'create',
    path: 'stories/story-shadow',
    actor: { uid: 'u1', emailVerified: true },
    payload: { ownerId: 'u1', title: 'Valid', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow field rejected on story update',
    operation: 'update',
    path: 'stories/story-1',
    actor: { uid: 'u1', emailVerified: true },
    payload: { title: 'Updated', ghostField: 'bad' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Cross-user PII profile read denied',
    operation: 'get',
    path: 'users/user-b',
    actor: { uid: 'user-a', emailVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'OAuth token vault completely denied to clients',
    operation: 'get',
    path: 'oauth_tokens/user-a',
    actor: { uid: 'user-a', emailVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Orphaned scene creation denied when story missing',
    operation: 'create',
    path: 'scenes/scene-orphan',
    actor: { uid: 'u1', emailVerified: true },
    payload: { ownerId: 'u1', storyId: 'does-not-exist', title: 'Orphan' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Cross-tenant script creation denied',
    operation: 'create',
    path: 'scripts/script-hijack',
    actor: { uid: 'attacker', emailVerified: true },
    payload: { ownerId: 'attacker', storyId: 'victim-story-1', title: 'Hijack' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'ID poisoning rejected (>128 chars or invalid chars)',
    operation: 'create',
    path: `stories/${'a'.repeat(160)}`,
    actor: { uid: 'u1', emailVerified: true },
    payload: { ownerId: 'u1', title: 'Long ID' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Client-spoofed timestamp rejected',
    operation: 'create',
    path: 'stories/story-time',
    actor: { uid: 'u1', emailVerified: true },
    payload: { ownerId: 'u1', title: 'Old', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Oversized tag array / SEO title value poisoning rejected',
    operation: 'update',
    path: 'metadata/meta-1',
    actor: { uid: 'u1', emailVerified: true },
    payload: { seoTitle: 'x'.repeat(250), tags: Array.from({ length: 45 }, (_, i) => `tag-${i}`) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Terminal published & processed YouTube upload locked against mutation',
    operation: 'update',
    path: 'youtube_uploads/upload-published',
    actor: { uid: 'u1', emailVerified: true },
    payload: { youtubeVideoId: 'tampered' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Shadow field and cross-owner write rejected on meme_comics',
    operation: 'create',
    path: 'meme_comics/meme-shadow',
    actor: { uid: 'attacker', emailVerified: true },
    payload: { ownerId: 'victim', title: 'Hijacked Comic', category: 'Everyday Relatable', panelsJson: '[]', status: 'ready', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
];
