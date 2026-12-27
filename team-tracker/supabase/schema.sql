-- Afribiolink Team Tracker: tables, access rules and functions.
-- Runs in its own Supabase project, separate from BioMatch.
-- Never put team names, emails or plans in this file: the repository is public.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ---------- tables ----------
create table public.members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,
  name text not null unique check (length(trim(name)) between 1 and 80),
  role_title text not null default '' check (length(role_title) <= 120),
  group_name text not null default '' check (length(group_name) <= 80),
  email text not null check (email = lower(trim(email)) and email like '%_@_%'),
  is_lead boolean not null default false,
  active boolean not null default true,
  joined_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index members_email_key on public.members (email);

-- One open invitation per person. No policy exists, so browsers can never read it.
create table public.invites (
  member_id uuid primary key references public.members(id) on delete cascade,
  code_hash text not null unique,
  expires_at timestamptz not null
);

create table public.activities (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 200),
  frequency text not null check (frequency in ('Daily','Weekly','Monthly')),
  target int not null default 1 check (target between 1 and 31),
  starts_on date,
  waiting_for text check (length(waiting_for) <= 80),  -- set = not started and not counted yet
  ends_on date,
  position int not null default 1000,
  created_at timestamptz not null default now()
);
create index activities_member_idx on public.activities (member_id);

