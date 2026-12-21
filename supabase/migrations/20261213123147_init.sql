-- =============================================================================
-- BioMatch — initial schema
-- Afribiolink Academy · managed by Afribiolink Scientific
--
-- Core rule: nothing reaches students unless a team member has
--   (1) opened the link,  (2) verified it,  (3) published it.
-- The rule is enforced HERE, in the database, not in the browser. Editing the
-- front-end JavaScript cannot bypass it.
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------

-- Normalised key used to stop the same call being added twice.
-- https://www.EMBO.org/funding/fellowships/?utm=x  ->  embo.org/funding/fellowships
create or replace function public.normalize_url_key(u text)
returns text language sql immutable as $$
  select lower(
    regexp_replace(
      regexp_replace(
        regexp_replace(coalesce(u, ''), '^https?://(www\.)?', '', 'i'),
        '[?#].*$', ''),
      '/+$', '')
  );
$$;

-- -----------------------------------------------------------------------------
-- Team
-- -----------------------------------------------------------------------------
create table public.team_members (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  email        text not null unique,
  display_name text,
  role         text not null default 'reviewer' check (role in ('reviewer', 'admin')),
  created_at   timestamptz not null default now()
);

create or replace function public.is_team_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.team_members where user_id = auth.uid());
$$;

-- Settings the team can tune without a code change.
create table public.app_settings (
  key   text primary key,
  value jsonb not null
);
insert into public.app_settings (key, value) values
  -- true = the person who verifies cannot also publish (four-eyes rule)
  ('require_second_reviewer', 'false'),
  -- minutes a reviewer's claim on an item lasts without activity
  ('claim_minutes', '20');

-- -----------------------------------------------------------------------------
-- Opportunities
-- -----------------------------------------------------------------------------
create table public.opportunities (
  id               uuid primary key default gen_random_uuid(),
  title            text not null check (length(title) between 3 and 300),
  provider         text,
  url              text not null check (url ~* '^https?://[^\s/$.?#].[^\s]*$'),
  source_domain    text generated always as
                     (lower(substring(url from '^https?://(?:www\.)?([^/:?#]+)'))) stored,
  dedupe_key       text generated always as (public.normalize_url_key(url)) stored unique,
  description      text,
  disciplines      text[] not null default '{}',
  career_stages    text[] not null default '{}',
  opportunity_type text not null check (opportunity_type in (
                     'Full Scholarship', 'Partial Scholarship', 'Research Internship',
                     'Training / Short Course', 'Workshop', 'Conference', 'Travel Grant')),
  funding_note     text,
  location         text,
  eligibility      text,
  deadline         date,

  status           text not null default 'draft' check (status in (
                     'draft',         -- found, awaiting review
                     'verified',      -- link opened + checked by a person
                     'published',     -- live for students and digests
                     'needs_review',  -- was live, something changed or the link broke
                     'rejected',
                     'expired')),
  origin           text not null default 'crawler' check (origin in ('crawler', 'manual')),
  crawl_run_id     uuid,
  discovered_at    timestamptz not null default now(),

  -- automated HTTP diagnostics (written by the crawler / link checker)
  link_check       jsonb,
  link_checked_at  timestamptz,

  -- the human gate
  link_opened_by   uuid references auth.users(id),
  link_opened_at   timestamptz,
  verified_by      uuid references auth.users(id),
  verified_at      timestamptz,
  verification_checks jsonb,
  published_by     uuid references auth.users(id),
  published_at     timestamptz,
  reviewed_note    text,
  rejected_by      uuid references auth.users(id),
  rejected_at      timestamptz,

  -- per-item review claim (two reviewers never work the same item)
  claimed_by       uuid references auth.users(id),
  claimed_at       timestamptz,

  updated_at       timestamptz not null default now()
);

create index opportunities_status_idx   on public.opportunities (status);
create index opportunities_deadline_idx on public.opportunities (deadline);
create index opportunities_published_idx on public.opportunities (published_at);

-- Guard trigger: the last line of defence.
create or replace function public.opportunities_guard()
returns trigger language plpgsql as $$
declare
  gate text := coalesce(current_setting('biomatch.gate', true), '');
