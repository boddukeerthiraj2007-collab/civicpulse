-- ============================================================================
-- CivicPulse AI — Dashboard Permissions, Grants, Safe Nearby View & RLS Fix
-- Run this once in: Supabase Dashboard -> SQL Editor -> New Query
--
-- SAFETY:
--   - Does NOT drop, delete, truncate, or recreate any table or storage bucket.
--   - Does NOT modify or delete any existing complaints, incidents, or accounts.
--   - Preserves Row Level Security (RLS) and strict citizen vs admin isolation.
-- ============================================================================

-- 1. Schema usage
grant usage on schema public to anon, authenticated, service_role;

-- 2. Revoke direct table access from anonymous users on all sensitive tables
revoke all on table public.profiles from anon;
revoke all on table public.complaints from anon;
revoke all on table public.complaint_updates from anon;
revoke all on table public.incident_reporters from anon;
revoke all on table public.sample_ground_truth from anon;
revoke all on table public.incidents from anon;

-- 3. Least-privilege table grants to authenticated users (enforced by RLS below)
--    Without these SQL-level GRANTs, Supabase returns HTTP 401/403 (code 42501:
--    "permission denied for table ...") BEFORE RLS policies are even evaluated.
grant select, insert, update, delete on table public.profiles to authenticated;
grant select, insert, update, delete on table public.incidents to authenticated;
grant select, insert, update, delete on table public.complaints to authenticated;
grant select, insert, delete on table public.complaint_updates to authenticated;
grant select, insert, update, delete on table public.incident_reporters to authenticated;
grant select, insert, update, delete on table public.sample_ground_truth to authenticated;

-- Also ensure server-side service_role retains table access (never exposed to frontend)
grant select, insert, update, delete on table public.profiles to service_role;
grant select, insert, update, delete on table public.incidents to service_role;
grant select, insert, update, delete on table public.complaints to service_role;
grant select, insert, update, delete on table public.complaint_updates to service_role;
grant select, insert, update, delete on table public.incident_reporters to service_role;
grant select, insert, update, delete on table public.sample_ground_truth to service_role;

-- 4. Non-recursive SECURITY DEFINER helper functions for RLS role checks
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'admin'
  );
$$;

create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role
  from public.profiles
  where id = auth.uid()
  limit 1;
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

revoke all on function public.current_user_role() from public;
grant execute on function public.current_user_role() to authenticated;

-- Ensure submit_complaint_atomic RPC is executable ONLY by authenticated citizens/admins
do $$
declare
  v_sig text;
begin
  select pg_get_function_identity_arguments(p.oid)
    into v_sig
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'submit_complaint_atomic'
  limit 1;

  if v_sig is not null then
    execute format('revoke all on function public.submit_complaint_atomic(%s) from public, anon', v_sig);
    execute format('grant execute on function public.submit_complaint_atomic(%s) to authenticated', v_sig);
  end if;
end $$;

-- Ensure private complaint-images bucket policies remain enforced (never deletes/recreates bucket)
do $$
begin
  if exists (select 1 from storage.buckets where id = 'complaint-images') then
    update storage.buckets set public = false where id = 'complaint-images' and public = true;
  end if;
end $$;

drop policy if exists "complaint_images_insert_own_or_admin" on storage.objects;
create policy "complaint_images_insert_own_or_admin"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'complaint-images'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_admin()
    )
  );

drop policy if exists "complaint_images_select_own_or_admin" on storage.objects;
create policy "complaint_images_select_own_or_admin"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'complaint-images'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_admin()
    )
  );

drop policy if exists "complaint_images_delete_own_or_admin" on storage.objects;
create policy "complaint_images_delete_own_or_admin"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'complaint-images'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_admin()
    )
  );

-- 5. Safe public read-only view for nearby incident lookup
--    Exposes ONLY non-PII incident metadata (NO user_id, NO citizen_name, NO email,
--    NO private complaint-images storage paths, NO internal resolution_notes).
create or replace view public.nearby_incidents
with (security_invoker = false)
as
select
  id,
  title,
  summary,
  category,
  issue_type,
  latitude,
  longitude,
  address,
  street,
  locality,
  landmark,
  complaint_count,
  unique_reporters,
  priority_score,
  priority_level,
  safety_flag,
  is_recurring,
  assigned_department_code,
  department_name,
  status,
  latest_public_update,
  first_reported_at,
  last_reported_at
from public.incidents;

revoke all on table public.nearby_incidents from public;
grant select on table public.nearby_incidents to anon, authenticated;

-- 6. Ensure Row Level Security is enabled on all tables (idempotent)
alter table public.profiles enable row level security;
alter table public.incidents enable row level security;
alter table public.complaints enable row level security;
alter table public.complaint_updates enable row level security;
alter table public.incident_reporters enable row level security;
alter table public.sample_ground_truth enable row level security;

-- 7. Re-assert strict, non-recursive RLS policies (idempotent)

-- PROFILES: citizens see/update only their own row (no role change); admins manage all
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin"
  on public.profiles for select
  to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists "profiles_insert_own_user_role" on public.profiles;
