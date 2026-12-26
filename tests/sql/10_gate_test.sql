-- Verification-gate tests. Run against a fresh DB with 00_supabase_stub.sql + the migration.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create or replace function pg_temp.expect_error(p_sql text, p_fragment text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'EXPECTED ERROR containing "%" but statement succeeded: %', p_fragment, p_sql;
exception when others then
  if sqlerrm like 'EXPECTED ERROR%' then raise; end if;
  if position(lower(p_fragment) in lower(sqlerrm)) = 0 then
    raise exception 'Wrong error for %: got "%", wanted "%"', p_sql, sqlerrm, p_fragment;
  end if;
end $$;
grant execute on function pg_temp.expect_error(text, text) to public;

-- Fixtures
insert into auth.users values
  ('11111111-1111-1111-1111-111111111111', 'ada@afribiolinks.com'),
  ('22222222-2222-2222-2222-222222222222', 'kofi@afribiolinks.com'),
  ('99999999-9999-9999-9999-999999999999', 'outsider@example.com');
insert into team_members (user_id, email) values
  ('11111111-1111-1111-1111-111111111111', 'ada@afribiolinks.com'),
  ('22222222-2222-2222-2222-222222222222', 'kofi@afribiolinks.com');

-- Crawler ingests (service role)
set role service_role;
select ingest_draft('{"title":"EMBO Postdoctoral Fellowship 2027","provider":"EMBO",
  "url":"https://www.embo.org/funding/fellowships/postdoctoral-fellowships/?utm_source=x",
  "opportunity_type":"Full Scholarship","disciplines":["All Life Sciences"],"career_stages":["Postdoctoral"],
  "deadline":"2099-02-01"}'::jsonb)->>'result' as r1 \gset
select ingest_draft('{"title":"EMBO Postdoc duplicate","url":"https://embo.org/funding/fellowships/postdoctoral-fellowships",
  "opportunity_type":"Full Scholarship","deadline":"2099-02-01"}'::jsonb)->>'result' as r2 \gset
reset role;
select :'r1' = 'inserted' and :'r2' = 'skipped' as dedupe_ok \gset
\if :dedupe_ok \echo PASS dedupe \else \echo FAIL dedupe :r1 :r2 \quit \endif
select id as opp from opportunities limit 1 \gset

-- Anonymous students cannot see drafts
set role anon;
select count(*) = 0 as anon_hidden from public_opportunities \gset
\if :anon_hidden \echo PASS drafts hidden from public \else \echo FAIL drafts visible \quit \endif
select pg_temp.expect_error($$update opportunities set title='x'$$, 'permission denied');
select pg_temp.expect_error($$select * from subscribers$$, 'permission denied');
select pg_temp.expect_error(format('select publish_opportunity(%L)', :'opp'), 'permission denied');
\echo PASS anon cannot write, read subscribers, or call review functions
reset role;

-- Outsider with a login but not on the team
set role authenticated; set request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
select pg_temp.expect_error(format('select record_link_opened(%L)', :'opp'), 'not a biomatch team member');
\echo PASS non-team login blocked

-- Team member tries shortcuts
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.expect_error(format($$update opportunities set status='published' where id=%L$$, :'opp'), 'permission denied');
select pg_temp.expect_error(format('select publish_opportunity(%L)', :'opp'), 'only verified');
select pg_temp.expect_error(format($$select verify_opportunity(%L, '{"domain_authentic":true,"deadline_confirmed":true,"details_match":true}')$$, :'opp'), 'open & inspect');
\echo PASS cannot publish or verify without opening the link

-- Ada opens the link; Kofi cannot jump in while Ada holds the claim
select record_link_opened(:'opp');
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.expect_error(format('select claim_opportunity(%L)', :'opp'), 'another team member');
\echo PASS claim lock prevents two reviewers on one item
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';

-- Incomplete checklist rejected
select pg_temp.expect_error(format($$select verify_opportunity(%L, '{"domain_authentic":true}')$$, :'opp'), 'all verification checks');
-- Failed automated diagnostics need explicit override
reset role; set role service_role;
select record_link_check(:'opp', '{"ok":false,"status":403}');
reset role; set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.expect_error(format($$select verify_opportunity(%L, '{"domain_authentic":true,"deadline_confirmed":true,"details_match":true}')$$, :'opp'), 'override');
select verify_opportunity(:'opp', '{"domain_authentic":true,"deadline_confirmed":true,"details_match":true,"override_failed_diagnostics":true}');
select publish_opportunity(:'opp');
\echo PASS full open -> verify -> publish path works

set role anon;
select count(*) = 1 as anon_sees from public_opportunities \gset
\if :anon_sees \echo PASS published item visible to public \else \echo FAIL published not visible \quit \endif
reset role;

-- Editing the URL of a live item pulls it from public view for re-review
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
update opportunities set url = 'https://www.embo.org/funding/fellowships/new-page' where id = :'opp';
reset role;
select status = 'needs_review' and verified_by is null as edit_reset from opportunities where id = :'opp' \gset
\if :edit_reset \echo PASS editing URL of live item sends it back to review \else \echo FAIL edit did not reset \quit \endif

-- Four-eyes rule
update app_settings set value = 'true' where key = 'require_second_reviewer';
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select record_link_opened(:'opp');
select verify_opportunity(:'opp', '{"domain_authentic":true,"deadline_confirmed":true,"details_match":true}');
select pg_temp.expect_error(format('select publish_opportunity(%L)', :'opp'), 'second team member');
select release_claim(:'opp');
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select publish_opportunity(:'opp');
\echo PASS four-eyes rule enforced when enabled
reset role;

-- Even the service role cannot publish by direct update
set role service_role;
update opportunities set status = 'needs_review' where id = :'opp';
select pg_temp.expect_error(format($$update opportunities set status='published' where id=%L$$, :'opp'), 'publish_opportunity()');
\echo PASS direct status change to published blocked for every role

-- Automatic take-down by the link checker
reset role; update app_settings set value='false' where key='require_second_reviewer';
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select record_link_opened(:'opp');
select verify_opportunity(:'opp', '{"domain_authentic":true,"deadline_confirmed":true,"details_match":true,"override_failed_diagnostics":true}');
select publish_opportunity(:'opp');
reset role; set role service_role;
select record_link_check(:'opp', '{"ok":false,"status":404}', true);
reset role;
select status = 'needs_review' as taken_down from opportunities where id = :'opp' \gset
\if :taken_down \echo PASS broken live link is taken down automatically \else \echo FAIL take-down \quit \endif

-- Expiry + reopening next cycle
update opportunities set deadline = current_date - 1 where id = :'opp';
set role service_role;
select expire_past_deadlines() = 1 as expired_ok \gset
select ingest_draft('{"title":"EMBO Postdoctoral Fellowship 2028","url":"https://www.embo.org/funding/fellowships/new-page",
  "opportunity_type":"Full Scholarship","deadline":"2099-08-01"}'::jsonb)->>'result' = 'reopened' as reopened_ok \gset
reset role;
\if :expired_ok \echo PASS expiry \else \echo FAIL expiry \quit \endif
\if :reopened_ok \echo PASS next cycle reopened as draft \else \echo FAIL reopen \quit \endif

-- ---------------- Excel import (admins only) ----------------
reset role;
update team_members set role = 'admin' where user_id = '11111111-1111-1111-1111-111111111111';
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.expect_error($$select import_drafts('[{"title":"x"}]')$$, 'only biomatch admins');
\echo PASS reviewers cannot import
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select import_drafts('[
  {"row":2,"title":"Import Test Course","provider":"Wellcome Connecting Science","url":"https://coursesandconferences.wellcomeconnectingscience.org/test-import","opportunity_type":"Training / Short Course","deadline":"2099-05-01","disciplines":["Microbiology"],"career_stages":["PhD"],"submitted_by":"Kofi"},
  {"row":3,"title":"Dup of row 2","provider":"WCS","url":"https://coursesandconferences.wellcomeconnectingscience.org/test-import/","opportunity_type":"Workshop","deadline":"2099-05-01","disciplines":["Microbiology"]},
  {"row":4,"title":"Past deadline","provider":"X","url":"https://x.org/a","opportunity_type":"Workshop","deadline":"2001-01-01","disciplines":["Microbiology"]},
  {"row":5,"title":"Bad type","provider":"X","url":"https://x.org/b","opportunity_type":"Party","deadline":"2099-01-01","disciplines":["Microbiology"]},
  {"row":6,"title":"No discipline","provider":"X","url":"https://x.org/c","opportunity_type":"Workshop","deadline":"2099-01-01","disciplines":[]},
  {"row":7,"title":"Bad url","provider":"X","url":"javascript:alert(1)","opportunity_type":"Workshop","deadline":"2099-01-01","disciplines":["Microbiology"]}
]'::jsonb, 'test.xlsx') as res \gset
reset role;
select (:'res'::jsonb->0->>'result') = 'inserted'
   and (:'res'::jsonb->1->>'result') = 'duplicate'
   and (:'res'::jsonb->2->>'message') like '%passed%'
   and (:'res'::jsonb->3->>'result') = 'error'
   and (:'res'::jsonb->4->>'message') like '%Discipline 1%'
   and (:'res'::jsonb->5->>'message') like '%https%' as import_ok \gset
\if :import_ok \echo PASS import: inserted, duplicate and invalid rows reported per row \else \echo FAIL import :res \quit \endif
select status = 'draft' and origin = 'import' and reviewed_note like '%Submitted by Kofi%' as import_draft
  from opportunities where title = 'Import Test Course' \gset
\if :import_draft \echo PASS imported rows are drafts awaiting review \else \echo FAIL import status \quit \endif

-- ---------------- Final approval by admins ----------------
reset role;
update app_settings set value = 'true' where key in ('publish_requires_admin', 'require_second_reviewer');
update team_members set role = 'reviewer' where user_id = '22222222-2222-2222-2222-222222222222';
select (ingest_draft('{"title":"Final approval test","url":"https://example.org/final-approval","opportunity_type":"Workshop","deadline":"2099-03-01","disciplines":["Microbiology"]}'::jsonb)->>'id') as fa \gset
set role authenticated; set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select record_link_opened(:'fa');
select verify_opportunity(:'fa', '{"domain_authentic":true,"deadline_confirmed":true,"details_match":true}');
select pg_temp.expect_error(format('select publish_opportunity(%L)', :'fa'), 'only an admin');
select release_claim(:'fa');
\echo PASS reviewer can verify but not publish
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select publish_opportunity(:'fa');
reset role;
select status = 'published' as fa_ok from opportunities where id = :'fa' \gset
\if :fa_ok \echo PASS admin gives final approval \else \echo FAIL admin publish \quit \endif

-- ---------------- Platform coordinator may verify and publish own item ----------------
select (ingest_draft('{"title":"Coordinator test","url":"https://example.org/coordinator","opportunity_type":"Workshop","deadline":"2099-03-01","disciplines":["Microbiology"]}'::jsonb)->>'id') as co \gset
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select record_link_opened(:'co');
select verify_opportunity(:'co', '{"domain_authentic":true,"deadline_confirmed":true,"details_match":true}');
select pg_temp.expect_error(format('select publish_opportunity(%L)', :'co'), 'second team member');
reset role;
update team_members set can_publish_own = true where user_id = '11111111-1111-1111-1111-111111111111';
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select publish_opportunity(:'co');
reset role;
select status = 'published' as co_ok from opportunities where id = :'co' \gset
\if :co_ok \echo PASS coordinator can verify and publish own item; others still need a second person \else \echo FAIL coordinator \quit \endif
update app_settings set value = 'false' where key in ('publish_requires_admin', 'require_second_reviewer');

-- ---------------- Institution subscribers ----------------
insert into subscribers (email, discipline, career_stages, consent_version, consent_at)
  values ('student@example.org', 'Microbiology', '{PhD}', 'v1', now());
insert into subscribers (email, discipline, career_stages, consent_version, consent_at, subscriber_type, institution_name)
  values ('office@example.org', 'All Life Sciences', '{PhD}', 'v1', now(), 'institution', 'Example University');
select pg_temp.expect_error($$update subscribers set institution_name = null where email = 'office@example.org'$$, 'subscribers_institution_has_name');
select pg_temp.expect_error($$update subscribers set institution_name = 'X University' where email = 'student@example.org'$$, 'subscribers_institution_has_name');
select subscriber_type = 'individual' as inst_ok from subscribers where email = 'student@example.org' \gset
\if :inst_ok \echo PASS institutions need a name; everyone else stays an individual \else \echo FAIL institutions \quit \endif

\echo ALL GATE TESTS PASSED

-- URL key keeps the query, drops tracking parameters (matches automation/lib/pages.js urlKey)
do $$ begin
  assert public.normalize_url_key('https://meetings.cshl.edu/courses.aspx?course=c-mcn')
      <> public.normalize_url_key('https://meetings.cshl.edu/courses.aspx?course=c-rna'), 'query must count';
  assert public.normalize_url_key('https://www.embo.org/funding/x/?utm_source=nl&utm_medium=email#apply') = 'embo.org/funding/x', 'tracking stripped';
  assert public.normalize_url_key('http://Example.org/a/?id=5&fbclid=abc') = 'example.org/a?id=5', 'fbclid stripped';
  assert public.normalize_url_key('https://example.org/a?gclid=1&id=5') = 'example.org/a?id=5', 'leading tracking stripped';
  raise notice 'URL KEY TESTS PASSED';
end $$;