begin
  new.updated_at := now();

  if tg_op = 'UPDATE' then
    -- Changing what students would act on wipes the human verification.
    if new.url is distinct from old.url
       or new.deadline is distinct from old.deadline
       or new.title is distinct from old.title
       or new.eligibility is distinct from old.eligibility then
      new.link_opened_by := null;  new.link_opened_at := null;
      new.verified_by    := null;  new.verified_at    := null;
      new.verification_checks := null;
      if new.url is distinct from old.url then
        new.link_check := null; new.link_checked_at := null;
      end if;
      if old.status in ('verified', 'published') and new.status = old.status then
        new.status := case when old.status = 'published' then 'needs_review' else 'draft' end;
      end if;
    end if;
  end if;

  if new.status = 'verified' and (tg_op = 'INSERT' or old.status <> 'verified') then
    if gate <> 'verify' then
      raise exception 'Items can only be verified through verify_opportunity()';
    end if;
  end if;

  if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then
    if gate <> 'publish' then
      raise exception 'Items can only be published through publish_opportunity()';
    end if;
    if new.link_opened_at is null or new.verified_by is null or new.verified_at is null then
      raise exception 'Cannot publish: link has not been opened and verified by a team member';
    end if;
  end if;

  return new;
end;
$$;

create trigger opportunities_guard
  before insert or update on public.opportunities
  for each row execute function public.opportunities_guard();

