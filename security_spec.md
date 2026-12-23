# CivicPulse AI — Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Identity Integrity**: Every `users/{userId}`, `reports/{reportId}`, and `incidents/{incidentId}/reporters/{reporterId}` document created by a non-admin must match `request.auth.uid` and require `request.auth.token.email_verified == true`.
2. **No Self-Assigned Roles**: Users creating their profile in `users/{uid}` MUST set `role: "citizen"`. Only an existing admin (`isAdmin()`) can create/modify `admins/{uid}` or promote `users/{uid}.role` to `"admin"`.
3. **PII Isolation**: `users/{uid}` and `reports/{reportId}` are strictly restricted on `get`/`list` to the owner (`uid == request.auth.uid` / `reporter_id == request.auth.uid`) or `isAdmin()`.
4. **Atomic Complaint Submission & Grouping**: Citizens cannot arbitrarily modify `incidents/{incidentId}` report counts or priority scores. A citizen may only increment `total_complaints` by `+1` when simultaneously creating a brand-new `reports/{last_report_id}` owned by `request.auth.uid` referencing that exact `incident_id` (`existsAfter` + `!exists` guard) and updating `incidents/{incidentId}/reporters/{request.auth.uid}`.
5. **Admin-Only Progress Control**: Only `isAdmin()` can change `status`, `assigned_department_code`, `latest_public_update`, `resolution_notes`, write `statusHistory`, manage `recommendations`, modify `settings`, or delete documents.
6. **Temporal & Size Integrity**: Every write validates `createdAt`/`updatedAt == request.time`, document IDs match `^[a-zA-Z0-9_\-]+$` (<= 128 chars), and all strings are strictly bounded. Raw audio is never stored; `image_url` stores URL/path references only (<= 1000 chars).

## 2. "Dirty Dozen" Attack Payloads (Expected: `PERMISSION_DENIED`)
1. **Self-promotion**: Citizen creates `/users/{uid}` with `role: "admin"`.
2. **Role tampering**: Citizen updates `/users/{uid}` changing `role` from `"citizen"` to `"admin"`.
3. **Direct admin registry write**: Citizen writes `/admins/{uid}`.
4. **Cross-user PII read**: Citizen A reads `/users/{citizenB}`.
5. **Cross-user report scraping**: Citizen A lists `/reports` without `where('reporter_id', '==', uid)` or reads Citizen B's report.
6. **Report spoofing**: Citizen A creates `/reports/R1` with `reporter_id: "citizenB"`.
7. **Orphaned report**: Citizen creates `/reports/R2` referencing non-existent `incident_id: "INC-FAKE"`.
8. **Fake count inflation**: Citizen updates `/incidents/INC-1` setting `total_complaints: 999` without a matching new report transaction.
9. **Unauthorized status change**: Citizen updates `/incidents/INC-1` setting `status: "Resolved"`.
10. **Ghost/shadow field injection**: Citizen creates `/reports/R3` with extra field `isVerified: true`.
11. **ID poisoning / oversized string**: Citizen creates `/reports/` with a 150-char ID or 5000-char `original_text`.
12. **Client-forged timestamp**: Citizen creates `/reports/R4` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
