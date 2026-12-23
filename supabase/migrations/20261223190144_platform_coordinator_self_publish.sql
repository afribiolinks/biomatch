-- Platform coordinators: named admins who may verify and publish the same item
-- themselves. Everyone else still needs a second person when require_second_reviewer is on.
alter table public.team_members
  add column if not exists can_publish_own boolean not null default false;

create or replace function public.can_publish_own()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select can_publish_own and role = 'admin' from public.team_members where user_id = auth.uid()), false);
$$;
revoke execute on function public.can_publish_own() from public, anon;
grant execute on function public.can_publish_own() to authenticated;

create or replace function public.publish_opportunity(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  o public.opportunities;
  four_eyes boolean := (select (value)::text::boolean from app_settings where key = 'require_second_reviewer');
  admin_only boolean := (select (value)::text::boolean from app_settings where key = 'publish_requires_admin');
begin
  if coalesce(admin_only, false) and not public.is_team_admin() then
    raise exception 'Only an admin can give final approval and publish';
  end if;
  o := public._take_claim(p_id);
  if o.status <> 'verified' then
    raise exception 'Only verified items can be published';
  end if;
  if o.deadline < current_date then
    raise exception 'Deadline has passed';
  end if;
  if coalesce(four_eyes, false) and o.verified_by = auth.uid() and not public.can_publish_own() then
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

revoke execute on function public.publish_opportunity(uuid) from public, anon;
grant execute on function public.publish_opportunity(uuid) to authenticated;