-- -----------------------------------------------------------------------------
-- Subscribers (no passwords; service-role access only)
-- -----------------------------------------------------------------------------
create table public.subscribers (
  id                   uuid primary key default gen_random_uuid(),
  email                text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  email_lower          text generated always as (lower(email)) stored unique,
  full_name            text,
  country              text,
  region               text check (region in (
                         'West Africa', 'East Africa', 'Southern Africa', 'North Africa', 'Central Africa',
                         'Europe', 'North America', 'Asia-Pacific', 'Global / Any Region')),
  discipline           text not null,
  extra_disciplines    text[] not null default '{}',
  career_stages        text[] not null check (
                         cardinality(career_stages) >= 1 and career_stages <@ array[
                         'Undergraduate', 'Masters', 'PhD', 'Postdoctoral', 'Early-Career Scientist']),
  opportunity_types    text[] not null default '{}',   -- empty = all types
  phone                text,
  whatsapp_opt_in      boolean not null default false,
  consent_version      text not null,
  consent_at           timestamptz not null,
  status               text not null default 'pending' check (status in ('pending', 'active')),
  confirm_token_hash   text,
  confirm_expires_at   timestamptz,
  confirmed_at         timestamptz,
  last_digest_sent_at  timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create table public.verification_codes (
  id            uuid primary key default gen_random_uuid(),
  subscriber_id uuid not null references public.subscribers(id) on delete cascade,
  code_hash     text not null,
  expires_at    timestamptz not null,
  attempts      int not null default 0,
  used_at       timestamptz,
  created_at    timestamptz not null default now()
);
create index verification_codes_sub_idx on public.verification_codes (subscriber_id, created_at desc);

-- -----------------------------------------------------------------------------
-- Operations logs
-- -----------------------------------------------------------------------------
create table public.crawl_runs (
  id          uuid primary key default gen_random_uuid(),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  queries     int not null default 0,
  found       int not null default 0,
  inserted    int not null default 0,
  reopened    int not null default 0,
  skipped     int not null default 0,
  errors      jsonb not null default '[]'
);

create table public.digest_runs (
  id          uuid primary key default gen_random_uuid(),
  slot        timestamptz not null unique,   -- the scheduled Tue/Fri 07:00 UTC slot
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  status      text not null default 'running' check (status in ('running', 'partial', 'complete')),
  sent        int not null default 0,
  no_matches  int not null default 0
);

create table public.digest_log (
  id               uuid primary key default gen_random_uuid(),
  run_id           uuid not null references public.digest_runs(id) on delete cascade,
  subscriber_id    uuid not null references public.subscribers(id) on delete cascade,
  opportunity_ids  uuid[] not null,
  sent_at          timestamptz not null default now(),
  unique (run_id, subscriber_id)
);

-- Every email sent, so the daily free-tier allowance is never exceeded.
-- No addresses stored here (data minimisation).
create table public.email_log (
  id            bigserial primary key,
  sent_at       timestamptz not null default now(),
  kind          text not null check (kind in ('digest', 'confirm', 'code', 'team')),
  subscriber_id uuid references public.subscribers(id) on delete set null,
  ok            boolean not null,
  provider_id   text
);
create index email_log_sent_idx on public.email_log (sent_at);

create or replace function public.emails_sent_today()
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.email_log
  where ok and sent_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc';
$$;

-- -----------------------------------------------------------------------------
-- Public read model: only published, not-yet-expired items
-- -----------------------------------------------------------------------------
create view public.public_opportunities
with (security_invoker = true) as
  select id, title, provider, url, description, disciplines, career_stages,
         opportunity_type, funding_note, location, eligibility, deadline,
         published_at, (deadline - current_date) as days_left
  from public.opportunities
  where status = 'published' and deadline >= current_date;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.team_members       enable row level security;
alter table public.app_settings       enable row level security;
alter table public.opportunities      enable row level security;
alter table public.subscribers        enable row level security;
alter table public.verification_codes enable row level security;
alter table public.crawl_runs         enable row level security;
alter table public.digest_runs        enable row level security;
alter table public.digest_log         enable row level security;
alter table public.email_log          enable row level security;

-- Supabase grants everything to anon/authenticated by default. Start from zero.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- Students (anon): read published items only, a fixed set of columns.
grant select (id, title, provider, url, description, disciplines, career_stages,
              opportunity_type, funding_note, location, eligibility, deadline,
              published_at, status)
  on public.opportunities to anon, authenticated;
grant select on public.public_opportunities to anon, authenticated;

create policy "public reads live items" on public.opportunities
  for select to anon, authenticated
  using (status = 'published' and deadline >= current_date);

-- Team: read everything, edit content fields, add manual drafts.
grant select on public.opportunities to authenticated;
grant update (title, provider, url, description, disciplines, career_stages,
              opportunity_type, funding_note, location, eligibility, deadline, reviewed_note)
  on public.opportunities to authenticated;
grant insert (title, provider, url, description, disciplines, career_stages,
              opportunity_type, funding_note, location, eligibility, deadline, origin)
  on public.opportunities to authenticated;

create policy "team reads all" on public.opportunities
  for select to authenticated using (public.is_team_member());
create policy "team edits" on public.opportunities
  for update to authenticated using (public.is_team_member()) with check (public.is_team_member());
create policy "team adds manual drafts" on public.opportunities
  for insert to authenticated
  with check (public.is_team_member() and status = 'draft' and origin = 'manual');

grant select on public.team_members, public.crawl_runs, public.digest_runs, public.app_settings
  to authenticated;
create policy "team sees team"      on public.team_members for select to authenticated using (public.is_team_member());
create policy "team sees crawls"    on public.crawl_runs   for select to authenticated using (public.is_team_member());
create policy "team sees digests"   on public.digest_runs  for select to authenticated using (public.is_team_member());
create policy "team sees settings"  on public.app_settings for select to authenticated using (public.is_team_member());

-- subscribers, verification_codes, digest_log, email_log: no policies ->
-- reachable only with the service-role key (Edge Functions and GitHub Actions).

-- -----------------------------------------------------------------------------
-- Review workflow (called from the Team Portal)
-- -----------------------------------------------------------------------------

-- Take (or refresh) the review claim on an item. Raises if a colleague holds it.
create or replace function public._take_claim(p_id uuid)
returns public.opportunities language plpgsql security definer set search_path = public as $$
declare
  o public.opportunities;
  mins int := (select (value)::text::int from app_settings where key = 'claim_minutes');
begin
  if not public.is_team_member() then
    raise exception 'Not a BioMatch team member';
  end if;
  select * into o from opportunities where id = p_id for update;
  if not found then raise exception 'Opportunity not found'; end if;
  if o.claimed_by is not null and o.claimed_by <> auth.uid()
     and o.claimed_at > now() - make_interval(mins => coalesce(mins, 20)) then
    raise exception 'Another team member is reviewing this item right now';
  end if;
  update opportunities set claimed_by = auth.uid(), claimed_at = now()
    where id = p_id returning * into o;
  return o;
end;
$$;

create or replace function public.claim_opportunity(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin perform public._take_claim(p_id); end;
$$;

create or replace function public.release_claim(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_team_member() then raise exception 'Not a BioMatch team member'; end if;
  update opportunities set claimed_by = null, claimed_at = null
   where id = p_id and claimed_by = auth.uid();
end;
$$;

-- Step 1: reviewer clicked "Open & Inspect Link".
create or replace function public.record_link_opened(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o public.opportunities;
begin
  o := public._take_claim(p_id);
  if o.status not in ('draft', 'needs_review') then
    raise exception 'Only drafts or items needing review can be inspected (status: %)', o.status;
  end if;
  update opportunities
     set link_opened_by = auth.uid(), link_opened_at = now(),
         verified_by = null, verified_at = null, verification_checks = null
   where id = p_id;
end;
$$;

-- Step 2: reviewer confirms the checklist.
-- p_checks must include true for: domain_authentic, deadline_confirmed, details_match
-- and override_failed_diagnostics when the automated check failed.
create or replace function public.verify_opportunity(p_id uuid, p_checks jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare o public.opportunities;
begin
  o := public._take_claim(p_id);
  if o.status not in ('draft', 'needs_review') then
    raise exception 'Only drafts or items needing review can be verified';
  end if;
  if o.link_opened_at is null or o.link_opened_by <> auth.uid() then
    raise exception 'Open & Inspect the link yourself before verifying';
  end if;
  if o.deadline is null or o.deadline < current_date then
    raise exception 'Set a correct, future deadline before verifying';
  end if;
  if coalesce((p_checks->>'domain_authentic')::boolean, false) is not true
     or coalesce((p_checks->>'deadline_confirmed')::boolean, false) is not true
     or coalesce((p_checks->>'details_match')::boolean, false) is not true then
    raise exception 'All verification checks must be confirmed';
  end if;
  if o.link_check is not null and coalesce((o.link_check->>'ok')::boolean, false) is false
     and coalesce((p_checks->>'override_failed_diagnostics')::boolean, false) is not true then
    raise exception 'Automated link check failed — confirm the override if the page loads correctly for you';
  end if;

  perform set_config('biomatch.gate', 'verify', true);
  update opportunities
     set status = 'verified', verified_by = auth.uid(), verified_at = now(),
         verification_checks = p_checks || jsonb_build_object('at', now())
   where id = p_id;
  perform set_config('biomatch.gate', '', true);
end;
$$;

-- Step 3: publish. Optionally requires a second reviewer.
create or replace function public.publish_opportunity(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  o public.opportunities;
  four_eyes boolean := (select (value)::text::boolean from app_settings where key = 'require_second_reviewer');
begin
  o := public._take_claim(p_id);
  if o.status <> 'verified' then
    raise exception 'Only verified items can be published';
  end if;
  if o.deadline < current_date then
    raise exception 'Deadline has passed';
  end if;
  if coalesce(four_eyes, false) and o.verified_by = auth.uid() then
    raise exception 'A second team member must publish this item';
  end if;

  perform set_config('biomatch.gate', 'publish', true);
  update opportunities
     set status = 'published', published_by = auth.uid(), published_at = now(),
         claimed_by = null, claimed_at = null
   where id = p_id;
  perform set_config('biomatch.gate', '', true);
end;
$$;

create or replace function public.reject_opportunity(p_id uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._take_claim(p_id);
  update opportunities
     set status = 'rejected', rejected_by = auth.uid(), rejected_at = now(),
         reviewed_note = coalesce(p_note, reviewed_note), claimed_by = null, claimed_at = null
   where id = p_id;
end;
$$;

-- Take a live item down immediately (e.g. a student reports a problem).
create or replace function public.unpublish_opportunity(p_id uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._take_claim(p_id);
  update opportunities
     set status = 'needs_review', reviewed_note = coalesce(p_note, reviewed_note),
         link_opened_by = null, link_opened_at = null,
         verified_by = null, verified_at = null, verification_checks = null
   where id = p_id and status = 'published';
end;
$$;

-- -----------------------------------------------------------------------------
-- Automation functions (service role only: GitHub Actions)
-- -----------------------------------------------------------------------------

-- Add a discovered call to the review queue.
-- Returns {"result": "inserted" | "reopened" | "skipped", "id": "<uuid>"}.
create or replace function public.ingest_draft(d jsonb, p_run uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  existing public.opportunities;
  v_deadline date := nullif(d->>'deadline', '')::date;
begin
  select * into existing from opportunities
   where dedupe_key = public.normalize_url_key(d->>'url');

  if not found then
    insert into opportunities (title, provider, url, description, disciplines, career_stages,
                               opportunity_type, funding_note, location, eligibility, deadline,
                               origin, crawl_run_id)
    values (d->>'title', d->>'provider', d->>'url', d->>'description',
            coalesce(array(select jsonb_array_elements_text(d->'disciplines')), '{}'),
            coalesce(array(select jsonb_array_elements_text(d->'career_stages')), '{}'),
            d->>'opportunity_type', d->>'funding_note', d->>'location', d->>'eligibility',
            v_deadline, 'crawler', p_run)
    returning * into existing;
    return jsonb_build_object('result', 'inserted', 'id', existing.id);
  end if;

  -- A new cycle of a call we saw before (same URL, later deadline) goes back to review.
  if existing.status in ('expired', 'rejected')
     and v_deadline is not null and v_deadline > coalesce(existing.deadline, '1900-01-01') then
    update opportunities
       set status = 'draft', title = d->>'title', deadline = v_deadline,
           description = coalesce(d->>'description', description),
           eligibility = coalesce(d->>'eligibility', eligibility),
           crawl_run_id = p_run, discovered_at = now(),
           link_opened_by = null, link_opened_at = null, verified_by = null, verified_at = null,
           verification_checks = null, published_by = null, published_at = null,
           rejected_by = null, rejected_at = null
     where id = existing.id;
    return jsonb_build_object('result', 'reopened', 'id', existing.id);
  end if;

  return jsonb_build_object('result', 'skipped', 'id', existing.id);
end;
$$;

-- Store automated link diagnostics. p_take_down = true pulls a live item for re-review.
create or replace function public.record_link_check(p_id uuid, p_result jsonb, p_take_down boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  update opportunities set link_check = p_result, link_checked_at = now() where id = p_id;
  if p_take_down then
    update opportunities
       set status = 'needs_review',
           reviewed_note = 'Automatically taken down: link check failed on ' || current_date,
           link_opened_by = null, link_opened_at = null,
           verified_by = null, verified_at = null, verification_checks = null
     where id = p_id and status = 'published';
  end if;
end;
$$;

create or replace function public.expire_past_deadlines()
returns int language sql security definer set search_path = public as $$
  with x as (
    update opportunities set status = 'expired'
     where deadline < current_date and status in ('draft', 'verified', 'published', 'needs_review')
    returning 1)
  select count(*)::int from x;
$$;

-- -----------------------------------------------------------------------------
-- Function permissions
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.normalize_url_key(text) to anon, authenticated, service_role;
grant execute on function public.is_team_member() to authenticated;
grant execute on function public.claim_opportunity(uuid)            to authenticated;
grant execute on function public.release_claim(uuid)                to authenticated;
grant execute on function public.record_link_opened(uuid)           to authenticated;
grant execute on function public.verify_opportunity(uuid, jsonb)    to authenticated;
grant execute on function public.publish_opportunity(uuid)          to authenticated;
grant execute on function public.reject_opportunity(uuid, text)     to authenticated;
grant execute on function public.unpublish_opportunity(uuid, text)  to authenticated;

grant execute on function public.ingest_draft(jsonb, uuid)                  to service_role;
grant execute on function public.record_link_check(uuid, jsonb, boolean)    to service_role;
grant execute on function public.expire_past_deadlines()                    to service_role;
grant execute on function public.emails_sent_today()                        to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