create table public.ticks (
  activity_id uuid not null references public.activities(id) on delete cascade,
  day date not null check (extract(isodow from day) < 6),
  created_at timestamptz not null default now(),
  primary key (activity_id, day)
);
create index ticks_day_idx on public.ticks (day);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  title text not null check (length(trim(title)) between 1 and 200),
  details text not null default '' check (length(details) <= 2000),
  area text not null default '' check (length(area) <= 80),
  priority text not null default 'Medium' check (priority in ('High','Medium','Low')),
  due_on date,
  due_note text check (length(due_note) <= 80),
  status text not null default 'Not Started' check (status in ('Not Started','In Progress','Completed')),
  progress int not null default 0 check (progress between 0 and 100),
  confirmed boolean not null default true,  -- false = still a suggestion, only leads see it
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.task_owners (
  task_id uuid not null references public.tasks(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  primary key (task_id, member_id)
);
create index task_owners_member_idx on public.task_owners (member_id);

create table public.task_notes (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  member_id uuid references public.members(id) on delete set null,
  author text not null default '',
  body text not null check (length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index task_notes_task_idx on public.task_notes (task_id);
create index task_notes_member_idx on public.task_notes (member_id);

create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  member_id uuid references public.members(id) on delete set null,
  author text not null default '',
  ease int check (ease between 1 and 5),
  body text not null check (length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index feedback_member_idx on public.feedback (member_id);

-- ---------- who is asking ----------
create function private.my_member_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.members where user_id = auth.uid() and active
$$;
create function private.is_lead() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select is_lead from public.members where user_id = auth.uid() and active), false)
$$;
create function private.owns_task(p_task uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.task_owners o join public.tasks t on t.id = o.task_id
    where o.task_id = p_task and t.confirmed and o.member_id = private.my_member_id())
$$;
create function private.lagos_today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Africa/Lagos')::date $$;

-- ---------- triggers ----------
create function private.guard_member() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.user_id is not null and old.user_id = auth.uid() and (not new.is_lead or not new.active) then
    raise exception 'You cannot remove your own lead access. Ask another lead to do it.';
  end if;
  return new;
end $$;
create trigger guard_member before update of is_lead, active on public.members
  for each row execute function private.guard_member();

create function private.sign_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.member_id := private.my_member_id();
  new.author := coalesce((select name from public.members where id = new.member_id), '');
  new.created_at := now();
  return new;
end $$;
create trigger sign_note before insert on public.task_notes for each row execute function private.sign_entry();
create trigger sign_feedback before insert on public.feedback for each row execute function private.sign_entry();

create function private.touch_task() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'Completed' then new.progress := 100;
  elsif new.progress = 100 then new.progress := 95; end if;
  new.updated_at := now();
  return new;
end $$;
create trigger touch_task before insert or update on public.tasks for each row execute function private.touch_task();

-- ---------- access rules ----------
alter table public.members enable row level security;
alter table public.invites enable row level security;
alter table public.activities enable row level security;
alter table public.ticks enable row level security;
alter table public.tasks enable row level security;
alter table public.task_owners enable row level security;
alter table public.task_notes enable row level security;
alter table public.feedback enable row level security;

revoke all on all tables in schema public from anon, authenticated;
grant select on public.members, public.activities, public.ticks, public.tasks,
  public.task_owners, public.task_notes, public.feedback to authenticated;
-- user_id and joined_at are set only when someone accepts an invitation.
grant insert (name, role_title, group_name, email, is_lead) on public.members to authenticated;
grant update (name, role_title, group_name, email, is_lead, active) on public.members to authenticated;
grant insert, update, delete on public.activities, public.tasks to authenticated;
grant insert, delete on public.task_owners to authenticated;
grant insert (activity_id, day) on public.ticks to authenticated;
grant delete on public.ticks to authenticated;
grant insert (task_id, body) on public.task_notes to authenticated;
grant insert (ease, body) on public.feedback to authenticated;

create policy members_read on public.members for select to authenticated
  using (id = (select private.my_member_id()) or (select private.is_lead()));
create policy members_add on public.members for insert to authenticated with check ((select private.is_lead()));
create policy members_edit on public.members for update to authenticated
  using ((select private.is_lead())) with check ((select private.is_lead()));

create policy activities_read on public.activities for select to authenticated
  using (member_id = (select private.my_member_id()) or (select private.is_lead()));
create policy activities_add on public.activities for insert to authenticated with check ((select private.is_lead()));
create policy activities_edit on public.activities for update to authenticated
  using ((select private.is_lead())) with check ((select private.is_lead()));
create policy activities_remove on public.activities for delete to authenticated using ((select private.is_lead()));

-- Everyone, leads included, ticks only their own work, and never a future day.
create policy ticks_read on public.ticks for select to authenticated
  using (exists (select 1 from public.activities a where a.id = activity_id));
create policy ticks_add on public.ticks for insert to authenticated
  with check (day <= private.lagos_today() and exists (select 1 from public.activities a
    where a.id = activity_id and a.member_id = (select private.my_member_id()) and a.waiting_for is null
      and (a.starts_on is null or day >= a.starts_on) and (a.ends_on is null or day <= a.ends_on)));
create policy ticks_undo on public.ticks for delete to authenticated
  using (exists (select 1 from public.activities a
    where a.id = activity_id and a.member_id = (select private.my_member_id())));

create policy tasks_read on public.tasks for select to authenticated
  using ((select private.is_lead()) or private.owns_task(id));
create policy tasks_add on public.tasks for insert to authenticated with check ((select private.is_lead()));
create policy tasks_edit on public.tasks for update to authenticated
  using ((select private.is_lead())) with check ((select private.is_lead()));
create policy tasks_remove on public.tasks for delete to authenticated using ((select private.is_lead()));

create policy owners_read on public.task_owners for select to authenticated
  using (member_id = (select private.my_member_id()) or (select private.is_lead()));
create policy owners_add on public.task_owners for insert to authenticated with check ((select private.is_lead()));
create policy owners_remove on public.task_owners for delete to authenticated using ((select private.is_lead()));

create policy notes_read on public.task_notes for select to authenticated
  using ((select private.is_lead()) or private.owns_task(task_id));
create policy notes_add on public.task_notes for insert to authenticated
  with check (member_id = (select private.my_member_id()) and ((select private.is_lead()) or private.owns_task(task_id)));

create policy feedback_read on public.feedback for select to authenticated
  using (member_id = (select private.my_member_id()) or (select private.is_lead()));
create policy feedback_add on public.feedback for insert to authenticated
  with check (member_id = (select private.my_member_id()));

-- ---------- functions the app calls ----------
-- An owner may change only the status and progress of a task, nothing else.
create function public.update_my_task(p_task uuid, p_status text, p_progress int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (private.is_lead() or private.owns_task(p_task)) then raise exception 'This task is not on your list.'; end if;
  update public.tasks set status = p_status, progress = p_progress where id = p_task;
end $$;

-- Tick counts per activity. Row rules still apply, so members only count their own.
create function public.tick_counts(p_from date, p_to date) returns table (activity_id uuid, n bigint)
language sql stable security invoker set search_path = '' as $$
  select t.activity_id, count(*) from public.ticks t where t.day between p_from and p_to group by 1
$$;

-- Makes a new one-time invitation and cancels the previous one. Also used to reset a password.
create function public.create_invite(p_member uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_code text := replace(gen_random_uuid()::text, '-', '');
begin
  if not private.is_lead() then raise exception 'Only leads can invite people.'; end if;
  if not exists (select 1 from public.members where id = p_member and active) then
    raise exception 'This person is not active.'; end if;
  insert into public.invites (member_id, code_hash, expires_at)
  values (p_member, encode(sha256(convert_to(v_code, 'UTF8')), 'hex'), now() + interval '14 days')
  on conflict (member_id) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at;
  return v_code;
end $$;

-- The next two are called only by the "join" function on the server.
create function public.check_invite(p_code text, p_email text) returns table (member_id uuid, user_id uuid)
language sql stable security definer set search_path = '' as $$
  select m.id, coalesce(m.user_id, (select u.id from auth.users u where lower(u.email) = m.email limit 1))
  from public.invites i join public.members m on m.id = i.member_id
  where i.code_hash = encode(sha256(convert_to(p_code, 'UTF8')), 'hex')
    and i.expires_at > now() and m.active and m.email = lower(trim(p_email))
$$;
create function public.finish_invite(p_code text, p_email text, p_user uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_member uuid;
begin
  select c.member_id into v_member from public.check_invite(p_code, p_email) c;
  if v_member is null then return false; end if;
  update public.members set user_id = p_user, joined_at = coalesce(joined_at, now()) where id = v_member;
  delete from public.invites where member_id = v_member;
  delete from auth.sessions where user_id = p_user;  -- sign out old devices after a reset
  return true;
end $$;

revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema private from public, anon;
grant execute on function private.my_member_id(), private.is_lead(), private.owns_task(uuid), private.lagos_today() to authenticated;
grant execute on function public.update_my_task(uuid, text, int), public.tick_counts(date, date), public.create_invite(uuid) to authenticated;
grant execute on function public.check_invite(text, text), public.finish_invite(text, text, uuid) to service_role;
