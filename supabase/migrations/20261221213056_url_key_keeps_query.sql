-- Duplicate detection kept only the path of a link, so pages that differ only by
-- their query (e.g. meetings.cshl.edu/courses.aspx?course=c-mcn vs ?course=c-rna)
-- were treated as the same opportunity. Keep the query; drop only the fragment and
-- tracking parameters (utm_*, fbclid, gclid, mc_cid, mc_eid).
create or replace function public.normalize_url_key(u text)
returns text language sql immutable set search_path = '' as $$
  select lower(
    regexp_replace(                                   -- trailing slash before ? or end
      regexp_replace(                                 -- trailing ? or &
        regexp_replace(                               -- && -> &
          regexp_replace(                             -- ?& -> ?
            regexp_replace(                           -- tracking parameters
              regexp_replace(                         -- fragment
                regexp_replace(coalesce(u, ''), '^https?://(www\.)?', '', 'i'),
                '#.*$', ''),
              '([?&])(utm_[a-z_]+|fbclid|gclid|mc_cid|mc_eid)=[^&]*', '\1', 'gi'),
            '\?&+', '?', 'g'),
          '&{2,}', '&', 'g'),
        '[?&]+$', ''),
      '/+(\?|$)', '\1')
  );
$$;

-- The stored column keeps old values until it is rebuilt.
alter table public.opportunities drop column dedupe_key;
alter table public.opportunities
  add column dedupe_key text generated always as (public.normalize_url_key(url)) stored unique;
