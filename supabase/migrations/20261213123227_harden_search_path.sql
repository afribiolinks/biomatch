-- Pin the search path of the two helper functions (Supabase security advisor 0011).
alter function public.normalize_url_key(text) set search_path = '';
alter function public.opportunities_guard() set search_path = '';
