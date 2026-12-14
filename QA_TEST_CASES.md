# QA Test Cases — Travel Agency Management System

## 1. Authentication & Authorization
- **TC-AUTH-01**: Staff login with valid credentials returns `accessToken` + `user` and sets `httpOnly` `refreshToken` cookie (`path=/api/v1/auth`, `sameSite=strict`).
- **TC-AUTH-02**: Staff user with `mustChangePassword=true` is blocked from all endpoints except `/auth/change-password`, `/auth/logout`, and `/auth/me` (`403 PASSWORD_CHANGE_REQUIRED`).
- **TC-AUTH-03**: Refresh token rotation via `POST /api/v1/auth/refresh` issues a new `accessToken` and rotates the `refreshToken` cookie; deactivated users or role-changed users have their refresh tokens revoked.
- **TC-AUTH-04**: Customer portal login (`POST /api/v1/portal/auth/login`) uses separate `customerRefreshToken` cookie (`path=/api/v1/portal/auth`) and `CustomerJwtGuard`.

## 2. Customer Workflows
- **TC-CUS-01**: Create customer (`POST /api/v1/customers`) with valid details and optional passport number; verify passport number is encrypted at rest and masked on `GET /api/v1/customers/:id`.
- **TC-CUS-02**: Reveal passport (`GET /api/v1/customers/:id?revealPassport=true`) is restricted to authorized roles and writes an audit log entry.
- **TC-CUS-03**: Search and paginate customers (`GET /api/v1/customers?q=...&page=1&pageSize=25`) returns paginated results.
- **TC-CUS-04**: Assign/release account agent (`PATCH /api/v1/customers/:id/assign-agent`) enforces role rules (Admin/Manager any; Sales/Support self-claim/release).

## 3. Inquiry Workflows
- **TC-INQ-01**: Register inquiry (`POST /api/v1/inquiries`) for an active customer.
- **TC-INQ-02**: Assign/reassign inquiry (`PATCH /api/v1/inquiries/:id/assign`) and update status (`PATCH /api/v1/inquiries/:id/status`) according to status machine rules.
- **TC-INQ-03**: Convert inquiry to sale (`POST /api/v1/sales` with `inquiryId`) links the inquiry and sale transactionally.

## 4. Sales & Payment Workflows
- **TC-SAL-01**: Create sale (`POST /api/v1/sales`), update permitted fields (`PATCH /api/v1/sales/:id`), and transition status (`PATCH /api/v1/sales/:id/status`).
- **TC-SAL-02**: Record payment (`POST /api/v1/sales/:saleId/payments`) creates a `PENDING` payment; a payment above the amount due is accepted and, once confirmed, the payment status is `OVERPAID` (SRS SAL-03).
- **TC-SAL-03**: Confirm payment (`PATCH /api/v1/payments/:id/status` -> `CONFIRMED`) updates confirmed balance; refund (`POST /api/v1/payments/:id/refund`) creates a negative entry and rejects over-refunds (`409 REFUND_EXCEEDS_PAYMENT`).
- **TC-SAL-04**: Issue tickets (`POST /api/v1/sales/:id/issue-tickets`) on a Paid sale and reschedule flights (`POST /api/v1/sales/:id/reschedule`).

## 5. Passenger Workflows
- **TC-PAX-01**: Register passenger on a sale (`POST /api/v1/sales/:saleId/passengers`) encrypts passport number with AES-256-GCM and row-ID AAD.
- **TC-PAX-02**: List passengers (`GET /api/v1/sales/:saleId/passengers`) masks passport numbers; `GET /api/v1/passengers/:id?revealPassport=true` reveals and audits.
- **TC-PAX-03**: Update passenger (`PATCH /api/v1/passengers/:id`) enforces optimistic locking (`version`).

## 6. Security & Stability
- **TC-SEC-01**: Unauthenticated requests to protected routes return `401 Unauthorized`; unauthorized roles return `403 Forbidden`.
- **TC-SEC-02**: Non-whitelisted DTO properties are rejected (`400 VALIDATION_ERROR`).
- **TC-SEC-03**: Rate limiting (`429`) triggers on excessive login/refresh/email/export requests.
- **TC-SEC-04**: `GET /api/v1/health` returns `200 OK` without authentication.
