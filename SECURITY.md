# Security Policy

## Reporting a Vulnerability

If you discover a security issue in **MyAttendance**—such as a TOTP bypass, geofence spoofing vector, Firestore rules leak, or device-binding flaw—please report it responsibly rather than opening a public issue.

Contact the maintainer directly:
- **Maintainer**: Paul Kissi Frimpong
- **Email**: paulfrimpong304@gmail.com

Please include:
1. A clear description of the vulnerability and potential impact.
2. Steps to reproduce or a minimal proof of concept.
3. Any suggested remediation if known.

## Security Architecture Highlights

- **TOTP Secret Isolation**: Raw session TOTP secrets live in `/sessions/{sessionId}/private/secret` and are readable strictly by the owning lecturer or verified administrator.
- **PII Isolation**: User email addresses are isolated in `/users/{userId}/private/contact` and restricted to the account owner and verified administrators.
- **Strict Role & Schema Validation**: `firestore.rules` enforces default-deny access, verified-email requirements, immutable ownership fields, terminal state locks, and strict UCC ID regex validation.
- **Production Hardening Reminder**: Before deploying broadly across university departments, review `firestore.rules` and configure institutional SSO (MYUCC / OSIS) and Firebase App Check.
