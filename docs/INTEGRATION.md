# The student page (`web/index.html`)

The public page is connected to the live backend. Its design (v0.23) replaces the v0.14 look:

- **Type:** Source Serif 4 for headings and opportunity titles, and Public Sans for everything else, both self-hosted.
- **Colour:** Afribiolink navy on white and cool grey. Brand green is used only for the "Checked by a reviewer" mark, and amber for deadlines within 7 days.
- **Layout:** listings are rows separated by thin lines, each led by a large days-left number.
- **Copy:** plain statements of what BioMatch lists, how listings are checked and when alerts are sent. No slogans.
- **Logo:** the official Afribiolink Scientific logo (`assets/afribiolink-logo.*`), with the emblem alone (`assets/afribiolink-emblem.*`) in the header.

The table below lists the v0.14 features that were kept or replaced.

## What came over from v0.14

| v0.14 feature | v0.23 |
|---|---|
| Hero, Live Verification Audit Feed, trust metrics, How It Works | Short intro, a "Closing soon" list (4 nearest deadlines), and "How listings are checked" in three steps. The metric cards and slogans are removed. |
| Registration form (name, email, phone, country, region, discipline, multi career stage, multi funding type) | Same fields. Phone is optional, with a separate WhatsApp opt-in. Explicit consent checkbox (`CONSENT-ABL-2027-V1`). Double opt-in by email. "My institution" adds an institution name, treats the full name as the contact person, and allows "All Life Sciences" as the discipline. |
| Discipline picker filters the feed | Same, both ways. Calls tagged "All Life Sciences" appear under every discipline. |
| Feed: search, status pills (open / closing soon / saved), removable filter chips | Same. Deadlines and countdowns come from real dates. Expired items never show. |
| Bookmarks | Same, kept on the student's own device (`localStorage`); expired bookmarks are cleaned up. |
| Detail modal, copy link, apply link | Same, plus eligibility. Links are restricted to http/https. |
| Returning-subscriber lookup by email | **Replaced** by a 6-digit email code, then edit or delete. Typing an email no longer reveals anyone's profile. |
| Version history modal | Kept, linked from the footer. |
| Team login + admin workspace inside the page | **Removed** from the public page. "Team Login" now links to `team/` (real staff accounts). No passcode in any code. |
| Crawler buttons, digest simulator, demo reset | Replaced by the real weekly search and Tue/Fri digests (GitHub Actions). Run them by hand from Actions → *Run workflow*. |

## Preview mode

Until `web/config.js` has your Supabase URL and key, the page shows a yellow "Preview mode" bar and v0.14's sample listings. Sign-up and profile edits are simulated; the preview profile code is `123456`. Once the config is filled in, the page uses live data automatically.

## Faster loading, better privacy

v0.14 loaded Tailwind, Lucide and Google Fonts from third-party CDNs on every visit (~0.5 MB, and visitors' IP addresses go to those CDNs). v0.23 ships:

- `web/assets/biomatch.css`: compiled styles, ~25 KB
- `web/assets/icons.svg`: only the 8 icons used
- `web/assets/fonts/`: Source Serif 4 and Public Sans, self-hosted (~70 KB total)

The page sets a strict Content-Security-Policy: scripts only from your own site, data only from Supabase.

## Changing the design

Edit `web/index.html` / `web/app.js` as normal. If you use Tailwind classes that weren't used before, or add icons, rebuild the assets:

```bash
cd web-build
npm install
npm run build        # regenerates web/assets/biomatch.css, icons.svg, fonts
```

To add an icon, put its [Lucide](https://lucide.dev/icons) name in `ICONS` in `web-build/build-assets.mjs`, rebuild, then use:
```html
<svg class="i w-4 h-4" aria-hidden="true"><use href="assets/icons.svg#icon-name"/></svg>
```

## Single-file version

`npm run build:standalone` (in `web-build/`) writes `web-build/dist/biomatch.html`: the whole student page in **one file** with styles, scripts, icons, logo and fonts inlined. It opens by double-clicking, and it can be uploaded on its own, emailed for review, or attached to a proposal. To make it live, edit `SUPABASE_URL` and `SUPABASE_ANON_KEY` near the top of its script. Its "Team Login" link points to `https://afribiolinks.com/biomatch/team/`.

For the real website, prefer the `web/` folder: browsers cache the separate files, so returning visitors load almost nothing.

## Changing disciplines, career stages, regions or types

These lists must match in three places (the tests fail if they don't):
`web/shared/taxonomy.js`, `supabase/functions/_shared/taxonomy.ts`, `automation/config/sources.json`.
Career stages, regions and types are also checked by the database (`supabase/migrations/…_init.sql`), so add a migration when you change those.

## Before launch, please review

- The **Privacy & Data-Use Notice** text in `web/index.html`. It's a sensible draft, not legal advice.
- The `team/` link in the footer. It's harmless, since only staff accounts can sign in, but you can remove it and bookmark the portal instead.