create policy "profiles_insert_own_user_role"
  on public.profiles for insert
  to authenticated
  with check (
    (id = auth.uid() and role = 'user')
    or public.is_admin()
  );

drop policy if exists "profiles_update_own_no_role_change" on public.profiles;
create policy "profiles_update_own_no_role_change"
  on public.profiles for update
  to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (
    public.is_admin()
    or (
      id = auth.uid()
      and role = public.current_user_role()
    )
  );

drop policy if exists "profiles_delete_admin_only" on public.profiles;
create policy "profiles_delete_admin_only"
  on public.profiles for delete
  to authenticated
  using (public.is_admin());

-- INCIDENTS: authenticated read for map/duplicate matching; admin-only direct writes
drop policy if exists "incidents_select_authenticated" on public.incidents;
create policy "incidents_select_authenticated"
  on public.incidents for select
  to authenticated
  using (true);

drop policy if exists "incidents_admin_all" on public.incidents;
create policy "incidents_admin_all"
  on public.incidents for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- COMPLAINTS: citizens read/insert ONLY their own rows; admins read/manage ALL (incl. 500 sample records)
drop policy if exists "complaints_select_own_or_admin" on public.complaints;
create policy "complaints_select_own_or_admin"
  on public.complaints for select
  to authenticated
  using (user_id = auth.uid()::text or public.is_admin());

drop policy if exists "complaints_insert_own_or_admin" on public.complaints;
create policy "complaints_insert_own_or_admin"
  on public.complaints for insert
  to authenticated
  with check (user_id = auth.uid()::text or public.is_admin());

drop policy if exists "complaints_update_admin_only" on public.complaints;
create policy "complaints_update_admin_only"
  on public.complaints for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "complaints_delete_admin_only" on public.complaints;
create policy "complaints_delete_admin_only"
  on public.complaints for delete
  to authenticated
  using (public.is_admin());

-- COMPLAINT UPDATES: citizens read updates for their own complaints or linked incidents; admins manage all
drop policy if exists "updates_select_own_or_admin" on public.complaint_updates;
create policy "updates_select_own_or_admin"
  on public.complaint_updates for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.complaints c
      where c.id = complaint_updates.complaint_id
        and c.user_id = auth.uid()::text
    )
    or exists (
      select 1 from public.complaints c
      where c.incident_id = complaint_updates.incident_id
        and c.user_id = auth.uid()::text
    )
  );

drop policy if exists "updates_admin_insert" on public.complaint_updates;
create policy "updates_admin_insert"
  on public.complaint_updates for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "updates_admin_delete" on public.complaint_updates;
create policy "updates_admin_delete"
  on public.complaint_updates for delete
  to authenticated
  using (public.is_admin());

-- INCIDENT REPORTERS: admin-only direct access (citizen submits update via SECURITY DEFINER RPC)
drop policy if exists "incident_reporters_admin_all" on public.incident_reporters;
create policy "incident_reporters_admin_all"
  on public.incident_reporters for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- SAMPLE GROUND TRUTH: strictly admin-only
drop policy if exists "sample_ground_truth_admin_all" on public.sample_ground_truth;
create policy "sample_ground_truth_admin_all"
  on public.sample_ground_truth for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 8. Ensure bootstrapped owner account has admin role IF it already exists in auth.users
--    (Does NOT create passwords or modify any other account.)
insert into public.profiles (id, name, email, role)
select
  u.id,
  coalesce(
    nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(u.raw_user_meta_data ->> 'name'), ''),
    split_part(lower(u.email), '@', 1),
    'Administrator'
  ),
  lower(u.email),
  'admin'
from auth.users u
where lower(u.email) = 'boddukeerthiraj2007@gmail.com'
on conflict (id) do update
set role = 'admin',
    updated_at = now()
where public.profiles.role <> 'admin';

-- 9. Reload PostgREST schema cache so new grants and view take effect immediately
notify pgrst, 'reload schema';

-- ============================================================================
-- VERIFICATION (read-only — run after executing above if you want to inspect)
-- ============================================================================
select 'incidents' as table_name, count(*) as total_rows from public.incidents
union all
select 'complaints', count(*) from public.complaints
union all
select 'incident_reporters', count(*) from public.incident_reporters
union all
select 'complaint_updates', count(*) from public.complaint_updates
union all
select 'sample_ground_truth', count(*) from public.sample_ground_truth
union all
select 'profiles', count(*) from public.profiles
union all
select 'nearby_incidents_view', count(*) from public.nearby_incidents;

-- Check for any complaints missing a linked incident or reporter row (expected: 0 and 0)
select
  (select count(*) from public.complaints c
    left join public.incidents i on i.id = c.incident_id
    where i.id is null) as complaints_without_incident,
  (select count(*) from public.complaints c
    left join public.incident_reporters ir
      on ir.incident_id = c.incident_id and ir.reporter_id = c.user_id
    where ir.reporter_id is null) as complaints_without_reporter_tracker,
  (select count(*) from public.profiles where role = 'admin') as admin_profile_count;
