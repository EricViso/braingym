-- Supabase schema for the Seni Scape / myWIPhealing survey responses.
--
-- Design note: the questionnaire changes between programme phases, so answers
-- live in a single `data` jsonb column rather than one column per question.
-- Adding or renaming a question then needs NO migration here - only the survey
-- prompt and the dashboard field maps change. `schema_version` records which
-- questionnaire produced each row so old and new answers are never silently
-- averaged together.
--
-- Run this once in the Supabase dashboard: SQL Editor -> New query -> Run.

create table if not exists public.responses (
  -- Insertion order. Redis stores responses as a list and updates them by
  -- position, so the mirror needs a stable ordering to match that.
  seq             bigint generated always as identity,
  id              uuid primary key,
  submitted_at    timestamptz not null default now(),
  schema_version  integer     not null default 1,
  data            jsonb       not null default '{}'::jsonb,
  analysis        jsonb,
  transcript      jsonb,
  approved_quote  jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create unique index if not exists responses_seq_key on public.responses (seq);
create index if not exists responses_submitted_at_idx on public.responses (submitted_at desc);
create index if not exists responses_schema_version_idx on public.responses (schema_version);

-- GIN index over the whole answer blob: makes any question queryable without
-- knowing the field names up front, e.g. where data->>'pre_mood' = 'calm'.
create index if not exists responses_data_gin_idx on public.responses using gin (data);

-- Participant grouping in stats.js keys on email, then name.
create index if not exists responses_email_idx on public.responses ((data->>'email'));

-- Only rows an admin approved as public testimonials.
create index if not exists responses_approved_quote_idx
  on public.responses (id) where approved_quote is not null;

-- Empty search_path: the trigger can't be tricked into resolving names from a
-- schema someone else controls (Supabase linter 0011).
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists responses_set_updated_at on public.responses;
create trigger responses_set_updated_at
  before update on public.responses
  for each row execute function public.set_updated_at();

-- WIP Harmoni Circle event proposals. Members submit proposals (status
-- 'under_review'); admin approves them into the members-only event listing.
-- The proposal itself — concept, venue, costs, financial snapshot, RSVPs and
-- comments — lives in `data` jsonb, same philosophy as the responses table.
create table if not exists public.events (
  seq          bigint generated always as identity,
  id           uuid primary key,
  submitted_at timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  status       text not null default 'under_review',
  data         jsonb not null default '{}'::jsonb,
  admin_note   text,
  decided_at   timestamptz,
  decided_by   text
);

create unique index if not exists events_seq_key on public.events (seq);
create index if not exists events_status_idx on public.events (status);
create index if not exists events_data_gin_idx on public.events using gin (data);

drop trigger if exists events_set_updated_at on public.events;
create trigger events_set_updated_at
  before update on public.events
  for each row execute function public.set_updated_at();

-- Same posture as `responses`: RLS on with NO policies means only the
-- service_role key (used server-side by the Express app) can reach it.
alter table public.events enable row level security;

-- This table holds names, emails, phone numbers and free-text about personal
-- distress. RLS on with NO policies means the anon and authenticated keys can
-- read nothing at all; only the service_role key (used server-side by the
-- Express app) reaches it. Do not add a permissive policy without a reason.
alter table public.responses enable row level security;

-- WIP Harmoni Circle member accounts. Sign-in itself (passwords, Google) is
-- Supabase Auth; a row here means that auth user has also entered the
-- memberSHIPS invite code. `id` is the auth user's id. The app also uses this
-- table's existence as proof it is talking to the survey project before it
-- turns logins on (see supabase.js authReady).
create table if not exists public.members (
  seq        bigint generated always as identity,
  id         uuid primary key,
  email      text,
  name       text not null default '',
  provider   text,
  joined_at  timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data       jsonb not null default '{}'::jsonb
);

create unique index if not exists members_seq_key on public.members (seq);
create index if not exists members_email_idx on public.members (lower(email));

drop trigger if exists members_set_updated_at on public.members;
create trigger members_set_updated_at
  before update on public.members
  for each row execute function public.set_updated_at();

-- Emails and names: service_role only, same as the other tables.
alter table public.members enable row level security;

-- Internal company dashboard (/company.html). Staff sign in with their own
-- Supabase Auth account; a row in `staff` is what lets that account in, and
-- with which role (viewer, manager, admin). Programmes carry their schedule,
-- revenue and cost lines; `company_entries` holds income and expenses that
-- belong to no programme. Whole records live in `data`, as elsewhere.
create table if not exists public.staff (
  seq        bigint generated always as identity,
  id         uuid primary key,
  email      text not null,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create unique index if not exists staff_seq_key on public.staff (seq);
create unique index if not exists staff_email_key on public.staff (lower(email));

create table if not exists public.company_programmes (
  seq        bigint generated always as identity,
  id         uuid primary key,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create unique index if not exists company_programmes_seq_key on public.company_programmes (seq);
create index if not exists company_programmes_date_idx on public.company_programmes ((data->>'date'));

create table if not exists public.company_entries (
  seq        bigint generated always as identity,
  id         uuid primary key,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create unique index if not exists company_entries_seq_key on public.company_entries (seq);
create index if not exists company_entries_date_idx on public.company_entries ((data->>'date'));

drop trigger if exists staff_set_updated_at on public.staff;
create trigger staff_set_updated_at
  before update on public.staff
  for each row execute function public.set_updated_at();
drop trigger if exists company_programmes_set_updated_at on public.company_programmes;
create trigger company_programmes_set_updated_at
  before update on public.company_programmes
  for each row execute function public.set_updated_at();
drop trigger if exists company_entries_set_updated_at on public.company_entries;
create trigger company_entries_set_updated_at
  before update on public.company_entries
  for each row execute function public.set_updated_at();

-- Company finances and the team list: service_role only, like every table here.
alter table public.staff enable row level security;
alter table public.company_programmes enable row level security;
alter table public.company_entries enable row level security;

-- Supabase's ensure_rls event trigger runs public.rls_auto_enable() as
-- SECURITY DEFINER. It is only meant to fire on DDL, so nobody calling the REST
-- API (/rest/v1/rpc/rls_auto_enable) should be able to execute it.
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
