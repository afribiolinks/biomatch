# One-time setup

Allow 1–2 hours. You need admin access to the afribiolinks.com DNS, and the logins for `admin@afribiolinks.com` / `contact@afribiolinks.com`.

Generate one long random secret now and keep it in your password manager. It signs unsubscribe links and profile sessions:

```bash
openssl rand -base64 48      # this is BIOMATCH_TOKEN_SECRET
```

---

## 1. GitHub repository

1. Create the repository (e.g. `afribiolink/biomatch`) and push this code.
2. **Public or private?** Public gives unlimited free Actions minutes and is good for transparency. The code contains no secrets either way.
3. Settings → Actions → General → allow GitHub Actions.

## 2. Supabase (database, staff login, email functions)

1. Create a free project at supabase.com (choose the EU or closest region). Note the **Project URL**, **anon/publishable key**, **service_role key** and **project ref**.
2. **Run the schema:** SQL Editor → paste all of `each file in supabase/migrations/ (in name order)` → Run.
   (Or later use the *Deploy database & edge functions* workflow.)
3. **Staff login:** Authentication → Providers → Email: keep enabled, **turn OFF "Allow new users to sign up"**.
4. **Create reviewer accounts:** Authentication → Users → *Add user* (email + strong password, auto-confirm). Then add each one to the team in the SQL Editor:
   ```sql
   insert into team_members (user_id, email, display_name, role)
   select id, email, 'Admin', 'admin' from auth.users where email = 'admin@afribiolinks.com';
   ```
   Repeat for each reviewer (role `reviewer`). Removing someone = delete their row in `team_members` and their user.
5. Optional: make the person who verifies different from the person who publishes:
   `update app_settings set value = 'true' where key = 'require_second_reviewer';`

## 3. Brevo (email)

1. Create a free Brevo account with `contact@afribiolinks.com`.
2. **Authenticate the domain** (Senders, Domains & IPs → Domains → add `afribiolinks.com`). Add the DKIM, SPF and DMARC DNS records Brevo shows. Without these, digests land in spam.
3. Add `contact@afribiolinks.com` as a verified sender.
4. SMTP & API → API keys → create a key. This is `BREVO_API_KEY`.

## 4. Gemini API key

Google AI Studio → *Get API key* → create a key in a new project. This is `GEMINI_API_KEY`.
The default model setting is `gemini-flash-latest`. If Google retires it, set the `GEMINI_MODEL` variable to a current Flash model.

## 5. Deploy the email Edge Functions

Install the Supabase CLI, then from the repository root:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase secrets set \
  BREVO_API_KEY=... \
  BIOMATCH_TOKEN_SECRET=... \
  SENDER_EMAIL=contact@afribiolinks.com \
  SITE_URL=https://afribiolinks.com/biomatch/ \
  ALLOWED_ORIGINS=https://afribiolinks.com \
  CONSENT_VERSION=CONSENT-ABL-2027-V1
supabase functions deploy subscribe confirm unsubscribe manage
```

(`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to functions automatically.)

## 6. GitHub secrets and variables

Repository → Settings → Secrets and variables → Actions.

**Secrets** (encrypted, never shown again):

| Name | Value |
|---|---|
| `SUPABASE_URL` | `https://YOUR_PROJECT_REF.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role key (**never** put this anywhere else) |
| `GEMINI_API_KEY` | from step 4 |
| `BREVO_API_KEY` | from step 3 |
| `BIOMATCH_TOKEN_SECRET` | the secret you generated (same value as in Supabase) |
| `TEAM_ALERT_EMAILS` | who gets team alerts, e.g. `admin@afribiolinks.com` (comma-separated; team members are added automatically). Keep it a secret, not a variable: variables are printed in the public job logs |
| `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` | only if you use the deploy workflow |

**Variables** (plain settings):

| Name | Example |
|---|---|
| `FUNCTIONS_URL` | `https://YOUR_PROJECT_REF.supabase.co/functions/v1` |
| `SITE_URL` | `https://afribiolinks.com/biomatch/` |
| `TEAM_PORTAL_URL` | `https://afribiolinks.com/biomatch/team/` |
| `SENDER_EMAIL` | `contact@afribiolinks.com` |
| `DAILY_EMAIL_BUDGET` | `270` |
| `SUPABASE_PROJECT_REF` | only for the deploy workflow |
| `GEMINI_MODEL`, `DISCOVERY_MAX_QUERIES`, `MAX_ITEMS_PER_DIGEST` | optional overrides |

## 7. Host the website

The site is published by GitHub Pages at **https://afribiolinks.github.io/biomatch/** (Team Portal: `/biomatch/team/`).

1. One time only: repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Every push that changes `web/` republishes the site (workflow *Deploy site to GitHub Pages*). You can also run it by hand from the Actions tab.
3. `web/config.js` already holds the live Supabase URL and publishable key.
4. Sign-up is switched off (`SIGNUPS_OPEN = false` in `web/config.js`) until Brevo is set up. Visitors see "Email alerts open soon". Change it to `true` after step 3 above is done and the email functions have `BREVO_API_KEY`.

**Moving to afribiolinks.com later:** upload the `web/` folder to `afribiolinks.com/biomatch/` (or point a subdomain at GitHub Pages), then set `SITE_URL` and `TEAM_PORTAL_URL` (GitHub variables) and `SITE_URL` / `ALLOWED_ORIGINS` (Supabase function secrets) to the new address.

## 8. First run (in this order)

1. Actions → **Weekly discovery** → *Run workflow* with **dry run ✔**. Check the log lists real opportunities.
2. Run it again **without** dry run. Drafts appear in the Team Portal and the team gets an email.
3. Sign in to the Team Portal and review a few items: Open & Inspect → Verify → Publish.
4. Subscribe yourself on the public page and confirm via the email link. (Preview mode disappears once `web/config.js` is filled in.)
5. Actions → **Tuesday & Friday digest** → *Run workflow* (dry run ✔) to see how many emails would go out (addresses are masked in the log). Then run with dry run off, or just wait for Tuesday.

From then on everything runs on schedule. If a workflow fails, GitHub emails the repository owner.
