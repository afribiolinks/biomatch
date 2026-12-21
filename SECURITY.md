# Security

**Report a vulnerability:** email contact@afribiolinks.com (subject "BioMatch security"). Please don't open a public issue.

## Design

- **Secret keys never reach the browser.** The service_role, Brevo and Gemini keys live only in GitHub Actions secrets and Supabase function secrets. `web/` contains only the public anon key.
- **The verification gate is in the database.** Row Level Security plus `SECURITY DEFINER` functions and a guard trigger mean nothing can be published unless a team member opened and verified the link, whatever the browser sends. See `tests/sql/10_gate_test.sql`.
- **Students have no passwords.** Subscriptions use double opt-in. Profile access needs a 6-digit code (stored hashed, 10-minute expiry, 5 attempts, rate-limited). Unsubscribe links are HMAC-signed and delete the record.
- **Data minimisation.** The email log stores no addresses. Unsubscribing deletes everything about the subscriber.
- **Team Portal:** staff accounts only (public sign-up disabled), auto sign-out after 30 minutes idle, per-item review claims, strict Content-Security-Policy, no inline scripts.
