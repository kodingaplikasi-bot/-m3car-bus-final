# M3CAR Ecosystem Security Specification (Phase 0 TDD)

## 1. Core Data Invariants
1. **Strict Portal & Role Isolation**:
   - Central Admin (`kodingapliksi@gmail.com` with `email_verified == true` or `exists(/admins/$(uid))`) has full read/write oversight across `routes`, `buses`, `bosses`, `drivers`, `boss_topups`, `payment_qr`, `bookings`, `system_settings`, `audit_logs`, and `backups`.
   - Bus Owners (`BOS.M3CAR.ID`) can ONLY read/list `buses` where `ownerBossEmail == token.email`, `bookings` where `ownerBossEmail == token.email`, `drivers` where `ownerEmail == token.email`, and `boss_topups` where `ownerEmail == token.email` — strictly requiring `request.auth.token.email_verified == true`.
   - Conductors (`KONDEKTUR`) can ONLY read/list and check-in `bookings` where `conductorEmail == token.email` (`email_verified == true`) and update ONLY `status` (`booked -> checked_in`), `checkedInAt`, and `updatedAt`.
   - Users registering in `/users/{uid}` MUST match `request.auth.uid == userId`, cannot inject RBAC fields (`role`, `isAdmin`, `permissions`), and must preserve immutable `uid` and `createdAt`.
2. **Immutable Ticket Proof & Historical QR Preservation**:
   - Historical `bookings` must never have `qrToken`, `id`, `txId`, or `createdAt` overwritten by non-admins; permanent `delete` of `bookings` or `audit_logs` is forbidden on client SDKs (`allow delete: if false` on `bookings` and `audit_logs`).
3. **Strict Schema & Volumetric Guards**:
   - Every document ID uses `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).
   - Every string field enforces `.size()` bounds; every array enforces `.size() <= MAX` plus element type check.
   - All `create` writes enforce `keys().hasAll(...) && keys().hasOnly(...)`; all `update` writes begin with `isValid[Entity](incoming())` and constrain changes via `affectedKeys().hasOnly(...)`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unverified Admin Email Spoof (`bookings` read)**: User token has `email: "kodingapliksi@gmail.com"` with `email_verified: false` -> MUST return `PERMISSION_DENIED`.
2. **Self-Assigned Admin Escalation (`users/{uid}` create)**: Attacker writes `{ uid, displayName, email, role: "admin", isAdmin: true, createdAt, updatedAt }` -> MUST return `PERMISSION_DENIED` (`hasOnly` blocks ghost RBAC fields).
3. **Cross-Boss Bus Scraping (`buses` list/get)**: Boss A (`bosa@test.id`) queries `buses` belonging to `bosb@test.id` -> MUST return `PERMISSION_DENIED`.
4. **Cross-Boss Driver Creation (`drivers/{id}` create)**: Boss A attempts to create driver with `ownerEmail: "bosb@test.id"` -> MUST return `PERMISSION_DENIED`.
5. **Conductor Price Tampering (`bookings/{id}` update)**: Assigned conductor tries updating `totalPrice: 1000` alongside `status: "checked_in"` -> MUST return `PERMISSION_DENIED` (`affectedKeys().hasOnly(['status', 'checkedInAt', 'updatedAt'])`).
6. **Conductor Destructive Ticket Delete (`bookings/{id}` delete)**: Conductor or Boss tries `deleteDoc` on a booking proof -> MUST return `PERMISSION_DENIED`.
7. **Audit Log Tampering (`audit_logs/{id}` update/delete)**: Any user tries editing or deleting an audit log entry -> MUST return `PERMISSION_DENIED`.
8. **Malicious Path ID Poisoning (`routes/{longId}` create)**: Attacker sends 500-char ID or slashes/special chars -> MUST return `PERMISSION_DENIED` (`isValidId`).
9. **Client Timestamp Forgery (`boss_topups/{id}` create)**: Boss submits backdated `createdAt` not equal to `request.time` -> MUST return `PERMISSION_DENIED`.
10. **Negative / Overflow Top-up Injection (`boss_topups/{id}` create)**: Boss submits `amount: -500000` or `amount: 999999999999` -> MUST return `PERMISSION_DENIED`.
11. **Unbounded Array Resource Exhaustion (`routes/{id}` create)**: Payload injects 50+ stops into `stops` array -> MUST return `PERMISSION_DENIED` (`stops.size() <= 20`).
12. **Blanket Unauthenticated Booking Read (`bookings` list)**: Unauthenticated or ordinary signed-in passenger runs `getDocs(collection(db, 'bookings'))` -> MUST return `PERMISSION_DENIED`.
