# BioMatch

**Global Life Science Opportunity Matcher & Verification Platform**
An [Afribiolink Academy](https://afribiolinks.com) service · © 2026 Afribiolink Scientific Limited. All rights reserved; see [LICENSE](LICENSE).

**Live site:** https://afribiolinks.github.io/biomatch/

BioMatch finds international fellowships, scholarships, courses, workshops, conferences and travel grants for life scientists across Africa and the Global South. A person checks every link before it goes live, and subscribers (individuals or institutions) get only the matches for their discipline, career stage and preferred opportunity types, on Tuesdays and Fridays at 08:00 WAT.

No student accounts or passwords, and nothing to pay at the current scale.

---

## How it runs (fully automated except the human check)

```
 Mon 05:17 WAT   Weekly check of institutions' own pages ──►  drafts in Team Portal
                 (Gemini reads each page, free tier)          + link diagnostics
                                     │
 Mon–Fri         Team: 1 Open & Inspect ─► 2 Verify ─► 3 Approve & Publish
                 (enforced by the database: no step can be skipped, by anyone)
                                     │
 Tue & Fri       Digest: each subscriber gets only NEW published items matching
 08:00 WAT       discipline AND career stage AND type. No match = no email.
                 Team gets a reminder if drafts are still waiting.
                                     │
 Daily 04:23     Link check: broken live links are pulled from students
 WAT             automatically; team is emailed. Past deadlines expire.
```

| What | Where | Schedule |
|---|---|---|
| Weekly discovery | `automation/discover.js` · `.github/workflows/discover.yml` | Mon 04:17 UTC |
| Digests | `automation/digest.js` · `digest.yml` | Tue & Fri 07:00 UTC (catch-up Wed & Sat) |
| Link check & expiry | `automation/linkcheck.js` · `linkcheck.yml` | Daily 03:23 UTC |
| Confirmation emails, 6-digit codes, unsubscribe | `supabase/functions/*` | On demand |
| Verification gate | `supabase/migrations/*_init.sql` | Always |
| Team Portal | `web/team/` | — |

## Repository layout

```
automation/            Node scripts run by GitHub Actions (no npm dependencies)
  config/sources.json  Sources searched weekly, trusted & blocked domains  ← edit this
  lib/                 matching, link checks, Gemini, email templates, Brevo
  test/                npm test
supabase/
  migrations/          Tables, Row Level Security, review workflow functions
  functions/           subscribe · confirm · unsubscribe · manage (6-digit codes)
web/                   Upload this folder as-is to afribiolinks.com/biomatch/
  index.html, app.js   Student page (v0.14 design, live data)
  config.js            Public Supabase URL + anon key (safe to publish)
  biomatch-api.js      Calls to the database and email functions
  assets/              Compiled CSS, icons, fonts, logo (self-hosted)
  team/                Team Portal (sign-in, review queue, publish)
  shared/taxonomy.js   Disciplines, career stages, regions, opportunity types
web-build/             Rebuilds web/assets (only needed when changing styles/icons)
tests/sql/             Database tests for the verification gate
docs/                  SETUP.md · OPERATIONS.md · INTEGRATION.md
```

Open `web/index.html` in a browser to see it now: until `web/config.js` is filled in it runs in **preview mode** with sample listings. What came over from v0.14 is listed in `docs/INTEGRATION.md`.

## Getting started

1. **[docs/SETUP.md](docs/SETUP.md)**: one-time setup (~1–2 hours): Supabase, Brevo, Gemini key, GitHub secrets, hosting.
2. **[docs/OPERATIONS.md](docs/OPERATIONS.md)**: the weekly rhythm and reviewer checklist for the editorial team.
3. **[docs/INTEGRATION.md](docs/INTEGRATION.md)**: the student page, what came from v0.14, preview mode, changing the design.

## Free-tier limits to watch

| Service | Free allowance | What it means for BioMatch |
|---|---|---|
| Brevo | 300 emails/day | Digests are capped at `DAILY_EMAIL_BUDGET` (default 270) per day; the rest go out in the Wed/Sat catch-up. Around **500+ active subscribers** you'll want Brevo Starter or a second provider. |
| Supabase | Pauses after ~1 week idle | The daily link check keeps it active. |
| GitHub Actions | Unlimited for public repos; 2,000 min/month private | Each run takes a few minutes. Either is fine. |
| Gemini API | Free tier with daily limits; Search grounding may be billed per query on newer models | Default is 20 queries/week (`DISCOVERY_MAX_QUERIES`). Check Google AI Studio for your current quota. |

## Tests

```bash
cd automation && npm test        # matching, digests, link checks, email safety, taxonomy sync
tests/sql/run.sh                 # verification gate against a local Postgres (14 checks)
```
Both run automatically on every push (`.github/workflows/ci.yml`).

## Security

See [SECURITY.md](SECURITY.md). In short: secret keys live only in GitHub Actions secrets and Supabase function secrets. The browser only ever holds the public anon key, and the database decides what it may do.

---
© 2026 Afribiolink Scientific Limited. Proprietary: see [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
afribiolinks.com · contact@afribiolinks.com
