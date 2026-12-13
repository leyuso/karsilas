-- =============================================================================
-- Karşılaş — Secure Nearby Active Users Count RPC (PostGIS + SECURITY DEFINER)
-- Run this SQL snippet in Supabase Dashboard -> SQL Editor.
-- Returns ONLY a single integer count (zero profiles/coordinates exposed).
-- =============================================================================

create or replace function public.get_nearby_active_users_count(
  user_lat double precision,
  user_lng double precision,
  radius_meters integer default 500
)
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_caller_id uuid := auth.uid();
  v_safe_radius integer;
  v_count integer := 0;
begin
  if v_caller_id is null or user_lat is null or user_lng is null then
    return 0;
  end if;

  -- Clamp radius defensively between 50m and 10,000m
  v_safe_radius := greatest(50, least(coalesce(radius_meters, 500), 10000));

  select count(distinct ul.user_id)::integer
    into v_count
  from public.user_locations ul
  where ul.user_id <> v_caller_id
    and ul.geom is not null
    and ul.updated_at >= (now() - interval '30 minutes')
    and ST_DWithin(
      ul.geom::geography,
      ST_SetSRID(ST_MakePoint(user_lng, user_lat), 4326)::geography,
      v_safe_radius
    )
    and not exists (
      select 1
      from public.blocks_reports br
      where (
        (br.reporter_id = v_caller_id and br.target_id = ul.user_id)
        or (br.reporter_id = ul.user_id and br.target_id = v_caller_id)
      )
      and lower(coalesce(br.reason, '')) in (
        'blocked',
        'harassment',
        'fake_account',
        'commercial_marketing',
        'underage_suspicion'
      )
    );

  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.get_nearby_active_users_count(double precision, double precision, integer) from public;
revoke all on function public.get_nearby_active_users_count(double precision, double precision, integer) from anon;
grant execute on function public.get_nearby_active_users_count(double precision, double precision, integer) to authenticated;
