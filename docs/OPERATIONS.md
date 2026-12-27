# Editorial operations: the weekly rhythm

| When (WAT) | What happens | Team action |
|---|---|---|
| **Monday ~05:17** | Weekly search runs. New drafts land in the Team Portal with automatic link diagnostics. | You get an email: *"N new drafts ready for review"*. |
| **Mon → Tue 08:00** | — | Review drafts. Everything **published before Tuesday 08:00** goes into Tuesday's digest. |
| **Tuesday 08:00** | Digest sent to every subscriber who has new matches. | You get a reminder if drafts are still waiting. |
| **Tue → Fri 08:00** | — | Finish the rest. Published by Friday 08:00 → Friday's digest. |
| **Friday 08:00** | Second digest. | Reminder if anything is waiting. |
| **Daily ~04:23** | Every live link is re-checked. Broken ones are **pulled from students automatically**. | If something was pulled, you get an email. Fix the URL and re-verify, or reject it. |

You can also add opportunities yourself at any time (Team Portal → *+ Add manually*). They go through the same three steps.

## Adding opportunities in bulk (Excel)

1. Download the template from the Team Portal (*+ Add manually* tab, or *Import from Excel* for admins): `BioMatch-Opportunity-Template.xlsx`.
2. Team members fill in one opportunity per row on the **Opportunities** sheet. Columns with an asterisk (*) and a navy header are compulsory: Title, Institution, Official URL, Opportunity type, Deadline, Discipline 1. The **Instructions** sheet explains every column and shows an example.
3. An **admin** opens *Import from Excel*, chooses the file and checks the preview. Rows with problems (missing deadline, bad link, past deadline, unknown type, duplicate link) are listed with the reason and left out.
4. Importing adds the good rows to **Needs review** as drafts, noting who submitted them. They still go through Open & Inspect → Verify → Publish.

Re-importing a corrected file is safe: rows already in BioMatch are skipped as duplicates. Only admins can import (set in `team_members.role`).

## The three steps (the database enforces them; no one can skip any)

1. **Open & Inspect Link.** Opens the official page in a new tab and records that you opened it. The item is then *claimed* by you for 20 minutes, so a colleague can't work on it at the same time.
2. **Verify Link.** Only possible after **you** opened it. Confirm the checklist:
   - The page is on the provider's **official domain**, not a mirror, blog or aggregator.
   - The **deadline** in BioMatch matches the official page, and the call is open.
   - **Title, type, eligibility and career stages** match the official call.
   - If the automated check failed (often a site blocking robots), confirm the page loads correctly for you.
3. **Final approval & Publish (admins).** Goes live on the public feed and into the next digest. Two rules are on for Afribiolink:
   - only **admins** can publish (`publish_requires_admin`);
   - the person who **verified** an item can't also publish it (`require_second_reviewer`).

## Roles

| Role | Can do |
|---|---|
| **Reviewer** | Add opportunities (manually or by sending the Excel template to an admin), edit, Open & Inspect, Verify, Reject |
| **Admin** | Everything a reviewer can, plus **final approval (publish)**, take down live listings, and **Import from Excel** |

Roles are set in the `team_members` table (`role` = `reviewer` or `admin`). Both rules can be switched off in `app_settings`.

**Single approval** (`require_second_reviewer` = false, since 27 Dec 2026): any admin can open, verify and publish an item alone. Set it back to true to require a second person to publish.

**Platform coordinator exception:** an admin with `can_publish_own = true` in `team_members` may verify and publish the same item alone. Currently all three admins have it, so they keep single approval even if the four-eyes rule is switched back on.

Current team: Afribiolink Admin, Oluwatunmise Famoyegun and Iyanuoluwa Oyebanji are all **admins**.

**Reject** anything that is spam, closed, a duplicate, outside life sciences, or not open to applicants from Africa.

## Reading the automatic diagnostics

