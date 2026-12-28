-- Trip mode (see docs/trips-plan.md).
--
--   * New table trips: a name, how much savings is set aside (optional), how
--     much has been moved over so far, and whether it's on. Only one trip
--     per household can be on at a time.
--   * expenses.trip_id / trip_type: which trip a savings purchase belongs
--     to, and what it was for. Trip purchases are always from_savings, so
--     nothing about the budget, Extra or carry-over changes.
--
-- Everything here is new and optional, so the deployed app keeps working.
-- Safe to run more than once.

begin;

create table if not exists public.trips (
  id bigint generated always as identity primary key,
  household_id uuid not null default public.current_household_id() references public.households(id),
  name text not null check (btrim(name) <> '' and length(name) <= 40),
  fund integer check (fund >= 0),                      -- whole dollars; null = not set
  moved integer not null default 0 check (moved >= 0), -- moved out of savings so far
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Lets expenses point at a trip of their own household only.
create unique index if not exists trips_household_id_id_key on public.trips (household_id, id);
-- One trip on at a time.
create unique index if not exists trips_one_active on public.trips (household_id) where is_active;

alter table public.trips enable row level security;

-- current_household_id() answers only for parents, so kids see nothing.
drop policy if exists "household members" on public.trips;
create policy "household members" on public.trips
  for all to authenticated
  using (household_id = (select public.current_household_id()))
  with check (household_id = (select public.current_household_id()));

revoke all on public.trips from anon, authenticated;
grant select, insert, update on public.trips to authenticated;

alter table public.expenses add column if not exists trip_id bigint;
alter table public.expenses add column if not exists trip_type text;

alter table public.expenses drop constraint if exists expenses_trip_fkey;
alter table public.expenses add constraint expenses_trip_fkey
  foreign key (household_id, trip_id) references public.trips (household_id, id);

alter table public.expenses drop constraint if exists expenses_trip_type_check;
alter table public.expenses add constraint expenses_trip_type_check
  check (trip_type in ('Lodging', 'Food', 'Transport', 'Fun', 'Other'));

create index if not exists expenses_trip_idx on public.expenses (trip_id) where trip_id is not null;

commit;

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';
