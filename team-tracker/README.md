# Afribiolink Team Tracker (trial)

A small app where team members tick their activities, update their tasks and send feedback.
Leads also see everyone's progress, assign tasks and invite people. It runs beside the Google
tracker, which stays the team's working tool; the two do not sync.

| Part | Where |
|---|---|
| Page | `web/tracker/`, published at https://afribiolinks.github.io/biomatch/tracker/ |
| Database rules | `team-tracker/supabase/schema.sql` |
| Account creation | `team-tracker/supabase/functions/join/` |
| Tests | `team-tracker/tests/run.sh` (local Postgres) |

It uses its **own** Supabase project, not BioMatch's. `deploy-supabase.yml` does not touch it.

**This repository is public.** Never commit team names, email addresses, tasks or invitation links.

## Accounts
Nobody can sign up on their own. A lead opens Team, chooses a person and taps **Invite to the app**, which
makes a private link. It works once, for 14 days, only with that person's email. The same button resets a
forgotten password. An account that is not linked to the team list sees nothing.

## Who can do what
| | Member | Lead |
|---|---|---|
| Tick activities | own, never a future day | own only |
| Tasks | own confirmed ones: status, progress, notes | all: add, edit, assign |
| Team progress, people, invitations | no | yes |

Progress follows the Google tracker: the average over a person's activities, where a month is made of the
weeks that start in it. The `join` function runs with JWT checking off because people have no account yet;
it checks the one-time invitation itself.
