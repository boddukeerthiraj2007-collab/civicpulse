-- ============================================================================
-- CivicPulse AI — Complete Supabase PostgreSQL Schema, RLS, Storage & Realtime
-- Run this script once in: Supabase Dashboard -> SQL Editor -> New Query
-- ============================================================================

-- Extensions
create extension if not exists "pgcrypto";

-- ============================================================================
-- 1. TABLES
-- ============================================================================

-- 1.1 Profiles (extends auth.users with role & citizen preferences)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  email text not null unique check (char_length(email) between 3 and 160),
  role text not null default 'user' check (role in ('user', 'admin')),
  locality text not null default 'MVP Colony' check (char_length(locality) between 1 and 80),
  preferred_language text not null default 'en' check (preferred_language in ('te', 'hi', 'en', 'ta', 'kn')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 1.2 Incidents (master grouped civic incidents)
create table if not exists public.incidents (
  id text primary key check (id ~ '^[a-zA-Z0-9_\-]+$'),
  title text not null check (char_length(title) between 3 and 200),
  summary text not null default '' check (char_length(summary) <= 1000),
  category text not null check (char_length(category) between 2 and 80),
  issue_type text check (issue_type is null or char_length(issue_type) <= 100),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  address text not null default '' check (char_length(address) <= 320),
  street text not null default '' check (char_length(street) <= 160),
  locality text not null default 'MVP Colony' check (char_length(locality) <= 80),
  landmark text check (landmark is null or char_length(landmark) <= 160),
  complaint_count integer not null default 1 check (complaint_count >= 0),
  unique_reporters integer not null default 1 check (unique_reporters >= 0),
  repeated_submissions integer not null default 0 check (repeated_submissions >= 0),
  reports_last_24h integer not null default 0 check (reports_last_24h >= 0),
  reports_last_7d integer not null default 0 check (reports_last_7d >= 0),
  priority_score integer not null default 25 check (priority_score between 0 and 100),
  priority_level text not null default 'Medium' check (priority_level in ('Low', 'Medium', 'High', 'Critical')),
  priority_breakdown jsonb not null default '{}'::jsonb,
  safety_flag boolean not null default false,
  is_recurring boolean not null default false,
  assigned_department_code text check (assigned_department_code is null or char_length(assigned_department_code) <= 32),
  department_name text check (department_name is null or char_length(department_name) <= 120),
  status text not null default 'Submitted' check (
    status in (
      'Submitted', 'Under Review', 'Assigned', 'In Progress',
      'Resolved', 'Closed', 'Rejected', 'Reopened', 'Duplicate Linked'
    )
  ),
  latest_public_update text check (latest_public_update is null or char_length(latest_public_update) <= 600),
  resolution_notes text check (resolution_notes is null or char_length(resolution_notes) <= 1000),
  image_url text check (image_url is null or char_length(image_url) <= 512),
  is_sample_data boolean not null default false,
  seed_batch_id text check (seed_batch_id is null or char_length(seed_batch_id) <= 80),
  first_reported_at timestamptz not null default now(),
  last_reported_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 1.3 Complaints (every individual citizen report; linked to an incident)
create table if not exists public.complaints (
  id text primary key check (id ~ '^[a-zA-Z0-9_\-]+$'),
  user_id text not null check (char_length(user_id) between 1 and 128),
  citizen_name text check (citizen_name is null or char_length(citizen_name) <= 120),
  title text not null check (char_length(title) between 3 and 200),
  description text not null check (char_length(description) between 3 and 2000),
  translated_text text not null check (char_length(translated_text) between 3 and 2000),
  language text not null default 'en' check (char_length(language) <= 32),
  preferred_language text not null default 'en' check (preferred_language in ('te', 'hi', 'en', 'ta', 'kn')),
  input_mode text not null default 'text' check (input_mode in ('text', 'voice')),
  voice_confirmed boolean not null default false,
  category text not null check (char_length(category) between 2 and 80),
  issue_type text check (issue_type is null or char_length(issue_type) <= 100),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  address text not null default '' check (char_length(address) <= 320),
  area text not null default 'MVP Colony' check (char_length(area) <= 80),
  street text not null default '' check (char_length(street) <= 160),
  landmark text check (landmark is null or char_length(landmark) <= 160),
  -- Private Supabase Storage object path inside bucket "complaint-images" (e.g. "<user_id>/<uuid>.jpg")
  image_url text check (image_url is null or char_length(image_url) <= 512),
  status text not null default 'Submitted' check (
    status in (
      'Submitted', 'Under Review', 'Assigned', 'In Progress',
      'Resolved', 'Closed', 'Rejected', 'Reopened'
    )
  ),
  priority text not null default 'Medium' check (priority in ('Low', 'Medium', 'High', 'Critical')),
  severity integer not null default 3 check (severity between 1 and 5),
  safety_flag boolean not null default false,
  duplicate_status text not null default 'separate_incident' check (
    duplicate_status in ('separate_incident', 'possible_duplicate', 'likely_duplicate')
  ),
  match_confidence double precision not null default 0 check (match_confidence between 0 and 1),
  is_repeated_by_reporter boolean not null default false,
  incident_id text not null references public.incidents (id) on delete restrict,
  is_sample_data boolean not null default false,
  seed_batch_id text check (seed_batch_id is null or char_length(seed_batch_id) <= 80),
  submitted_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 1.4 Complaint Updates (immutable audit history of every status/priority/remark change)
create table if not exists public.complaint_updates (
  id text primary key default ('UPD-' || replace(gen_random_uuid()::text, '-', '')),
  complaint_id text references public.complaints (id) on delete cascade,
  incident_id text references public.incidents (id) on delete cascade,
  updated_by text not null check (char_length(updated_by) between 1 and 128),
  updated_by_name text not null default 'Administrator' check (char_length(updated_by_name) <= 120),
  previous_status text check (previous_status is null or char_length(previous_status) <= 40),
  new_status text not null check (char_length(new_status) between 2 and 40),
  remarks text not null default '' check (char_length(remarks) <= 1000),
  is_sample_data boolean not null default false,
  seed_batch_id text check (seed_batch_id is null or char_length(seed_batch_id) <= 80),
  created_at timestamptz not null default now(),
  constraint complaint_or_incident_required check (complaint_id is not null or incident_id is not null)
);

-- 1.5 Separate admin-only ground truth metadata for evaluating the 500-record sample dataset
-- NEVER queried by the duplicate detection algorithm.
create table if not exists public.sample_ground_truth (
  complaint_id text primary key references public.complaints (id) on delete cascade,
  expected_incident_id text not null,
  sample_group text not null check (sample_group in ('A', 'B', 'C', 'D')),
  expected_duplicate_type text not null check (
    expected_duplicate_type in ('group_unique_citizens', 'group_same_citizen_repeat', 'independent')
  ),
  expected_unique_citizen_count integer not null check (expected_unique_citizen_count >= 1),
  expected_total_reports_in_incident integer not null check (expected_total_reports_in_incident >= 1),
  seed_batch_id text not null,
  created_at timestamptz not null default now()
);

-- 1.6 Unique reporter tracking table per incident (for atomic counts without unbounded arrays)
create table if not exists public.incident_reporters (
  incident_id text not null references public.incidents (id) on delete cascade,
  reporter_id text not null,
  report_count integer not null default 1 check (report_count >= 1),
  first_reported_at timestamptz not null default now(),
  last_reported_at timestamptz not null default now(),
  primary key (incident_id, reporter_id)
);

-- ============================================================================
-- 2. INDEXES
-- ============================================================================
create index if not exists idx_incidents_category_status on public.incidents (category, status);
create index if not exists idx_incidents_geo on public.incidents (latitude, longitude);
create index if not exists idx_incidents_priority on public.incidents (priority_score desc, last_reported_at desc);
create index if not exists idx_incidents_seed_batch on public.incidents (seed_batch_id) where seed_batch_id is not null;

create index if not exists idx_complaints_user_id on public.complaints (user_id);
create index if not exists idx_complaints_incident_id on public.complaints (incident_id);
create index if not exists idx_complaints_category_status on public.complaints (category, status);
create index if not exists idx_complaints_created_at on public.complaints (created_at desc);
create index if not exists idx_complaints_seed_batch on public.complaints (seed_batch_id) where seed_batch_id is not null;
create index if not exists idx_complaints_geo on public.complaints (latitude, longitude);

create index if not exists idx_complaint_updates_complaint on public.complaint_updates (complaint_id, created_at desc);
create index if not exists idx_complaint_updates_incident on public.complaint_updates (incident_id, created_at desc);

create index if not exists idx_sample_gt_batch on public.sample_ground_truth (seed_batch_id);

-- ============================================================================
-- 3. HELPER FUNCTIONS & TRIGGERS
-- ============================================================================

-- Auto-update updated_at column
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_incidents_updated_at on public.incidents;
create trigger trg_incidents_updated_at
  before update on public.incidents
  for each row execute function public.set_updated_at();

drop trigger if exists trg_complaints_updated_at on public.complaints;
create trigger trg_complaints_updated_at
  before update on public.complaints
  for each row execute function public.set_updated_at();

-- Trusted admin check (reads profiles.role safely without recursive RLS)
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

-- Automatically create a profile row when a new auth user signs up.
-- Prevents self-escalation: assigns 'admin' ONLY to the bootstrapped owner email.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  assigned_role text := 'user';
  display_name text;
begin
  if lower(coalesce(new.email, '')) = 'boddukeerthiraj2007@gmail.com'
     and new.email_confirmed_at is not null then
    assigned_role := 'admin';
  end if;

  display_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    split_part(coalesce(new.email, 'citizen@local'), '@', 1),
    'Citizen'
  );

  insert into public.profiles (id, name, email, role)
  values (
    new.id,
    left(display_name, 120),
    lower(coalesce(new.email, new.id::text || '@supabase.local')),
    assigned_role
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Atomic citizen complaint submission + incident counter update RPC
-- Citizens never need direct UPDATE privileges on public.incidents!
create or replace function public.submit_complaint_atomic(
  p_complaint_id text,
  p_incident_id text,
  p_is_new_incident boolean,
  p_incident_title text,
  p_incident_summary text,
  p_category text,
  p_issue_type text,
  p_street text,
  p_locality text,
  p_landmark text,
  p_address text,
  p_latitude double precision,
  p_longitude double precision,
  p_dept_code text,
  p_dept_name text,
  p_title text,
  p_description text,
  p_translated_text text,
  p_language text,
  p_preferred_language text,
  p_input_mode text,
  p_voice_confirmed boolean,
  p_image_url text,
  p_severity integer,
  p_safety_flag boolean,
  p_priority_score integer,
  p_priority_level text,
  p_duplicate_status text,
  p_match_confidence double precision
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_uid_text text;
  v_name text;
  v_is_repeat boolean := false;
  v_total integer;
  v_unique integer;
  v_repeats integer;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;
  v_uid_text := v_uid::text;

  select name into v_name from public.profiles where id = v_uid;
  v_name := coalesce(v_name, 'Citizen');

  if p_is_new_incident then
    insert into public.incidents (
      id, title, summary, category, issue_type, latitude, longitude, address,
      street, locality, landmark, complaint_count, unique_reporters,
      repeated_submissions, reports_last_24h, reports_last_7d,
      priority_score, priority_level, safety_flag,
      assigned_department_code, department_name, status, image_url
    ) values (
      p_incident_id, left(p_incident_title, 200), left(p_incident_summary, 1000),
      p_category, left(p_issue_type, 100), p_latitude, p_longitude, left(p_address, 320),
      left(p_street, 160), left(p_locality, 80), left(p_landmark, 160),
      1, 1, 0, 1, 1,
      greatest(0, least(100, p_priority_score)), p_priority_level, p_safety_flag,
      p_dept_code, p_dept_name, 'Submitted', p_image_url
    );

    insert into public.incident_reporters (incident_id, reporter_id, report_count)
    values (p_incident_id, v_uid_text, 1);

    v_total := 1;
    v_unique := 1;
    v_repeats := 0;
  else
    select exists (
      select 1 from public.incident_reporters
      where incident_id = p_incident_id and reporter_id = v_uid_text
    ) into v_is_repeat;

    if v_is_repeat then
      update public.incident_reporters
      set report_count = report_count + 1, last_reported_at = now()
      where incident_id = p_incident_id and reporter_id = v_uid_text;

      update public.incidents
      set complaint_count = complaint_count + 1,
          repeated_submissions = repeated_submissions + 1,
          reports_last_24h = reports_last_24h + 1,
          reports_last_7d = reports_last_7d + 1,
          safety_flag = (safety_flag or p_safety_flag),
          priority_score = greatest(priority_score, greatest(0, least(100, p_priority_score))),
          image_url = coalesce(image_url, p_image_url),
          last_reported_at = now()
      where id = p_incident_id
      returning complaint_count, unique_reporters, repeated_submissions
      into v_total, v_unique, v_repeats;
    else
      insert into public.incident_reporters (incident_id, reporter_id, report_count)
      values (p_incident_id, v_uid_text, 1);

      update public.incidents
      set complaint_count = complaint_count + 1,
          unique_reporters = unique_reporters + 1,
          reports_last_24h = reports_last_24h + 1,
          reports_last_7d = reports_last_7d + 1,
          safety_flag = (safety_flag or p_safety_flag),
          priority_score = greatest(priority_score, greatest(0, least(100, p_priority_score))),
          priority_level = case
            when p_priority_score >= 75 then 'Critical'
            when p_priority_score >= 50 and priority_level in ('Low', 'Medium') then 'High'
            else priority_level
          end,
          image_url = coalesce(image_url, p_image_url),
          last_reported_at = now()
      where id = p_incident_id
      returning complaint_count, unique_reporters, repeated_submissions
      into v_total, v_unique, v_repeats;
    end if;

    if v_total is null then
      raise exception 'Target incident % not found', p_incident_id;
    end if;
  end if;

  insert into public.complaints (
    id, user_id, citizen_name, title, description, translated_text,
    language, preferred_language, input_mode, voice_confirmed,
    category, issue_type, latitude, longitude, address, area, street, landmark,
    image_url, status, priority, severity, safety_flag,
    duplicate_status, match_confidence, is_repeated_by_reporter, incident_id
  ) values (
    p_complaint_id, v_uid_text, v_name, left(p_title, 200), left(p_description, 2000),
    left(p_translated_text, 2000), p_language, p_preferred_language, p_input_mode,
    p_voice_confirmed, p_category, left(p_issue_type, 100), p_latitude, p_longitude,
    left(p_address, 320), left(p_locality, 80), left(p_street, 160), left(p_landmark, 160),
    p_image_url, 'Submitted', p_priority_level, greatest(1, least(5, p_severity)), p_safety_flag,
    p_duplicate_status, greatest(0, least(1, p_match_confidence)), v_is_repeat, p_incident_id
  );

  insert into public.complaint_updates (
    complaint_id, incident_id, updated_by, updated_by_name, previous_status, new_status, remarks
  ) values (
    p_complaint_id, p_incident_id, v_uid_text, v_name, null, 'Submitted',
    case
      when p_is_new_incident then 'Complaint submitted and new master incident created.'
      when v_is_repeat then 'Follow-up report added to existing incident.'
      else 'Report grouped with existing nearby incident.'
    end
  );

  return jsonb_build_object(
    'complaint_id', p_complaint_id,
    'incident_id', p_incident_id,
    'was_grouped', (not p_is_new_incident),
    'is_repeated_by_reporter', v_is_repeat,
    'complaint_count', v_total,
    'unique_reporters', v_unique,
    'repeated_submissions', v_repeats
  );
end;
$$;

grant execute on function public.submit_complaint_atomic to authenticated;

-- ============================================================================
-- 4. ROW LEVEL SECURITY (RLS)
-- ============================================================================
alter table public.profiles enable row level security;
alter table public.incidents enable row level security;
alter table public.complaints enable row level security;
alter table public.complaint_updates enable row level security;
alter table public.sample_ground_truth enable row level security;
alter table public.incident_reporters enable row level security;

-- PROFILES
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
      and role = (select p.role from public.profiles p where p.id = auth.uid())
    )
  );

drop policy if exists "profiles_delete_admin_only" on public.profiles;
create policy "profiles_delete_admin_only"
  on public.profiles for delete
  to authenticated
  using (public.is_admin());

-- INCIDENTS (read by authenticated users for map/duplicate matching; mutations via admin or submit_complaint_atomic RPC)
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

-- COMPLAINTS (strict owner isolation; admins manage all)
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

-- COMPLAINT UPDATES (citizens see updates ONLY for their own complaints; admins manage all)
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

-- INCIDENT REPORTERS (admin only direct access; updated via RPC)
drop policy if exists "incident_reporters_admin_all" on public.incident_reporters;
create policy "incident_reporters_admin_all"
  on public.incident_reporters for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- SAMPLE GROUND TRUTH (strictly admin only)
drop policy if exists "sample_ground_truth_admin_all" on public.sample_ground_truth;
create policy "sample_ground_truth_admin_all"
  on public.sample_ground_truth for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ============================================================================
-- 5. SUPABASE STORAGE (Private bucket "complaint-images", max 5 MB)
-- ============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'complaint-images',
  'complaint-images',
  false,
  5242880, -- 5 MB
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- Upload: user can upload ONLY under their own folder "<auth.uid()>/<uuid>.<ext>" (admins anywhere)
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

-- Read: user can generate signed URLs / read ONLY their own folder (admins can read all)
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

-- Delete: user can remove their own orphaned/failed upload (admins can delete any)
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

-- ============================================================================
-- 6. SUPABASE REALTIME PUBLICATION
-- ============================================================================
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
