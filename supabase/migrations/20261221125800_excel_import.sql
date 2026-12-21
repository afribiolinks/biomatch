-- Excel import: admins upload the team's filled-in template in the Team Portal.
-- Rows become DRAFTS; nothing is published without the usual open -> verify -> publish.

alter table public.opportunities drop constraint if exists opportunities_origin_check;
alter table public.opportunities add constraint opportunities_origin_check
  check (origin in ('crawler', 'manual', 'import'));

create or replace function public.is_team_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.team_members where user_id = auth.uid() and role = 'admin');
$$;

-- p_rows: JSON array of {row, title, provider, url, opportunity_type, deadline (YYYY-MM-DD),
--   disciplines[], career_stages[], location, funding_note, eligibility, description,
--   submitted_by, reviewer_note}
-- Returns one result per row: {row, result: inserted|duplicate|error, id?, message?}
create or replace function public.import_drafts(p_rows jsonb, p_source text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  allowed_disciplines text[] := array['All Life Sciences', 'Microbiology', 'Molecular Biology & Genetics',
    'Bioinformatics & Computational Biology', 'Biochemistry', 'Biotechnology', 'Public Health & Epidemiology',
    'Immunology & Infectious Diseases', 'Agricultural & Plant Sciences', 'Environmental & Marine Biology'];
  allowed_stages text[] := array['Undergraduate', 'Masters', 'PhD', 'Postdoctoral', 'Early-Career Scientist'];
  r jsonb;
  n int := 0;
  rownum int;
  results jsonb := '[]';
  v_id uuid;
  v_deadline date;
  v_disc text[];
  v_stages text[];
  v_note text;
  who text;
begin
  if not public.is_team_admin() then
    raise exception 'Only BioMatch admins can import opportunities';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'Send between 1 and 500 rows';
  end if;
  select email into who from team_members where user_id = auth.uid();

  for r in select value from jsonb_array_elements(p_rows) loop
    n := n + 1;
    rownum := coalesce(nullif(r->>'row', '')::int, n);
    begin
      if length(trim(coalesce(r->>'title', ''))) < 3 then raise exception 'Title is required'; end if;
      if trim(coalesce(r->>'provider', '')) = '' then raise exception 'Institution is required'; end if;
      if coalesce(r->>'url', '') !~* '^https?://[^\s/$.?#].[^\s]*$' then raise exception 'Official URL must start with https://'; end if;

      begin
        v_deadline := nullif(r->>'deadline', '')::date;
      exception when others then
        raise exception 'Deadline is not a valid date';
      end;
      if v_deadline is null then raise exception 'Deadline is required'; end if;
      if v_deadline < current_date then raise exception 'Deadline % has already passed', v_deadline; end if;

      v_disc := array(select distinct jsonb_array_elements_text(coalesce(r->'disciplines', '[]')));
      if cardinality(v_disc) = 0 then raise exception 'Discipline 1 is required'; end if;
      if not (v_disc <@ allowed_disciplines) then raise exception 'Unknown discipline: %', array_to_string(v_disc, ', '); end if;

      v_stages := array(select distinct jsonb_array_elements_text(coalesce(r->'career_stages', '[]')));
      if not (v_stages <@ allowed_stages) then raise exception 'Unknown career stage'; end if;

      v_note := concat_ws(' ',
        'Imported' || coalesce(' from ' || nullif(p_source, ''), '') || ' by ' || coalesce(who, 'an admin') || '.',
        'Submitted by ' || nullif(trim(r->>'submitted_by'), '') || '.',
        'Note: ' || nullif(trim(r->>'reviewer_note'), ''));

      insert into opportunities (title, provider, url, opportunity_type, deadline, disciplines, career_stages,
                                 location, funding_note, eligibility, description, origin, reviewed_note)
      values (trim(r->>'title'), trim(r->>'provider'), trim(r->>'url'), r->>'opportunity_type', v_deadline,
              v_disc, v_stages, nullif(trim(r->>'location'), ''), nullif(trim(r->>'funding_note'), ''),
              nullif(trim(r->>'eligibility'), ''), nullif(trim(r->>'description'), ''), 'import', v_note)
      returning id into v_id;

      results := results || jsonb_build_object('row', rownum, 'result', 'inserted', 'id', v_id);
    exception
      when unique_violation then
        results := results || jsonb_build_object('row', rownum, 'result', 'duplicate',
                                                 'message', 'Already in BioMatch (same official link)');
      when check_violation then
        results := results || jsonb_build_object('row', rownum, 'result', 'error',
                                                 'message', 'Opportunity type must be one of the list values');
      when others then
        results := results || jsonb_build_object('row', rownum, 'result', 'error', 'message', sqlerrm);
    end;
  end loop;
  return results;
end;
$$;

revoke execute on function public.is_team_admin() from public, anon;
revoke execute on function public.import_drafts(jsonb, text) from public, anon;
grant execute on function public.is_team_admin() to authenticated;
grant execute on function public.import_drafts(jsonb, text) to authenticated;
