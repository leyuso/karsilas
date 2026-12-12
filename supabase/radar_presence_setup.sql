-- =============================================================================
-- Karşılaş — Live Radar Presence & Discovery Schema + RLS Policies (Supabase)
-- Run this in Supabase Dashboard -> SQL Editor to verify columns, RLS & Realtime.
-- =============================================================================

-- 1. Ensure all live location & presence columns exist on public.profiles
alter table public.profiles
  add column if not exists full_name text,
  add column if not exists nickname text,
  add column if not exists birth_date date,
  add column if not exists age integer,
  add column if not exists gender text,
  add column if not exists profession text,
  add column if not exists category text default 'coffee',
  add column if not exists bio text,
  add column if not exists status_note text,
  add column if not exists avatar_url text,
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists location_name text,
  add column if not exists district text,
  add column if not exists is_visible boolean default false,
  add column if not exists radar_radius integer default 500,
  add column if not exists radius_meters integer default 500,
  add column if not exists last_seen_at timestamptz default now(),
  add column if not exists visible_until timestamptz;

-- 2. Helpful index for fast live radar queries
create index if not exists idx_profiles_visible_last_seen
  on public.profiles (is_visible, last_seen_at desc)
  where is_visible = true and latitude is not null and longitude is not null;

-- 3. Enable Row Level Security (RLS)
alter table public.profiles enable row level security;

-- 4. RLS Policies: authenticated users can read their own profile AND all visible profiles
drop policy if exists "Authenticated users can read visible profiles" on public.profiles;
create policy "Authenticated users can read visible profiles"
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = id or is_visible = true);

drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile"
  on public.profiles
  for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
  on public.profiles
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "Users can delete own profile" on public.profiles;
create policy "Users can delete own profile"
  on public.profiles
  for delete
  to authenticated
  using (auth.uid() = id);

-- 5. Enable Supabase Realtime on public.profiles (safe idempotent block)
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
end
$$;
