-- Access rules, checked as real signed-in roles. Run with team-tracker/tests/run.sh
\set ON_ERROR_STOP 1
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-00000000000a','lead@example.org'),('00000000-0000-0000-0000-00000000000b','ann@example.org'),
 ('00000000-0000-0000-0000-00000000000c','ben@example.org'),('00000000-0000-0000-0000-00000000000d','stranger@example.org');
insert into members (id,user_id,name,email,is_lead) values
 ('10000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000a','Lead','lead@example.org',true),
 ('10000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000b','Ann','ann@example.org',false),
 ('10000000-0000-0000-0000-00000000000c','00000000-0000-0000-0000-00000000000c','Ben','ben@example.org',false),
 ('10000000-0000-0000-0000-00000000000e',null,'New','new@example.org',false);
insert into activities (id,member_id,title,frequency,waiting_for) values
 ('20000000-0000-0000-0000-00000000000b','10000000-0000-0000-0000-00000000000b','A','Weekly',null),
 ('20000000-0000-0000-0000-00000000000c','10000000-0000-0000-0000-00000000000c','B','Weekly',null),
 ('20000000-0000-0000-0000-0000000000b2','10000000-0000-0000-0000-00000000000b','Later','Weekly','a date');
insert into tasks (id,title,confirmed) values ('30000000-0000-0000-0000-000000000001','T1',true),
 ('30000000-0000-0000-0000-000000000002','T2',true),('30000000-0000-0000-0000-000000000003','Idea',false);
insert into task_owners values ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-00000000000b'),
 ('30000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-00000000000b');

create function public.t_is(got text, want text, label text) returns void language plpgsql as $$
begin if got is distinct from want then raise exception 'FAIL % (got %, want %)', label, got, want; end if; raise notice 'PASS %', label; end $$;
create function public.t_denied(q text, label text) returns void language plpgsql as $$
declare n int; begin
  begin execute q; get diagnostics n = row_count; exception when others then raise notice 'PASS % (%)', label, sqlerrm; return; end;
  if n = 0 then raise notice 'PASS % (0 rows)', label; else raise exception 'FAIL % was allowed', label; end if; end $$;
grant execute on function public.t_is(text,text,text), public.t_denied(text,text) to anon, authenticated;
-- a working day that is never in the future
select d::text as okday from generate_series(current_date-4, current_date-1, '1 day') d where extract(isodow from d)<6 order by d desc limit 1 \gset
select d::text as future from generate_series(current_date+2, current_date+6, '1 day') d where extract(isodow from d)<6 limit 1 \gset

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select t_is((select string_agg(name,',') from members),'Ann','member sees only their own profile');
select t_is((select count(*)::text from activities),'2','member sees only their own activities');
select t_is((select string_agg(title,',') from tasks),'T1','member sees only their confirmed tasks');
insert into ticks (activity_id, day) values ('20000000-0000-0000-0000-00000000000b', :'okday');
select t_is((select n::text from tick_counts(:'okday',:'okday')),'1','member ticks own work');
select t_denied(format('insert into ticks (activity_id,day) values (%L,%L)','20000000-0000-0000-0000-00000000000c',:'okday'),'member cannot tick for another person');
select t_denied(format('insert into ticks (activity_id,day) values (%L,%L)','20000000-0000-0000-0000-00000000000b',:'future'),'nobody can tick a future day');
select t_denied(format('insert into ticks (activity_id,day) values (%L,%L)','20000000-0000-0000-0000-0000000000b2',:'okday'),'waiting activity cannot be ticked');
select t_denied('update members set is_lead=true','member cannot become a lead');
select t_denied('insert into activities (member_id,title,frequency) values (''10000000-0000-0000-0000-00000000000b'',''x'',''Daily'')','member cannot add activities');
select t_denied('update tasks set title=''x''','member cannot rename tasks');
select update_my_task('30000000-0000-0000-0000-000000000001','Completed',10);
select t_is((select progress::text from tasks),'100','member completes own task');
select t_denied('select update_my_task(''30000000-0000-0000-0000-000000000002'',''Completed'',100)','member cannot update others'' tasks');
insert into task_notes (task_id, body) values ('30000000-0000-0000-0000-000000000001','done');
select t_is((select author from task_notes),'Ann','note is signed by the server');
select t_denied('insert into task_notes (task_id,body) values (''30000000-0000-0000-0000-000000000002'',''x'')','member cannot note others'' tasks');
insert into feedback (ease, body) values (4,'nice');
select t_denied('select create_invite(''10000000-0000-0000-0000-00000000000e'')','member cannot invite');
select t_denied('select * from check_invite(''x'',''y'')','browser cannot check invitations');
select t_denied('select * from invites','browser cannot read invitations');

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select t_is((select count(*)::text from ticks),'0','another member sees no ticks');
select t_is((select count(*)::text from feedback),'0','another member sees no feedback');
select t_denied('delete from ticks','another member cannot remove ticks');

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select t_is((select (select count(*) from members)+(select count(*) from activities)+(select count(*) from tasks)::text::int)::text,'0','an account not on the team sees nothing');

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t_is((select count(*)::text from members),'4','lead sees everyone');
select t_is((select count(*)::text from tasks),'3','lead sees all tasks');
select t_denied('delete from ticks','lead cannot change others'' ticks');
select t_denied('update members set is_lead=false where name=''Lead''','lead cannot lock themselves out');
select create_invite('10000000-0000-0000-0000-00000000000e') as old_code \gset
select create_invite('10000000-0000-0000-0000-00000000000e') as code \gset
update members set active=false where name='Ben';
reset role;
set role service_role;
select t_is((select count(*)::text from check_invite(:'old_code','new@example.org')),'0','a new invitation cancels the old one');
select t_is((select count(*)::text from check_invite(:'code','ann@example.org')),'0','invitation needs the matching email');
select t_is((select count(*)::text from check_invite(:'code',' New@Example.org ')),'1','invitation works for its owner');
reset role;
insert into auth.users values ('00000000-0000-0000-0000-00000000000e','new@example.org');
set role service_role;
select t_is(finish_invite(:'code','new@example.org','00000000-0000-0000-0000-00000000000e')::text,'true','invitation creates the link');
select t_is(finish_invite(:'code','new@example.org','00000000-0000-0000-0000-00000000000e')::text,'false','invitation works once');
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select t_is((select count(*)::text from activities),'0','a deactivated person loses access');
reset role;
set role anon;
select t_denied('select * from members','signed-out visitors see nothing');
reset role;
\echo ALL ACCESS TESTS PASSED
