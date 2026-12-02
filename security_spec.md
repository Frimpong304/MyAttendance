# UCC Attend Security Specification (Phase 0: Payload-First Security TDD)

## 1. Data Invariants
1. **Default Deny**: Any path not explicitly matched is denied for both read and write.
2. **PII Isolation**: User emails live exclusively in `/users/{userId}/private/contact`, readable only by the owning user or verified Admin.
3. **No Self-Assigned Roles**: Non-admin users may only register with `role == 'student'` and may never alter `role` or `isFlagged` on their own profile.
4. **TOTP Secret Secrecy**: `/sessions/{sessionId}/private/secret` is readable and writable exclusively by the session's owning lecturer or verified Admin. Students can only read rolling SHA-256 `activeTokenHashes` on `/sessions/{sessionId}`.
5. **Global Consistency & Atomicity**: A student check-in at `/checkins/{sessionId}__{uid}` can only be created when the referenced `/sessions/{sessionId}` exists, is `active`, and its `lecturerUid` matches the check-in's `lecturerUid`. Updating `attendeeCount` on `/sessions/{sessionId}` requires `existsAfter()` proof of the student's check-in document.
6. **Terminal State Locking**: Once a session reaches `status == 'ended'`, a device change request reaches `'approved' | 'rejected'`, a security flag reaches `'resolved'`, or a check-in reaches `'verified' | 'manual'`, non-admin updates are blocked.
7. **Temporal Integrity**: `createdAt`, `startedAt`, `boundAt`, and `updatedAt` timestamps must match `request.time`.
8. **Secure List Queries**: Every `allow list` evaluates `resource.data` directly without `get()` or `exists()` calls.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Role Escalation**: Student attempts `create` on `/users/stu1` with `role: "admin"`.
2. **Shadow Field Injection**: Student attempts `create` on `/users/stu1` adding ghost key `isSuperAdmin: true`.
3. **Unverified Admin Email Spoof**: User with email `paulfrimpong304@gmail.com` and `email_verified: false` attempts to list `/deviceChangeRequests`.
4. **Cross-User PII Read**: Student B attempts `get` on `/users/stuA/private/contact`.
5. **Student Steals TOTP Secret**: Student attempts `get` on `/sessions/sess1/private/secret`.
6. **Orphan Check-In Creation**: Student attempts `create` on `/checkins/nonexistent__stu1` referencing a non-existent session.
7. **Check-In to Ended Session**: Student attempts `create` on `/checkins/endedSess__stu1` where session `status == 'ended'`.
8. **Student Forges Manual Override**: Student attempts `create` on `/checkins/sess1__stu1` with `checkInMethod: "manual_override"`.
9. **Terminal State Re-Open**: Lecturer attempts `update` on `/sessions/endedSess` changing `status` back to `"active"`.
10. **Student Self-Approves Device Change**: Student updates `/deviceChangeRequests/req1` setting `status: "approved"`.
11. **Value Poisoning on Update**: Lecturer updates `/sessions/sess1` setting `activeTokenHashes` to a 5-element array (exceeding bound `<= 3`) or non-string element.
12. **ID Poisoning / Resource Exhaustion**: Attacker attempts `create` on `/securityFlags/` with a 200-char invalid document ID containing `$` and spaces.
