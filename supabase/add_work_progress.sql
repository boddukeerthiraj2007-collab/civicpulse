-- ============================================================================
-- CivicPulse AI — Work Progress Columns & Atomic Admin Update RPC Migration
-- Run this once in: Supabase Dashboard -> SQL Editor -> New Query
--
-- SAFETY:
--   - Safe to rerun (idempotent).
--   - Does NOT drop, delete, truncate, or recreate any table or storage bucket.
--   - Does NOT modify or delete the 500 sample complaints or existing accounts.
--   - Preserves Row Level Security (RLS) and strict citizen vs admin isolation.
-- ============================================================================

-- 1. Add progress tracking columns to existing tables (non-destructive)
alter table public.complaints
  add column if not exists progress_percentage integer not null default 0;

alter table public.complaints
  add column if not exists latest_admin_remark text;

alter table public.incidents
  add column if not exists progress_percentage integer not null default 0;

alter table public.complaint_updates
  add column if not exists progress_percentage integer;

-- Add CHECK constraints only if missing (idempotent)
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'complaints_progress_percentage_check'
      and conrelid = 'public.complaints'::regclass
  ) then
    alter table public.complaints
      add constraint complaints_progress_percentage_check
      check (progress_percentage between 0 and 100);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'complaints_latest_admin_remark_len_check'
      and conrelid = 'public.complaints'::regclass
  ) then
    alter table public.complaints
      add constraint complaints_latest_admin_remark_len_check
      check (latest_admin_remark is null or char_length(latest_admin_remark) <= 1000);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'incidents_progress_percentage_check'
      and conrelid = 'public.incidents'::regclass
  ) then
    alter table public.incidents
      add constraint incidents_progress_percentage_check
      check (progress_percentage between 0 and 100);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'complaint_updates_progress_percentage_check'
      and conrelid = 'public.complaint_updates'::regclass
  ) then
    alter table public.complaint_updates
      add constraint complaint_updates_progress_percentage_check
      check (progress_percentage is null or progress_percentage between 0 and 100);
  end if;
end $$;

-- 2. Backfill sensible progress defaults for existing rows that are still at 0
update public.complaints
set progress_percentage = case
  when status in ('Resolved', 'Closed') then 100
  when status = 'In Progress' then 50
  when status = 'Assigned' then 35
  when status = 'Under Review' then 20
  else 0
end
where progress_percentage = 0
  and status in ('Resolved', 'Closed', 'In Progress', 'Assigned', 'Under Review');

update public.incidents
set progress_percentage = case
  when status in ('Resolved', 'Closed') then 100
  when status = 'In Progress' then 50
  when status = 'Assigned' then 35
  when status = 'Under Review' then 20
  else 0
end
where progress_percentage = 0
  and status in ('Resolved', 'Closed', 'In Progress', 'Assigned', 'Under Review');

