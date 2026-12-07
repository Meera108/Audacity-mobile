# Security Specification & Payload-First TDD

## 1. Data Invariants
1. A user document at `/users/{userId}` can only be read, created, or updated by the verified user whose `request.auth.uid == userId`. No user can list `/users`.
2. A project at `/projects/{projectId}` must have `ownerId == request.auth.uid`, valid ID format (`^[a-zA-Z0-9_\-]+$`), valid sample rate (`44100`, `48000`, or `96000`), and server-enforced timestamps (`createdAt == request.time` on create, `updatedAt == request.time` on update).
3. Subcollections (`/projects/{projectId}/tracks/{trackId}`, `/projects/{projectId}/clips/{clipId}`, `/projects/{projectId}/chunks/{chunkId}`) enforce the Master Gate: the parent `/projects/{projectId}` document must exist and its `ownerId` must match `request.auth.uid`.
4. `ownerId`, `projectId`, `id`, and `createdAt` are immutable across updates.
5. List queries on `/projects` and its subcollections explicitly verify `resource.data.ownerId == request.auth.uid`.
6. Every string and list has strict `.size()` bounds; `AudioChunk.data` is strictly capped at 400,000 characters to prevent document-size exhaustion.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. **Unauthenticated Project Create**: `{ ownerId: "anon", title: "Hack" }` with `request.auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Create**: Verified flag `email_verified: false` -> `PERMISSION_DENIED`.
3. **Identity Spoofing on Project**: Signed in as `userA`, payload sets `ownerId: "userB"` -> `PERMISSION_DENIED`.
4. **Shadow Ghost Field on Project**: Valid project payload + `isAdmin: true` -> `PERMISSION_DENIED`.
5. **ID Poisoning**: Document ID `proj/../etc` or 200-char string -> `PERMISSION_DENIED`.
6. **Sample Rate Injection**: `sampleRate: 999999` -> `PERMISSION_DENIED`.
7. **Timestamp Forgery on Create**: `createdAt: "2020-01-01T00:00:00Z"` (not `request.time`) -> `PERMISSION_DENIED`.
8. **Cross-Tenant Track Create**: Signed in as `userB`, attempting to create track under `userA`'s project -> `PERMISSION_DENIED`.
9. **Owner Transfer on Update**: Signed in as `userA`, updating `ownerId` to `userB` -> `PERMISSION_DENIED`.
10. **PII Cross-Read**: Signed in as `userB`, attempting `get` on `/users/userA` -> `PERMISSION_DENIED`.
11. **Unscoped List Query**: Querying `/projects` without `where('ownerId', '==', uid)` -> `PERMISSION_DENIED`.
12. **Chunk Size Overflow**: Uploading `AudioChunk` with `data.size() > 400000` -> `PERMISSION_DENIED`.
