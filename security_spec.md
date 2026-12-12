# Security Specification — J & JK Creators Firestore Rules

## 1. Data Invariants

1. **Zero Public Reads / Global Default Deny**: Every document outside explicitly guarded user-owned collections is denied by `match /{document=**} { allow read, write: if false; }`.
2. **Server-Only Token Vault**: `/oauth_tokens/{tokenId}` denies all client read/write operations unconditionally. OAuth refresh and access tokens remain AES-256-GCM encrypted strictly on the backend server.
3. **Verified Identity & Ownership**: Every write requires `request.auth != null && request.auth.token.email_verified == true` and `ownerId == request.auth.uid`.
4. **PII Isolation**: `/users/{userId}` allows `get`, `create`, and `update` strictly when `userId == request.auth.uid`; `list` and `delete` are denied.
5. **Relational Parent Ownership**: Child documents (`scripts`, `scenes`, `scene_videos`, `final_videos`, `metadata`, `thumbnails`, `publishing_schedule`, `youtube_uploads`) can only be created when the referenced `/stories/{storyId}` document exists and belongs to `request.auth.uid`.
6. **Immutable Fields**: `ownerId`, `storyId` (where applicable), and `createdAt` can never be altered after creation.
7. **Temporal Integrity**: `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
8. **Locked Original Characters**: Original locked J & JK references (`isLockedOriginal == true`) cannot be deleted or have their `referenceImageUrl` or `code` mutated.
9. **Terminal State Locking**: Once a `youtube_uploads` document reaches `uploadStatus == 'published'` with `processingStatus == 'succeeded'`, no further mutations are permitted.
10. **Bounded Strings & Arrays**: Every string enforces an explicit `.size()` cap; every array enforces `.size() <= MAX` plus first-element type/size verification.
11. **Standalone Community Meme Comics**: `/meme_comics/{comicId}` enforces strict owner-only read/write, verified email, immutable `ownerId`/`createdAt`, bounded `panelsJson` (`<= 32000` chars) and `hashtags` (`<= 15`), and valid `status in ['draft', 'ready', 'posted']`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)

1. **Identity Spoofing on Story Create**: `{ ownerId: "victim-uid", title: "Hijack", ... }`
2. **Unverified Email Write**: Authenticated user with `email_verified: false` creating `/stories/s1`.
3. **Shadow Field Injection on Story Create**: Including ghost key `isAdmin: true` or `isVerified: true`.
4. **Shadow Field Update**: Updating `/stories/s1` with `{ title: "Ok", updatedAt: serverTimestamp(), ghost: 1 }`.
5. **PII Cross-User Read**: User A calling `get('/users/user-b')` or `list('/users')`.
6. **OAuth Token Vault Read/Write**: Any client reading or writing `/oauth_tokens/any`.
7. **Orphaned Scene Create**: Creating `/scenes/sc1` referencing a non-existent `storyId: "missing-story"`.
8. **Cross-Tenant Child Create**: User A creating `/scripts/k1` with `storyId` owned by User B.
9. **ID Poisoning**: Creating `/stories/<200-char-id>` or `/stories/bad$id`.
10. **Client-Spoofed Timestamp**: Creating `/stories/s1` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
11. **Oversized Array / Value Poisoning**: Updating `/metadata/m1` with `tags` containing 50 items or `seoTitle` exceeding 100 characters.
12. **Terminal State Mutation**: Modifying a `/youtube_uploads/u1` record whose `uploadStatus == 'published'` and `processingStatus == 'succeeded'`.
