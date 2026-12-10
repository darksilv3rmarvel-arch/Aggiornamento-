# Security Specification — NOVA AI Personal Cloud Sync

## 1. Data Invariants
1. All cloud-synced NOVA data lives exclusively under `/users/{userId}/...`, where `{userId}` MUST equal `request.auth.uid`.
2. User workspace writes (`private/profile`, `memories`, `projects`, `tasks`, `chatSessions`, `conversations`, `settings/preferences`, `usage/stats`) require either:
   - an authenticated, email-verified user (`!isAnonymousUser() && request.auth.token.email_verified == true`), OR
   - a Firebase Anonymous user (`request.auth.token.firebase.sign_in_provider == 'anonymous'`) restricted strictly to their own `{userId}` (`request.auth.uid == userId`).
3. Administrative, directory, invite, global config, release metadata, and telemetry collections (`/admins`, `/userAccounts`, `/accountInvites`, `/appConfig`, `/appMeta`, `/adminMeta`, `/usageDaily`) strictly forbid anonymous sessions (`isEmailVerified()` requires `!isAnonymousUser()`) and remain blocked from non-Manager users.
4. Private profile and PII (`email`, `displayName`) live strictly under `/users/{userId}/private/{profileId}` with owner-only read/write access (never readable by other signed-in or anonymous users).
5. Every document ID (`profileId`, `memoryId`, `projectId`, `taskId`, `sessionId`, `messageId`, `settingId`, `usageId`) must pass `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, length 1..128) on single-document operations.
6. Every `ownerId` field must match `request.auth.uid` on create and remain immutable on update.
7. Every `chatSessions` document (`title`, `startedAt`, `lastActivityAt`, `pinned`), every `conversations` document, `settings/preferences`, `usage/stats`, and optional `activeChatId` on `profile` must pass type, regex, and length checks matching `firebase-blueprint.json`.
8. Temporal integrity: `createdAt == request.time` on create (and immutable on update); `updatedAt == request.time` on both create and update.
9. Every string, number, and boolean field enforces strict type and length boundaries synchronized with `firebase-blueprint.json` and client sanitization helpers.
10. `allow list` rules explicitly enforce `isOwner(userId) && isVerifiedOrAnonymousUser() && isAccountActive() && resource.data.ownerId == request.auth.uid`.

## 2. The "Dirty Dozen" + Role & Anonymous Isolation Payloads (Adversarial Verification Cases)
1. **Unauthenticated read/write**: `auth = null` attempting `get` or `create` on `/users/u1/memories/m1` -> `PERMISSION_DENIED`.
2. **Unverified email write (non-anonymous)**: `auth = { uid: 'u1', token: { email_verified: false, firebase: { sign_in_provider: 'password' } } }` attempting `create` -> `PERMISSION_DENIED`.
3. **Cross-tenant read/list**: User `u2` (verified or anonymous) attempting `get` or `list` on `/users/u1/private/profile` or `/users/u1/memories` -> `PERMISSION_DENIED`.
4. **OwnerId spoofing on create**: User `u1` (verified or anonymous) sending `{ ownerId: 'u2', ... }` under `/users/u1/memories/m1` -> `PERMISSION_DENIED`.
5. **Shadow / Ghost field injection**: User `u1` adding `{ isAdmin: true }` or `{ role: 'superuser' }` alongside valid fields on create or update -> `PERMISSION_DENIED`.
6. **ID poisoning**: User `u1` attempting to create `/users/u1/memories/bad$id%20withspaces` or >128 chars -> `PERMISSION_DENIED`.
7. **Timestamp forgery**: User `u1` passing client timestamp `createdAt: '2020-01-01'` instead of `request.time` -> `PERMISSION_DENIED`.
8. **Immutable field mutation**: User `u1` attempting to modify `createdAt` or `ownerId` during `update` -> `PERMISSION_DENIED`.
9. **Oversized string Denial-of-Wallet**: User `u1` sending a `text` string > 2000 chars in `memories` or > 500 chars in `tasks` -> `PERMISSION_DENIED`.
10. **Invalid enum poisoning**: User `u1` sending `voiceName: 'InvalidVoice'` or `preferredModel: 'hacked'` -> `PERMISSION_DENIED`.
11. **Type confusion on update**: User `u1` updating `done` on `/users/u1/tasks/t1` with string `'true'` instead of boolean `true` -> `PERMISSION_DENIED`.
12. **Catch-all & anonymous admin escalation probes**: Authenticated `u1` or anonymous user attempting to read/write `/admins/{uid}`, `/userAccounts/{uid}`, `/appConfig/globalSettings`, `/adminMeta/releaseWorkspace`, or `/usageDaily/{date}` -> `PERMISSION_DENIED`.
