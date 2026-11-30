# Route Audit Report

**Date:** 2026-11-30  
**Reference:** `System_Requirements.md`, especially sections 2, 4, 5, 6, and 9  
**Scope:** Current Express API routes and focused checks performed during this session.

## Summary

The API is **not fully complete or fully verified** against the requirements. This report separates confirmed missing functionality, known behavior that does not meet the requirements, and routes that have not had an end-to-end check. Untested routes are not labeled broken solely because they were not tested.

No schema edits were made as part of the latest route-fix work. Favorites remain unavailable because the existing schema and generated database contract contain no Favorite model; persistent favorites cannot be implemented while keeping the schema unchanged.

## Confirmed missing functionality

| Requirement | Status | Notes |
|---|---|---|
| `POST /api/v1/auth/google` | Missing | No Google-auth route or verified-token exchange handler was found. |
| `GET /api/v1/favorites` | Missing | No Favorite model/table exists. |
| `POST /api/v1/favorites/:venueId` | Missing | No Favorite model/table exists. |
| `DELETE /api/v1/favorites/:venueId` | Missing | No Favorite model/table exists. |
| Persisted player notifications, unread count, and mark-read routes | Missing | No notification model/table or corresponding API routes exist. |
| OTP resend | Missing | Forgot/verify/reset handlers exist, but no resend endpoint is present. A resend route was intentionally not added per the user's instruction. |
| Admin seed and clean-slate Admin login | Missing/unverified | The clean database had no users, and no seed script/command was found. Admin login could not be verified. |

## Known issues or requirement mismatches

| Area | Finding | Impact |
|---|---|---|
| Refresh sessions/logout | Refresh credentials are signed JWTs in a cookie; there is no persisted hashed refresh-session record or server-side revocation. Logout clears the caller's cookie but cannot revoke a copied refresh token. | Does not satisfy the required hashed, rotated, revocable refresh-session behavior. |
| Password change | The controller changes the password, but the schema has no `passwordChangedAt` field. The auth middleware checks that property if present, so existing access tokens are not invalidated by the password change. | Old access tokens may remain usable until expiry. |
| Receipt privacy | Receipt URLs are returned in authorized booking detail responses as direct storage URLs. A bearer-token check protects the API response, but a directly accessible provider URL may be shared outside the API. | Private receipt access depends on provider delivery settings; this was not verified. |
| Receipt provider integration | JPG/PNG/PDF content checks and the 10 MB limit were tested. PDF upload/cleanup is configured to use Cloudinary `raw`, but the provider call was mocked. | A real PDF upload and authorized retrieval were not verified against Cloudinary. |
| Cancellation policy | Player cancellation and slot release were tested. No configurable cutoff or penalty was verified; the requirements explicitly leave this policy undecided. | Do not assume all cancellation timing/business rules are complete. |
| Duplicate/legacy route surface | Auth exposes both `/signup` and `/register`; venue and booking modules retain legacy listing/moderation/booking routes alongside the newer Owner/Admin routes. | Multiple paths can expose overlapping behavior and need a deliberate compatibility decision. |

## Focused checks that passed

These are focused checks only, not a complete route-by-route certification.

| Route/behavior | Result |
|---|---|
| `POST /api/v1/auth/register` | Created temporary test accounts successfully. |
| `GET/PATCH /api/v1/auth/me` | Profile read/update passed; attempted role modification was rejected. |
| `PATCH /api/v1/auth/change-password` | Password change and subsequent login with the new password passed. |
| `GET /api/v1/venues` | Search, city/sport/price filters, sorting validation, pagination, rating, and representative photo checks passed. |
| `GET /api/v1/venues/:id` | Gallery/rating detail and public exclusion of private payment recipient/internal fields passed. |
| `GET /api/v1/venues/:id/reviews` | Review result and player-field allowlisting passed. |
| Public venue availability search | A future Africa/Cairo date with generated available slots returned the test venue. |
| `POST /api/v1/bookings` and `PATCH /api/v1/bookings/:id/cancel` | Payment hold creation, Cairo timestamp persistence, cancellation, terminal transition rejection, and slot release passed. |
| Receipt validation | Unsupported type and file larger than 10 MB returned 400 before storage. |
| PDF storage selection | Mocked Cloudinary test confirmed PDF upload and cleanup use the `raw` resource type; no real provider upload was performed. |
| Static validation | Changed JavaScript passed `node --check`; `git diff --check` passed. |

Temporary test records were removed after the focused checks.

## Not fully verified

The following route groups were not exercised end-to-end in this follow-up. Their presence in the route files does not establish that every filter, transition, ownership boundary, and failure case works:

- Owner venue create/update/delete and photo cleanup on a real storage failure.
- Owner slot CRUD and blocked-slot conflict cases.
- Owner booking decisions, AuditLog counts, and receipt access for each role.
- Earnings, payout-account privacy, and overview calculations.
- Admin users/verification, venue moderation, booking decisions, categories, complaints, settings, reports/CSV, and overview.
- Actual Cloudinary image/PDF upload, deletion, and direct URL access controls.
- Full wrong-role and cross-user-ID probes for every protected route.
- Full lint/test suite; the repository does not define a usable lint script or test suite.

## Route inventory notes

Routes are mounted under `/api/v1`. Main route files:

- `src/routes/auth.route.js`
- `src/routes/venue.route.js`
- `src/routes/bookings.route.js`
- `src/routes/owner.route.js`
- `src/routes/admin.route.js`

All Owner routes are protected by router-level `protect` and `allowedTo("OWNER")`. All Admin routes are protected by router-level `protect` and `allowedTo("ADMIN")`. Public venue detail uses optional authentication so an owner can view their own pending venue while unrelated callers cannot.

## Recommended next work

1. Decide whether schema changes are allowed for favorites and notifications; persistent implementation requires storage.
2. Add verified Google sign-in and the required OTP resend flow only when requested.
3. Implement persisted refresh-session rotation/revocation and password-change token invalidation.
4. Configure private receipt delivery (for example signed/short-lived access) and verify real provider uploads.
5. Add an Admin seed mechanism using environment-provided local credentials.
6. Run integration tests covering every Owner/Admin state transition and all cross-account access cases.