| Badge | Meaning | What to do |
|---|---|---|
| ✔ HTTP 200 · HTTPS · trusted domain | Healthy | Still check the details by eye. |
| *domain not on trusted list* | Not one of our known institutions | Make sure it's the genuine organisation. If it is, add the domain to `trusted_domains` in `automation/config/sources.json`. |
| *redirects to another domain* | The link forwards somewhere else | Common for shortened links; dangerous for spoofed ones. Check the final URL. |
| *page text says applications are closed* | The page contains "applications are now closed" or similar | Usually reject, or update the deadline if a new cycle is open. |
| *deadline year not found on page* | The page doesn't mention the deadline's year | The search may have guessed the deadline. Confirm it. |
| ✖ 403 / 429 | Site blocks automated checks | Normal for some sites. If it loads for you, tick the override. |
| ✖ 404 / DNS error | Broken | Dead links are dropped at discovery. If you see one, reject it. |

## Editing

Changing the **URL, title, deadline or eligibility** of any item clears its verification. A live item is taken down until someone re-verifies it. This is deliberate: students only ever see details a person has checked.

## Tuning the weekly search

Every Monday BioMatch **reads the institutions' own pages** listed in `automation/config/sources.json` and asks Gemini to pull out the calls that are open. It doesn't search the web, so it runs on Gemini's free tier, and every link comes from the institution's own site. Links that point anywhere else are dropped. When a listing page gives a title but no deadline, BioMatch opens that call's own page to find it (up to 15 a week).

**To add a source:** add an entry with `name`, `domain` and `pages`, the official page(s) that *list* open calls (a fellowships page, a courses page). Pick pages that show the calls in normal text; pages that only load their list with JavaScript come back empty, and the run log says so ("page had no readable text").

```json
{ "name": "Example Institute", "domain": "example.org",
  "pages": ["https://www.example.org/fellowships/", "https://www.example.org/courses/"] }
```

**Job boards** (sites that list other organisations' positions) get `"aggregator": true`. BioMatch then names the real university as the institution and leaves out ordinary paid jobs. Their links point to the board's own page, so reviewers should click through to the employer's official advert before verifying. Job boards also skip UK/home-only and self-funded positions. Currently: The Phage (thephage.xyz) and FindAPhD Biological Sciences (first two result pages).

Not added, on purpose: ECRcentral (one 400 KB page with month-only deadlines). The team can add good finds from these by hand or with the Excel template.

Currently skipped (no readable listing page yet): Royal Society of Biology, African Academy of Sciences, DAAD.

Optional GitHub **variables**: `GEMINI_MODEL` (default `gemini-3.5-flash-lite`), `DISCOVERY_MAX_PAGES` (default 30), `DISCOVERY_MODE=search` (Google Search instead of page reading; needs a billing-enabled Gemini project).

`disciplines` must match `web/shared/taxonomy.js` and `supabase/functions/_shared/taxonomy.ts` (the tests check this). Funded fellowships are filed as *Full Scholarship*, because the 7 BioMatch types have no separate "Fellowship".

## Running things by hand

GitHub → Actions → pick the workflow → *Run workflow*. Every workflow has a **dry run** option where it makes sense. Each run shows a summary table on its page.

## If something goes wrong

- **No Monday email:** check Actions → Weekly discovery. A red run means a key expired or Gemini's quota ran out.
- **Digest status "partial":** the daily email allowance ran out. The Wed/Sat catch-up finishes automatically.
- **A student reports a wrong listing:** Team Portal → Live → *Take down*. It's off the feed instantly.
- **Institution subscribers:** they get the same Tuesday and Friday alerts. To list them (Supabase SQL editor):
  `select institution_name, full_name, email, country from subscribers where subscriber_type = 'institution' and status = 'active';`
- **Data deletion request:** students can do this themselves (unsubscribe link, or profile → delete). To do it for them:
  `delete from subscribers where email_lower = lower('their@email');`