-- 3. Atomic admin-only RPC to save work progress & append immutable audit history
--    - Strictly enforces public.is_admin() using auth.uid()
--    - Validates status enum and requires a remark when rejecting
--    - Forces progress_percentage = 100 when status = 'Resolved'
--    - Records exact complaint_id, incident_id, admin user ID, admin name, timestamp
create or replace function public.admin_save_work_progress(
  p_complaint_id text,
  p_new_status text,
  p_progress_percentage integer,
  p_remarks text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_admin_name text;
  v_prev_status text;
  v_incident_id text;
  v_clean_remark text;
  v_progress integer;
  v_update_id text;
  v_now timestamptz := now();
begin
  if v_uid is null or not public.is_admin() then
    raise exception 'Administrator privileges required' using errcode = '42501';
  end if;

  if p_new_status not in ('Submitted', 'Under Review', 'Assigned', 'In Progress', 'Resolved', 'Rejected') then
    raise exception 'Invalid work status: %', p_new_status using errcode = '22023';
  end if;

  v_clean_remark := left(trim(coalesce(p_remarks, '')), 1000);

  if p_new_status = 'Rejected' and char_length(v_clean_remark) < 3 then
    raise exception 'A rejection remark is required when rejecting a complaint' using errcode = '22023';
  end if;

  if v_clean_remark = '' then
    v_clean_remark := case
      when p_new_status = 'Resolved' then 'Complaint marked as Resolved (100% complete).'
      else format('Status updated to %s (%s%% progress).', p_new_status, greatest(0, least(100, coalesce(p_progress_percentage, 0))))
    end;
  end if;

  if p_new_status = 'Resolved' then
    v_progress := 100;
  elsif p_new_status = 'Submitted' then
    v_progress := greatest(0, least(100, coalesce(p_progress_percentage, 0)));
  elsif p_new_status = 'Rejected' then
    v_progress := greatest(0, least(100, coalesce(p_progress_percentage, 0)));
  else
    v_progress := greatest(0, least(100, coalesce(p_progress_percentage, 0)));
  end if;

  select status, incident_id
    into v_prev_status, v_incident_id
  from public.complaints
  where id = p_complaint_id
  for update;

  if not found then
    raise exception 'Complaint % not found', p_complaint_id using errcode = 'P0002';
  end if;

  select name into v_admin_name
  from public.profiles
  where id = v_uid
  limit 1;
  v_admin_name := left(coalesce(nullif(trim(v_admin_name), ''), 'Administrator'), 120);

  -- Update the exact complaint record
  update public.complaints
  set status = p_new_status,
      progress_percentage = v_progress,
      latest_admin_remark = v_clean_remark,
      updated_at = v_now
  where id = p_complaint_id;

  -- Keep parent incident summary synchronized for KPI cards, maps & overview tables
  update public.incidents
  set status = p_new_status,
      progress_percentage = v_progress,
      latest_public_update = left(v_clean_remark, 600),
      resolution_notes = case
        when p_new_status = 'Resolved' then v_clean_remark
        else resolution_notes
      end,
      updated_at = v_now
  where id = v_incident_id;

  -- Append immutable audit history entry linked to exact complaint & incident
  insert into public.complaint_updates (
    complaint_id,
    incident_id,
    updated_by,
    updated_by_name,
    previous_status,
    new_status,
    progress_percentage,
    remarks,
    created_at
  ) values (
    p_complaint_id,
    v_incident_id,
    v_uid::text,
    v_admin_name,
    v_prev_status,
    p_new_status,
    v_progress,
    v_clean_remark,
    v_now
  )
  returning id into v_update_id;

  return jsonb_build_object(
    'update_id', v_update_id,
    'complaint_id', p_complaint_id,
    'incident_id', v_incident_id,
    'previous_status', v_prev_status,
    'new_status', p_new_status,
    'progress_percentage', v_progress,
    'remarks', v_clean_remark,
    'updated_by', v_uid::text,
    'updated_by_name', v_admin_name,
    'updated_at', v_now
  );
end;
$$;

revoke all on function public.admin_save_work_progress(text, text, integer, text) from public, anon;
grant execute on function public.admin_save_work_progress(text, text, integer, text) to authenticated;

-- 4. Ensure Realtime publication includes complaints, incidents, complaint_updates
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'incidents'
  ) then
    alter publication supabase_realtime add table public.incidents;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'complaints'
  ) then
    alter publication supabase_realtime add table public.complaints;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'complaint_updates'
  ) then
    alter publication supabase_realtime add table public.complaint_updates;
  end if;
end $$;

-- 5. Confirm RLS remains strictly enabled on all core tables
alter table public.profiles enable row level security;
alter table public.incidents enable row level security;
alter table public.complaints enable row level security;
alter table public.complaint_updates enable row level security;
alter table public.incident_reporters enable row level security;
alter table public.sample_ground_truth enable row level security;

-- 6. Reload PostgREST schema cache so new columns & RPC are immediately available
notify pgrst, 'reload schema';

-- ============================================================================
-- VERIFICATION (read-only)
-- ============================================================================
select
  table_name,
  column_name,
  data_type
from information_schema.columns
where table_schema = 'public'
  and table_name in ('complaints', 'incidents', 'complaint_updates')
  and column_name in ('progress_percentage', 'latest_admin_remark')
order by table_name, column_name;

select
  count(*) as total_complaints,
  count(*) filter (where status in ('Resolved', 'Closed') and progress_percentage = 100) as resolved_at_100
from public.complaints;
