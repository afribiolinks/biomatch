-- Institutions (universities, departments, institutes) can subscribe to alerts as well as individuals.
-- Additive: every existing subscriber stays an individual and nothing about their alerts changes.
alter table public.subscribers
  add column subscriber_type text not null default 'individual'
    check (subscriber_type in ('individual', 'institution')),
  add column institution_name text
    check (length(institution_name) between 2 and 160),
  add constraint subscribers_institution_has_name
    check ((subscriber_type = 'institution') = (institution_name is not null));

comment on column public.subscribers.institution_name is
  'Set only when subscriber_type = institution; full_name then holds the contact person.';
